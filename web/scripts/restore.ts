// Restores a backup made by scripts/backup.ts. Run it on your own computer, where the private key is.
//
// Once, before the first backup:
//   npm run restore -- keygen
//     Prints a new key pair. Put BACKUP_PUBLIC_KEY in the server's environment. Keep BACKUP_PRIVATE_KEY in the
//     password manager and one offline copy. It is the only way to read the backups. Never put it on the server.
//
// Settings, from the environment (the same R2 settings as the backup; a read-only R2 token is enough):
//   R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET (morningtelos-backups)
//   BACKUP_PREFIX          the bucket folder (db/daily/). Production: morningtelos/db/daily/
//   BACKUP_PRIVATE_KEY     the private key from keygen
//   RESTORE_DATABASE_URL   postgres:// URL of the database to load into (load only)
//   RESTORE_DIR            where files are saved (./restore). Decrypted dumps hold customer data: delete them after.
//
// Commands:
//   npm run restore -- list                   backups in the bucket, newest first
//   npm run restore -- check [NAME|latest]    with no private key: the backup is there, under 26 hours old, matches its
//                                             manifest's size and checksum, isn't much smaller than the one before, its
//                                             key tables have rows, and the uploaded files and the Activepieces
//                                             database are there too. The server runs it every Sunday.
//   npm run restore -- fetch [NAME|latest]    download, check the checksum, decrypt to RESTORE_DIR/NAME.dump (and
//                                             NAME.activepieces.dump when automations are on)
//   npm run restore -- decrypt FILE.dump.mtb  decrypt a file you downloaded from the R2 dashboard
//   npm run restore -- load [NAME|latest]     fetch, then pg_restore into RESTORE_DATABASE_URL and compare row
//                                             counts and access rules with the backup's manifest. The key tables
//                                             (workspaces, members, jobs, auth.users) must have rows, and a few
//                                             uploaded files must open. Needs CONFIRM=yes.
//   npm run restore -- files                  put the uploaded files back: every file RESTORE_DATABASE_URL lists goes to
//                                             Supabase Storage at SUPABASE_URL, with SUPABASE_SECRET_KEY. Needs CONFIRM=yes.
// NAME looks like morningtelos-2026-11-17T0317Z. "latest" (the default) is the newest one.
//
// To restore production after a disaster:
//   1. Make a fresh Supabase database (new project, or a new empty self-hosted one). Don't load into a database
//      that has data: the load adds rows, it doesn't replace them.
//   2. CONFIRM=yes RESTORE_DATABASE_URL=postgres://postgres:...@new-host:5432/postgres npm run restore -- load
//      "already exists" errors are expected, since Supabase makes its own schemas first. The row counts of every
//      public table and of the sign-in tables must match, and so must who may use what, or the command fails.
//      A backup from before the rules were saved gets them from supabase/*.sql instead (run npm ci first).
//   3. CONFIRM=yes RESTORE_DATABASE_URL=... SUPABASE_URL=... SUPABASE_SECRET_KEY=... npm run restore -- files
//   4. With automations on, load the other dump into the empty activepieces-db:
//      pg_restore --no-owner --dbname=postgres://activepieces:...@host:5432/activepieces restore/NAME.activepieces.dump
//   5. Put SEALING_KEYS, SEALING_KEY_CURRENT and AP_ENCRYPTION_KEY in the new server's .env, from the password manager.
//      They are in no backup, and without them customers' saved app logins can't be read.
//   6. Point the app's Supabase keys at the new database and restart it.
//
// GitHub Actions runs check and load every Sunday (.github/workflows/restore-test.yml). By hand:
//   docker run -d --name mt-restore-test -e POSTGRES_PASSWORD=test -p 54329:5432 postgres:17
//   CONFIRM=yes RESTORE_DATABASE_URL=postgres://postgres:test@localhost:54329/postgres npm run restore -- load
//   docker rm -f mt-restore-test && rm -rf restore
// A plain Postgres lacks Supabase's roles and extensions, so many statements fail there, but our public tables
// and auth.users still load and their row counts are checked.
import fs from "node:fs";
import path from "node:path";
import { ACCESS_SQL, accessProblems, activepiecesKey, backupPrefix, backupProblems, compareRows, completeBackups, decryptBackup, DEFAULT_RIGHTS_SQL, dumpKey, emptyKeyTables, FILES_SQL, fileId, fileObjectKey, generateBackupKeys, LOCK_SQL, type Manifest, manifestKey, parseAccess, parseFiles, parseRowCounts, pgEnv, publicKeyOf, r2Creds, ROLES_SQL, ROW_COUNTS_SQL, RULES_SQL, s3Client, sha256Hex, storageClient } from "../src/lib/backup.ts";
import { log, mustRun, psql, run } from "./shell.ts";

const say = (msg: string) => log("restore", msg);
const dir = path.resolve(process.env.RESTORE_DIR || "restore");

function need(name: string): string {
  const v = (process.env[name] ?? "").trim();
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

function bucket() {
  const { creds, missing } = r2Creds(process.env);
  if (!creds) throw new Error(`${missing.join(", ")} not set`);
  return s3Client(creds);
}

const prefix = () => backupPrefix(process.env);

async function pick(r2: ReturnType<typeof s3Client>, want = "latest"): Promise<string> {
  if (want !== "latest") return want;
  const names = completeBackups(await r2.list(prefix()), prefix());
  if (!names.length) throw new Error(`no backups in ${prefix()}`);
  return names[0];
}

/** Checks a backup without decrypting it, so it runs on the server, which has no private key. */
async function check(want = "latest") {
  const r2 = bucket();
  const p = prefix();
  const keys = await r2.list(p);
  const names = completeBackups(keys, p);
  const name = want === "latest" ? (names[0] ?? null) : names.includes(want) ? want : null;
  if (want !== "latest" && !name) throw new Error(`${want} is not a complete backup in ${p}`);
  const readManifest = async (n: string) => {
    try {
      return JSON.parse((await r2.get(manifestKey(n, p))).toString()) as Partial<Manifest>;
    } catch {
      return null;
    }
  };
  const manifest = name ? await readManifest(name) : null;
  const file = name ? await r2.get(dumpKey(name, p)) : null;
  const before = name ? names[names.indexOf(name) + 1] : undefined;
  const previousBytes = before ? ((await readManifest(before))?.dump_bytes ?? null) : null;
  const problems = backupProblems({ name, now: new Date(), manifest, file, previousBytes, keys, prefix: p });
  if (problems.length) {
    for (const l of problems) console.error(`  ${l}`);
    throw new Error(`the check of ${name ?? p} found ${problems.length} problem${problems.length > 1 ? "s" : ""}`);
  }
  say(`ok: ${name}, ${file!.byteLength} bytes, checksum matches, ${Object.keys(manifest!.rows ?? {}).length} tables, ${manifest!.files!.length} uploaded files, ${manifest!.activepieces ? "Activepieces" : "no automations"}`);
}

/** Downloads a backup, checks it against its manifest, decrypts it. Returns the dump's path and the manifest. */
async function fetchBackup(want?: string): Promise<{ dumpPath: string; manifest: Manifest }> {
  const privateKey = need("BACKUP_PRIVATE_KEY");
  const r2 = bucket();
  const name = await pick(r2, want);
  say(`downloading ${name}`);
  const manifest = JSON.parse((await r2.get(manifestKey(name, prefix()))).toString()) as Manifest;
  if (manifest.public_key && manifest.public_key !== publicKeyOf(privateKey)) throw new Error("BACKUP_PRIVATE_KEY does not match the key this backup was made for");
  const file = await r2.get(dumpKey(name, prefix()));
  if (sha256Hex(file) !== manifest.dump_sha256) throw new Error("the checksum does not match the manifest: the file is damaged or incomplete");
  const dump = decryptBackup(file, privateKey);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const dumpPath = path.join(dir, `${name}.dump`);
  fs.writeFileSync(dumpPath, dump, { mode: 0o600 });
  fs.writeFileSync(path.join(dir, `${name}.manifest.json`), JSON.stringify(manifest, null, 2) + "\n");
  say(`ok: ${dumpPath}`);
  if (manifest.activepieces) {
    const other = await r2.get(activepiecesKey(name, prefix()));
    if (sha256Hex(other) !== manifest.activepieces.sha256) throw new Error("the checksum of the Activepieces dump does not match the manifest");
    const otherPath = path.join(dir, `${name}.activepieces.dump`);
    fs.writeFileSync(otherPath, decryptBackup(other, privateKey), { mode: 0o600 });
    const tables = (await mustRun("pg_restore", ["--list", otherPath])).toString().match(/ TABLE DATA /g)?.length ?? 0;
    if (!tables) throw new Error("the Activepieces dump has no tables");
    say(`ok: ${otherPath}, ${tables} tables`);
  }
  return { dumpPath, manifest };
}

/** Makes the roles the backup's rules name and this server lacks. They can't sign in. */
async function makeRoles(pg: Record<string, string>, roles: string[]) {
  const have = new Set((await psql(ROLES_SQL, pg)).split("\n"));
  for (const r of roles.filter((x) => /^[a-z_][a-z0-9_]*$/.test(x) && !have.has(x))) await psql(`create role "${r}" nologin`, pg);
}

/** The access rules our own migrations give, from a throwaway database on the same server. */
async function rulesFromMigrations(pg: Record<string, string>): Promise<{ statements: string; access: string[] }> {
  const scratch = { ...pg, PGDATABASE: `mt_rules_${Date.now()}` };
  await psql(`create database ${scratch.PGDATABASE} template template0`, pg);
  try {
    await mustRun("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", new URL("../tests/sql/supabase-shim.sql", import.meta.url).pathname], scratch);
    const url = new URL(need("RESTORE_DATABASE_URL"));
    url.pathname = `/${scratch.PGDATABASE}`;
    await mustRun(process.execPath, [new URL("migrate.mjs", import.meta.url).pathname], { MIGRATE_DATABASE_URL: url.toString() });
    return { statements: await psql(RULES_SQL, scratch), access: parseAccess(await psql(ACCESS_SQL, scratch)) };
  } finally {
    await psql(`drop database if exists ${scratch.PGDATABASE}`, pg);
  }
}

/** For a backup made before the rules were in the dump: lock everything, then give our migrations' rules. */
async function applyRules(pg: Record<string, string>): Promise<string[]> {
  say("this backup has no access rules, so they come from supabase/*.sql");
  const { statements, access } = await rulesFromMigrations(pg);
  await psql(LOCK_SQL, pg);
  const rules = path.join(dir, "rules.sql");
  fs.writeFileSync(rules, statements);
  // A rule for a table or function newer than the backup fails here. The next deploy makes those.
  await run("psql", ["-X", "-q", "-f", rules], pg);
  const restored = parseAccess(await psql(ACCESS_SQL, pg));
  const thing = (l: string) => l.slice(0, l.lastIndexOf(": "));
  const both = (lines: string[], other: string[]) => {
    const there = new Set(other.map(thing));
    return lines.filter((l) => !/^(rows|policy) /.test(l) && there.has(thing(l)));
  };
  return accessProblems(both(access, restored), both(restored, access));
}

/** Opens a few of the newest uploaded files, and checks that the backup lists every file the database does. */
async function checkFiles(pg: Record<string, string>, manifest: Manifest) {
  if (!manifest.files) return say("this backup has no uploaded files");
  const r2 = bucket();
  const listed = new Set(manifest.files);
  const files = parseFiles(await psql(FILES_SQL, pg));
  const lost = files.filter((f) => !listed.has(fileId(f))).length;
  if (lost) throw new Error(`${lost} uploaded files are in the database but not in the backup`);
  for (const f of files.slice(-5)) {
    const size = decryptBackup(await r2.get(fileObjectKey(fileId(f), prefix())), need("BACKUP_PRIVATE_KEY")).length;
    if (f.size !== null && size !== f.size) throw new Error(`an uploaded file came back as ${size} bytes instead of ${f.size}`);
  }
  say(`uploaded files: ${files.length} listed, ${Math.min(files.length, 5)} opened`);
}

/** Puts every uploaded file the restored database lists back into Supabase Storage. */
async function putFiles() {
  if (process.env.CONFIRM !== "yes") throw new Error("this writes into Supabase Storage at SUPABASE_URL; run again with CONFIRM=yes");
  const pg = pgEnv(need("RESTORE_DATABASE_URL"), "RESTORE_DATABASE_URL");
  const storage = storageClient(need("SUPABASE_URL"), need("SUPABASE_SECRET_KEY"));
  const privateKey = need("BACKUP_PRIVATE_KEY");
  const r2 = bucket();
  const files = parseFiles(await psql(FILES_SQL, pg));
  let failed = 0;
  for (const f of files) {
    try {
      await storage.put(f, decryptBackup(await r2.get(fileObjectKey(fileId(f), prefix())), privateKey));
    } catch (e) {
      failed++;
      console.error(`  ${f.bucket}/${f.name}: ${(e as Error).message}`);
    }
  }
  if (failed) throw new Error(`${failed} of ${files.length} files weren't put back. Run it again to retry.`);
  say(`put back ${files.length} files`);
}

async function load(want?: string) {
  if (process.env.CONFIRM !== "yes") throw new Error("this writes into RESTORE_DATABASE_URL; run again with CONFIRM=yes");
  const pg = pgEnv(need("RESTORE_DATABASE_URL"), "RESTORE_DATABASE_URL");
  const { dumpPath, manifest } = await fetchBackup(want);
  say(`loading ${manifest.name} into ${pg.PGDATABASE} on ${pg.PGHOST}`);
  await makeRoles(pg, manifest.roles ?? []);
  const defaults = manifest.access ? (await psql(DEFAULT_RIGHTS_SQL, pg)).split("\n").filter(Boolean).map((l) => l.split("|")) : [];
  if (defaults.length) await psql(defaults.map((d) => d[0]).join("\n"), pg);
  const r = await run("pg_restore", ["--no-owner", `--dbname=${pg.PGDATABASE}`, dumpPath], pg);
  const errors = r.stderr.split("\n").filter((l) => l.includes("error:"));
  fs.writeFileSync(path.join(dir, `${manifest.name}.load.log`), r.stderr);
  if (errors.length) {
    say(`${errors.length} statements failed (log: ${path.join(dir, `${manifest.name}.load.log`)}). The first ones:`);
    for (const l of [...new Set(errors)].slice(0, 15)) console.error(`  ${l.slice(0, 200)}`);
  }
  if (defaults.length) await psql(defaults.map((d) => d[1]).join("\n"), pg);
  const wrong = manifest.access ? accessProblems(manifest.access, parseAccess(await psql(ACCESS_SQL, pg))) : await applyRules(pg);
  if (wrong.length) {
    for (const l of wrong.slice(0, 30)) console.error(`  ${l}`);
    throw new Error(`the access rules differ in ${wrong.length} places, so this database isn't safe to use yet`);
  }
  say("access rules match");
  const restored = parseRowCounts(await psql(ROW_COUNTS_SQL, pg));
  const { bad, other } = compareRows(manifest.rows, restored);
  for (const l of other) say(`Supabase table differs (fine): ${l}`);
  if (bad.length) {
    for (const l of bad) console.error(`  ${l}`);
    throw new Error(`row counts differ for ${bad.length} of our tables`);
  }
  const empty = emptyKeyTables(restored);
  if (empty.length) throw new Error(`no rows restored in ${empty.join(", ")}`);
  await checkFiles(pg, manifest);
  say(`restored ${manifest.name}: row counts match for ${Object.keys(manifest.rows).length - other.length} tables`);
}

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  switch (cmd) {
    case "keygen": {
      const k = generateBackupKeys();
      console.log(`BACKUP_PUBLIC_KEY=${k.publicKey}\nBACKUP_PRIVATE_KEY=${k.privateKey}`);
      console.error("Put BACKUP_PUBLIC_KEY on the server. Keep BACKUP_PRIVATE_KEY in the password manager, never on the server.");
      return;
    }
    case "list": {
      const names = completeBackups(await bucket().list(prefix()), prefix());
      for (const n of names) console.log(n);
      if (!names.length) say("no backups yet");
      return;
    }
    case "check":
      await check(arg);
      return;
    case "fetch":
      await fetchBackup(arg);
      return;
    case "decrypt": {
      if (!arg) throw new Error("name the file: npm run restore -- decrypt FILE.dump.mtb");
      const out = arg.replace(/\.mtb$/, "") === arg ? `${arg}.dump` : arg.replace(/\.mtb$/, "");
      fs.writeFileSync(out, decryptBackup(fs.readFileSync(arg), need("BACKUP_PRIVATE_KEY")), { mode: 0o600 });
      say(`ok: ${out}`);
      return;
    }
    case "load":
      await load(arg);
      return;
    case "files":
      await putFiles();
      return;
    default:
      console.error(fs.readFileSync(new URL(import.meta.url), "utf8").split("\nimport ")[0].replace(/^\/\/ ?/gm, ""));
      process.exit(2);
  }
}

main().catch((e: Error) => {
  console.error(`restore: FAILED: ${e.message}`);
  process.exit(1);
});
