// POST /api/worker with a fake database and fake partner APIs behind globalThis.fetch. Any other address fails the
// test, so nothing reaches Arrowsterr, Capybaroar or Supabase.
// Run with: node --conditions=react-server --test tests/server/*.test.ts (part of npm test).

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { register } from "node:module";
import { beforeEach, mock, test } from "node:test";
import { claimJobs, fakeDb } from "./fakeDb.ts";
import { auth } from "./stubs/serverAuth.ts";

register("./tsResolve.mjs", import.meta.url);

// Fake settings, only for this test process.
const SECRET = "test-cron-secret-123";
process.env.CRON_SECRET = SECRET;
process.env.ARROWSTERR_PARTNER_URL = "https://aw.test";
process.env.ARROWSTERR_PARTNER_KEY = "aw_partner_test";
process.env.CAPYBAROAR_PARTNER_URL = "https://cb.test";
process.env.CAPYBAROAR_PARTNER_KEY = "cb_partner_test";
process.env.SEALING_KEYS = `t1:${randomBytes(32).toString("base64")}`;

const worker = await import("../../src/app/api/worker/route.ts");
const { open } = await import("../../src/lib/sealing.ts");

let brands: { host: string; id: string; external_id: string; name: string; domain: string | null }[];
let partnerCalls: string[];
/** A test can answer some calls itself. */
let answer: ((host: string, method: string, path: string) => Response | null) | null = null;

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (url.hostname !== "aw.test" && url.hostname !== "cb.test") throw new Error(`test tried to reach ${url.hostname}`);
  const key = url.hostname === "aw.test" ? "aw_partner_test" : "cb_partner_test";
  assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${key}`);
  const method = init?.method ?? "GET";
  partnerCalls.push(`${method} ${url.hostname}${url.pathname}`);
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const own = answer?.(url.hostname, method, url.pathname);
  if (own) return own;
  if (method === "POST" && url.pathname === "/api/partner/brands") {
    const body = JSON.parse(String(init?.body));
    const had = brands.find((b) => b.host === url.hostname && b.external_id === body.external_id);
    if (had) return json(200, had);
    const b = { host: url.hostname, id: `${url.hostname}-b${brands.length + 1}`, ...body };
    brands.push(b);
    return json(201, b);
  }
  const keys = url.pathname.match(/^\/api\/partner\/brands\/([^/]+)\/keys$/);
  if (keys && method === "POST") return json(201, { key: `${keys[1]}-secret-key`, prefix: `${keys[1]}-sec` });
  if (keys && method === "DELETE") return new Response(null, { status: 204 });
  return json(404, { error: { code: "not_found", message: "No such route." } });
}) as typeof fetch;

const WS = "11111111-2222-4333-8444-555555555555";
let db: ReturnType<typeof fakeDb>;
let claims: Record<string, unknown>[];
let stale: Record<string, unknown>[];

beforeEach(() => {
  answer = null;
  brands = [];
  partnerCalls = [];
  claims = [];
  db = fakeDb();
  db.tables.workspaces = [{ id: WS, name: "Ana's Bakery", website: "anasbakery.com" }];
  db.tables.services = [
    { workspace_id: WS, product: "arrowsterr", status: "pending" },
    { workspace_id: WS, product: "capybaroar", status: "pending" },
  ];
  db.tables.jobs = [
    { id: 1, kind: "provision", workspace_id: WS, payload: {}, attempts: 0, max_attempts: 5 },
    { id: 2, kind: "send_rockets", workspace_id: null, payload: {}, attempts: 0, max_attempts: 5 },
  ];
  db.rpcs.claim_jobs = (args) => {
    claims.push(args);
    return claimJobs(db, Number(args.n));
  };
  // supabase/010_expire_trials.sql: today's daily job is already queued, so these tests see only their own jobs.
  db.rpcs.queue_daily_jobs = () => 0;
  // supabase/014_routines_skills_memory.sql: no routine is due.
  db.rpcs.queue_routine_runs = () => 0;
  stale = [];
  // supabase/068_jobs_and_messages.sql: no job was lost.
  db.rpcs.fail_lost_jobs = () => [];
  db.rpcs.fail_stale_approvals = (args) => (stale.push(args), 0);
  auth.db = db;
});

const call = (headers: Record<string, string> = {}) => worker.POST(new Request("https://app.test/api/worker", { method: "POST", headers }));

test("a missing or wrong CRON_SECRET gets 401 and runs nothing", async () => {
  for (const h of [{}, { Authorization: "Bearer wrong" }, { Authorization: `Bearer ${SECRET}x` }, { Authorization: "Bearer " }, { Authorization: SECRET.slice(0, -1) }]) {
    const res = await call(h);
    assert.equal(res.status, 401, JSON.stringify(h));
    assert.deepEqual(await res.json(), { error: "Wrong or missing CRON_SECRET." });
  }
  assert.equal(claims.length, 0);
  assert.equal(partnerCalls.length, 0);
  assert.equal(db.writes.length, 0);
});

test("with no CRON_SECRET on the server, every call is refused", async () => {
  const was = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "";
  try {
    assert.equal((await call({ Authorization: "Bearer " })).status, 401);
    assert.equal((await call({ Authorization: "Bearer anything" })).status, 401);
  } finally {
    process.env.CRON_SECRET = was;
  }
  assert.equal(claims.length, 0);
});

test("the right secret claims due jobs, provisions both brands and fails an unknown kind clearly", async () => {
  const res = await call({ Authorization: `Bearer ${SECRET}` });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { claimed: 2, done: 1, retry: 0, failed: 1 });
  // One at a time, until nothing is due.
  assert.ok(claims.length > 2 && claims.every((c) => c.n === 1 && c.lease === "5 minutes"), JSON.stringify(claims));

  for (const product of ["arrowsterr", "capybaroar"]) {
    const row = db.tables.services.find((s) => s.product === product)!;
    const host = product === "arrowsterr" ? "aw.test" : "cb.test";
    assert.equal(row.status, "ready");
    assert.equal(row.brand_id, brands.find((b) => b.host === host)!.id);
    assert.equal(open(String(row.sealed_key), `${WS}:${product}`), `${row.brand_id}-secret-key`);
    assert.equal(row.last_error, null);
  }
  assert.equal(brands.length, 2);
  assert.deepEqual(brands.map((b) => b.external_id), [WS, WS]);

  const [provisionJob, unknown] = db.tables.jobs;
  assert.ok(provisionJob.done_at);
  assert.equal(provisionJob.locked_until, null);
  assert.equal(unknown.done_at, undefined);
  assert.equal(unknown.attempts, 5);
  assert.equal(unknown.last_error, 'Unknown job kind "send_rockets".');
});

test("a second tick for the same workspace makes no second brand", async () => {
  await call({ Authorization: `Bearer ${SECRET}` });
  // Pretend the job came back (its row was lost) while the services are already ready.
  db.tables.jobs = [{ id: 3, kind: "provision", workspace_id: WS, payload: {}, attempts: 1, max_attempts: 5 }];
  const before = partnerCalls.length;
  const res = await call({ Authorization: `Bearer ${SECRET}` });
  assert.deepEqual(await res.json(), { claimed: 1, done: 1, retry: 0, failed: 0 });
  assert.equal(partnerCalls.length, before, "ready services are left alone");
  assert.equal(brands.length, 2);
});

test("a missing partner address fails that product with the reason and leaves the other ready", async () => {
  delete process.env.CAPYBAROAR_PARTNER_URL;
  try {
    db.tables.jobs = [db.tables.jobs[0]];
    const res = await call({ Authorization: `Bearer ${SECRET}` });
    // A missing address is a setting to fix, not a hiccup: the job stops and the service says why.
    assert.deepEqual(await res.json(), { claimed: 1, done: 0, retry: 0, failed: 1 });
    const cb = db.tables.services.find((s) => s.product === "capybaroar")!;
    assert.deepEqual([cb.status, cb.last_error], ["failed", "Capybaroar partner address is not set on the server."]);
    assert.equal(db.tables.services.find((s) => s.product === "arrowsterr")!.status, "ready");
  } finally {
    process.env.CAPYBAROAR_PARTNER_URL = "https://cb.test";
  }
});

test("no database settings or no 006_jobs.sql is a clear 500", async () => {
  auth.db = null;
  const res = await call({ Authorization: `Bearer ${SECRET}` });
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /SUPABASE_SECRET_KEY/);

  auth.db = db;
  delete db.rpcs.claim_jobs;
  const r2 = await call({ Authorization: `Bearer ${SECRET}` });
  assert.equal(r2.status, 500);
  assert.deepEqual(await r2.json(), { error: "Run supabase/006_jobs.sql in Supabase." });
});

test("Arrowsterr's 409 domain_taken alerts staff at once, even while Capybaroar's hiccup keeps the job retrying", async () => {
  answer = (host, method, path) => {
    if (host === "aw.test" && method === "POST" && path === "/api/partner/brands") return new Response(JSON.stringify({ error: { code: "domain_taken", message: "Another brand in this workspace already tracks anasbakery.com." } }), { status: 409 });
    if (host === "cb.test") return new Response(JSON.stringify({ error: { code: "unavailable", message: "Down." } }), { status: 503 });
    return null;
  };
  db.tables.jobs = [db.tables.jobs[0]];
  const logged: string[] = [];
  const was = console.error;
  console.error = (...a: unknown[]) => void logged.push(a.join(" "));
  try {
    const res = await call({ Authorization: `Bearer ${SECRET}` });
    assert.deepEqual(await res.json(), { claimed: 1, done: 0, retry: 1, failed: 0 });
  } finally {
    console.error = was;
  }
  const aw = db.tables.services.find((s) => s.product === "arrowsterr")!;
  assert.deepEqual([aw.status, aw.last_error], ["failed", "Another customer already tracks this website in SEO. We'll sort it out."]);
  assert.ok(logged.some((l) => l.startsWith(`Provision for workspace ${WS}: Another customer already tracks this website in SEO.`)), logged.join("\n"));
});

test("a workspace with no website: Arrowsterr waits, Capybaroar is made, the job is done", async () => {
  db.tables.workspaces[0].website = null;
  db.tables.jobs = [db.tables.jobs[0]];
  const res = await call({ Authorization: `Bearer ${SECRET}` });
  assert.deepEqual(await res.json(), { claimed: 1, done: 1, retry: 0, failed: 0 });
  assert.deepEqual(db.tables.services.map((s) => [s.product, s.status, s.last_error]), [["arrowsterr", "waiting", null], ["capybaroar", "ready", null]]);
  assert.ok(!partnerCalls.some((c) => c.includes("aw.test")), "no call to Arrowsterr");
  assert.equal(brands.find((b) => b.host === "cb.test")!.domain, null);
});

test("each tick fails approved changes whose call never finished (a restart), after 10 minutes", async () => {
  db.tables.jobs = [];
  const res = await call({ Authorization: `Bearer ${SECRET}` });
  assert.deepEqual(await res.json(), { claimed: 0, done: 0, retry: 0, failed: 0 });
  assert.deepEqual(stale, [{ p_older: "10 minutes" }]);
});

test("a tick goes on until the queue is empty, so a long queue doesn't wait for the next minute", async () => {
  db.tables.jobs = Array.from({ length: 23 }, (_, id) => ({ id, kind: "send_rockets", workspace_id: null, payload: {}, attempts: 0, max_attempts: 1 }));
  const was = console.error;
  console.error = () => {};
  try {
    const res = await call({ Authorization: `Bearer ${SECRET}` });
    assert.deepEqual(await res.json(), { claimed: 23, done: 0, retry: 0, failed: 23 });
  } finally {
    console.error = was;
  }
});

test("a job whose last try stopped with the server is told to staff", async () => {
  db.tables.jobs = [];
  db.rpcs.fail_lost_jobs = () => [{ id: 9, kind: "run_routine", workspace_id: WS, payload: {}, attempts: 1, max_attempts: 1 }];
  const logged: string[] = [];
  const was = console.error;
  console.error = (...a: unknown[]) => void logged.push(a.join(" "));
  try {
    assert.equal((await call({ Authorization: `Bearer ${SECRET}` })).status, 200);
  } finally {
    console.error = was;
  }
  assert.ok(logged.includes(`Job 9 (run_routine, workspace ${WS}) stopped with the server and won't run again on its own.`), logged.join("\n"));
});

test("each tick clears old jobs, and a problem there doesn't stop the jobs", async () => {
  let cleared = 0;
  db.rpcs.clear_old_jobs = () => (cleared++, 0);
  assert.equal((await call({ Authorization: `Bearer ${SECRET}` })).status, 200);
  assert.equal(cleared, 1);
  delete db.rpcs.clear_old_jobs;
  db.tables.jobs = [{ id: 3, kind: "provision", workspace_id: WS, payload: {}, attempts: 0, max_attempts: 5 }];
  assert.deepEqual(await (await call({ Authorization: `Bearer ${SECRET}` })).json(), { claimed: 1, done: 1, retry: 0, failed: 0 });
});

// ─────────────── long jobs ───────────────

/** A partner that answers when the test lets it. Each waiting call lands in `waiting`. */
function slowPartner() {
  const waiting: (() => void)[] = [];
  const real = globalThis.fetch;
  let slow = true;
  globalThis.fetch = (async (...a: Parameters<typeof fetch>) => {
    if (slow) await new Promise<void>((go) => waiting.push(go));
    return real(...a);
  }) as typeof fetch;
  return { waiting, stop: () => ((globalThis.fetch = real), (slow = false), waiting.splice(0).forEach((go) => go())) };
}
const settle = async () => {
  for (let i = 0; i < 200; i++) await Promise.resolve();
};

test("a job that takes 7 minutes is taken once, and only jobs that can start are taken, none after the tick's two minutes", async () => {
  mock.timers.enable({ apis: ["setInterval", "Date"], now: Date.parse("2026-12-18T10:00:00Z") });
  const slow = slowPartner();
  try {
    db.tables.jobs = [1, 2, 3, 4, 5, 6].map((id) => ({ id, kind: "provision", workspace_id: WS, payload: {}, attempts: 0, max_attempts: 5 }));
    const first = call({ Authorization: `Bearer ${SECRET}` });
    await settle();
    assert.deepEqual(db.tables.jobs.map((j) => j.attempts), [1, 1, 1, 1, 0, 0], "the two that can't start yet aren't held");
    for (let m = 0; m < 7; m++) {
      mock.timers.tick(60_000);
      await settle();
    }
    assert.ok(db.tables.jobs.slice(0, 4).every((j) => String(j.locked_until) > new Date().toISOString()), "still held after 7 minutes");
    for (let i = 0; i < 20; i++) {
      slow.waiting.splice(0).forEach((go) => go());
      await settle();
    }
    slow.stop();
    await first;
    assert.deepEqual(db.tables.jobs.map((j) => [j.attempts, Boolean(j.done_at), j.locked_until]), [...Array(4).fill([1, true, null]), ...Array(2).fill([0, false, undefined])]);
  } finally {
    slow.stop();
    mock.timers.reset();
  }
});

test("a result that comes after the job was taken again changes nothing", async () => {
  const slow = slowPartner();
  const was = console.error;
  console.error = () => {};
  try {
    db.tables.jobs = [db.tables.jobs[0]];
    const [job] = db.tables.jobs;
    const old = call({ Authorization: `Bearer ${SECRET}` });
    while (!slow.waiting.length) await new Promise((r) => setTimeout(r, 1));
    // The hold ran out and another worker took it.
    const theirs = { attempts: 2, run_id: "the-newer-run", locked_until: "2099-01-01T00:00:00.000Z", last_error: "newer" };
    Object.assign(job, theirs);
    slow.stop();
    await old;
    assert.deepEqual({ attempts: job.attempts, run_id: job.run_id, locked_until: job.locked_until, last_error: job.last_error, done: job.done_at }, { ...theirs, done: undefined });
  } finally {
    console.error = was;
    slow.stop();
  }
});
