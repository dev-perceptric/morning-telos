// The billing routes: checkout, customer portal and the Stripe webhook. Stripe is a fake behind globalThis.fetch,
// and any other address fails the test, so nothing reaches the real Stripe or Supabase.
// Run with: node --conditions=react-server --test tests/server/*.test.ts (part of npm test).

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { register } from "node:module";
import { beforeEach, test } from "node:test";
import { fakeDb } from "./fakeDb.ts";
import { auth } from "./stubs/serverAuth.ts";

register("./tsResolve.mjs", import.meta.url);

// Fake keys, only for this test process.
process.env.STRIPE_SECRET_KEY = "sk_test_fake";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_fake";
process.env.APP_URL = "https://app.test";

const webhook = await import("../../src/app/api/billing/webhook/route.ts");
const checkout = await import("../../src/app/api/billing/checkout/route.ts");
const portal = await import("../../src/app/api/billing/portal/route.ts");
const credits = await import("../../src/app/api/billing/credits/route.ts");
const { effectivePlan } = await import("../../src/lib/plans.ts");
const { creditsResetAt } = await import("../../src/lib/meter.ts");

// ─────────────── fake Stripe ───────────────

type Sub = {
  id: string;
  created: number;
  customer: string;
  status: string;
  schedule: string | null;
  metadata: Record<string, string>;
  items: { data: { id: string; price: { id: string; lookup_key: string | null }; current_period_start: number }[] };
};
const PRICES = [
  { id: "price_base_live", lookup_key: "morningtelos_base_month", unit_amount: 5900, recurring: { interval: "month" } },
  { id: "price_pro_live", lookup_key: "morningtelos_pro_month", unit_amount: 14900, recurring: { interval: "month" } },
  { id: "price_max_live", lookup_key: "morningtelos_max_month", unit_amount: 29500, recurring: { interval: "month" } },
  { id: "price_credits_1000", lookup_key: "morningtelos_credits_1000", unit_amount: 2000, recurring: null },
  { id: "price_credits_5000", lookup_key: "morningtelos_credits_5000", unit_amount: 9000, recurring: null },
];
const priceOf = (plan: string) => PRICES.find((p) => p.lookup_key === `morningtelos_${plan}_month`) ?? { id: "price_other", lookup_key: null };
const PERIOD = 1_790_000_000; // a period start, in Unix seconds
const subOf = (id: string, plan: string, o: Partial<Sub> = {}): Sub => ({
  id,
  created: 1_780_000_000,
  customer: "cus_1",
  status: "active",
  schedule: null,
  metadata: { workspace_id: "ws1" },
  items: { data: [{ id: `si_${id}`, price: priceOf(plan), current_period_start: PERIOD }] },
  ...o,
});

let subs: Map<string, Sub>;
let calls: { method: string; path: string; body: URLSearchParams }[];
/** Checkout pages opened with the fake Stripe. */
let pages: { id: string; url: string; mode: string; customer: string; status: string }[];
/** The customer's card turns down the next charge. */
let declined = false;
/** Set to answer a call instead of the fake below, like an outage. Null passes it on. */
let stub: ((method: string, path: string) => Response | null) | null = null;
const outage = () => new Response(JSON.stringify({ error: { message: "An unknown error occurred" } }), { status: 500 });

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (url.hostname !== "api.stripe.com") throw new Error(`test tried to reach ${url.hostname}`);
  assert.equal(new Headers(init?.headers).get("authorization"), "Bearer sk_test_fake");
  const method = init?.method ?? "GET";
  const path = url.pathname.replace(/^\/v1\//, "");
  const body = method === "GET" ? url.searchParams : new URLSearchParams(String(init?.body ?? ""));
  calls.push({ method, path, body });
  const stubbed = stub?.(method, path);
  if (stubbed) return stubbed;
  const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
  // Like Stripe's list: the customer's subscriptions that aren't canceled, newest first.
  if (method === "GET" && path === "subscriptions") return ok({ data: [...subs.values()].filter((s) => s.customer === body.get("customer") && s.status !== "canceled").sort((a, b) => b.created - a.created) });
  if (method === "GET" && path === "checkout/sessions") return ok({ data: pages.filter((p) => p.customer === body.get("customer") && p.status === body.get("status")) });
  const expire = path.match(/^checkout\/sessions\/(\w+)\/expire$/);
  if (expire) {
    const page = pages.find((p) => p.id === expire[1])!;
    if (page.status !== "open") return new Response(JSON.stringify({ error: { message: "Only Checkout Sessions with a status in [\"open\"] can be expired." } }), { status: 400 });
    page.status = "expired";
    return ok(page);
  }
  if (method === "GET" && path === "prices") return ok({ data: PRICES.filter((p) => p.lookup_key === body.get("lookup_keys[0]")) });
  const sub = path.match(/^subscriptions\/(\w+)$/);
  if (sub && method === "GET") return subs.has(sub[1]) ? ok(subs.get(sub[1])) : new Response(JSON.stringify({ error: { message: "No such subscription" } }), { status: 404 });
  if (sub && method === "POST" && !body.has("items[0][price]")) return ok(subs.get(sub[1]));
  if (sub && method === "POST") {
    const s = subs.get(sub[1])!;
    const price = PRICES.find((p) => p.id === body.get("items[0][price]"))!;
    // Like Stripe's pending_if_incomplete: the old price stays until the invoice is paid.
    if (declined) {
      const held = body.get("payment_behavior") === "pending_if_incomplete";
      if (!held) subs.set(s.id, { ...s, status: "past_due", items: { data: [{ id: `si_${s.id}`, price, current_period_start: PERIOD }] } });
      return ok(held ? { ...s, pending_update: { expires_at: PERIOD, subscription_items: [{ price }] }, latest_invoice: { hosted_invoice_url: "https://invoice.stripe.test/i/1" } } : subs.get(s.id));
    }
    const updated = { ...s, items: { data: [{ id: `si_${s.id}`, price, current_period_start: PERIOD }] } };
    subs.set(s.id, updated);
    return ok(updated);
  }
  if (path === "customers") return ok({ id: "cus_new" });
  if (path === "checkout/sessions") {
    const page = { id: `cs_${pages.length + 1}`, url: `https://checkout.stripe.test/c/${pages.length + 1}`, mode: body.get("mode")!, customer: body.get("customer")!, status: "open" };
    pages.push(page);
    return ok(page);
  }
  if (path === "billing_portal/sessions") return ok({ url: "https://billing.stripe.test/p/1" });
  if (/^subscription_schedules\/\w+\/release$/.test(path)) return ok({});
  throw new Error(`fake Stripe has no ${method} ${path}`);
}) as typeof fetch;

// ─────────────── a fake database with one workspace ───────────────

let db: ReturnType<typeof fakeDb>;
const ws = () => db.tables.workspaces[0];

beforeEach(() => {
  declined = false;
  subs = new Map();
  calls = [];
  pages = [];
  stub = null;
  db = fakeDb({ stripe_events: ["id"] });
  db.tables.workspaces = [
    { id: "ws1", name: "Ana's Bakery", plan: "trial", status: "trialing", trial_ends_at: new Date(Date.now() - 864e5).toISOString(), period_start: "2026-01-01T00:00:00.000Z", stripe_customer_id: null, stripe_subscription_id: null },
  ];
  auth.db = db;
  auth.roles = new Map([
    ["owner1:ws1", "owner"],
    ["admin1:ws1", "admin"],
  ]);
});

const sign = (raw: string, secret = "whsec_test_fake", t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex")}`;
function hook(event: unknown, signature?: string | null) {
  const raw = JSON.stringify(event);
  const headers: Record<string, string> = {};
  if (signature !== null) headers["stripe-signature"] = signature ?? sign(raw);
  return webhook.POST(new Request("https://app.test/api/billing/webhook", { method: "POST", body: raw, headers }));
}
const subEvent = (id: string, type: string, object: unknown) => ({ id, type, data: { object } });
const wsWrites = () => db.writes.filter((w) => w.table === "workspaces");

// ─────────────── webhook ───────────────

test("webhook: refuses a missing, wrong or old signature, and writes nothing", async () => {
  const e = subEvent("evt_sig", "customer.subscription.updated", subOf("sub_1", "pro"));
  const raw = JSON.stringify(e);
  assert.equal((await hook(e, null)).status, 400);
  assert.equal((await hook(e, sign(raw, "whsec_wrong"))).status, 400);
  assert.equal((await hook(e, sign(raw, "whsec_test_fake", Math.floor(Date.now() / 1000) - 3600))).status, 400);
  assert.equal((await hook(e, sign(JSON.stringify({ ...e, id: "evt_other" })))).status, 400);
  assert.equal(db.writes.length, 0);
  assert.equal(calls.length, 0);
});

test("webhook: re-reads the subscription, so an out-of-date event can't set the wrong plan", async () => {
  // The event still says 4,000 credits, but the customer has since moved to 10,000.
  subs.set("sub_1", subOf("sub_1", "pro"));
  const res = await hook(subEvent("evt_1", "customer.subscription.updated", subOf("sub_1", "base")));
  assert.equal(res.status, 200);
  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.path}`),
    // Once to save it, and once more in case it changed in the meantime.
    ["GET subscriptions/sub_1", "GET subscriptions/sub_1"],
  );
  assert.equal(ws().plan, "pro");
  assert.equal(ws().status, "active");
  assert.equal(ws().stripe_subscription_id, "sub_1");
  assert.equal(ws().stripe_customer_id, "cus_1");
  assert.equal(ws().period_start, new Date(PERIOD * 1000).toISOString());
  assert.equal(effectivePlan(ws() as never).plan, "pro");
});

test("webhook: ignores a repeated event id", async () => {
  subs.set("sub_1", subOf("sub_1", "base"));
  const e = subEvent("evt_twice", "invoice.paid", { id: "in_1", subscription: "sub_1" });
  assert.equal((await hook(e)).status, 200);
  assert.equal(ws().plan, "base");
  const writesAfterFirst = wsWrites().length;
  const callsAfterFirst = calls.length;
  // Stripe sends it again, after the plan changed some other way.
  ws().plan = "pro";
  const again = await hook(e);
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), { received: true, duplicate: true });
  assert.equal(wsWrites().length, writesAfterFirst);
  assert.equal(calls.length, callsAfterFirst);
  assert.equal(ws().plan, "pro");
  assert.deepEqual(db.tables.stripe_events.map((r) => r.id), ["evt_twice"]);
});

test("webhook: an older subscription never undoes the current one", async () => {
  Object.assign(ws(), { plan: "pro", status: "active", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_new" });
  subs.set("sub_new", subOf("sub_new", "pro", { created: 1_785_000_000 }));
  subs.set("sub_old", subOf("sub_old", "base", { created: 1_780_000_000 }));
  assert.equal((await hook(subEvent("evt_old", "customer.subscription.updated", subs.get("sub_old")))).status, 200);
  assert.equal((await hook(subEvent("evt_old_gone", "customer.subscription.deleted", { ...subs.get("sub_old"), status: "canceled" }))).status, 200);
  assert.equal(wsWrites().length, 0);
  assert.deepEqual([ws().plan, ws().stripe_subscription_id], ["pro", "sub_new"]);
});

test("webhook: a canceled plan ends, and after the trial the workspace is expired", async () => {
  Object.assign(ws(), { plan: "pro", status: "active", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" });
  // A deleted subscription can't be read back, so the event's own copy is used.
  assert.equal((await hook(subEvent("evt_del", "customer.subscription.deleted", subOf("sub_1", "pro", { status: "canceled" })))).status, 200);
  assert.equal(calls.filter((c) => c.path === "subscriptions/sub_1").length, 0);
  assert.equal(ws().status, "canceled");
  assert.equal(ws().stripe_subscription_id, null);
  assert.equal(effectivePlan(ws() as never).plan, "expired");
});

test("webhook: an update read just before the plan was canceled doesn't bring the plan back", async () => {
  Object.assign(ws(), { plan: "base", status: "active", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" });
  subs.set("sub_1", subOf("sub_1", "base"));
  // The update's save is slow, and the cancel arrives and is saved while it waits.
  const from = db.from;
  let wait: Promise<void> | null = null;
  db.from = ((name: string) => {
    const q = from(name);
    const update = q.update;
    q.update = (p) => {
      if (name === "workspaces" && p.status === "active" && !wait) {
        const canceled = subOf("sub_1", "base", { status: "canceled" });
        subs.set("sub_1", canceled);
        wait = hook(subEvent("evt_cancel", "customer.subscription.deleted", canceled)).then(() => {});
        const run = q.then;
        q.then = (ok, bad) => wait!.then(() => run(ok, bad));
      }
      return update(p);
    };
    return q;
  }) as typeof from;
  assert.equal((await hook(subEvent("evt_slow", "customer.subscription.updated", { id: "sub_1" }))).status, 200);
  assert.ok(wait);
  assert.deepEqual([ws().status, ws().stripe_subscription_id], ["canceled", null]);
  assert.equal(effectivePlan(ws() as never).plan, "expired");
});

test("webhook: a failed payment keeps the plan while Stripe retries", async () => {
  Object.assign(ws(), { plan: "base", status: "active", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" });
  subs.set("sub_1", subOf("sub_1", "base", { status: "past_due" }));
  const invoice = { id: "in_2", parent: { subscription_details: { subscription: "sub_1" } } };
  assert.equal((await hook(subEvent("evt_fail", "invoice.payment_failed", invoice))).status, 200);
  assert.equal(ws().status, "past_due");
  assert.equal(effectivePlan(ws() as never).plan, "base");
});

test("webhook: checkout finds the workspace from the session when the subscription has no workspace id", async () => {
  ws().stripe_customer_id = "cus_1";
  subs.set("sub_1", subOf("sub_1", "base", { metadata: {} }));
  const session = { id: "cs_1", mode: "subscription", subscription: "sub_1", customer: "cus_1", client_reference_id: "ws1" };
  assert.equal((await hook(subEvent("evt_cs", "checkout.session.completed", session))).status, 200);
  assert.deepEqual([ws().plan, ws().status, ws().stripe_subscription_id], ["base", "active", "sub_1"]);
});

test("webhook: a price with no Morning Telos lookup key keeps the plan", async () => {
  subs.set("sub_1", subOf("sub_1", "other"));
  assert.equal((await hook(subEvent("evt_odd", "customer.subscription.created", subs.get("sub_1")))).status, 200);
  assert.equal(ws().plan, "trial");
});

test("webhook: never moves a subscription onto another customer's workspace", async () => {
  ws().stripe_customer_id = "cus_someone_else";
  subs.set("sub_1", subOf("sub_1", "pro"));
  assert.equal((await hook(subEvent("evt_x", "customer.subscription.created", subs.get("sub_1")))).status, 200);
  assert.equal(wsWrites().length, 0);
  assert.equal(ws().plan, "trial");
});

test("webhook: a failure answers 500 and removes the mark, so Stripe's retry runs it", async () => {
  subs.set("sub_1", subOf("sub_1", "pro"));
  const e = subEvent("evt_retry", "customer.subscription.updated", subs.get("sub_1"));
  db.failNext.set("workspaces", "database is down");
  const res = await hook(e);
  assert.equal(res.status, 500);
  assert.equal(db.tables.stripe_events.length, 0);
  assert.equal((await hook(e)).status, 200);
  assert.equal(ws().plan, "pro");
});

test("webhook: skips events it doesn't handle", async () => {
  const res = await hook(subEvent("evt_skip", "customer.created", { id: "cus_1" }));
  assert.equal(res.status, 200);
  assert.equal(db.writes.length, 0);
});

// ─────────────── top-ups ───────────────

const paidPack = (id: string, pack: string, o: Record<string, unknown> = {}) => ({
  id,
  object: "checkout.session",
  mode: "payment",
  payment_status: "paid",
  customer: "cus_1",
  client_reference_id: "ws1",
  metadata: { workspace_id: "ws1", credit_pack: pack },
  ...o,
});

test("webhook: a paid top-up adds its credits once, keyed on the Checkout session, and never touches the plan", async () => {
  const added: Record<string, unknown>[] = [];
  const refs = new Set<string>();
  db.rpcs.ai_credit_topup = (args) => {
    added.push(args);
    if (refs.has(String(args.p_ref))) return false;
    refs.add(String(args.p_ref));
    return true;
  };
  const res = await hook(subEvent("evt_pack", "checkout.session.completed", paidPack("cs_1", "5000")));
  assert.equal(res.status, 200);
  assert.deepEqual(added, [{ p_ws: "ws1", p_usd: 25, p_credits: 5000, p_ref: "cs_1" }]);
  // No subscription is read and the plan stays as it was.
  assert.equal(calls.length, 0);
  assert.equal(wsWrites().length, 0);
  assert.equal(ws().plan, "trial");
  // The same session again under a new event id: the database adds nothing the second time.
  assert.equal((await hook(subEvent("evt_pack_again", "checkout.session.async_payment_succeeded", paidPack("cs_1", "5000")))).status, 200);
  assert.equal(added.length, 2);
  assert.equal(refs.size, 1);
  // The same event id again never reaches the database at all.
  assert.deepEqual(await (await hook(subEvent("evt_pack", "checkout.session.completed", paidPack("cs_1", "5000")))).json(), { received: true, duplicate: true });
  assert.equal(added.length, 2);
});

test("webhook: a top-up cut off halfway is finished by Stripe's next try, and its credits are added once", async () => {
  const refs = new Set<string>();
  db.rpcs.ai_credit_topup = (args) => (refs.has(String(args.p_ref)) ? false : (refs.add(String(args.p_ref)), true));
  // The server stopped after the event was marked and before the credits were added.
  db.tables.stripe_events = [{ id: "evt_cut", type: "checkout.session.completed", done_at: null }];
  const e = subEvent("evt_cut", "checkout.session.completed", paidPack("cs_cut", "1000"));
  assert.deepEqual(await (await hook(e)).json(), { received: true });
  assert.deepEqual([...refs], ["cs_cut"]);
  assert.ok(db.tables.stripe_events[0].done_at);
  assert.deepEqual(await (await hook(e)).json(), { received: true, duplicate: true });
});

test("webhook: an unpaid or unknown pack adds nothing; a database error answers 500 so Stripe retries", async () => {
  let n = 0;
  db.rpcs.ai_credit_topup = () => (n++, true);
  assert.equal((await hook(subEvent("evt_unpaid", "checkout.session.completed", paidPack("cs_2", "1000", { payment_status: "unpaid" })))).status, 200);
  assert.equal((await hook(subEvent("evt_odd", "checkout.session.completed", paidPack("cs_3", "77")))).status, 200);
  assert.equal(n, 0);
  assert.equal(calls.length, 0);
  db.rpcs.ai_credit_topup = () => {
    throw new Error("database down");
  };
  assert.equal((await hook(subEvent("evt_fail", "checkout.session.completed", paidPack("cs_4", "1000")))).status, 500);
  assert.equal(db.tables.stripe_events.some((r) => r.id === "evt_fail"), false);
});

// ─────────────── checkout and portal ───────────────

const post = (route: { POST: (r: Request) => Promise<Response> }, user: string | null, body: unknown) =>
  route.POST(new Request("https://app.test/api/billing/x", { method: "POST", body: JSON.stringify(body), headers: user ? { authorization: `Bearer ${user}` } : {} }));

test("checkout: only the owner can pick a plan", async () => {
  assert.equal((await post(checkout, null, { workspaceId: "ws1", plan: "pro" })).status, 401);
  assert.equal((await post(checkout, "admin1", { workspaceId: "ws1", plan: "pro" })).status, 403);
  assert.equal((await post(checkout, "stranger", { workspaceId: "ws1", plan: "pro" })).status, 403);
  assert.equal((await post(checkout, "owner1", { workspaceId: "ws1", plan: "trial" })).status, 400);
  assert.equal((await post(checkout, "owner1", { workspaceId: "ws1", plan: "enterprise" })).status, 400);
  assert.equal(calls.length, 0);
  assert.equal(db.writes.length, 0);
});

test("checkout: finds the price by lookup key, makes the customer once and opens Checkout", async () => {
  const res = await post(checkout, "owner1", { workspaceId: "ws1", plan: "base" });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { url: "https://checkout.stripe.test/c/1" });
  const lookup = calls.find((c) => c.path === "prices")!;
  assert.equal(lookup.body.get("lookup_keys[0]"), "morningtelos_base_month");
  const customer = calls.find((c) => c.path === "customers")!;
  assert.equal(customer.body.get("metadata[workspace_id]"), "ws1");
  assert.equal(ws().stripe_customer_id, "cus_new");
  const session = calls.find((c) => c.path === "checkout/sessions")!.body;
  assert.equal(session.get("mode"), "subscription");
  assert.equal(session.get("customer"), "cus_new");
  assert.equal(session.get("client_reference_id"), "ws1");
  assert.equal(session.get("line_items[0][price]"), "price_base_live");
  assert.equal(session.get("subscription_data[metadata][workspace_id]"), "ws1");
  assert.equal(session.get("success_url"), "https://app.test/billing?checkout=done");
  // The plan itself changes only when the webhook hears from Stripe.
  assert.equal(ws().plan, "trial");

  calls = [];
  assert.equal((await post(checkout, "owner1", { workspaceId: "ws1", plan: "pro" })).status, 200);
  assert.equal(calls.filter((c) => c.path === "customers").length, 0);
  assert.equal(calls.find((c) => c.path === "checkout/sessions")!.body.get("line_items[0][price]"), "price_pro_live");
});

test("checkout: with a live subscription, switches its price instead of making a second one", async () => {
  Object.assign(ws(), { plan: "base", status: "active", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" });
  subs.set("sub_1", subOf("sub_1", "base", { schedule: "sub_sched_1" }));
  const res = await post(checkout, "owner1", { workspaceId: "ws1", plan: "pro" });
  assert.deepEqual(await res.json(), { changed: true, plan: "pro" });
  assert.ok(calls.some((c) => c.path === "subscription_schedules/sub_sched_1/release"));
  const [update, rest] = calls.filter((c) => c.method === "POST" && c.path === "subscriptions/sub_1").map((c) => c.body);
  assert.equal(update.get("items[0][price]"), "price_pro_live");
  assert.deepEqual([...rest], [["cancel_at_period_end", "false"], ["metadata[workspace_id]", "ws1"]]);
  assert.equal(update.get("proration_behavior"), "always_invoice");
  assert.equal(calls.filter((c) => c.path === "checkout/sessions").length, 0);
  assert.equal(ws().plan, "pro");
});

test("checkout: a bigger plan waits for its payment, so a declined card keeps the old one", async () => {
  Object.assign(ws(), { plan: "base", status: "active", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" });
  subs.set("sub_1", subOf("sub_1", "base"));
  declined = true;
  const res = await post(checkout, "owner1", { workspaceId: "ws1", plan: "max" });
  assert.deepEqual(await res.json(), { url: "https://invoice.stripe.test/i/1" }, "the page where the owner can pay it");
  assert.deepEqual([ws().plan, ws().status, effectivePlan(ws() as never).aiAllowance], ["base", "active", 20]);
  // Nothing else about the plan changes until then, like a cancel the owner had asked for.
  const posts = calls.filter((c) => c.method === "POST" && c.path === "subscriptions/sub_1");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].body.get("payment_behavior"), "pending_if_incomplete");
  assert.equal(posts[0].body.has("cancel_at_period_end"), false);
  // Paid later: Stripe applies the change and tells us.
  subs.set("sub_1", subOf("sub_1", "max"));
  assert.equal((await hook(subEvent("evt_applied", "customer.subscription.pending_update_applied", subs.get("sub_1")))).status, 200);
  assert.equal(ws().plan, "max");
});

test("checkout: a plan on hold for an unpaid bill says what to do, and changes nothing", async () => {
  for (const status of ["unpaid", "paused", "incomplete"]) {
    Object.assign(ws(), { plan: "base", status, stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" });
    subs.set("sub_1", subOf("sub_1", "base", { status }));
    calls = [];
    const res = await post(checkout, "owner1", { workspaceId: "ws1", plan: "pro" });
    assert.equal(res.status, 409, status);
    assert.match((await res.json()).error, /on hold.*Manage billing/);
    assert.equal(calls.filter((c) => c.method === "POST").length, 0);
    assert.equal(ws().plan, "base");
  }
});

const buy = () => checkout.POST(new Request("https://app.test/api/billing/checkout", { method: "POST", headers: { Authorization: "Bearer owner1" }, body: JSON.stringify({ workspaceId: "ws1", plan: "base" }) }));
const sessionTrialEnd = () => calls.filter((c) => c.method === "POST" && c.path === "checkout/sessions").at(-1)!.body.get("subscription_data[trial_end]");
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const unix = (iso: string) => Math.floor(Date.parse(iso) / 1000);

test("checkout: a first plan keeps the trial's free days, and never fewer than Stripe allows", async () => {
  ws().trial_ends_at = inHours(200);
  assert.equal((await buy()).status, 200);
  assert.equal(Number(sessionTrialEnd()), unix(ws().trial_ends_at as string));
  // The last 2 days: 49 hours from now.
  ws().trial_ends_at = inHours(1);
  await buy();
  const left = Number(sessionTrialEnd()) - Date.now() / 1000;
  assert.ok(left > 48.9 * 3600 && left <= 49 * 3600, `${left / 3600} hours`);
  // A first payment that never went through isn't a plan.
  Object.assign(ws(), { plan: "base", status: "incomplete_expired", trial_ends_at: inHours(200) });
  await buy();
  assert.ok(sessionTrialEnd());
});

test("checkout: charges at once when the trial is over or the workspace had a plan before", async () => {
  await buy();
  assert.equal(sessionTrialEnd(), null);
  Object.assign(ws(), { plan: "base", status: "canceled", trial_ends_at: inHours(200) });
  await buy();
  assert.equal(sessionTrialEnd(), null, "no second trial");
});

test("webhook: a plan picked during the trial counts as paid, then follows Stripe", async () => {
  ws().trial_ends_at = inHours(1);
  const end = unix(inHours(49));
  const step = async (n: number, status: string) => {
    subs.set("sub_1", { ...subOf("sub_1", "base", { status }), trial_end: end } as Sub);
    assert.equal((await hook(subEvent(`evt_t${n}`, n ? "invoice.paid" : "customer.subscription.created", n ? { subscription: "sub_1", amount_paid: 0 } : { id: "sub_1" }))).status, 200);
    return effectivePlan(ws() as never);
  };
  const free = await step(0, "trialing");
  assert.deepEqual([free.plan, free.paid, free.trial, free.aiAllowance], ["base", true, false, 5], "the trial's AI until the first charge");
  assert.equal(unix(ws().trial_ends_at as string), end, "the day shown is Stripe's");
  assert.equal((await step(1, "active")).aiAllowance, 20);
  assert.equal((await step(2, "past_due")).plan, "base");
  await step(3, "canceled");
  assert.deepEqual([ws().plan, ws().status, ws().stripe_subscription_id], ["base", "canceled", null]);
});

test("portal: only the owner, and only after a plan was picked", async () => {
  assert.equal((await post(portal, "admin1", { workspaceId: "ws1" })).status, 403);
  assert.equal((await post(portal, null, { workspaceId: "ws1" })).status, 401);
  const none = await post(portal, "owner1", { workspaceId: "ws1" });
  assert.equal(none.status, 400);
  assert.equal(calls.length, 0);
  ws().stripe_customer_id = "cus_1";
  const res = await post(portal, "owner1", { workspaceId: "ws1" });
  assert.deepEqual(await res.json(), { url: "https://billing.stripe.test/p/1" });
  const session = calls.find((c) => c.path === "billing_portal/sessions")!.body;
  assert.equal(session.get("customer"), "cus_1");
  assert.equal(session.get("return_url"), "https://app.test/billing");
});

// ─────────────── one subscription per workspace ───────────────

const opened = () => calls.filter((c) => c.method === "POST" && c.path === "checkout/sessions").length;
const live = () => pages.filter((p) => p.status === "open").map((p) => p.id);

test("checkout: when Stripe can't be read, no second checkout opens", async () => {
  Object.assign(ws(), { plan: "base", status: "active", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" });
  subs.set("sub_1", subOf("sub_1", "base"));
  stub = (m, p) => (m === "GET" && p.startsWith("subscriptions") ? outage() : null);
  const res = await post(checkout, "owner1", { workspaceId: "ws1", plan: "pro" });
  assert.equal(res.status, 500);
  assert.equal(opened(), 0);
  assert.equal(ws().plan, "base");
});

test("checkout: a subscription Stripe has and the workspace doesn't know yet is changed, and no second one is made", async () => {
  ws().stripe_customer_id = "cus_1";
  subs.set("sub_1", subOf("sub_1", "base"));
  assert.deepEqual(await (await post(checkout, "owner1", { workspaceId: "ws1", plan: "pro" })).json(), { changed: true, plan: "pro" });
  assert.equal(opened(), 0);
  assert.deepEqual([ws().plan, ws().stripe_subscription_id], ["pro", "sub_1"]);
});

test("checkout: a canceled subscription, or one Stripe no longer has, opens a new checkout", async () => {
  Object.assign(ws(), { plan: "base", status: "active", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_gone" });
  assert.equal((await buy()).status, 200);
  subs.set("sub_gone", subOf("sub_gone", "base", { status: "canceled" }));
  assert.equal((await buy()).status, 200);
  assert.equal(opened(), 2);
});

test("checkout: opening a plan checkout closes the older ones, and leaves a credits checkout open", async () => {
  Object.assign(ws(), { plan: "pro", status: "active", stripe_customer_id: "cus_1" });
  assert.equal((await post(credits, "owner1", { workspaceId: "ws1", pack: "1000" })).status, 200);
  assert.equal((await buy()).status, 200);
  assert.deepEqual(await (await buy()).json(), { url: "https://checkout.stripe.test/c/3" });
  assert.deepEqual(live(), ["cs_1", "cs_3"]);
});

test("checkout: a payment made in another tab at the same moment is found, and the new page is closed", async () => {
  ws().stripe_customer_id = "cus_1";
  // The other tab's payment goes through while this page is being made.
  stub = (m, p) => {
    if (m === "POST" && p === "checkout/sessions") subs.set("sub_1", subOf("sub_1", "base"));
    return null;
  };
  assert.deepEqual(await (await post(checkout, "owner1", { workspaceId: "ws1", plan: "pro" })).json(), { changed: true, plan: "pro" });
  assert.deepEqual(live(), []);
  assert.deepEqual([...subs.keys()], ["sub_1"]);
});

test("webhook: when one of two subscriptions ends, the workspace keeps the plan that still bills", async () => {
  Object.assign(ws(), { plan: "pro", status: "active", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_new" });
  subs.set("sub_old", subOf("sub_old", "base", { created: 1_780_000_000 }));
  subs.set("sub_new", subOf("sub_new", "pro", { created: 1_785_000_000, status: "canceled" }));
  assert.equal((await hook(subEvent("evt_end", "customer.subscription.deleted", subs.get("sub_new")))).status, 200);
  assert.deepEqual([ws().plan, ws().status, ws().stripe_subscription_id], ["base", "active", "sub_old"]);
});

test("webhook: when Stripe can't be read, an older subscription doesn't replace the current one", async () => {
  Object.assign(ws(), { plan: "pro", status: "active", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_new" });
  subs.set("sub_new", subOf("sub_new", "pro", { created: 1_785_000_000 }));
  subs.set("sub_old", subOf("sub_old", "base"));
  stub = (_m, p) => (p === "subscriptions/sub_new" ? outage() : null);
  const e = subEvent("evt_o", "customer.subscription.updated", subs.get("sub_old"));
  assert.equal((await hook(e)).status, 500, "Stripe sends it again");
  assert.deepEqual([ws().plan, ws().stripe_subscription_id], ["pro", "sub_new"]);
});

// ─────────────── buying credits ───────────────

test("credits: only the owner of a paid plan can buy, and only a pack we sell", async () => {
  Object.assign(ws(), { plan: "base", status: "active" });
  assert.equal((await post(credits, null, { workspaceId: "ws1", pack: "1000" })).status, 401);
  assert.equal((await post(credits, "admin1", { workspaceId: "ws1", pack: "1000" })).status, 403);
  assert.equal((await post(credits, "stranger", { workspaceId: "ws1", pack: "1000" })).status, 403);
  assert.equal((await post(credits, "owner1", { workspaceId: "ws1", pack: "250" })).status, 400);
  // The trial picks a plan first.
  Object.assign(ws(), { plan: "trial", status: "trialing", trial_ends_at: new Date(Date.now() + 5 * 864e5).toISOString() });
  const trial = await post(credits, "owner1", { workspaceId: "ws1", pack: "1000" });
  assert.equal(trial.status, 400);
  assert.match((await trial.json()).error, /Pick a plan first/);
  assert.equal(calls.length, 0);
  assert.equal(db.writes.length, 0);
});

test("credits: opens a one-time Checkout for the pack's price, with the workspace and pack in the metadata", async () => {
  Object.assign(ws(), { plan: "pro", status: "active", stripe_customer_id: "cus_1" });
  const res = await post(credits, "owner1", { workspaceId: "ws1", pack: "5000" });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { url: "https://checkout.stripe.test/c/1" });
  assert.equal(calls.find((c) => c.path === "prices")!.body.get("lookup_keys[0]"), "morningtelos_credits_5000");
  // The customer already exists, so none is made.
  assert.equal(calls.filter((c) => c.path === "customers").length, 0);
  const session = calls.find((c) => c.path === "checkout/sessions")!.body;
  assert.equal(session.get("mode"), "payment");
  assert.equal(session.get("customer"), "cus_1");
  assert.equal(session.get("line_items[0][price]"), "price_credits_5000");
  assert.equal(session.get("metadata[workspace_id]"), "ws1");
  assert.equal(session.get("metadata[credit_pack]"), "5000");
  assert.equal(session.get("payment_intent_data[metadata][credit_pack]"), "5000");
  assert.equal(session.get("success_url"), "https://app.test/billing?credits=done");
  assert.equal(session.get("subscription_data[metadata][workspace_id]"), null);
});

// ─────────────── usage ───────────────

const usage = await import("../../src/app/api/billing/usage/route.ts");

test("usage: anyone in the workspace sees this period's AI use, never the Stripe ids", async () => {
  auth.roles.set("viewer1:ws1", "viewer");
  const asked: Record<string, unknown>[] = [];
  db.rpcs.ai_spend = (args) => (asked.push(args), 1.234);
  db.rpcs.ai_topup_balance = () => 0;
  Object.assign(ws(), { trial_ends_at: new Date(Date.now() + 10 * 864e5).toISOString(), stripe_customer_id: "cus_1" });
  const res = await post(usage, "viewer1", { workspaceId: "ws1" });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.plan, "trial");
  assert.equal(out.used, 1.23);
  assert.equal(out.allowance, 5);
  assert.equal(out.percent, 25);
  assert.equal(out.hasBilling, true);
  // In credits: $1.234 of the trial's $5 is 246 used, so 753 of 1,000 left, until the trial ends. No top-ups on the trial.
  assert.deepEqual(out.credits, { monthly: 1000, monthlyLeft: 753, topup: 0, resetsAt: ws().trial_ends_at, canBuy: false, trial: true });
  assert.equal(JSON.stringify(out).includes("cus_1"), false);
  assert.equal(asked[0].p_ws, "ws1");
  assert.equal(db.writes.length, 0);
  assert.equal(calls.length, 0);
});

test("usage: a paid plan shows its monthly credits, the top-up credits left and when the month resets", async () => {
  auth.roles.set("viewer1:ws1", "viewer");
  db.rpcs.ai_spend = () => 20;
  const balance: unknown[] = [];
  db.rpcs.ai_topup_balance = (args) => (balance.push(args.p_ws), 7.5);
  const start = new Date(Date.now() - 3 * 864e5);
  Object.assign(ws(), { plan: "base", status: "active", period_start: start.toISOString() });
  const out = await (await post(usage, "viewer1", { workspaceId: "ws1" })).json();
  assert.deepEqual(out.credits, { monthly: 4000, monthlyLeft: 0, topup: 1500, resetsAt: creditsResetAt(ws()), canBuy: true, trial: false });
  assert.equal(out.percent, 100);
  assert.deepEqual(balance, ["ws1"]);
  // A balance that can't be read is an error, not zero.
  db.rpcs.ai_topup_balance = () => {
    throw new Error("down");
  };
  assert.equal((await post(usage, "viewer1", { workspaceId: "ws1" })).status, 500);
});

test("usage: strangers and signed-out people get nothing; the internal plan has no meter", async () => {
  db.rpcs.ai_spend = () => 3;
  db.rpcs.ai_topup_balance = () => 0;
  assert.equal((await post(usage, null, { workspaceId: "ws1" })).status, 401);
  assert.equal((await post(usage, "stranger", { workspaceId: "ws1" })).status, 403);
  Object.assign(ws(), { plan: "internal" });
  const out = await (await post(usage, "owner1", { workspaceId: "ws1" })).json();
  assert.equal(out.allowance, null);
  assert.equal(out.percent, 0);
});

test("checkout and portal: with no Stripe key on the server, the owner gets one polite line, never the key's name", async () => {
  const key = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  try {
    for (const route of [checkout, portal, credits]) {
      const res = await post(route, "owner1", { workspaceId: "ws1", plan: "base" });
      assert.equal(res.status, 503);
      const { error } = (await res.json()) as { error: string };
      assert.match(error, /Payments aren't turned on yet/);
      assert.doesNotMatch(error, /STRIPE|key|server/i);
    }
    assert.equal(calls.length, 0);
  } finally {
    process.env.STRIPE_SECRET_KEY = key;
  }
});

// ─────────────── the meter's database side (src/lib/aiUsageDb.ts) ───────────────

const { meterCall, topupBalance } = await import("../../src/lib/aiUsageDb.ts");

test("meterCall pays each call against the workspace's own window and monthly allowance", async () => {
  const sent: Record<string, unknown>[] = [];
  db.rpcs.ai_record_usage = (args) => (sent.push(args), 0.25);
  Object.assign(ws(), { plan: "pro", status: "active", period_start: "2026-11-05T00:00:00.000Z" });
  const row = { workspace_id: "ws1", thread_id: null, agent: null, model: "claude-haiku-5-5", input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: 0.3 };
  assert.equal(await meterCall(db as never, row, Date.parse("2026-11-20T00:00:00Z")), 0.25);
  assert.deepEqual(sent, [{ p_row: row, p_since: "2026-11-05T00:00:00.000Z", p_allowance: 50 }]);
  // A failed save throws, so callers can log it.
  db.rpcs.ai_record_usage = () => {
    throw new Error("down");
  };
  await assert.rejects(meterCall(db as never, row), /down/);
});

test("topupBalance reads the workspace's top-up dollars, and a bad answer is 0", async () => {
  db.rpcs.ai_topup_balance = (args) => (args.p_ws === "ws1" ? "7.5" : null);
  assert.equal(await topupBalance(db as never, "ws1"), 7.5);
  assert.equal(await topupBalance(db as never, "other"), 0);
});
