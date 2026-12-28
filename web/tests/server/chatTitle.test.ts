// Smart chat names after POST /api/chat (src/lib/chatTitleServer.ts) and POST /api/chat/usage, with a fake database
// and a fake Claude (stubs/claude.ts). Nothing reaches Supabase or Anthropic.
// Run with: node --conditions=react-server --test tests/server/*.test.ts (part of npm test).

import assert from "node:assert/strict";
import { register } from "node:module";
import { afterEach, beforeEach, test } from "node:test";
import { fakeDb } from "./fakeDb.ts";
import { claude, isRouter, routerReply, titler } from "./stubs/claude.ts";
import { auth } from "./stubs/serverAuth.ts";

register("./tsResolve.mjs", import.meta.url);

const chat = await import("../../src/app/api/chat/route.ts");
const usage = await import("../../src/app/api/chat/usage/route.ts");
const { titlesSettled, nameThread } = await import("../../src/lib/chatTitleServer.ts");

const WS = "11111111-2222-4333-8444-555555555555";
const OTHER = "11111111-2222-4333-8444-666666666666";
const THREAD = "22222222-2222-4333-8444-555555555555";
const OTHER_THREAD = "99999999-2222-4333-8444-555555555555";
const soon = new Date(Date.now() + 5 * 864e5).toISOString();

let db: ReturnType<typeof fakeDb>;
/** What the fake namer was asked, and what it answers. */
let asked: { model: string; messages: { content: string }[] }[];
let answer: () => Promise<unknown>;
let logs: string[];

const named = (title: string, model = "claude-haiku-5-5") => async () => ({
  id: "t",
  type: "message",
  role: "assistant",
  model,
  content: [{ type: "text", text: JSON.stringify({ title }) }],
  stop_reason: "end_turn",
  usage: { input_tokens: 500, output_tokens: 12, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
});

beforeEach(() => {
  db = fakeDb({}, { autoId: ["messages", "ai_usage"] });
  db.tables.workspaces = [
    { id: WS, name: "Ana's Bakery", website: "anasbakery.com", plan: "trial", status: "trialing", trial_ends_at: soon, period_start: new Date().toISOString() },
    { id: OTHER, name: "Other Co", website: null, plan: "trial", status: "trialing", trial_ends_at: soon, period_start: new Date().toISOString() },
  ];
  db.tables.threads = [
    { id: THREAD, workspace_id: WS, title: "can you find me leads tho?", created_by: "editor1", title_set_by_user: false, title_smart_at: null },
    { id: OTHER_THREAD, workspace_id: OTHER, title: "Theirs", title_set_by_user: false, title_smart_at: null },
  ];
  db.tables.messages = [{ id: 1, thread_id: THREAD, workspace_id: WS, role: "user", agent: null, content: "can you find me leads tho?", meta: {} }];
  db.tables.agent_prefs = [];
  db.tables.ai_usage = [];
  db.rpcs.ai_spend = () => 0;
  auth.db = db;
  auth.roles = new Map([
    [`editor1:${WS}`, "editor"],
    [`viewer1:${WS}`, "viewer"],
    [`owner2:${OTHER}`, "owner"],
  ]);
  logs = [];
  asked = [];
  answer = named("Find new sales leads");
  claude.client = {
    beta: {
      messages: {
        create: async (p: { model: string }) =>
          isRouter(p)
            ? routerReply("Alexander")
            : { id: "m", type: "message", role: "assistant", model: p.model, content: [{ type: "text", text: "Here are 10 bakeries that buy wholesale." }], stop_reason: "end_turn", usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
      },
    },
  };
  titler.client = {
    messages: {
      create: async (p: (typeof asked)[number]) => {
        asked.push(p);
        return answer();
      },
    },
  };
});

afterEach(async () => {
  await titlesSettled();
  titler.client = null;
});

const post = (body: Record<string, unknown>, user = "editor1") =>
  chat.POST(new Request("https://app.test/api/chat", { method: "POST", headers: { Authorization: `Bearer ${user}` }, body: JSON.stringify({ workspaceId: WS, ...body }) }));
const thread = (id = THREAD) => db.tables.threads.find((t) => t.id === id)!;
const deps = (o: Record<string, unknown> = {}) => ({ db: db as never, client: titler.client as never, workspaceId: WS, threadId: THREAD, log: (m: string) => logs.push(m), ...o });

test("after the first answer, the chat gets a short name in the background, and its cost is metered", async () => {
  // The first message is saved; the person asks again in the same chat (the route answers it).
  const res = await post({ text: "can you find me leads tho?", threadId: THREAD });
  const text = await res.text();
  assert.match(text, /"type":"done"/);
  await titlesSettled();
  assert.equal(asked.length, 1);
  assert.equal(asked[0].model, "claude-haiku-5-5");
  assert.match(asked[0].messages[0].content, /can you find me leads tho\?/);
  assert.match(asked[0].messages[0].content, /Here are 10 bakeries/);
  assert.equal(thread().title, "Find new sales leads");
  assert.ok(thread().title_smart_at);
  const naming = db.tables.ai_usage.filter((u) => u.model === "claude-haiku-5-5" && u.output_tokens === 12);
  assert.equal(naming.length, 1);
  assert.deepEqual([naming[0].workspace_id, naming[0].thread_id, naming[0].agent], [WS, THREAD, null]);
  assert.ok(Number(naming[0].cost_usd) > 0);
});

test("a chat is named once", async () => {
  db.tables.messages.push({ id: 2, thread_id: THREAD, workspace_id: WS, role: "agent", agent: "sales", content: "Here are leads.", meta: {} });
  assert.equal(await nameThread(deps()), "Find new sales leads");
  answer = named("Something else");
  assert.equal(await nameThread(deps()), null);
  assert.equal(thread().title, "Find new sales leads");
  assert.equal(asked.length, 1);
});

test("a name the person chose, and a routine's name, are kept without asking", async () => {
  Object.assign(thread(), { title: "My leads", title_set_by_user: true });
  assert.equal(await nameThread(deps()), null);
  Object.assign(thread(), { title: "Routine: Weekly report", title_set_by_user: false });
  assert.equal(await nameThread(deps()), null);
  assert.equal(asked.length, 0);
});

test("a rename while the name is being made wins", async () => {
  db.tables.messages.push({ id: 2, thread_id: THREAD, workspace_id: WS, role: "agent", agent: "sales", content: "Here are leads.", meta: {} });
  answer = async () => {
    Object.assign(thread(), { title: "Renamed by me", title_set_by_user: true });
    return named("Find new sales leads")();
  };
  assert.equal(await nameThread(deps()), null);
  assert.equal(thread().title, "Renamed by me");
});

test("no reply yet, a failed call, a refusal or an unreadable answer keep the name, and never throw", async () => {
  assert.equal(await nameThread(deps()), null, "no reply yet");
  assert.equal(asked.length, 0);
  db.tables.messages.push({ id: 2, thread_id: THREAD, workspace_id: WS, role: "agent", agent: "sales", content: "Here are leads.", meta: {} });
  answer = async () => Promise.reject(new Error("overloaded"));
  assert.equal(await nameThread(deps()), null);
  assert.match(logs.join("\n"), /wasn't named: overloaded/);
  answer = async () => ({ ...(await named("x")()), stop_reason: "refusal" });
  assert.equal(await nameThread(deps()), null);
  answer = async () => ({ ...(await named("x")()), content: [{ type: "text", text: "Find leads" }] });
  assert.equal(await nameThread(deps()), null);
  assert.equal(thread().title, "can you find me leads tho?");
});

test("another workspace's chat is never read or named", async () => {
  db.tables.messages.push({ id: 3, thread_id: OTHER_THREAD, workspace_id: OTHER, role: "user", agent: null, content: "secret", meta: {} }, { id: 4, thread_id: OTHER_THREAD, workspace_id: OTHER, role: "agent", agent: "chief", content: "ok", meta: {} });
  assert.equal(await nameThread(deps({ threadId: OTHER_THREAD })), null);
  assert.equal(asked.length, 0);
  assert.equal(thread(OTHER_THREAD).title, "Theirs");
});

// ─────────────── POST /api/chat/usage ───────────────

const usagePost = (body: Record<string, unknown>, user: string | null = "viewer1") =>
  usage.POST(new Request("https://app.test/api/chat/usage", { method: "POST", headers: user ? { Authorization: `Bearer ${user}` } : {}, body: JSON.stringify({ workspaceId: WS, ...body }) }));

test("usage: any member reads a chat's credits by teammate", async () => {
  let args: Record<string, unknown> = {};
  db.rpcs.ai_thread_usage = (a) => {
    args = a;
    return [
      { agent: "sales", usd: "0.2" },
      { agent: null, usd: "0.001" },
      { agent: "chief", usd: "0.06" },
    ];
  };
  const res = await usagePost({ threadId: THREAD });
  assert.equal(res.status, 200);
  assert.deepEqual(args, { p_ws: WS, p_thread: THREAD });
  const body = await res.json();
  assert.equal(body.credits, 52);
  assert.deepEqual(body.parts.map((p: { key: string }) => p.key), ["sales", "chief", "other"]);
});

test("usage: strangers, signed-out people and other workspaces' chats get nothing", async () => {
  db.rpcs.ai_thread_usage = () => assert.fail("not read");
  assert.equal((await usagePost({ threadId: THREAD }, null)).status, 401);
  assert.equal((await usagePost({ threadId: THREAD }, "owner2")).status, 403);
  assert.equal((await usagePost({ threadId: OTHER_THREAD })).status, 404);
  assert.equal((await usagePost({ threadId: "nope" })).status, 404);
});

test("usage: a database error says to try again", async () => {
  db.rpcs.ai_thread_usage = () => {
    throw new Error("boom");
  };
  const fakeRpc = db.rpc;
  (db as { rpc: unknown }).rpc = async (name: string, a: Record<string, unknown>) => (name === "ai_thread_usage" ? { data: null, error: { message: "boom" } } : fakeRpc(name, a));
  const res = await usagePost({ threadId: THREAD });
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /Try again/);
});

test("a chat that opens with only a hello is New chat, then is named after the first real message", async () => {
  const start = await post({ text: "hey" });
  await start.text();
  await titlesSettled();
  const made = db.tables.threads.find((t) => t.id !== THREAD && t.id !== OTHER_THREAD)!;
  assert.equal(made.title, "New chat");
  // The column's default in supabase/054_chat_threads.sql, which the fake database doesn't fill in.
  made.title_set_by_user = false;
  assert.equal(asked.length, 0, "a hello costs nothing to name");
  const next = await post({ text: "can you find me leads tho?", threadId: made.id });
  await next.text();
  await titlesSettled();
  assert.equal(made.title, "Find new sales leads");
});
