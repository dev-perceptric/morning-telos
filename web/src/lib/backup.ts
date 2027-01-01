// Nightly database backups: the parts scripts/backup.ts and scripts/restore.ts share, kept pure so tests can run
// them with no database and no bucket. The approach is Capybaroar's ops/backup.sh: the dump is encrypted to a public
// key, so the server that makes backups holds no key that can read them, and old backups are pruned after a good run.
import crypto from "node:crypto";

export const BACKUP_BUCKET = "morningtelos-backups";
/** The bucket folder backups go in when BACKUP_PREFIX isn't set. A shared bucket sets its own (morningtelos/db/daily/). */
export const BACKUP_PREFIX = "db/daily/";
/** Backups older than this many days are deleted after each good run. */
export const KEEP_DAYS = 30;
/** The newest backups that are never deleted, however old, so a stopped clock or a long outage can't empty the bucket. */
export const MIN_KEEP = 7;

const DAY_MS = 86_400_000;
const NAME_RE = /^morningtelos-(\d{4})-(\d{2})-(\d{2})T(\d{2})(\d{2})Z$/;
const SUFFIX_RE = /\.(dump\.mtb|manifest\.json|activepieces\.mtb)$/;

// ---- Names ----

/** The backup's name for a time, in UTC: morningtelos-2026-11-17T0317Z. Names sort by time. */
export function backupName(at: Date): string {
  const iso = at.toISOString();
  return `morningtelos-${iso.slice(0, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}Z`;
}

export const dumpKey = (name: string, prefix = BACKUP_PREFIX) => `${prefix}${name}.dump.mtb`;
export const manifestKey = (name: string, prefix = BACKUP_PREFIX) => `${prefix}${name}.manifest.json`;
/** The Activepieces database (Archon's automations), dumped the same night. */
export const activepiecesKey = (name: string, prefix = BACKUP_PREFIX) => `${prefix}${name}.activepieces.mtb`;

const PREFIX_RE = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*\/$/;

/**
 * The bucket folder from BACKUP_PREFIX, ending in "/", or db/daily/ when it isn't set. The bucket can be shared with
 * another product, so a folder that could reach outside its own (the bucket root, "..", "//") is refused.
 */
export function backupPrefix(env: Record<string, string | undefined>): string {
  const raw = (env.BACKUP_PREFIX ?? "").trim();
  if (!raw) return BACKUP_PREFIX;
  const p = raw.endsWith("/") ? raw : `${raw}/`;
  if (!PREFIX_RE.test(p) || p.split("/").some((part) => part === "." || part === "..")) {
    throw new Error("BACKUP_PREFIX should be a folder like morningtelos/db/daily/ (letters, digits, . _ - and /)");
  }
  return p;
}

/** The backup a key belongs to when it sits directly in the prefix folder, or null for any other key. */
function nameUnder(key: string, prefix: string): string | null {
  if (!key.startsWith(prefix) || key.slice(prefix.length).includes("/")) return null;
  const name = backupNameOf(key);
  return name && [dumpKey, manifestKey, activepiecesKey].some((keyOf) => key === keyOf(name, prefix)) ? name : null;
}

/** The backup name a bucket key belongs to, or null for any other file. */
export function backupNameOf(key: string): string | null {
  const base = key.slice(key.lastIndexOf("/") + 1);
  if (!SUFFIX_RE.test(base)) return null;
  const name = base.replace(SUFFIX_RE, "");
  return backupTime(name) ? name : null;
}

/** When a backup was made, from its name. Null for names that aren't ours or aren't real dates. */
export function backupTime(name: string): Date | null {
  const m = NAME_RE.exec(name);
  if (!m) return null;
  const at = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  return backupName(at) === name ? at : null;
}

/** Backup names found in a bucket listing, newest first. Only names with both files count as complete. */
export function completeBackups(keys: string[], prefix = BACKUP_PREFIX): string[] {
  const files = new Map<string, Set<string>>();
  for (const k of keys) {
    const name = nameUnder(k, prefix);
    if (!name) continue;
    if (!files.has(name)) files.set(name, new Set());
    files.get(name)!.add(k);
  }
  return [...files]
    .filter(([name, set]) => set.has(dumpKey(name, prefix)) && set.has(manifestKey(name, prefix)))
    .map(([name]) => name)
    .sort()
    .reverse();
}

/**
 * The keys to delete so the bucket keeps 30 days: every file of a backup made more than keepDays before now,
 * except the newest minKeep backups. Only our own backup files directly in the prefix folder are ever picked:
 * anything else in the bucket (another product's files, other folders, other names) is never touched.
 */
export function backupsToDelete(keys: string[], now: Date, keepDays = KEEP_DAYS, minKeep = MIN_KEEP, prefix = BACKUP_PREFIX): string[] {
  const byName = new Map<string, string[]>();
  for (const k of keys) {
    const name = nameUnder(k, prefix);
    if (!name) continue;
    byName.set(name, [...(byName.get(name) ?? []), k]);
  }
  const cutoff = now.getTime() - keepDays * DAY_MS;
  return [...byName.keys()]
    .sort()
    .reverse()
    .slice(minKeep)
    .filter((name) => backupTime(name)!.getTime() < cutoff)
    .flatMap((name) => byName.get(name)!)
    .sort();
}

// ---- Uploaded files ----
// Files people upload (chat attachments) live in Supabase Storage, outside the database. Each one is stored once, in
// <prefix>files/, under a name made from its bucket and path, and every night's manifest lists the ones it has. The
// app never changes a stored file, so one copy serves every night.

/** A file in Supabase Storage, as FILES_SQL lists it. */
export type StoredObject = { bucket: string; name: string; type: string | null; size: number | null };

export const fileId = (f: { bucket: string; name: string }) => sha256Hex(`${f.bucket}/${f.name}`).slice(0, 32);
export const fileObjectKey = (id: string, prefix = BACKUP_PREFIX) => `${prefix}files/${id}.mtb`;

/** The ids of the files already in the bucket. */
export function storedFileIds(keys: string[], prefix = BACKUP_PREFIX): string[] {
  const start = `${prefix}files/`;
  return keys.filter((k) => k.startsWith(start) && /^[0-9a-f]{32}\.mtb$/.test(k.slice(start.length))).map((k) => k.slice(start.length, -".mtb".length));
}

/** The stored files no kept backup lists any more, so a deleted file leaves the backups when its last night does. */
export function filesToDelete(keys: string[], kept: Pick<Partial<Manifest>, "files">[], prefix = BACKUP_PREFIX): string[] {
  const listed = new Set(kept.flatMap((m) => m.files ?? []));
  return storedFileIds(keys, prefix).filter((id) => !listed.has(id)).map((id) => fileObjectKey(id, prefix));
}

/** One line of JSON per file in Supabase Storage. */
export const FILES_SQL = `select json_build_object('bucket', bucket_id, 'name', name, 'type', metadata ->> 'mimetype', 'size', (metadata ->> 'size')::bigint)::text
from storage.objects where bucket_id is not null and name is not null order by bucket_id, name`;

export const parseFiles = (text: string) => text.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as StoredObject);

/** Reads and writes files in Supabase Storage with the service key. */
export function storageClient(url: string, key: string, fetchImpl: FetchLike = (u, init) => fetch(u, init as RequestInit)) {
  const send = async (method: string, f: { bucket: string; name: string }, headers: Record<string, string> = {}, body?: Uint8Array) => {
    const at = new URL(`${url.replace(/\/+$/, "")}/storage/v1/object/${[f.bucket, ...f.name.split("/")].map(encodeRfc3986).join("/")}`);
    const r = await fetchImpl(at, { method, headers: { apikey: key, authorization: `Bearer ${key}`, ...headers }, body, signal: AbortSignal.timeout(60_000) });
    if (!r.ok) throw new Error(`Storage ${method} failed (${r.status})`);
    return r;
  };
  return {
    get: async (f: { bucket: string; name: string }) => Buffer.from(await (await send("GET", f)).arrayBuffer()),
    put: async (f: StoredObject, body: Uint8Array) => {
      await send("POST", f, { "content-type": f.type ?? "application/octet-stream", "x-upsert": "true" }, body);
    },
  };
}

// ---- Settings ----

/**
 * libpq settings (PGHOST, PGUSER, ...) for a postgres:// URL, so pg_dump and pg_restore get the password in their
 * environment and never on a command line where `ps` would show it. Errors never repeat the URL.
 */
export function pgEnv(databaseUrl: string, label = "The database URL"): Record<string, string> {
  let u: URL;
  try {
    u = new URL(databaseUrl.trim());
  } catch {
    throw new Error(`${label} is not a valid URL. It should look like postgres://user:password@host:5432/postgres`);
  }
  if (u.protocol !== "postgres:" && u.protocol !== "postgresql:") throw new Error(`${label} should start with postgres://`);
  if (!u.hostname) throw new Error(`${label} has no host`);
  const env: Record<string, string> = {
    PGHOST: decodeURIComponent(u.hostname).replace(/^\[(.*)\]$/, "$1"),
    PGPORT: u.port || "5432",
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)) || "postgres",
  };
  const sslmode = u.searchParams.get("sslmode");
  if (sslmode) env.PGSSLMODE = sslmode;
  for (const k of Object.keys(env)) if (!env[k]) delete env[k];
  return env;
}

export type S3Creds = { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string; region?: string };

/** The R2 settings from the environment, or the names of the ones that are missing. */
export function r2Creds(env: Record<string, string | undefined>): { creds: S3Creds | null; missing: string[] } {
  const get = (k: string) => (env[k] ?? "").trim();
  const missing = ["R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"].filter((k) => !get(k));
  if (missing.length) return { creds: null, missing };
  return {
    creds: { endpoint: get("R2_ENDPOINT"), bucket: get("R2_BUCKET") || BACKUP_BUCKET, accessKeyId: get("R2_ACCESS_KEY_ID"), secretAccessKey: get("R2_SECRET_ACCESS_KEY") },
    missing: [],
  };
}

// ---- R2 (S3 API, Signature V4), as in app/lib/backup.js ----

export const sha256Hex = (data: string | Uint8Array) => crypto.createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) => crypto.createHmac("sha256", key).update(data).digest();

/** URI encoding the way Signature V4 wants it: everything but A-Z a-z 0-9 - _ . ~ */
export const encodeRfc3986 = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** Signs one S3 request. Returns the headers to send, Authorization included (Host is left to fetch). */
export function signS3(
  req: { method: string; url: URL; payloadHash: string; now: Date; headers?: Record<string, string> },
  creds: Pick<S3Creds, "accessKeyId" | "secretAccessKey" | "region">,
): Record<string, string> {
  const amzDate = req.now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const day = amzDate.slice(0, 8);
  const region = creds.region ?? "auto";
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers ?? {})) headers[k.toLowerCase()] = v;
  headers.host = req.url.host;
  headers["x-amz-content-sha256"] = req.payloadHash;
  headers["x-amz-date"] = amzDate;
  const names = Object.keys(headers).sort();
  const canonHeaders = names.map((n) => `${n}:${headers[n].trim().replace(/\s+/g, " ")}\n`).join("");
  const signed = names.join(";");
  const query = [...req.url.searchParams]
    .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)])
    .sort(([a, av], [b, bv]) => (a < b ? -1 : a > b ? 1 : av < bv ? -1 : av > bv ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const canon = [req.method, req.url.pathname, query, canonHeaders, signed, req.payloadHash].join("\n");
  const scope = `${day}/${region}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canon)].join("\n");
  const kSig = hmac(hmac(hmac(hmac(`AWS4${creds.secretAccessKey}`, day), region), "s3"), "aws4_request");
  const sig = crypto.createHmac("sha256", kSig).update(toSign).digest("hex");
  delete headers.host;
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${sig}`;
  return headers;
}

const unescapeXml = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** Keys and the next page token from a ListObjectsV2 answer. */
export function parseListObjects(xml: string): { keys: string[]; next: string | null } {
  const keys = [...xml.matchAll(/<Key>([^<]*)<\/Key>/g)].map((m) => unescapeXml(m[1]));
  const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
  const token = /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml);
  return { keys, next: truncated && token ? unescapeXml(token[1]) : null };
}

type FetchLike = (url: URL, init: { method: string; headers: Record<string, string>; body?: Uint8Array; signal?: AbortSignal }) => Promise<Response>;

/** A tiny S3 client for one bucket: enough to put, read, list and delete backups. fetch is passed in for tests. */
export function s3Client(creds: S3Creds, fetchImpl: FetchLike = (url, init) => fetch(url, init as RequestInit), clock = () => new Date()) {
  const urlFor = (key: string, query: Record<string, string> = {}) => {
    const path = key ? `/${encodeRfc3986(creds.bucket)}/${key.split("/").map(encodeRfc3986).join("/")}` : `/${encodeRfc3986(creds.bucket)}`;
    const url = new URL(creds.endpoint.replace(/\/+$/, "") + path);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    return url;
  };
  const send = async (method: string, key: string, opts: { query?: Record<string, string>; body?: Uint8Array; headers?: Record<string, string> } = {}) => {
    const url = urlFor(key, opts.query);
    const payloadHash = sha256Hex(opts.body ?? "");
    const headers = signS3({ method, url, payloadHash, now: clock(), headers: opts.headers }, creds);
    let r: Response;
    try {
      r = await fetchImpl(url, { method, headers, body: opts.body, signal: AbortSignal.timeout(300_000) });
    } catch (e) {
      const cause = (e as Error & { cause?: Error }).cause?.message ?? (e as Error).message;
      throw new Error(`R2 ${method} ${key || creds.bucket} could not connect: ${cause}`);
    }
    if (!r.ok && !(method === "HEAD" && r.status === 404)) {
      const text = method === "HEAD" ? "" : (await r.text()).slice(0, 200);
      throw new Error(`R2 ${method} ${key || creds.bucket} failed (${r.status}) ${text}`.trim());
    }
    return r;
  };
  return {
    async put(key: string, body: Uint8Array, contentType = "application/octet-stream") {
      await send("PUT", key, { body, headers: { "content-type": contentType } });
    },
    /** The stored size in bytes, or null when the key isn't there. */
    async size(key: string): Promise<number | null> {
      const r = await send("HEAD", key);
      return r.status === 404 ? null : Number(r.headers.get("content-length"));
    },
    async get(key: string): Promise<Buffer> {
      const r = await send("GET", key);
      return Buffer.from(await r.arrayBuffer());
    },
    async list(prefix: string): Promise<string[]> {
      const keys: string[] = [];
      let next: string | null = null;
      do {
        const query: Record<string, string> = { "list-type": "2", prefix };
        if (next) query["continuation-token"] = next;
        const page = parseListObjects(await (await send("GET", "", { query })).text());
        keys.push(...page.keys);
        next = page.next;
      } while (next);
      return keys;
    },
    async delete(key: string) {
      await send("DELETE", key);
    },
  };
}

// ---- Encryption ----
// X25519 to the backup public key, then AES-256-GCM, with only Node's own crypto. A file is
// "MTB2" | the one-time public key (32 bytes) | IV (12) | ciphertext | GCM tag (16).
// The old app's MTB1 files use one shared secret instead; app/tools/decrypt-backup.js still reads those.

const MAGIC = Buffer.from("MTB2");
const INFO = Buffer.from("morningtelos-backup-v2");
const SPKI_PREFIX = Buffer.from("302a300506032b656e032100", "hex");
const PKCS8_PREFIX = Buffer.from("302e020100300506032b656e04220420", "hex");
const HEADER = MAGIC.length + 32 + 12;

const rawPublic = (k: crypto.KeyObject) => (k.export({ type: "spki", format: "der" }) as Buffer).subarray(-32);
const rawPrivate = (k: crypto.KeyObject) => (k.export({ type: "pkcs8", format: "der" }) as Buffer).subarray(-32);

function decodeKey(value: string, name: string): Buffer {
  const raw = Buffer.from(value.trim(), "base64url");
  if (raw.length !== 32) throw new Error(`${name} should be the 43-character key from "npm run restore -- keygen"`);
  return raw;
}
const publicKeyFrom = (raw: Buffer) => crypto.createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: "der", type: "spki" });
const privateKeyFrom = (raw: Buffer) => crypto.createPrivateKey({ key: Buffer.concat([PKCS8_PREFIX, raw]), format: "der", type: "pkcs8" });

function fileKey(shared: Buffer, ephemeral: Buffer, recipient: Buffer): Buffer {
  return Buffer.from(crypto.hkdfSync("sha256", shared, Buffer.concat([ephemeral, recipient]), INFO, 32));
}

/** A new key pair. The public key goes on the server as BACKUP_PUBLIC_KEY; the private key never does. */
export function generateBackupKeys(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("x25519");
  return { publicKey: rawPublic(publicKey).toString("base64url"), privateKey: rawPrivate(privateKey).toString("base64url") };
}

/** The public key that belongs to a private key, to check you hold the right one. */
export function publicKeyOf(privateKey: string): string {
  return rawPublic(crypto.createPublicKey(privateKeyFrom(decodeKey(privateKey, "BACKUP_PRIVATE_KEY")))).toString("base64url");
}

export function encryptBackup(plain: Uint8Array, publicKey: string): Buffer {
  const recipient = decodeKey(publicKey, "BACKUP_PUBLIC_KEY");
  const eph = crypto.generateKeyPairSync("x25519");
  const ephRaw = rawPublic(eph.publicKey);
  const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: publicKeyFrom(recipient) });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", fileKey(shared, ephRaw, recipient), iv);
  cipher.setAAD(Buffer.concat([MAGIC, ephRaw]));
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, ephRaw, iv, data, cipher.getAuthTag()]);
}

export function decryptBackup(file: Uint8Array, privateKey: string): Buffer {
  const buf = Buffer.from(file.buffer, file.byteOffset, file.byteLength);
  if (buf.length < HEADER + 16 || !buf.subarray(0, 4).equals(MAGIC)) throw new Error("This is not a Morning Telos backup (MTB2)");
  const key = privateKeyFrom(decodeKey(privateKey, "BACKUP_PRIVATE_KEY"));
  const recipient = rawPublic(crypto.createPublicKey(key));
  const ephRaw = buf.subarray(4, 36);
  const shared = crypto.diffieHellman({ privateKey: key, publicKey: publicKeyFrom(Buffer.from(ephRaw)) });
  const decipher = crypto.createDecipheriv("aes-256-gcm", fileKey(shared, ephRaw, recipient), buf.subarray(36, HEADER));
  decipher.setAAD(buf.subarray(0, 36));
  decipher.setAuthTag(buf.subarray(-16));
  try {
    return Buffer.concat([decipher.update(buf.subarray(HEADER, -16)), decipher.final()]);
  } catch {
    throw new Error("Could not decrypt: the private key is wrong or the file is damaged");
  }
}

// ---- Manifest and row counts ----

export type Manifest = {
  name: string;
  created_at: string;
  dump_bytes: number;
  dump_sha256: string;
  pg_dump: string;
  encryption: string;
  public_key: string;
  rows: Record<string, number>;
  /** Who may use what (ACCESS_SQL). A backup without it was made before the access rules were saved in the dump. */
  access?: string[];
  /** The database's roles, so a restore can make the ones the rules name. */
  roles?: string[];
  /** The uploaded files this backup holds (fileId). A backup without it has none of them. */
  files?: string[];
  /** The Activepieces dump made the same night, or null when automations are off. */
  activepieces?: { bytes: number; sha256: string } | null;
  /** What didn't make it into this backup. */
  problems?: string[];
  /** Whether BACKUP_PING_URL was set, so somebody hears about a failed night. */
  alerts?: boolean;
};

/** One line per table in public and auth: "schema.table count". Run with psql -XAt -F ' '. */
export const ROW_COUNTS_SQL = `select n.nspname || '.' || c.relname, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p') and n.nspname in ('public', 'auth')
order by 1`;

export function parseRowCounts(text: string): Record<string, number> {
  const rows: Record<string, number> = {};
  for (const line of text.split("\n")) {
    const m = /^(\S+) (\d+)$/.exec(line.trim());
    if (m) rows[m[1]] = Number(m[2]);
  }
  return rows;
}

/** Tables whose row counts must match after a restore: our own (public), and who can sign in and how. */
const SIGN_IN_TABLES = new Set(["auth.users", "auth.identities", "auth.mfa_factors"]);
const mustMatch = (table: string) => table.startsWith("public.") || SIGN_IN_TABLES.has(table);

/** Compares a restore with the manifest. `bad` lists our tables that differ; `other` lists Supabase's own. */
export function compareRows(expected: Record<string, number>, restored: Record<string, number>): { bad: string[]; other: string[] } {
  const bad: string[] = [];
  const other: string[] = [];
  for (const table of [...new Set([...Object.keys(expected), ...Object.keys(restored)])].sort()) {
    if (expected[table] === restored[table]) continue;
    const line = `${table}: ${expected[table] ?? "missing"} in the backup, ${restored[table] ?? "missing"} restored`;
    (mustMatch(table) ? bad : other).push(line);
  }
  return { bad, other };
}

// ---- Access rules ----
// Who may run each function and use each table. They decide what a signed-out visitor can reach, so a restore that
// loses them is not done. Our own objects only: everything in public that no extension made.

const OURS = `n.nspname = 'public' and not exists (select 1 from pg_depend d where d.objid = o.oid and d.deptype = 'e')`;
const API_ROLES = `select oid, rolname from pg_roles where rolname in ('anon', 'authenticated', 'service_role')`;

/** One line per function, table, column rule and policy: "function public.f(uuid): authenticated, service_role". */
export const ACCESS_SQL = `set search_path = '';
with r as (${API_ROLES}), ours as (
  select o.oid, o.relkind, o.relrowsecurity from pg_class o join pg_namespace n on n.oid = o.relnamespace where o.relkind in ('r', 'p', 'v', 'm', 'S') and ${OURS}
)
select 'function ' || o.oid::regprocedure || ': ' || coalesce((select string_agg(r.rolname, ', ' order by r.rolname) from r where has_function_privilege(r.oid, o.oid, 'execute')), 'nobody')
  from pg_proc o join pg_namespace n on n.oid = o.pronamespace where ${OURS}
union all
select case t.relkind when 'S' then 'sequence ' else 'table ' end || t.oid::regclass || ': ' || coalesce((
    select string_agg(r.rolname || ' ' || p.can, ', ' order by r.rolname) from r, lateral (
      select string_agg(x, '+' order by x) can from unnest(case t.relkind when 'S' then array['usage', 'select'] else array['select', 'insert', 'update', 'delete', 'truncate'] end) x
       where case t.relkind when 'S' then has_sequence_privilege(r.oid, t.oid, x) else has_table_privilege(r.oid, t.oid, x) end) p
     where p.can is not null), 'nobody')
  from ours t
union all
select 'column ' || t.oid::regclass || '.' || quote_ident(a.attname) || ': ' || string_agg(r.rolname || ' ' || lower(x.privilege_type), ', ' order by r.rolname, x.privilege_type)
  from ours t join pg_attribute a on a.attrelid = t.oid cross join aclexplode(a.attacl) x join r on r.oid = x.grantee group by t.oid, a.attname
union all
select 'rows ' || t.oid::regclass || ': ' || case when t.relrowsecurity then 'protected' else 'open' end from ours t where t.relkind in ('r', 'p')
union all
select 'policy ' || quote_ident(schemaname) || '.' || quote_ident(tablename) || ' ' || policyname || ': ' || cmd || ' ' || permissive || ' ' || array_to_string(roles, ',') || ' ' || md5(coalesce(qual, '') || '/' || coalesce(with_check, ''))
  from pg_policies where schemaname in ('public', 'storage')
order by 1`;

export const parseAccess = (text: string) => text.split("\n").filter((l) => /^(function|table|sequence|column|rows|policy) .+: ./.test(l));

/** What differs between two sets of ACCESS_SQL lines. */
export function accessProblems(expected: string[], restored: string[]): string[] {
  const read = (lines: string[]) => new Map(lines.map((l) => [l.slice(0, l.lastIndexOf(": ")), l.slice(l.lastIndexOf(": ") + 2)]));
  const [want, got] = [read(expected), read(restored)];
  return [...new Set([...want.keys(), ...got.keys()])]
    .sort()
    .filter((k) => want.get(k) !== got.get(k))
    .map((k) => `${k}: ${want.get(k) ?? "missing"} in the backup, ${got.get(k) ?? "missing"} restored`);
}

/** Takes every right on our objects away from visitors and signed-in people, before the right rules go on. */
export const LOCK_SQL = ["tables", "sequences", "functions"].map((t) => `revoke all on all ${t} in schema public from public, anon, authenticated;`).join("\n");

/** Writes the statements that give another database this one's rules (a fresh one built from supabase/*.sql). */
export const RULES_SQL = `set search_path = '';
with who as (select 0::oid as oid, 'public' as name union all select oid, quote_ident(rolname) from (${API_ROLES}) r), rules as (
  select 'function ' || o.oid::regprocedure as thing, coalesce(o.proacl, acldefault('f', o.proowner)) as acl, '' as col from pg_proc o join pg_namespace n on n.oid = o.pronamespace where o.prokind <> 'p' and ${OURS}
  union all
  select case o.relkind when 'S' then 'sequence ' else 'table ' end || o.oid::regclass, coalesce(o.relacl, acldefault(case o.relkind when 'S' then 's' else 'r' end::"char", o.relowner)), ''
    from pg_class o join pg_namespace n on n.oid = o.relnamespace where o.relkind in ('r', 'p', 'v', 'm', 'S') and ${OURS}
  union all
  select 'table ' || o.oid::regclass, a.attacl, ' (' || quote_ident(a.attname) || ')'
    from pg_class o join pg_namespace n on n.oid = o.relnamespace join pg_attribute a on a.attrelid = o.oid where a.attacl is not null and ${OURS}
)
select sql from (
  select 1 as step, 'revoke all on ' || thing || ' from public, anon, authenticated, service_role;' as sql from rules where col = ''
  union all
  select 2, 'grant ' || x.privilege_type || col || ' on ' || thing || ' to ' || who.name || ';' from rules cross join aclexplode(acl) x join who on who.oid = x.grantee
) s order by step, sql`;

/**
 * Rights the restoring user hands out on everything it makes in public (Supabase sets these up in every new project).
 * They would be added on top of the backup's rules. Each line has the statement that stops one and the one that puts
 * it back after the load.
 */
export const DEFAULT_RIGHTS_SQL = `select format('alter default privileges in schema public revoke %1$s on %2$s from %3$s;', x.privilege_type, k.name, w.name) || '|' ||
       format('alter default privileges in schema public grant %1$s on %2$s to %3$s;', x.privilege_type, k.name, w.name)
  from pg_default_acl d join pg_namespace n on n.oid = d.defaclnamespace cross join aclexplode(d.defaclacl) x
  join (values ('r', 'tables'), ('S', 'sequences'), ('f', 'functions'), ('T', 'types')) k (t, name) on k.t = d.defaclobjtype::text
  cross join lateral (select case when x.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(x.grantee)) end as name) w
 where n.nspname = 'public' and pg_get_userbyid(d.defaclrole) = current_user and x.grantee <> d.defaclrole`;

export const ROLES_SQL = `select rolname from pg_roles where rolname !~ '^pg_' order by 1`;

// ---- Schedule (scripts/backup-cron.ts, the backup service in deploy/web-compose.yml) ----

/** The nightly backup runs at this time, in UTC. */
export const BACKUP_AT = { hour: 3, minute: 17 };

/** The next backup time strictly after now, in UTC. */
export function nextBackupAt(now: Date, at = BACKUP_AT): Date {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), at.hour, at.minute));
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
  return next;
}

/** Sundays (UTC), after the backup, the server also checks the newest backup (restore.ts check). */
export const isCheckDay = (at: Date) => at.getUTCDay() === 0;

// ---- The weekly check of the newest backup, with no private key (restore.ts check) ----

/** The newest backup must be younger than this. One night, plus room for a slow run. */
export const MAX_AGE_HOURS = 26;
/** A backup file smaller than this is no real dump. */
export const MIN_BACKUP_BYTES = 1024;
/** A backup less than this share of the one before it means data went missing or the dump stopped early. */
export const MIN_SIZE_RATIO = 0.5;
/** Tables a real Morning Telos database always has rows in. A backup or a restore where one is empty fails. */
export const KEY_TABLES = ["public.workspaces", "public.workspace_members", "public.jobs", "auth.users"];

/** The key tables that are missing or empty in a set of row counts. */
export function emptyKeyTables(rows: Record<string, number>, tables = KEY_TABLES): string[] {
  return tables.filter((t) => !(rows[t] > 0));
}

export type BackupCheck = {
  /** The newest complete backup, or null when there is none. */
  name: string | null;
  now: Date;
  manifest: Partial<Manifest> | null;
  /** The backup file as downloaded. */
  file: Uint8Array | null;
  /** The size of the backup before this one, from its manifest, or null for the first one. */
  previousBytes: number | null;
  maxAgeHours?: number;
  /** Every key in the bucket folder, to see that the files and the Activepieces dump are there too. */
  keys: string[];
  prefix?: string;
};

/** What is wrong with the newest backup: none, recent, checksum, size, our tables. An empty list means it passed. */
export function backupProblems(c: BackupCheck): string[] {
  if (!c.name) return ["there are no complete backups"];
  const at = backupTime(c.name);
  if (!at) return [`${c.name} is not a backup name`];
  const problems: string[] = [];
  const maxAge = c.maxAgeHours ?? MAX_AGE_HOURS;
  const hours = (c.now.getTime() - at.getTime()) / 3_600_000;
  if (hours > maxAge) problems.push(`the newest backup, ${c.name}, is ${Math.floor(hours)} hours old (the limit is ${maxAge})`);
  const m = c.manifest;
  if (!m) return [...problems, "the manifest could not be read"];
  if (m.name !== c.name) problems.push(`the manifest is for ${m.name ?? "no name"}, not ${c.name}`);
  if (!c.file) return [...problems, "the backup file could not be read"];
  const bytes = c.file.byteLength;
  if (m.dump_bytes !== bytes) problems.push(`the file is ${bytes} bytes but the manifest says ${m.dump_bytes ?? "nothing"}`);
  if (m.dump_sha256 !== sha256Hex(c.file)) problems.push("the checksum does not match the manifest");
  if (Buffer.from(c.file.subarray(0, 4)).toString() !== "MTB2") problems.push("the file is not an encrypted Morning Telos backup (MTB2)");
  if (bytes < MIN_BACKUP_BYTES) problems.push(`the file is only ${bytes} bytes`);
  if (c.previousBytes && bytes < c.previousBytes * MIN_SIZE_RATIO) problems.push(`the file is ${bytes} bytes, less than half of the one before (${c.previousBytes})`);
  const empty = emptyKeyTables(m.rows ?? {});
  if (empty.length) problems.push(`no rows in ${empty.join(", ")}`);
  const there = new Set(c.keys);
  if (!m.files) problems.push("the uploaded chat files aren't in it");
  const gone = (m.files ?? []).filter((id) => !there.has(fileObjectKey(id, c.prefix))).length;
  if (gone) problems.push(`${gone} uploaded files it lists aren't in the bucket`);
  if (m.activepieces === undefined) problems.push("the Activepieces database isn't in it");
  if (m.activepieces && !there.has(activepiecesKey(c.name, c.prefix))) problems.push("its Activepieces dump isn't in the bucket");
  problems.push(...(m.problems ?? []));
  if (m.alerts === false) problems.push("BACKUP_PING_URL isn't set on the server, so nobody would hear about a failed night");
  return problems;
}
