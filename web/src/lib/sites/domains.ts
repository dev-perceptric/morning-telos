// Custom domains for live sites, through Cloudflare for SaaS. The owner types their domain, we add it as a custom
// hostname on the site domain's zone, and they add two records at their registrar: a CNAME that sends visitors to us
// and a TXT that proves the domain is theirs. Cloudflare then issues the HTTPS certificate on its own. The worker and
// the "Check again" button call checkDomain until Cloudflare says it's active (supabase/037_site_domains.sql).
// Pure: Cloudflare, DNS and the database come in as deps (src/lib/sites/domainsServer.ts).
import type { HostEnv } from "./host.ts";

export type DomainState = "waiting" | "checking" | "fix" | "live";

export type DomainRow = {
  workspace_id: string;
  site_id: string;
  hostname: string;
  cf_id: string;
  state: DomainState;
  problem: string;
  txt_name: string;
  txt_value: string;
  checked_at: string | null;
  live_at: string | null;
};

/** What Cloudflare says about one custom hostname. */
export type CfHostname = {
  id: string;
  status: string;
  sslStatus: string;
  errors: string[];
  txt: { name: string; value: string } | null;
};

export type CfClient = {
  create: (hostname: string) => Promise<CfHostname>;
  get: (id: string) => Promise<CfHostname | null>;
  remove: (id: string) => Promise<void>;
};

export type DnsRecord = { type: "CNAME" | "TXT"; host: string; name: string; value: string };

export type DomainDeps = {
  cf: CfClient | null;
  /** The CNAMEs a name has right now, lowercase, without the last dot. */
  cnames: (name: string) => Promise<string[]>;
  load: (workspaceId: string) => Promise<DomainRow | null>;
  /** The site to connect: its id, or null when the workspace has none. */
  siteOf: (workspaceId: string) => Promise<string | null>;
  hostnameTaken: (hostname: string) => Promise<boolean>;
  insert: (row: DomainRow) => Promise<void>;
  update: (workspaceId: string, patch: Partial<DomainRow>) => Promise<void>;
  remove: (workspaceId: string) => Promise<void>;
  /** Pending domains the worker should check now, oldest check first. */
  pending: (limit: number) => Promise<DomainRow[]>;
  /** Tells the team a domain just went live. */
  announce: (row: DomainRow) => Promise<void>;
  /** The name visitors' CNAME points at: customers.<SITES_DOMAIN>, Cloudflare's fallback origin. */
  target: string;
  env: HostEnv;
  now: () => Date;
  log?: (message: string) => void;
};

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const HOST_MAX = 253;
const LABELS_IN_APEX = 2;
/** Problem text kept in the database. */
const PROBLEM_MAX = 300;
/** Domains the worker checks each minute. */
export const CHECKS_PER_TICK = 20;

export const NOT_SET_UP = "Custom domains aren't set up on this server yet.";

// http:// or https:// at the start. Matches "https://" in "https://www.lopez.com".
// https://regex101.com/?flavor=javascript&regex=%5Ehttps%3F%3A%5C%2F%5C%2F&testString=https%3A%2F%2Fwww.lopez.com
const SCHEME_RE = /^https?:\/\//;
// A path, port, query or anchor after the host. Matches "/about" in "www.lopez.com/about".
// https://regex101.com/?flavor=javascript&regex=%5B%2F%3A%3F%23%5D.*%24&testString=www.lopez.com%2Fabout
const AFTER_HOST_RE = /[/:?#].*$/;
// Dots at the end. Matches the last "." in "www.lopez.com.".
// https://regex101.com/?flavor=javascript&regex=%5C.%2B%24&testString=www.lopez.com.
const TRAILING_DOTS_RE = /\.+$/;
// A full domain name: labels of letters, digits and dashes, then a letters-only ending. Matches "www.lopez-plumbing.com";
// rejects "lopez" and "-lopez.com".
// https://regex101.com/?flavor=javascript&regex=%5E(%5Ba-z0-9%5D(%5Ba-z0-9-%5D%7B0%2C61%7D%5Ba-z0-9%5D)%3F%5C.)%2B%5Ba-z%5D%7B2%2C63%7D%24&testString=www.lopez-plumbing.com
const DOMAIN_RE = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * The domain to connect, from what the owner typed: lowercase, no https:// or path. A bare domain like lopez.com
 * becomes www.lopez.com, since most registrars can't point a bare domain with a CNAME.
 */
export function cleanHostname(input: unknown, env: HostEnv): Result<string> {
  const raw = String(input ?? "").trim().toLowerCase().replace(SCHEME_RE, "").replace(AFTER_HOST_RE, "").replace(TRAILING_DOTS_RE, "");
  if (!raw) return { ok: false, error: "Type your domain, like www.lopezplumbing.com." };
  if (raw.length > HOST_MAX || !DOMAIN_RE.test(raw)) return { ok: false, error: `"${raw.slice(0, PROBLEM_MAX)}" isn't a domain. Type it like www.lopezplumbing.com.` };
  const host = raw.split(".").length === LABELS_IN_APEX ? `www.${raw}` : raw;
  const ours = [env.appHost, "morningtelos.com", env.sitesDomain].filter(Boolean);
  if (ours.some((o) => host === o || host.endsWith(`.${o}`))) return { ok: false, error: "That's one of our domains. Use a domain you own." };
  return { ok: true, value: host };
}

/** The part of a name before the bare domain, which is what most registrars ask for: "www" for www.lopez.com. */
export function hostField(name: string): string {
  const labels = name.split(".");
  return labels.length > LABELS_IN_APEX ? labels.slice(0, -LABELS_IN_APEX).join(".") : "@";
}

/** The two records the owner adds at their registrar. */
export function recordsFor(row: Pick<DomainRow, "hostname" | "txt_name" | "txt_value">, target: string): DnsRecord[] {
  const cname: DnsRecord = { type: "CNAME", host: hostField(row.hostname), name: row.hostname, value: target };
  return row.txt_name ? [cname, { type: "TXT", host: hostField(row.txt_name), name: row.txt_name, value: row.txt_value }] : [cname];
}

export type Registrar = { key: string; name: string; steps: string[] };

/** Where the DNS settings are at the registrars most owners use. */
export const REGISTRARS: Registrar[] = [
  { key: "godaddy", name: "GoDaddy", steps: ["Sign in to GoDaddy and open My Products.", "Next to your domain, click DNS.", "Click Add New Record, pick the type, and fill in Name and Value. Leave TTL as it is.", "Do the same for the second record."] },
  { key: "namecheap", name: "Namecheap", steps: ["Sign in to Namecheap and open Domain List.", "Click Manage next to your domain, then Advanced DNS.", "Click Add New Record, pick the type, and fill in Host and Value.", "Click the check mark to save, then add the second record."] },
  { key: "squarespace", name: "Squarespace", steps: ["Sign in to Squarespace Domains and click your domain.", "Open DNS, then Custom records.", "Click Add record, pick the type, and fill in Host and Data.", "Save, then add the second record."] },
  { key: "cloudflare", name: "Cloudflare", steps: ["Sign in to Cloudflare and click your domain.", "Open DNS, then Records, and click Add record.", "Pick the type and fill in Name and Target or Content. For the CNAME, set Proxy status to DNS only.", "Save, then add the second record."] },
  { key: "other", name: "Somewhere else", steps: ["Sign in where you bought your domain.", "Find the DNS settings. They may be called DNS records, Zone file or Advanced DNS.", "Add each record below with its type, name and value.", "Save. If one already exists for the same name, change it instead of adding a second one."] },
];

const LIVE = { state: "live" as const, problem: "" };

/** Where a domain stands, from Cloudflare and from the CNAMEs we can see. Pure. */
export function stateOf(cf: CfHostname | null, cnames: readonly string[], hostname: string, target: string): { state: DomainState; problem: string } {
  if (cf && cf.status === "active" && cf.sslStatus === "active") return LIVE;
  if (!cf) return { state: "fix", problem: "Cloudflare lost this domain. Disconnect it and connect it again." };
  if (cf.status === "blocked" || cf.status === "moved") return { state: "fix", problem: "Cloudflare can't use this domain. Disconnect it and connect it again, or write to us." };
  const wrong = cnames.find((c) => c !== target);
  if (cnames.includes(target)) return { state: "checking", problem: "" };
  if (wrong) return { state: "fix", problem: `${hostname} points to ${wrong}. Change that record so it points to ${target}.` };
  return { state: "waiting", problem: "" };
}

const errText = (e: unknown) => String((e as Error)?.message ?? e).slice(0, PROBLEM_MAX);

/** Connects a domain: adds it on Cloudflare and saves it. */
export async function connectDomain(ws: string, input: unknown, deps: DomainDeps): Promise<Result<DomainRow>> {
  if (!deps.cf || !deps.env.sitesDomain) return { ok: false, error: NOT_SET_UP };
  const host = cleanHostname(input, deps.env);
  if (!host.ok) return host;
  if (await deps.load(ws)) return { ok: false, error: "Your site already has a domain. Disconnect it first." };
  const site = await deps.siteOf(ws);
  if (!site) return { ok: false, error: "There's no site yet. Ask Archon to build one first." };
  if (await deps.hostnameTaken(host.value)) return { ok: false, error: `${host.value} is already connected to another site. If it's yours, write to us.` };
  const cf = await deps.cf.create(host.value);
  const row: DomainRow = { workspace_id: ws, site_id: site, hostname: host.value, cf_id: cf.id, state: "waiting", problem: "", txt_name: cf.txt?.name ?? "", txt_value: cf.txt?.value ?? "", checked_at: deps.now().toISOString(), live_at: null };
  try {
    await deps.insert(row);
  } catch (e) {
    await deps.cf.remove(cf.id).catch(() => {});
    throw e;
  }
  return { ok: true, value: row };
}

/** Checks one domain again and saves where it stands. Tells the team the first time it goes live. */
export async function checkDomain(row: DomainRow, deps: DomainDeps): Promise<DomainRow> {
  if (!deps.cf) return row;
  const [cf, cnames] = await Promise.all([deps.cf.get(row.cf_id), deps.cnames(row.hostname).catch(() => [])]);
  const s = stateOf(cf, cnames, row.hostname, deps.target);
  const wentLive = s.state === "live" && row.state !== "live";
  const patch: Partial<DomainRow> = { state: s.state, problem: s.problem.slice(0, PROBLEM_MAX), checked_at: deps.now().toISOString(), ...(cf?.txt ? { txt_name: cf.txt.name, txt_value: cf.txt.value } : {}), ...(wentLive ? { live_at: deps.now().toISOString() } : {}) };
  await deps.update(row.workspace_id, patch);
  const next = { ...row, ...patch };
  if (wentLive) await deps.announce(next).catch((e) => deps.log?.(`Domain ${row.hostname} is live, but the team wasn't told: ${errText(e)}`));
  return next;
}

/** Disconnects the workspace's domain: removes it from Cloudflare, then from the database. */
export async function disconnectDomain(ws: string, deps: DomainDeps): Promise<Result<null>> {
  const row = await deps.load(ws);
  if (!row) return { ok: true, value: null };
  if (deps.cf && row.cf_id) await deps.cf.remove(row.cf_id);
  await deps.remove(ws);
  return { ok: true, value: null };
}

/** One worker tick: checks the domains that are waiting. Each has its own try, so one bad domain never stops the rest. */
export async function checkPending(deps: DomainDeps): Promise<{ checked: number; live: number; failed: number }> {
  if (!deps.cf) return { checked: 0, live: 0, failed: 0 };
  const rows = await deps.pending(CHECKS_PER_TICK);
  const outs = await Promise.all(
    rows.map(async (r) => {
      try {
        return (await checkDomain(r, deps)).state === "live" ? "live" : "checked";
      } catch (e) {
        deps.log?.(`Domain ${r.hostname}: ${errText(e)}`);
        return "failed";
      }
    }),
  );
  return { checked: outs.length, live: outs.filter((o) => o === "live").length, failed: outs.filter((o) => o === "failed").length };
}

// ─────────────── Cloudflare and DNS ───────────────

export const CF_API = "https://api.cloudflare.com/client/v4";
export const DOH_URL = "https://cloudflare-dns.com/dns-query";
const TIMEOUT_MS = 15_000;
const NOT_FOUND = 404;
/** DNS record type number for CNAME. */
const DNS_CNAME = 5;

type CfRaw = { id?: string; status?: string; ssl?: { status?: string; validation_errors?: { message?: string }[] }; verification_errors?: string[]; ownership_verification?: { type?: string; name?: string; value?: string } };

/** Cloudflare's custom hostname, in our shape. */
export function cfHostname(r: CfRaw): CfHostname {
  const own = r.ownership_verification;
  const sslErrors = (r.ssl?.validation_errors ?? []).map((e) => e.message ?? "").filter(Boolean);
  return {
    id: String(r.id ?? ""),
    status: String(r.status ?? ""),
    sslStatus: String(r.ssl?.status ?? ""),
    errors: [...(r.verification_errors ?? []), ...sslErrors],
    txt: own?.type === "txt" && own.name && own.value ? { name: own.name.toLowerCase(), value: own.value } : null,
  };
}

/** A Cloudflare for SaaS client for one zone. The token needs Custom Hostnames and SSL edit on that zone. */
export function cfClient(o: { token: string; zone: string; fetch: typeof fetch }): CfClient {
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; result: CfRaw | null }> => {
    const res = await o.fetch(`${CF_API}/zones/${encodeURIComponent(o.zone)}/custom_hostnames${path}`, {
      method,
      headers: { Authorization: `Bearer ${o.token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const j = (await res.json().catch(() => null)) as { success?: boolean; result?: CfRaw; errors?: { message?: string }[] } | null;
    if (res.status === NOT_FOUND) return { status: res.status, result: null };
    if (!res.ok || !j?.success) throw new Error(`Cloudflare said: ${(j?.errors ?? []).map((e) => e.message).join("; ") || res.status}`);
    return { status: res.status, result: j.result ?? null };
  };
  return {
    create: async (hostname) => cfHostname((await call("POST", "", { hostname, ssl: { method: "http", type: "dv", settings: { min_tls_version: "1.2" } } })).result ?? {}),
    get: async (id) => {
      const r = await call("GET", `/${encodeURIComponent(id)}`);
      return r.result ? cfHostname(r.result) : null;
    },
    remove: async (id) => {
      await call("DELETE", `/${encodeURIComponent(id)}`);
    },
  };
}

/** Looks up a name's CNAMEs over DNS over HTTPS. */
export function dohCnames(f: typeof fetch): (name: string) => Promise<string[]> {
  return async (name) => {
    const res = await f(`${DOH_URL}?name=${encodeURIComponent(name)}&type=CNAME`, { headers: { Accept: "application/dns-json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`DNS lookup returned ${res.status}`);
    const j = (await res.json()) as { Answer?: { type?: number; data?: string }[] };
    return (j.Answer ?? []).filter((a) => a.type === DNS_CNAME && a.data).map((a) => String(a.data).toLowerCase().replace(TRAILING_DOTS_RE, ""));
  };
}

// ─────────────── the Domain screen's API ───────────────

export type DomainView = { setUp: boolean; target: string; domain: (Pick<DomainRow, "hostname" | "state" | "problem" | "checked_at" | "live_at"> & { records: DnsRecord[] }) | null };

export const viewOf = (row: DomainRow | null, deps: Pick<DomainDeps, "cf" | "target" | "env">): DomainView => ({
  setUp: Boolean(deps.cf && deps.env.sitesDomain && deps.target),
  target: deps.target,
  domain: row ? { hostname: row.hostname, state: row.state, problem: row.problem, checked_at: row.checked_at, live_at: row.live_at, records: recordsFor(row, deps.target) } : null,
});

type Gate = (min: "owner" | "admin" | "editor" | "viewer") => Promise<{ ok: true } | { ok: false; status: number; error: string }>;
export type RouteOut = { status: number; body: unknown };

const HTTP_OK = 200;
const HTTP_BAD = 400;
const HTTP_NOT_ALLOWED = 405;

/**
 * GET shows the domain (members). POST connects one, or with action "check" checks it again, or with action
 * "disconnect" (or DELETE) disconnects it. Those need an admin.
 * The gate checks the person's role in the workspace first.
 */
export async function domainRoute(method: string, ws: string, body: Record<string, unknown>, gate: Gate, deps: DomainDeps): Promise<RouteOut> {
  const allowed = await gate(method === "GET" ? "viewer" : "admin");
  if (!allowed.ok) return { status: allowed.status, body: { error: allowed.error } };
  const view = async () => ({ status: HTTP_OK, body: viewOf(await deps.load(ws), deps) });
  if (method === "GET") return view();
  if (method === "DELETE" || body.action === "disconnect") {
    await disconnectDomain(ws, deps);
    return view();
  }
  if (method !== "POST") return { status: HTTP_NOT_ALLOWED, body: { error: "Not allowed." } };
  if (body.action === "check") {
    const row = await deps.load(ws);
    if (!row) return { status: HTTP_BAD, body: { error: "There's no domain to check." } };
    return { status: HTTP_OK, body: viewOf(await checkDomain(row, deps), deps) };
  }
  const made = await connectDomain(ws, body.hostname, deps);
  if (!made.ok) return { status: HTTP_BAD, body: { error: made.error } };
  return { status: HTTP_OK, body: viewOf(made.value, deps) };
}
