// A person's own inbox end to end: POST /api/mailbox/connect, the way back from Composio, the worker's mailbox_sync
// and mailbox_drop jobs and POST /api/mailbox/draft, with a fake database and a fake Composio behind globalThis.fetch
// (any other address fails the test).
// Run with: node --conditions=react-server --test tests/server/*.test.ts (part of npm test).

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { register } from "node:module";
import { beforeEach, test } from "node:test";
import { BASE, fakeComposio, KEY } from "../fakeComposio.ts";
import { fakeDb } from "./fakeDb.ts";
import { auth } from "./stubs/serverAuth.ts";
import type { SupabaseClient } from "@supabase/supabase-js";

register("./tsResolve.mjs", import.meta.url);

// Fake settings, only for this test process.
process.env.SEALING_KEYS = `t1:${randomBytes(32).toString("base64")}`;
process.env.COMPOSIO_API_KEY = KEY;
process.env.COMPOSIO_BASE_URL = BASE;
process.env.STAFF_EMAILS = "ed@telos.test, view@telos.test, admin@telos.test";
delete process.env.ANTHROPIC_API_KEY;

let composio = fakeComposio();
/** What each inbox action answers. */
let answers: Record<string, (args: Record<string, unknown>) => unknown> = {};
const ran: { slug: string; account: string; user: string }[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const slug = /\/tools\/execute\/(\w+)$/.exec(String(input))?.[1];
  if (!slug || slug === "proxy") return composio.fetch(input, init);
  const b = JSON.parse(String(init?.body)) as { connected_account_id: string; user_id: string; arguments: Record<string, unknown> };
  ran.push({ slug, account: b.connected_account_id, user: b.user_id });
  const out = answers[slug]?.(b.arguments) ?? { id: "L1" };
  return Response.json(out instanceof Error ? { successful: false, error: out.message } : { successful: true, data: out });
}) as typeof fetch;

const route = await import("../../src/app/api/mailbox/[action]/route.ts");
const back = await import("../../src/app/api/apps/composio/route.ts");
const { mailJobHandlers, mailDeps, draftNow } = await import("../../src/lib/mailServer.ts");
const { forgetConfigs, signState } = await import("../../src/lib/composio/connect.ts");
const { envKeyring } = await import("../../src/lib/sealing.ts");
const { MAIL_MESSAGES } = await import("../../src/lib/mail.ts");

const WS = "11111111-2222-4333-8444-555555555555";
const ED = "aaaaaaaa-2222-4333-8444-000000000001";
const VIEW = "aaaaaaaa-2222-4333-8444-000000000002";
const ADMIN = "aaaaaaaa-2222-4333-8444-000000000003";
const MINE = `mt_${WS}_${ED}`;
let db: ReturnType<typeof fakeDb>;
const client = () => ({ ...db, auth: { admin: { getUserById: async () => ({ data: { user: { user_metadata: { name: "Ana Lee" } } } }) } } }) as unknown as SupabaseClient;

beforeEach(() => {
  composio = fakeComposio();
  forgetConfigs();
  answers = {};
  ran.length = 0;
  db = fakeDb({ mailboxes: ["workspace_id", "user_id"] }, { autoId: ["mailboxes", "mail_threads"] });
  db.tables.workspaces = [{ id: WS, name: "Ana's Bakery", plan: "internal", status: "active", trial_ends_at: null, period_start: null }];
  db.tables.workspace_members = [
    { workspace_id: WS, user_id: ED, role: "editor" },
    { workspace_id: WS, user_id: VIEW, role: "viewer" },
    { workspace_id: WS, user_id: ADMIN, role: "admin" },
  ];
  db.tables.mailboxes = [];
  db.tables.mail_threads = [];
  db.tables.app_connections = [];
  db.tables.knowledge_docs = [];
  db.rpcs.ai_spend = () => 0;
  auth.db = db;
  auth.emails = new Map([[ED, "ed@telos.test"], [VIEW, "view@telos.test"], [ADMIN, "admin@telos.test"]]);
  auth.roles = new Map([[`${ED}:${WS}`, "editor"], [`${VIEW}:${WS}`, "viewer"], [`${ADMIN}:${WS}`, "admin"]]);
});

const post = (action: string, user: string, body: Record<string, unknown>) =>
  route.POST(new Request(`https://app.test/api/mailbox/${action}`, { method: "POST", headers: { Authorization: `Bearer ${user}` }, body: JSON.stringify({ workspaceId: WS, ...body }) }), { params: Promise.resolve({ action }) });
const comeBack = async (state: string, account: string) => {
  const u = new URL((await back.GET(new Request(`https://app.test/api/apps/composio?${new URLSearchParams({ state, status: "success", connected_account_id: account })}`))).headers.get("location")!);
  return { path: u.pathname, ...Object.fromEntries(u.searchParams) } as Record<string, string>;
};
const own = (user = ED) => signState(envKeyring(), { ws: WS, user, toolkit: "gmail", own: true });
const box = (o: Record<string, unknown> = {}) => ({ id: "b1", workspace_id: WS, user_id: ED, toolkit: "gmail", composio_account: "ca_mine", address: "ana@bakery.test", status: "active", organize: true, drafts: true, voice: "Short.", voice_at: new Date().toISOString(), labels: {}, synced_to: null, failures: 0, ...o });
const now = () => new Date(Date.now() - 60_000).toISOString();
const question = () => ({ messages: [{ messageId: "m1", threadId: "t1", sender: "Bo <bo@acme.com>", to: "ana@bakery.test", subject: "Cake", messageText: "How much?", messageTimestamp: now(), labelIds: ["INBOX"] }] });
const claude = async (r: { system: string; model: string }) => ({
  text: r.system.startsWith("You sort") ? JSON.stringify({ emails: [{ n: 1, label: "reply", summary: "Asks for a price." }] }) : JSON.stringify({ body: "Hi Bo, it's [price]. Ana" }),
  stopReason: "end_turn",
  model: r.model,
  usage: { input_tokens: 1000, output_tokens: 100 },
});
const logs: string[] = [];
const sync = (o: Partial<Parameters<typeof mailJobHandlers>[1]> = {}) => mailJobHandlers(client(), { log: (m) => void logs.push(m), claude, ...o }).mailbox_sync({ id: 1, kind: "mailbox_sync", workspace_id: WS, payload: { mailbox: "b1" }, attempts: 1, max_attempts: 1 });

test("connect: an editor signs in as their own Composio user; a viewer can't", async () => {
  const res = await post("connect", ED, { toolkit: "gmail" });
  assert.equal(res.status, 200);
  assert.match((await res.json()).url, /^https:\/\/connect\.composio\.test\//);
  assert.equal(composio.calls.find((c) => c.path === "/api/v3.1/connected_accounts/link")!.body!.user_id, MINE);
  const no = await post("connect", VIEW, { toolkit: "gmail" });
  assert.deepEqual([no.status, (await no.json()).error], [403, MAIL_MESSAGES.adminsOnly]);
  assert.equal((await post("connect", ED, { toolkit: "slack" })).status, 400);
  assert.equal((await post("send", ED, {})).status, 404);
});

test("only staff for now: a customer gets a 404 and never reaches Composio", async () => {
  auth.emails.set(ED, "customer@bakery.test");
  for (const [action, body] of [["connect", { toolkit: "gmail" }], ["draft", { threadId: "th1" }]] as const) assert.equal((await post(action, ED, body)).status, 404, action);
  assert.equal(composio.calls.length, 0);
});

test("the way back saves the person's own inbox and leaves the workspace's app alone; the workspace's note does the opposite", async () => {
  const id = composio.addAccount(MINE, "gmail");
  assert.deepEqual(await comeBack(own(), id), { path: "/inbox", app: "connected" });
  assert.deepEqual(db.tables.mailboxes.map((m) => [m.user_id, m.composio_account, m.status]), [[ED, id, "active"]]);
  assert.equal(db.tables.app_connections.length, 0);
  // Connecting the same account again swaps the sign-in and removes the old one.
  const again = composio.addAccount(MINE, "gmail");
  await comeBack(own(), again);
  assert.deepEqual(db.tables.mailboxes.map((m) => m.composio_account), [again]);
  assert.deepEqual(composio.deleted, [id]);
});

test("the way back refuses someone else's inbox, the workspace's own account, and a person who is a viewer now", async () => {
  for (const user of [`mt_${WS}`, `mt_${WS}_${ADMIN}`]) assert.equal((await comeBack(own(), composio.addAccount(user, "gmail"))).app, "error", user);
  const mine = composio.addAccount(MINE, "gmail");
  // Without `own`, the same account can't become the workspace's app.
  assert.equal((await comeBack(signState(envKeyring(), { ws: WS, user: ADMIN, toolkit: "gmail" }), mine)).app, "error");
  db.tables.workspace_members[0].role = "viewer";
  assert.equal((await comeBack(own(), mine)).reason, MAIL_MESSAGES.adminsOnly);
  assert.equal(db.tables.mailboxes.length + db.tables.app_connections.length, 0);
});

test("mailbox_sync: email is read as its owner, saved under them, metered, and the next read starts from now", async () => {
  db.tables.mailboxes.push(box());
  answers = { GMAIL_FETCH_EMAILS: question, GMAIL_FETCH_MESSAGE_BY_THREAD_ID: question };
  assert.deepEqual(await sync(), { status: "done" });
  assert.ok(ran.length >= 4 && ran.every((r) => r.user === MINE && r.account === "ca_mine"));
  assert.ok(ran.some((r) => r.slug === "GMAIL_CREATE_EMAIL_DRAFT"));
  const [t] = db.tables.mail_threads;
  assert.deepEqual([t.user_id, t.workspace_id, t.mailbox_id, t.label, t.summary, t.draft_state], [ED, WS, "b1", "reply", "Asks for a price.", "ready"]);
  assert.equal(db.tables.ai_usage.length, 2, "one call to sort, one to draft");
  const m = db.tables.mailboxes[0];
  assert.deepEqual([m.failures, m.last_error, Boolean(m.synced_to)], [0, null, true]);
});

test("mailbox_sync: a lost sign-in asks to reconnect, a hiccup waits longer each time, no credits waits an hour", async () => {
  db.tables.mailboxes.push(box());
  answers = { GMAIL_FETCH_EMAILS: () => new Error("Token has been expired or revoked.") };
  await sync();
  assert.deepEqual([db.tables.mailboxes[0].status, db.tables.mailboxes[0].last_error], ["reconnect", MAIL_MESSAGES.reconnect]);
  const before = ran.length;
  await sync();
  assert.equal(ran.length, before, "a signed-out inbox isn't read");

  db.tables.mailboxes = [box({ failures: 1 })];
  answers = { GMAIL_FETCH_EMAILS: () => new Error("Invalid query") };
  await sync();
  const m = db.tables.mailboxes[0];
  assert.deepEqual([m.failures, m.last_error, m.synced_to], [2, MAIL_MESSAGES.busy, null]);
  assert.ok(Math.abs(Date.parse(String(m.next_sync_at)) - Date.now() - 10 * 60_000) < 5000);

  db.tables.mailboxes = [box()];
  db.tables.workspaces[0].plan = "starter";
  db.rpcs.ai_spend = () => 999;
  answers = { GMAIL_FETCH_EMAILS: question };
  await sync();
  assert.match(String(db.tables.mailboxes[0].last_error), /AI credits/);
  assert.equal(db.tables.mail_threads.length, 0);
});

test("only the listed actions run on a person's inbox", () => {
  const d = mailDeps(client(), box() as never, { log: () => {}, claude });
  for (const slug of ["GMAIL_SEND_EMAIL", "GMAIL_MOVE_TO_TRASH", "OUTLOOK_LIST_MESSAGES"]) assert.throws(() => d.run(slug, {}), /isn't something the inbox sync may do/, slug);
  assert.equal(ran.length, 0);
});

test("draft: the person's own thread gets one; nobody else can ask for it", async () => {
  db.tables.mailboxes.push(box());
  db.tables.mail_threads.push({ id: "th1", mailbox_id: "b1", workspace_id: WS, user_id: ED, external_id: "t1" });
  answers = { GMAIL_FETCH_MESSAGE_BY_THREAD_ID: question };
  const ask = (userId: string) => draftNow(client(), { ws: WS, userId, threadId: "th1" }, { log: () => {}, claude });
  assert.deepEqual(await ask(ADMIN), { status: 404, body: { error: MAIL_MESSAGES.gone } });
  assert.equal((await post("draft", ADMIN, { threadId: "th1" })).status, 404);
  assert.equal(ran.length, 0);
  assert.deepEqual(await ask(ED), { status: 200, body: { ok: true, state: "ready", draft: "Hi Bo, it's [price]. Ana" } });
});

test("mailbox_drop removes the sign-in at Composio, and tries again when that fails", async () => {
  const id = composio.addAccount(MINE, "gmail");
  const drop = (account: string) => mailJobHandlers(client(), { log: () => {} }).mailbox_drop({ id: 1, kind: "mailbox_drop", workspace_id: null, payload: { account }, attempts: 1, max_attempts: 5 });
  assert.deepEqual(await drop(id), { status: "done" });
  assert.deepEqual(composio.deleted, [id]);
  assert.equal((await drop("ca_gone_already")).status, "retry");
});
