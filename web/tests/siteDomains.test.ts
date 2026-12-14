// Custom domains (src/lib/sites/domains.ts): cleaning what the owner types, the records, where a domain stands, the
// Cloudflare and DNS clients against fake fetches, and the connect, check and disconnect flows against a fake database.
import assert from "node:assert/strict";
import test from "node:test";
import { CF_API, cfClient, cfHostname, checkDomain, checkPending, cleanHostname, connectDomain, DOH_URL, dohCnames, domainRoute, hostField, NOT_SET_UP, recordsFor, REGISTRARS, stateOf, type CfClient, type CfHostname, type DomainDeps, type DomainRow } from "../src/lib/sites/domains.ts";
import { hostEnv } from "../src/lib/sites/host.ts";

const ENV = hostEnv({ SITES_DOMAIN: "mtsites.com", APP_URL: "https://chat.morningtelos.com" });
const TARGET = "customers.mtsites.com";
const OK = 200;
const BAD = 400;
const FORBIDDEN = 403;
const NOT_FOUND = 404;
const NOT_ALLOWED = 405;
const TWO = 2;
const has = (text: string, phrase: string) => assert.ok(text.includes(phrase), `"${phrase}" not in: ${text}`);
const value = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => (r.ok ? r.value : assert.fail(r.error));
const error = (r: { ok: boolean; error?: string }): string => (r.ok ? assert.fail("expected an error") : String(r.error));

test("what the owner types becomes a clean domain, with www for a bare one", () => {
  assert.equal(value(cleanHostname(" https://WWW.LopezPlumbing.com/about ", ENV)), "www.lopezplumbing.com");
  assert.equal(value(cleanHostname("lopezplumbing.com", ENV)), "www.lopezplumbing.com");
  assert.equal(value(cleanHostname("book.lopezplumbing.co.uk.", ENV)), "book.lopezplumbing.co.uk");
  assert.equal(value(cleanHostname("lopez.com:443", ENV)), "www.lopez.com");
  has(error(cleanHostname("", ENV)), "Type your domain");
  has(error(cleanHostname("lopez", ENV)), "isn't a domain");
  has(error(cleanHostname("-lopez.com", ENV)), "isn't a domain");
  has(error(cleanHostname("lopez_plumbing.com", ENV)), "isn't a domain");
  has(error(cleanHostname("chat.morningtelos.com", ENV)), "one of our domains");
  has(error(cleanHostname("morningtelos.com", ENV)), "one of our domains");
  has(error(cleanHostname("lopez.mtsites.com", ENV)), "one of our domains");
});

test("the records the owner adds", () => {
  assert.equal(hostField("www.lopez.com"), "www");
  assert.equal(hostField("_cf-custom-hostname.www.lopez.com"), "_cf-custom-hostname.www");
  assert.equal(hostField("lopez.com"), "@");
  const recs = recordsFor({ hostname: "www.lopez.com", txt_name: "_cf-custom-hostname.www.lopez.com", txt_value: "abc-123" }, TARGET);
  assert.deepEqual(recs, [
    { type: "CNAME", host: "www", name: "www.lopez.com", value: TARGET },
    { type: "TXT", host: "_cf-custom-hostname.www", name: "_cf-custom-hostname.www.lopez.com", value: "abc-123" },
  ]);
  assert.equal(recordsFor({ hostname: "www.lopez.com", txt_name: "", txt_value: "" }, TARGET).length, 1);
  assert.deepEqual(
    REGISTRARS.map((r) => r.name),
    ["GoDaddy", "Namecheap", "Squarespace", "Cloudflare", "Somewhere else"],
  );
  assert.ok(REGISTRARS.every((r) => r.steps.length > 0 && r.steps.every((s) => !s.includes("—"))), "plain steps, no em dashes");
});

const cf = (o: Partial<CfHostname> = {}): CfHostname => ({ id: "cf1", status: "pending", sslStatus: "pending_validation", errors: [], txt: { name: "_cf-custom-hostname.www.lopez.com", value: "abc" }, ...o });

test("where a domain stands", () => {
  assert.deepEqual(stateOf(cf({ status: "active", sslStatus: "active" }), [], "www.lopez.com", TARGET), { state: "live", problem: "" });
  assert.equal(stateOf(cf(), [TARGET], "www.lopez.com", TARGET).state, "checking");
  assert.equal(stateOf(cf({ status: "active" }), [TARGET], "www.lopez.com", TARGET).state, "checking", "the lock isn't ready yet");
  assert.equal(stateOf(cf(), [], "www.lopez.com", TARGET).state, "waiting");
  const wrong = stateOf(cf(), ["lopez.godaddysites.com"], "www.lopez.com", TARGET);
  assert.equal(wrong.state, "fix");
  has(wrong.problem, "www.lopez.com points to lopez.godaddysites.com. Change that record so it points to customers.mtsites.com.");
  assert.equal(stateOf(cf({ status: "blocked" }), [TARGET], "www.lopez.com", TARGET).state, "fix");
  has(stateOf(null, [], "www.lopez.com", TARGET).problem, "Disconnect it and connect it again");
});

test("Cloudflare's answer in our shape", () => {
  const h = cfHostname({ id: "x", status: "pending", ssl: { status: "pending_validation", validation_errors: [{ message: "CAA blocks it" }] }, verification_errors: ["no CNAME"], ownership_verification: { type: "txt", name: "_cf-custom-hostname.WWW.lopez.com", value: "v" } });
  assert.deepEqual(h, { id: "x", status: "pending", sslStatus: "pending_validation", errors: ["no CNAME", "CAA blocks it"], txt: { name: "_cf-custom-hostname.www.lopez.com", value: "v" } });
  assert.equal(cfHostname({}).txt, null);
});

/** A fake fetch that records each call and answers with what `reply` gives. */
function fakeFetch(reply: (url: string, init: RequestInit) => { status: number; body: unknown }) {
  const calls: { url: string; method: string; body: string; auth: string }[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, method: String(init.method ?? "GET"), body: String(init.body ?? ""), auth: String((init.headers as Record<string, string>)?.Authorization ?? "") });
    const r = reply(url, init);
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { f, calls };
}

test("the Cloudflare client adds, reads and removes custom hostnames on one zone", async () => {
  const raw = { id: "cf9", status: "pending", ssl: { status: "initializing" }, ownership_verification: { type: "txt", name: "_cf-custom-hostname.www.lopez.com", value: "v" } };
  const { f, calls } = fakeFetch((url, init) => (init.method === "GET" && url.endsWith("/gone") ? { status: NOT_FOUND, body: { success: false } } : { status: OK, body: { success: true, result: raw } }));
  const c = cfClient({ token: "tok", zone: "z1", fetch: f });
  assert.equal((await c.create("www.lopez.com")).id, "cf9");
  assert.equal((await c.get("cf9"))?.status, "pending");
  assert.equal(await c.get("gone"), null);
  await c.remove("cf9");
  assert.equal(calls[0].url, `${CF_API}/zones/z1/custom_hostnames`);
  assert.equal(calls[0].method, "POST");
  assert.deepEqual(JSON.parse(calls[0].body), { hostname: "www.lopez.com", ssl: { method: "http", type: "dv", settings: { min_tls_version: "1.2" } } });
  assert.equal(calls[0].auth, "Bearer tok");
  assert.equal(calls[3].method, "DELETE");
  assert.equal(calls[3].url, `${CF_API}/zones/z1/custom_hostnames/cf9`);
  const refused = cfClient({ token: "tok", zone: "z1", fetch: fakeFetch(() => ({ status: BAD, body: { success: false, errors: [{ message: "Duplicate custom hostname found." }] } })).f });
  await assert.rejects(refused.create("www.lopez.com"), (e: Error) => e.message.includes("Duplicate custom hostname"));
});

test("the DNS check reads CNAMEs over HTTPS", async () => {
  const CNAME = 5;
  const A = 1;
  const { f, calls } = fakeFetch(() => ({ status: OK, body: { Answer: [{ type: CNAME, data: "Customers.MTSites.com." }, { type: A, data: "1.2.3.4" }] } }));
  assert.deepEqual(await dohCnames(f)("www.lopez.com"), [TARGET]);
  assert.equal(calls[0].url, `${DOH_URL}?name=www.lopez.com&type=CNAME`);
  assert.deepEqual(await dohCnames(fakeFetch(() => ({ status: OK, body: {} })).f)("x.com"), []);
});

/** A fake site_domains table and Cloudflare. */
function fake(o: { cf?: CfClient | null; cnames?: string[]; site?: string | null; taken?: boolean; env?: DomainDeps["env"] } = {}) {
  const box = { rows: new Map<string, DomainRow>(), cf: new Map<string, CfHostname>(), announced: [] as string[], removed: [] as string[] };
  const client: CfClient = {
    create: async (hostname) => {
      const h = cf({ id: `cf-${hostname}` });
      box.cf.set(h.id, h);
      return h;
    },
    get: async (id) => box.cf.get(id) ?? null,
    remove: async (id) => {
      box.removed.push(id);
      box.cf.delete(id);
    },
  };
  const deps: DomainDeps = {
    cf: o.cf === undefined ? client : o.cf,
    cnames: async () => o.cnames ?? [],
    load: async (ws) => box.rows.get(ws) ?? null,
    siteOf: async () => (o.site === undefined ? "s1" : o.site),
    hostnameTaken: async () => o.taken ?? false,
    insert: async (row) => {
      box.rows.set(row.workspace_id, row);
    },
    update: async (ws, patch) => {
      box.rows.set(ws, { ...box.rows.get(ws)!, ...patch });
    },
    remove: async (ws) => {
      box.rows.delete(ws);
    },
    pending: async (n) => [...box.rows.values()].filter((r) => r.state !== "live").slice(0, n),
    announce: async (row) => {
      box.announced.push(row.hostname);
    },
    target: TARGET,
    env: o.env ?? ENV,
    now: () => new Date("2027-01-08T10:00:00Z"),
  };
  return { deps, box };
}

test("connecting a domain adds it on Cloudflare and saves the records", async () => {
  const { deps, box } = fake();
  const row = value(await connectDomain("w1", "lopez.com", deps));
  assert.equal(row.hostname, "www.lopez.com");
  assert.equal(row.state, "waiting");
  assert.equal(row.txt_name, "_cf-custom-hostname.www.lopez.com");
  assert.ok(box.cf.has("cf-www.lopez.com"));
  has(error(await connectDomain("w1", "other.com", deps)), "already has a domain");
  has(error(await connectDomain("w2", "lopez.com", fake({ taken: true }).deps)), "already connected to another site");
  has(error(await connectDomain("w2", "lopez.com", fake({ site: null }).deps)), "no site yet");
  assert.equal(error(await connectDomain("w2", "lopez.com", fake({ cf: null }).deps)), NOT_SET_UP);
  assert.equal(error(await connectDomain("w2", "lopez.com", fake({ env: hostEnv({}) }).deps)), NOT_SET_UP);
});

test("a failed save removes the hostname from Cloudflare again", async () => {
  const { deps, box } = fake();
  deps.insert = async () => {
    throw new Error("db down");
  };
  await assert.rejects(connectDomain("w1", "lopez.com", deps), (e: Error) => e.message === "db down");
  assert.deepEqual(box.removed, ["cf-www.lopez.com"]);
});

test("checking moves a domain along, and the team hears once when it's live", async () => {
  const f = fake({ cnames: [TARGET] });
  const row = value(await connectDomain("w1", "lopez.com", f.deps));
  assert.equal((await checkDomain(row, f.deps)).state, "checking");
  f.box.cf.set(row.cf_id, cf({ id: row.cf_id, status: "active", sslStatus: "active" }));
  const live = await checkDomain(f.box.rows.get("w1")!, f.deps);
  assert.equal(live.state, "live");
  assert.equal(live.live_at, "2027-01-08T10:00:00.000Z");
  await checkDomain(live, f.deps);
  assert.deepEqual(f.box.announced, ["www.lopez.com"], "told once");
});

test("the worker checks each waiting domain, and one failure doesn't stop the rest", async () => {
  const f = fake();
  value(await connectDomain("w1", "a.com", f.deps));
  value(await connectDomain("w2", "b.com", f.deps));
  const real = f.deps.cnames;
  f.deps.cnames = async (n) => (n === "www.a.com" ? [TARGET] : real(n));
  f.box.cf.set("cf-www.a.com", cf({ id: "cf-www.a.com", status: "active", sslStatus: "active" }));
  const failing = { ...f.deps, update: async (ws: string, p: Partial<DomainRow>) => (ws === "w2" ? Promise.reject(new Error("nope")) : f.deps.update(ws, p)), log: () => {} };
  assert.deepEqual(await checkPending(failing), { checked: TWO, live: 1, failed: 1 });
  assert.deepEqual(await checkPending(fake({ cf: null }).deps), { checked: 0, live: 0, failed: 0 });
});

test("the route: members see it, admins change it, and disconnect removes it everywhere", async () => {
  const f = fake();
  const admin = async () => ({ ok: true as const });
  const viewerOnly = async (min: string) => (min === "viewer" ? { ok: true as const } : { ok: false as const, status: FORBIDDEN, error: "Only admins can do that." });
  const empty = await domainRoute("GET", "w1", {}, viewerOnly, f.deps);
  assert.deepEqual(empty, { status: OK, body: { setUp: true, target: TARGET, domain: null } });
  const refused = await domainRoute("POST", "w1", { hostname: "lopez.com" }, viewerOnly, f.deps);
  assert.equal(refused.status, FORBIDDEN);
  assert.equal(f.box.rows.size, 0);
  const made = await domainRoute("POST", "w1", { hostname: "lopez.com" }, admin, f.deps);
  assert.equal(made.status, OK);
  const view = made.body as { domain: { hostname: string; records: unknown[] } };
  assert.equal(view.domain.hostname, "www.lopez.com");
  assert.equal(view.domain.records.length, TWO);
  assert.equal((await domainRoute("POST", "w1", { hostname: "bad" }, admin, fake().deps)).status, BAD);
  assert.equal((await domainRoute("POST", "w1", { action: "check" }, admin, f.deps)).status, OK);
  assert.equal((await domainRoute("POST", "w9", { action: "check" }, admin, f.deps)).status, BAD);
  const gone = await domainRoute("POST", "w1", { action: "disconnect" }, admin, f.deps);
  assert.equal((gone.body as { domain: unknown }).domain, null);
  assert.deepEqual(f.box.removed, ["cf-www.lopez.com"]);
  assert.equal((await domainRoute("PUT", "w1", {}, admin, f.deps)).status, NOT_ALLOWED);
});
