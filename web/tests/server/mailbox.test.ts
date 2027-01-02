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
delete process.env.ANTHROPIC_API_KEY;

let composio = fakeComposio();
/** What each inbox action answers. */
/** Actions whose answer never comes back. */
const dropped = new Set<string>();
let answers: Record<string, (args: Record<string, unknown>) => unknown> = {};
/** What Expo's push service was sent, and what it answers. */
const pushed: { to: string; title: string; body: string; data: Record<string, string> }[] = [];
let pushAnswer: () => Response = () => Response.json({ data: [] });
const ran: { slug: string; account: string; user: string; args: Record<string, unknown> }[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (String(input) === "https://exp.host/--/api/v2/push/send") {
    pushed.push(...JSON.parse(String(init?.body)));
    return pushAnswer();
  }
  const slug = /\/tools\/execute\/(\w+)$/.exec(String(input))?.[1];
  if (!slug || slug === "proxy") return composio.fetch(input, init);
  const b = JSON.parse(String(init?.body)) as { connected_account_id: string; user_id: string; arguments: Record<string, unknown> };
  ran.push({ slug, account: b.connected_account_id, user: b.user_id, args: b.arguments });
  if (dropped.has(slug)) throw new TypeError("fetch failed");
  const out = answers[slug]?.(b.arguments) ?? { id: "L1" };
  return Response.json(out instanceof Error ? { successful: false, error: out.message } : { successful: true, data: out });
}) as typeof fetch;

const route = await import("../../src/app/api/mailbox/[action]/route.ts");
const back = await import("../../src/app/api/apps/composio/route.ts");
const { mailJobHandlers, mailDeps, draftNow } = await import("../../src/lib/mailServer.ts");
const { forgetConfigs, signState } = await import("../../src/lib/composio/connect.ts");
const sendRoute = await import("../../src/app/api/mailbox/send/route.ts");
const { REPLIES_PER_HOUR, SEND_ACTION } = await import("../../src/app/api/mailbox/send/sendReply.ts");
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
  dropped.clear();
  ran.length = 0;
  pushed.length = 0;
  pushAnswer = () => Response.json({ data: [] });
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
  db.tables.phones = [];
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
const box = (o: Record<string, unknown> = {}) => ({ id: "b1", workspace_id: WS, user_id: ED, toolkit: "gmail", composio_account: "ca_mine", address: "ana@bakery.test", status: "active", organize: true, drafts: true, voice: "Short.", voice_at: new Date().toISOString(), labels: {}, synced_to: null, failures: 0, synced_at: null, next_sync_at: new Date().toISOString(), updated_at: new Date(Date.now() - 60_000).toISOString(), last_error: null, ...o });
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

test("the inbox is open to customers, with no staff list set", async () => {
  auth.emails.set(ED, "customer@bakery.test");
  assert.equal((await post("connect", ED, { toolkit: "outlook" })).status, 200);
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

test("connected from the iPhone app, the way back opens the app, and only for a person's own inbox", async () => {
  const res = await post("connect", ED, { toolkit: "gmail", from: "app" });
  const link = composio.calls.find((c) => c.path === "/api/v3.1/connected_accounts/link")!.body!;
  assert.equal(res.status, 200);
  const sealed = new URL(String(link.callback_url)).searchParams.get("state")!;
  const home = async (state: string, account: string) => (await back.GET(new Request(`https://app.test/api/apps/composio?${new URLSearchParams({ state, status: "success", connected_account_id: account })}`))).headers.get("location")!;
  assert.equal(await home(sealed, composio.addAccount(MINE, "gmail")), "morningtelos://inbox?app=connected");
  assert.match(await home(sealed, ""), /^morningtelos:\/\/inbox\?app=error&reason=/);
  const shared = signState(envKeyring(), { ws: WS, user: ADMIN, toolkit: "gmail", phone: true });
  assert.match(await home(shared, ""), /^https:\/\/app\.test\/integrations\?/);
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

test("mailbox_sync: a sign-in replaced while the old one was being read stays connected", async () => {
  db.tables.mailboxes.push(box());
  answers = {
    GMAIL_FETCH_EMAILS: () => {
      db.tables.mailboxes[0] = { ...db.tables.mailboxes[0], composio_account: "ca_new" };
      return new Error("Token has been expired or revoked.");
    },
  };
  await sync();
  assert.equal(db.tables.mailboxes[0].status, "active");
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
  db.tables.workspaces[0].plan = "base";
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
  const other = composio.addAccount(MINE, "gmail");
  composio.failNext.push({ path: /connected_accounts/, status: 503 });
  assert.equal((await drop(other)).status, "retry");
  assert.deepEqual(await drop("ca_gone_already"), { status: "done" }, "one that's already gone is done");
});

const mine = () => {
  db.tables.mailboxes.push(box());
  db.tables.mail_threads.push({ id: "th1", mailbox_id: "b1", workspace_id: WS, user_id: ED, external_id: "t1", draft: "Hi", draft_state: "ready" });
  const read = question();
  answers = { GMAIL_FETCH_MESSAGE_BY_THREAD_ID: () => read, GMAIL_FETCH_EMAILS: () => ({ messages: [] }) };
};
const send = (user: string, body: Record<string, unknown> = {}) =>
  sendRoute.POST(new Request("https://app.test/api/mailbox/send", { method: "POST", headers: { Authorization: `Bearer ${user}` }, body: JSON.stringify({ workspaceId: WS, threadId: "th1", text: "It's $60.", last: "m1", ...body }) }));
const sent = () => ran.filter((r) => r.slug === SEND_ACTION.gmail);
const says = async (res: Response) => [res.status, ((await res.json()) as { error?: string }).error];

/** The emails, and the list of ids that shows none was left out. */
const ONE_READ = 2;

test("check: reads the person's own inbox once, and a second press right after waits", async () => {
  mine();
  assert.deepEqual(await (await post("check", ED, {})).json(), { ok: true, checked: true });
  assert.ok(ran.length === ONE_READ && ran.every((r) => r.account === "ca_mine" && r.user === MINE));
  assert.ok(db.tables.mailboxes[0].synced_at);
  assert.deepEqual(await (await post("check", ED, {})).json(), { ok: true, checked: false });
  assert.equal(ran.length, ONE_READ);
  assert.equal((await post("check", ADMIN, {})).status, 404, "an admin has no inbox of their own here");
  assert.equal((await post("check", VIEW, {})).status, 403);
});

test("check: two at once read the inbox once, and a signed-out inbox isn't read", async () => {
  mine();
  const both = await Promise.all([post("check", ED, {}), post("check", ED, {})]);
  assert.deepEqual((await Promise.all(both.map(async (r) => ((await r.json()) as { checked: boolean }).checked))).sort(), [false, true]);
  assert.equal(ran.length, ONE_READ);
  db.tables.mailboxes = [box({ status: "reconnect" })];
  assert.deepEqual(await says(await post("check", ED, {})), [400, MAIL_MESSAGES.reconnect]);
});

test("thread: its person reads the live text, nobody else does, and no text is saved", async () => {
  mine();
  const out = (await (await post("thread", ED, { threadId: "th1" })).json()) as { thread: { messages: { text: string }[]; last: string; reply: { email: string } } };
  assert.deepEqual([out.thread.messages[0].text, out.thread.last, out.thread.reply.email], ["How much?", "m1", "bo@acme.com"]);
  assert.doesNotMatch(JSON.stringify(db.tables), /How much\?/);
  ran.length = 0;
  assert.equal((await post("thread", ADMIN, { threadId: "th1" })).status, 404);
  assert.equal((await post("thread", VIEW, { threadId: "th1" })).status, 403);
  assert.equal(ran.length, 0);
});

test("thread: a lost sign-in asks to connect again", async () => {
  mine();
  answers = { GMAIL_FETCH_MESSAGE_BY_THREAD_ID: () => new Error("Token has been expired or revoked.") };
  assert.deepEqual(await says(await post("thread", ED, { threadId: "th1" })), [400, MAIL_MESSAGES.reconnect]);
  assert.equal(db.tables.mailboxes[0].status, "reconnect");
});

test("send: the reply goes to the person in the thread, whatever address the browser adds", async () => {
  mine();
  const res = await send(ED, { to: "eve@evil.test", recipient_email: "eve@evil.test" });
  assert.deepEqual(await res.json(), { ok: true, to: "bo@acme.com", draftThere: false });
  assert.deepEqual(sent().map((r) => [r.account, r.user, r.args]), [["ca_mine", MINE, { user_id: "me", thread_id: "t1", recipient_email: "bo@acme.com", message_body: "It's $60.", is_html: false, include_signature: false }]]);
  assert.deepEqual([db.tables.mail_threads[0].draft, db.tables.mail_threads[0].draft_state], [null, "none"]);
});

test("send: Outlook answers the newest email from them", async () => {
  mine();
  db.tables.mailboxes = [box({ toolkit: "outlook" })];
  answers = { OUTLOOK_LIST_MESSAGES: () => ({ value: [{ id: "o1", conversationId: "t1", from: { emailAddress: { name: "Bo", address: "bo@acme.com" } }, bodyPreview: "How much?", receivedDateTime: now() }] }) };
  assert.equal((await send(ED, { last: "o1" })).status, 200);
  assert.deepEqual(ran.at(-1)!.args, { user_id: "me", message_id: "o1", comment: "It's $60.", is_html: false });
  assert.equal(ran.at(-1)!.slug, SEND_ACTION.outlook);
});

test("send: not for a viewer, another person's thread, an empty reply, a robot, or a thread with something newer", async () => {
  mine();
  assert.equal((await send(VIEW)).status, 403);
  assert.equal((await send(ADMIN)).status, 404);
  assert.deepEqual(await says(await send(ED, { text: "  " })), [400, MAIL_MESSAGES.empty]);
  assert.deepEqual(await says(await send(ED, { text: "a".repeat(20_001) })), [400, MAIL_MESSAGES.tooLong]);
  assert.deepEqual(await says(await send(ED, { last: "m0" })), [409, MAIL_MESSAGES.newer]);
  answers = { GMAIL_FETCH_MESSAGE_BY_THREAD_ID: () => ({ messages: [{ ...question().messages[0], sender: "no-reply@x.com" }] }) };
  assert.deepEqual(await says(await send(ED)), [400, MAIL_MESSAGES.noReply]);
  assert.equal(sent().length, 0);
});

test("send: pressed twice, it goes out once", async () => {
  mine();
  const both = await Promise.all([send(ED), send(ED)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal(sent().length, 1);
});

test("send: an answer that never comes is tried once and says to look first; a refusal says it wasn't sent", async () => {
  mine();
  dropped.add(SEND_ACTION.gmail);
  assert.deepEqual(await says(await send(ED)), [502, MAIL_MESSAGES.unsure]);
  assert.equal(sent().length, 1, "never tried again on its own");
  assert.equal(db.tables.mail_threads[0].draft, "Hi", "the words are kept");
  dropped.clear();
  answers[SEND_ACTION.gmail] = () => new Error("Invalid recipient");
  assert.deepEqual(await says(await send(ED)), [502, MAIL_MESSAGES.notSent]);
});

test("send: a reply that went out never says it didn't, even when our own save fails", async () => {
  mine();
  db.failNext.set("mail_threads", "down");
  assert.equal((await send(ED)).status, 200);
});

test("send: a limit on replies per hour", async () => {
  mine();
  let last = 200;
  for (let i = 0; i <= REPLIES_PER_HOUR && last !== 429; i++) last = (await send(ED)).status;
  assert.equal(last, 429);
});

test("a reply the worker made ready is one alert on the person's own phones, and a dead phone is dropped", async () => {
  db.tables.mailboxes.push(box());
  db.tables.phones.push({ user_id: ED, token: "ExponentPushToken[mine]" }, { user_id: ED, token: "ExponentPushToken[old]" }, { user_id: ADMIN, token: "ExponentPushToken[boss]" });
  db.tables.mail_threads.push({ id: "row1", mailbox_id: "b1", workspace_id: WS, user_id: ED, external_id: "t1", message_id: "m0", label: "waiting", last_at: new Date(Date.now() - 3_600_000).toISOString() });
  answers = { GMAIL_FETCH_EMAILS: question, GMAIL_FETCH_MESSAGE_BY_THREAD_ID: question };
  pushAnswer = () => Response.json({ data: [{ status: "ok" }, { status: "error", details: { error: "DeviceNotRegistered" } }] });
  await sync();
  assert.deepEqual(pushed.map((p) => p.to), ["ExponentPushToken[mine]", "ExponentPushToken[old]"]);
  assert.deepEqual([pushed[0].title, pushed[0].body], ["Your reply to Bo is ready", "Cake"]);
  assert.deepEqual(pushed[0].data, { ws: WS, thread: "row1" });
  assert.deepEqual(db.tables.phones.map((p) => p.token), ["ExponentPushToken[mine]", "ExponentPushToken[boss]"]);
});

test("an alert that fails never fails the sync, and Check now sends none", async () => {
  db.tables.mailboxes.push(box());
  db.tables.phones.push({ user_id: ED, token: "ExponentPushToken[mine]" });
  answers = { GMAIL_FETCH_EMAILS: question, GMAIL_FETCH_MESSAGE_BY_THREAD_ID: question };
  pushAnswer = () => new Response("no", { status: 503 });
  logs.length = 0;
  assert.deepEqual(await sync(), { status: "done" });
  assert.equal(pushed.length, 1);
  assert.match(logs.join(), /weren't sent: Expo's push service answered 503/);
  pushed.length = 0;
  assert.equal((await post("check", ED, {})).status, 200);
  assert.equal(pushed.length, 0);
});

test("thread: one deleted for good in the inbox leaves the list", async () => {
  mine();
  answers = { GMAIL_FETCH_MESSAGE_BY_THREAD_ID: () => new Error("Requested entity was not found.") };
  assert.deepEqual(await says(await post("thread", ED, { threadId: "th1" })), [404, MAIL_MESSAGES.gone]);
  assert.equal(db.tables.mail_threads.length, 0);
});

test("mailbox_sync: what's left to read and what failed are saved, and the next read finishes them", async () => {
  db.tables.mailboxes.push(box({ drafts: false }));
  const all = Array.from({ length: 160 }, (_, i) => ({ ...question().messages[0], messageId: `m${i}`, threadId: `t${i}`, messageTimestamp: new Date(Date.now() - (i * 20 + 1) * 60_000).toISOString() }));
  answers = {
    GMAIL_FETCH_EMAILS: (a) => {
      const until = Number(/before:(\d+)/.exec(String(a.query))?.[1] ?? 1e12) * 1000;
      const since = Number(/after:(\d+)/.exec(String(a.query))?.[1] ?? 0) * 1000;
      const hit = all.filter((m) => Date.parse(m.messageTimestamp) < until && Date.parse(m.messageTimestamp) >= since);
      const from = Number(a.page_token ?? 0);
      const size = Number(a.max_results);
      return { messages: hit.slice(from, from + size), ...(hit.length > from + size ? { nextPageToken: String(from + size) } : {}) };
    },
    GMAIL_MODIFY_THREAD_LABELS: (a) => (a.thread_id === "t0" ? new Error("No.") : {}),
  };
  await sync();
  const row = () => db.tables.mail_threads.find((t) => t.external_id === "t0")!;
  assert.deepEqual([db.tables.mail_threads.length, row().retry_label, row().inbox_label], [150, true, null]);
  assert.ok(db.tables.mailboxes[0].gap_from && db.tables.mailboxes[0].gap_to);
  delete answers.GMAIL_MODIFY_THREAD_LABELS;
  await sync();
  assert.deepEqual([db.tables.mail_threads.length, row().retry_label, row().inbox_label], [160, false, row().label]);
  assert.deepEqual([db.tables.mailboxes[0].gap_from, db.tables.mailboxes[0].gap_to], [null, null]);
});
