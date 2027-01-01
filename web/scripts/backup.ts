// Nightly backup of the Morning Telos Supabase database to the morningtelos-backups R2 bucket.
// Restore with scripts/restore.ts (its header says how). Copied from Capybaroar's ops/backup.sh, in Node.
//
//   cd web && npm run backup
//
// 1. pg_dump of the whole database (every schema: public, auth, storage) with its access rules, custom format, compressed.
// 2. Row counts of every table in public and auth, and who may use what, for a restore test to compare against. Both
//    are read from the same snapshot as the dump, so they match it even while people keep working.
// 3. Encrypted to BACKUP_PUBLIC_KEY (X25519 + AES-256-GCM). The server has no key that can read a backup.
// 4. Uploads <BACKUP_PREFIX><name>.dump.mtb, then what lives outside that database, encrypted the same way: the files
//    people uploaded (<BACKUP_PREFIX>files/, each one once) and, with automations on, the Activepieces database
//    (<name>.activepieces.mtb). Last <name>.manifest.json (size, checksum, row counts, what it holds).
//    A file or an Activepieces dump that fails never stops the database backup, but the night counts as failed.
// 5. Deletes backups older than 30 days, but always keeps the newest 7 (src/lib/backup.ts, backupsToDelete), and files
//    that no kept backup lists. Only our own backup files in BACKUP_PREFIX are ever deleted, so the bucket can be
//    shared with another product.
// 6. Calls BACKUP_PING_URL when all of that worked, or BACKUP_PING_URL/fail when it didn't, so a heartbeat
//    monitor (Healthchecks.io, Better Stack) emails us about a failed or missed night.
//
// Settings, from the environment:
//   BACKUP_DATABASE_URL   required. postgres:// URL of the Supabase database, as a superuser (postgres).
//   BACKUP_PUBLIC_KEY     required. From "npm run restore -- keygen". The private key stays off the server.
//   R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY   required. R2 token for the bucket only.
//   R2_BUCKET             optional (morningtelos-backups).
//   BACKUP_PREFIX         optional. The bucket folder (db/daily/). Production shares a bucket: morningtelos/db/daily/.
//   BACKUP_PING_URL       the heartbeat URL. Backups run without it, but the weekly check fails until it's set.
//   SUPABASE_URL, SUPABASE_SECRET_KEY   to read uploaded files. The app's own values.
//   ACTIVEPIECES_URL, AP_POSTGRES_PASSWORD   set when automations are on. Then that database is backed up too.
//
// Two keys are in no backup, because they open what's inside: SEALING_KEYS (customers' saved app logins) and
// AP_ENCRYPTION_KEY (the same in Activepieces). Keep both in the password manager next to BACKUP_PRIVATE_KEY.
// Needs pg_dump and psql at least as new as the server's Postgres (postgresql-client-17 for Postgres 17).
// Exits 1 with a line starting "backup: FAILED" when anything goes wrong.
import { ACCESS_SQL, activepiecesKey, backupName, backupPrefix, backupsToDelete, completeBackups, dumpKey, encryptBackup, FILES_SQL, fileId, fileObjectKey, filesToDelete, KEEP_DAYS, type Manifest, manifestKey, MIN_KEEP, parseAccess, parseFiles, parseRowCounts, pgEnv, r2Creds, ROLES_SQL, ROW_COUNTS_SQL, s3Client, sha256Hex, storageClient, storedFileIds, type StoredObject } from "../src/lib/backup.ts";
import { log, mustRun, withSnapshot } from "./shell.ts";

const say = (msg: string) => log("backup", msg);

const setting = (name: string) => (process.env[name] ?? "").trim();

function need(name: string): string {
  const v = setting(name);
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

async function dumpOf(pg: Record<string, string>, args: string[] = []) {
  const dump = await mustRun("pg_dump", ["--format=custom", "--compress=6", "--no-owner", ...args], pg);
  if (dump.subarray(0, 5).toString() !== "PGDMP" || dump.length < 1024) throw new Error(`the dump is only ${dump.length} bytes`);
  return dump;
}

type R2 = ReturnType<typeof s3Client>;

/** Copies the uploaded files the bucket doesn't have yet. Returns the ids it has now, and adds to `problems`. */
async function copyFiles(r2: R2, prefix: string, publicKey: string, files: StoredObject[], problems: string[]): Promise<string[]> {
  const have = new Set(storedFileIds(await r2.list(prefix), prefix));
  const todo = files.filter((f) => !have.has(fileId(f)));
  const [url, key] = [setting("SUPABASE_URL"), setting("SUPABASE_SECRET_KEY")];
  if (todo.length && (!url || !key)) {
    problems.push(`${todo.length} uploaded files aren't in it: SUPABASE_URL and SUPABASE_SECRET_KEY aren't both set for the backup`);
  } else if (todo.length) {
    say(`copying ${todo.length} new uploaded files`);
    const storage = storageClient(url, key);
    let failed = 0;
    let why = "";
    let next = 0;
    const copyNext = async () => {
      while (next < todo.length) {
        const f = todo[next++];
        try {
          await r2.put(fileObjectKey(fileId(f), prefix), encryptBackup(await storage.get(f), publicKey));
          have.add(fileId(f));
        } catch (e) {
          failed++;
          why = (e as Error).message;
        }
      }
    };
    await Promise.all([copyNext(), copyNext(), copyNext(), copyNext()]);
    if (failed) problems.push(`${failed} uploaded files couldn't be copied: ${why}`);
  }
  return files.map(fileId).filter((id) => have.has(id));
}

/** Dumps the Activepieces database (deploy/web-compose.yml, activepieces-db), or returns null when automations are off. */
async function copyActivepieces(r2: R2, key: string, publicKey: string, problems: string[]): Promise<Manifest["activepieces"]> {
  if (!setting("ACTIVEPIECES_URL")) return null;
  try {
    const pg = { PGHOST: "activepieces-db", PGPORT: "5432", PGUSER: "activepieces", PGDATABASE: "activepieces", PGPASSWORD: need("AP_POSTGRES_PASSWORD") };
    const file = encryptBackup(await dumpOf(pg), publicKey);
    await r2.put(key, file);
    return { bytes: file.length, sha256: sha256Hex(file) };
  } catch (e) {
    problems.push(`the Activepieces database isn't in it: ${(e as Error).message}`);
    return null;
  }
}

/** Removes uploaded files that no kept backup lists. A manifest that can't be read stops it, so nothing is lost. */
async function pruneFiles(r2: R2, prefix: string) {
  const keys = await r2.list(prefix);
  const kept: Partial<Manifest>[] = [];
  for (const name of completeBackups(keys, prefix)) kept.push(JSON.parse((await r2.get(manifestKey(name, prefix))).toString()));
  const old = filesToDelete(keys, kept, prefix);
  if (old.length) say(`deleting ${old.length} uploaded files no backup lists any more`);
  for (const key of old) await r2.delete(key);
}

async function ping(suffix = "") {
  const url = (process.env.BACKUP_PING_URL ?? "").trim();
  if (!url) return;
  try {
    await fetch(url.replace(/\/+$/, "") + suffix, { signal: AbortSignal.timeout(10_000) });
  } catch {
    say("could not reach BACKUP_PING_URL");
  }
}

async function main() {
  const pg = pgEnv(need("BACKUP_DATABASE_URL"), "BACKUP_DATABASE_URL");
  const publicKey = need("BACKUP_PUBLIC_KEY");
  const { creds, missing } = r2Creds(process.env);
  if (!creds) throw new Error(`${missing.join(", ")} not set`);
  const r2 = s3Client(creds);
  const prefix = backupPrefix(process.env);

  const now = new Date();
  const name = backupName(now);
  say(`dumping ${pg.PGDATABASE} on ${pg.PGHOST}`);
  const { dump, rows, access, roles, files } = await withSnapshot(pg, async (id, query) => ({
    dump: await dumpOf(pg, [`--snapshot=${id}`]),
    rows: parseRowCounts(await query(ROW_COUNTS_SQL)),
    files: parseFiles(await query(FILES_SQL)),
    roles: (await query(ROLES_SQL)).split("\n").filter(Boolean),
    access: parseAccess(await query(ACCESS_SQL)),
  }));
  const version = (await mustRun("pg_dump", ["--version"])).toString().trim();
  if (!Object.keys(rows).length) throw new Error("no tables found in public or auth");

  const file = encryptBackup(dump, publicKey);
  say(`uploading ${name} (${file.length} bytes) to ${creds.bucket}/${prefix}`);
  await r2.put(dumpKey(name, prefix), file);
  const problems: string[] = [];
  const manifest: Manifest = {
    name,
    created_at: now.toISOString(),
    dump_bytes: file.length,
    dump_sha256: sha256Hex(file),
    pg_dump: version,
    encryption: "MTB2: X25519 + AES-256-GCM",
    public_key: publicKey,
    rows,
    access,
    roles,
    files: await copyFiles(r2, prefix, publicKey, files, problems),
    activepieces: await copyActivepieces(r2, activepiecesKey(name, prefix), publicKey, problems),
    problems,
    alerts: Boolean(setting("BACKUP_PING_URL")),
  };
  await r2.put(manifestKey(name, prefix), Buffer.from(JSON.stringify(manifest, null, 2) + "\n"), "application/json");
  const got = await r2.size(dumpKey(name, prefix));
  if (got !== file.length) throw new Error(`the uploaded size ${got ?? "none"} is not ${file.length}`);

  const old = backupsToDelete(await r2.list(prefix), now, KEEP_DAYS, MIN_KEEP, prefix);
  for (const key of old) {
    say(`deleting ${key}`);
    await r2.delete(key);
  }

  await pruneFiles(r2, prefix);

  if (problems.length) throw new Error(`${name} has the database, but ${problems.join("; ")}`);
  if (!manifest.alerts) say("BACKUP_PING_URL is not set, so nobody hears about a failed night. Set it on the server.");
  await ping();
  say(`done: ${name}, ${file.length} bytes, ${Object.keys(rows).length} tables, ${manifest.files!.length} uploaded files${manifest.activepieces ? ", Activepieces" : ""}`);
}

main().catch(async (e: Error) => {
  console.error(`backup: FAILED: ${e.message}`);
  await ping("/fail");
  process.exit(1);
});
