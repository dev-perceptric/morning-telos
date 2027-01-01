// A backup and a restore from start to finish: scripts/backup.ts and scripts/restore.ts run for real, with a fake
// bucket and a fake Supabase Storage on localhost and throwaway databases. Uses TEST_DATABASE_URL only (default: local
// mt/mt), never DATABASE_URL. Skips when no database answers.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import pg from "pg";
import { activepiecesKey, backupName, decryptBackup, dumpKey, encryptBackup, fileId, fileObjectKey, generateBackupKeys, type Manifest, manifestKey, parseRowCounts, pgEnv, ROW_COUNTS_SQL, sha256Hex } from "../src/lib/backup.ts";
import { mustRun, psql, withSnapshot } from "../scripts/shell.ts";

const BASE = process.env.TEST_DATABASE_URL || "postgres://mt:mt@localhost:5432/mt";
const tag = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
const made: string[] = [];
const urlOf = (name: string) => {
  const url = new URL(BASE);
  url.pathname = `/${name}`;
  return url.toString();
};
const script = (name: string) => new URL(`../scripts/${name}`, import.meta.url).pathname;
const shim = new URL("./sql/supabase-shim.sql", import.meta.url).pathname;
const keys = generateBackupKeys();
const dir = mkdtempSync(path.join(tmpdir(), "mt-backup-"));

let ready = false;
let source = "";
let automations = "";
const bucket = new Map<string, Buffer>();
const uploads = new Map<string, Buffer>();
const pings: string[] = [];
let storageDown = false;
let servers: Server[] = [];
let env: Record<string, string> = {};

async function sql(url: string, text: string, args: unknown[] = []) {
  const c = new pg.Client({ connectionString: url, connectionTimeoutMillis: 2000 });
  await c.connect();
  try {
    return await c.query(text, args);
  } finally {
    await c.end();
  }
}
async function newDb(name: string) {
  await sql(BASE, `create database mt_backup_${name}_${tag}`);
  made.push(`mt_backup_${name}_${tag}`);
  return urlOf(`mt_backup_${name}_${tag}`);
}
/** An empty project the way Supabase makes one: the API roles get rights on everything new in public. */
async function newProject(name: string) {
  const url = await newDb(name);
  await sql(url, "alter default privileges in schema public grant all on tables to anon, authenticated, service_role; alter default privileges in schema public grant execute on functions to anon, authenticated, service_role");
  return url;
}
const serve = (handler: Parameters<typeof createServer>[1]) =>
  new Promise<string>((resolve) => {
    const s = createServer(handler).listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(s.address() as AddressInfo).port}`));
    servers.push(s);
  });
const run = (name: string, args: string[] = [], extra: Record<string, string> = {}) =>
  new Promise<{ code: number; log: string }>((resolve) => {
    const p = spawn(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", script(name), ...args], { env: { ...env, ...extra } as unknown as NodeJS.ProcessEnv });
    let log = "";
    for (const s of [p.stdout, p.stderr]) s.on("data", (d) => (log += d));
    p.on("close", (code) => resolve({ code: code ?? 1, log }));
  });
const anonCanRun = async (url: string) =>
  (await sql(url, "select p.oid::regprocedure::text f from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute') order by 1")).rows.map((r) => r.f as string);
const manifestOf = (name: string) => JSON.parse(bucket.get(manifestKey(name))!.toString()) as Manifest;
const newest = () => [...bucket.keys()].filter((k) => k.endsWith(".manifest.json")).sort().at(-1)!.slice("db/daily/".length, -".manifest.json".length);

const file = { bucket: "chat-files", name: `${randomUUID()}/${randomUUID()}/Été menu (1).pdf` };

before(async () => {
  if (spawnSync("pg_dump", ["--version"]).error) return;
  try {
    await sql(BASE, "select 1");
  } catch {
    return;
  }
  source = await newDb("source");
  await sql(source, readFileSync(shim, "utf8"));
  const migrated = spawnSync(process.execPath, [script("migrate.mjs")], { env: { PATH: process.env.PATH, MIGRATE_DATABASE_URL: source } as unknown as NodeJS.ProcessEnv });
  assert.equal(migrated.status, 0, String(migrated.stderr));
  await sql(source, "create table auth.identities (id uuid primary key, user_id uuid references auth.users (id)); create table auth.mfa_factors (id uuid primary key, user_id uuid references auth.users (id))");
  const user = randomUUID();
  await sql(source, "insert into auth.users (id, email, raw_user_meta_data) values ($1, 'ana@example.com', $2)", [user, { business: "Ana's Bakery" }]);
  await sql(source, "insert into auth.identities values ($1, $2)", [randomUUID(), user]);
  await sql(source, "insert into storage.objects (bucket_id, name, metadata) values ($1, $2, $3)", [file.bucket, file.name, { mimetype: "application/pdf", size: 9 }]);
  uploads.set(`${file.bucket}/${file.name}`, Buffer.from("%PDF menu"));
  automations = await newDb("automations");
  await sql(automations, "create table flow (id text primary key); insert into flow values ('f1')");

  const r2 = await serve((req, res) => {
    const url = new URL(req.url!, "http://x");
    const key = decodeURIComponent(url.pathname.replace(/^\/morningtelos-backups\/?/, ""));
    const body: Buffer[] = [];
    req.on("data", (d) => body.push(d)).on("end", () => {
      if (req.method === "PUT") bucket.set(key, Buffer.concat(body));
      if (req.method === "DELETE") bucket.delete(key);
      if (req.method !== "GET" && req.method !== "HEAD") return res.end();
      if (!key) return res.end(`<R>${[...bucket.keys()].filter((k) => k.startsWith(url.searchParams.get("prefix")!)).map((k) => `<Key>${k}</Key>`).join("")}</R>`);
      const o = bucket.get(key);
      if (o) res.setHeader("content-length", o.length);
      res.statusCode = o ? 200 : 404;
      res.end(req.method === "GET" ? o : undefined);
    });
  });
  const storage = await serve((req, res) => {
    const at = decodeURIComponent(req.url!.replace("/storage/v1/object/", ""));
    if (storageDown || req.headers.apikey !== "service-key") return ((res.statusCode = 503), res.end());
    const body: Buffer[] = [];
    req.on("data", (d) => body.push(d)).on("end", () => {
      if (req.method === "POST") uploads.set(at, Buffer.concat(body));
      res.statusCode = uploads.has(at) ? 200 : 404;
      res.end(uploads.get(at));
    });
  });
  const ping = await serve((req, res) => (pings.push(req.url!), res.end()));
  // Inside Docker the backup reaches Activepieces' database as activepieces-db. Here that name means the test server.
  const real = spawnSync("sh", ["-c", "command -v pg_dump"]).stdout.toString().trim();
  const ap = pgEnv(automations);
  writeFileSync(path.join(dir, "pg_dump"), `#!/bin/sh\nif [ "$PGHOST" = activepieces-db ]; then export PGHOST=${ap.PGHOST} PGPORT=${ap.PGPORT} PGUSER=${ap.PGUSER} PGPASSWORD=${ap.PGPASSWORD} PGDATABASE=${ap.PGDATABASE}; fi\nexec ${real} "$@"\n`);
  chmodSync(path.join(dir, "pg_dump"), 0o755);
  env = {
    PATH: `${dir}:${process.env.PATH}`,
    BACKUP_DATABASE_URL: source,
    BACKUP_PUBLIC_KEY: keys.publicKey,
    BACKUP_PING_URL: ping,
    R2_ENDPOINT: r2,
    R2_ACCESS_KEY_ID: "id",
    R2_SECRET_ACCESS_KEY: "secret",
    SUPABASE_URL: storage,
    SUPABASE_SECRET_KEY: "service-key",
    ACTIVEPIECES_URL: "http://activepieces:80",
    AP_POSTGRES_PASSWORD: "fake",
    BACKUP_PRIVATE_KEY: keys.privateKey,
    RESTORE_DIR: path.join(dir, "restore"),
    CONFIRM: "yes",
  };
  ready = true;
});

after(async () => {
  for (const s of servers) s.close();
  servers = [];
  rmSync(dir, { recursive: true, force: true });
  for (const name of made) await sql(BASE, `drop database if exists ${name}`);
});

test("a backup holds the database, its access rules, the uploaded files and Activepieces, and the check finds all of it", async (t) => {
  if (!ready) return t.skip("no test database");
  const made = await run("backup.ts");
  assert.equal(made.code, 0, made.log);
  assert.deepEqual(pings.splice(0), ["/"]);
  const name = newest();
  const m = manifestOf(name);
  assert.deepEqual([m.files, m.problems, m.alerts], [[fileId(file)], [], true]);
  assert.equal(decryptBackup(bucket.get(fileObjectKey(fileId(file)))!, keys.privateKey).toString(), "%PDF menu");
  assert.ok(bucket.has(activepiecesKey(name)));
  const check = await run("restore.ts", ["check"]);
  assert.equal(check.code, 0, check.log);
  assert.match(check.log, /1 uploaded files, Activepieces/);

  bucket.delete(activepiecesKey(name));
  const without = await run("restore.ts", ["check"]);
  assert.equal(without.code, 1);
  assert.match(without.log, /its Activepieces dump isn't in the bucket/);
  // The second run on the same minute writes the same name again, and copies no file twice.
  uploads.delete(`${file.bucket}/${file.name}`);
  const again = await run("backup.ts");
  assert.equal(again.code, 0, again.log);
  uploads.set(`${file.bucket}/${file.name}`, Buffer.from("%PDF menu"));
});

test("a restore gives back the same access rules, rows and files, even into a project that opens everything by default", async (t) => {
  if (!ready) return t.skip("no test database");
  const target = await newProject("target");
  const r = await run("restore.ts", ["load"], { RESTORE_DATABASE_URL: target });
  assert.equal(r.code, 0, r.log);
  const open = await anonCanRun(source);
  assert.ok(open.length > 0 && open.length < 40, `${open.length} functions are open to visitors`);
  assert.deepEqual(await anonCanRun(target), open);
  assert.match(r.log, /access rules match/);
  assert.match(r.log, /uploaded files: 1 listed, 1 opened/);
  assert.match(r.log, /activepieces\.dump, 1 tables/);
  // Tables made later still get Supabase's usual rights.
  await sql(target, "create table public.later (id int)");
  assert.equal((await sql(target, "select has_table_privilege('authenticated', 'public.later', 'select') ok")).rows[0].ok, true);

  uploads.clear();
  const files = await run("restore.ts", ["files"], { RESTORE_DATABASE_URL: target });
  assert.equal(files.code, 0, files.log);
  assert.equal(uploads.get(`${file.bucket}/${file.name}`)?.toString(), "%PDF menu");
});

test("a backup from before the rules were saved gets them from our migrations", async (t) => {
  if (!ready) return t.skip("no test database");
  const from = pgEnv(source);
  const dump = encryptBackup(await mustRun("pg_dump", ["--format=custom", "--no-owner", "--no-privileges"], from), keys.publicKey);
  const name = backupName(new Date("2026-11-17T03:17:00Z"));
  bucket.set(dumpKey(name), dump);
  const old = { name, public_key: keys.publicKey, dump_bytes: dump.length, dump_sha256: sha256Hex(dump), rows: parseRowCounts(await psql(ROW_COUNTS_SQL, from)) };
  bucket.set(manifestKey(name), Buffer.from(JSON.stringify(old)));
  const target = await newProject("old");
  const r = await run("restore.ts", ["load", name], { RESTORE_DATABASE_URL: target });
  assert.equal(r.code, 0, r.log);
  assert.deepEqual(await anonCanRun(target), await anonCanRun(source));
  const rights = "select grantee, table_name, privilege_type from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated') order by 1, 2, 3";
  assert.deepEqual((await sql(target, rights)).rows, (await sql(source, rights)).rows);
  bucket.delete(dumpKey(name));
  bucket.delete(manifestKey(name));
});

test("when storage or Activepieces is down, the database is still backed up and the night counts as failed", async (t) => {
  if (!ready) return t.skip("no test database");
  await sql(source, "insert into storage.objects (bucket_id, name) values ('chat-files', 'x/y/new.pdf')");
  storageDown = true;
  pings.length = 0;
  const r = await run("backup.ts", [], { AP_POSTGRES_PASSWORD: "", BACKUP_PREFIX: "down/" });
  storageDown = false;
  await sql(source, "delete from storage.objects where name = 'x/y/new.pdf'");
  assert.equal(r.code, 1);
  assert.match(r.log, /2 uploaded files couldn't be copied: Storage GET failed \(503\); the Activepieces database isn't in it: AP_POSTGRES_PASSWORD is not set/);
  assert.deepEqual(pings.splice(0), ["/fail"]);
  assert.equal([...bucket.keys()].filter((k) => k.startsWith("down/") && /\.(dump\.mtb|manifest\.json)$/.test(k)).length, 2);
  const check = await run("restore.ts", ["check"], { BACKUP_PREFIX: "down/" });
  assert.equal(check.code, 1);
  assert.match(check.log, /couldn't be copied/);
});

test("with automations off and no uploads, a backup needs neither", async (t) => {
  if (!ready) return t.skip("no test database");
  await sql(source, "delete from storage.objects");
  const off = { SUPABASE_URL: "", SUPABASE_SECRET_KEY: "", ACTIVEPIECES_URL: "", AP_POSTGRES_PASSWORD: "", BACKUP_PREFIX: "off/" };
  const r = await run("backup.ts", [], off);
  assert.equal(r.code, 0, r.log);
  assert.equal((await run("restore.ts", ["check"], off)).code, 0);
});

test("counts are read from the same moment as the dump, while people keep working", async (t) => {
  if (!ready) return t.skip("no test database");
  const at = pgEnv(source);
  const count = "select count(*) from public.jobs";
  const before = await psql(count, at);
  const during = await withSnapshot(at, async (id, query) => {
    assert.match(id, /^[0-9A-F-]+$/);
    await sql(source, "insert into public.jobs (kind) values ('late')");
    return query(count);
  });
  assert.equal(during, before);
  assert.notEqual(await psql(count, at), before);
  await assert.rejects(withSnapshot(at, (_id, query) => query("select nope")), /psql failed: .*nope/);
});
