// The MCP server (POST /api/mcp) against a fake database and a fake Claude: tokens checked on every call, the tool
// list by role, and each tool seeing only the token's workspace and doing only what the person's role allows in the
// app. Nothing reaches Supabase, Anthropic or any other service.
// Run with: node --conditions=react-server --test tests/server/*.test.ts (part of npm test).

import assert from "node:assert/strict";
import { register } from "node:module";
import { beforeEach, test } from "node:test";
import { fakeDb } from "./fakeDb.ts";
import { claude } from "./stubs/claude.ts";
import { auth } from "./stubs/serverAuth.ts";

register("./tsResolve.mjs", import.meta.url);

// Any call to the outside world fails the test.
globalThis.fetch = async (input) => {
  throw new Error(`No network in tests: ${String(input)}`);
};

const route = await import("../../src/app/api/mcp/route.ts");
const { sha256 } = await import("../../src/lib/oauth.ts");

const WS = "11111111-2222-4333-8444-555555555555";
const OTHER = "11111111-2222-4333-8444-666666666666";
const THREAD = "22222222-2222-4333-8444-555555555555";
const OTHER_THREAD = "22222222-2222-4333-8444-666666666666";
const ROUTINE = "33333333-2222-4333-8444-555555555555";
const OTHER_ROUTINE = "33333333-2222-4333-8444-666666666666";
const APP = "https://app.test";
const ED = "mta_editor_token_for_tests_only_000000000000";
const VI = "mta_viewer_token_for_tests_only_000000000000";
const O2 = "mta_other_owner_token_for_tests_only_0000000";
const OK = 200;
const ACCEPTED = 202;
const UNAUTHORIZED = 401;
const NO_METHOD = -32601;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const JOB_COUNT = 8;
const EDITOR_TOOLS = 10;
const PROMPTS = 4;
const TRIAL_DAYS = 5;
/** Roles from least to most. */
const RANKED = ["viewer", "editor", "admin", "owner"];
const ID1 = 1;
const ID2 = 2;
const ID3 = 3;
const ID4 = 4;
const AUTOPILOT = 2;
const DANA_VALUE = 1200;
const SAM_VALUE = 9;
const IN_TOKENS = 100;
const OUT_TOKENS = 20;
const TWO = 2;
const later = () => new Date(Date.now() + HOUR).toISOString();
const soon = new Date(Date.now() + TRIAL_DAYS * DAY).toISOString();

let db: ReturnType<typeof fakeDb>;
let replies: string[];

const tokenRow = (id: string, token: string, ws: string, user: string) => ({
  id,
  workspace_id: ws,
  user_id: user,
  client_id: "mtc_test",
  client_name: "Claude",
  access_hash: sha256(token),
  expires_at: later(),
  refresh_expires_at: later(),
  revoked_at: null,
  last_used_at: null,
  thread_id: null,
  thread_at: null,
});

const pending = (id: number, ws: string, o: Record<string, unknown> = {}) => ({
  id,
  workspace_id: ws,
  thread_id: ws === WS ? THREAD : OTHER_THREAD,
  agent: "social",
  product: "capybaroar",
  tool: "create_posts",
  input: { posts: [{ text: `Post ${id}` }] },
  title: `Create posts ${id}`,
  why: "This changes your social media.",
  status: "pending",
  result: null,
  decided_by: null,
  created_at: new Date().toISOString(),
  decided_at: null,
  finished_at: null,
  ...o,
});

beforeEach(() => {
  db = fakeDb({}, { autoId: ["messages", "ai_usage", "activity"] });
  db.tables.workspaces = [
    { id: WS, name: "Ana's Bakery", website: "anasbakery.com", timezone: "America/Chicago", plan: "trial", status: "trialing", trial_ends_at: soon, period_start: new Date().toISOString() },
    { id: OTHER, name: "Other Co", website: null, timezone: "UTC", plan: "trial", status: "trialing", trial_ends_at: soon, period_start: new Date().toISOString() },
  ];
  db.tables.workspace_members = [
    { workspace_id: WS, user_id: "editor1", role: "editor", email: "ed@ana.test" },
    { workspace_id: WS, user_id: "viewer1", role: "viewer", email: "vi@ana.test" },
    { workspace_id: OTHER, user_id: "owner2", role: "owner", email: "o2@other.test" },
  ];
  db.tables.oauth_tokens = [tokenRow("t-ed", ED, WS, "editor1"), tokenRow("t-vi", VI, WS, "viewer1"), tokenRow("t-o2", O2, OTHER, "owner2")];
  db.tables.threads = [
    { id: THREAD, workspace_id: WS, title: "Posts" },
    { id: OTHER_THREAD, workspace_id: OTHER, title: "Theirs" },
  ];
  db.tables.messages = [];
  db.tables.agent_prefs = [{ workspace_id: WS, agent: "social", enabled: true, trust: AUTOPILOT, model: "auto" }];
  db.tables.ai_usage = [];
  db.tables.activity = [
    { id: ID1, workspace_id: WS, agent: "social", text: "drafted 3 posts", created_at: new Date().toISOString() },
    { id: ID2, workspace_id: OTHER, agent: "sales", text: "secret other work", created_at: new Date().toISOString() },
  ];
  db.tables.approvals = [pending(ID1, WS), pending(ID2, OTHER), pending(ID3, WS, { status: "done" })];
  db.tables.services = [];
  db.tables.app_connections = [{ id: "c1", workspace_id: WS, toolkit: "gmail", composio_account: "ca", status: "active", account_label: null, connected_by: null, created_at: "2026-01-01" }];
  db.tables.leads = [
    { id: "l1", workspace_id: WS, name: "Dana Lee", company: "Dana Cafe", email: "dana@cafe.test", phone: null, value: DANA_VALUE, stage: "open", next_step: "Send quote", next_date: null, last_contact: null, notes: null, source: "hermes", created_at: "2026-01-01", updated_at: "2026-01-02" },
    { id: "l2", workspace_id: OTHER, name: "Secret Sam", company: "Other Inc", email: "sam@other.test", phone: null, value: SAM_VALUE, stage: "open", next_step: null, next_date: null, last_contact: null, notes: null, source: "hermes", created_at: "2026-01-01", updated_at: "2026-01-03" },
  ];
  const meeting = (id: string, ws: string, title: string) => ({ id, workspace_id: ws, title, started_at: null, source: "upload", attendees: [], summary: `About ${title}`, notes: "", todos: [{ text: "Call back", who: "Ana" }], follow_up: null, follow_up_approval: null, lead_id: null, created_at: new Date().toISOString() });
  db.tables.meetings = [meeting("m1", WS, "Bakery supplier call"), meeting("m2", OTHER, "Secret board call")];
  db.tables.routines = [
    { id: ROUTINE, workspace_id: WS, agent: "chief", title: "Monday plan", instruction: "Plan my week.", days: [1], at_time: "08:00", enabled: true, last_run_at: null, last_note: null, last_thread_id: null, created_by: "editor1", created_at: "2026-01-01" },
    { id: OTHER_ROUTINE, workspace_id: OTHER, agent: "sales", title: "Secret routine", instruction: "x", days: [1], at_time: "08:00", enabled: true, last_run_at: null, last_note: null, last_thread_id: null, created_by: "owner2", created_at: "2026-01-01" },
  ];
  db.rpcs.ai_spend = () => 0;
  db.rpcs.search_knowledge = () => [];
  // The same rules as supabase/013_approvals.sql: an editor or up of the workspace, and only a pending approval, once.
  db.rpcs.decide_approval = (a) => {
    const m = db.tables.workspace_members.find((x) => x.workspace_id === a.p_ws && x.user_id === a.p_by);
    if (!m || RANKED.indexOf(m.role as string) < RANKED.indexOf("editor")) return [];
    const row = db.tables.approvals.find((x) => x.id === a.p_id && x.workspace_id === a.p_ws && x.status === "pending");
    if (!row) return [];
    Object.assign(row, { status: a.p_action === "approve" ? "running" : "denied", decided_by: a.p_by, decided_at: new Date().toISOString() });
    return [{ ...row }];
  };
  db.rpcs.finish_approval = (a) => {
    const row = db.tables.approvals.find((x) => x.id === a.p_id && x.workspace_id === a.p_ws);
    if (row) Object.assign(row, { status: a.p_status, result: a.p_result });
    return Boolean(row);
  };
  auth.db = db;
  replies = [];
  claude.client = {
    beta: {
      messages: {
        create: async (p: { model: string; system: { text: string }[] }) => {
          const text = `Answer ${replies.length + 1} from your team.`;
          replies.push(text);
          return { id: "m", type: "message", role: "assistant", model: p.model, content: [{ type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: IN_TOKENS, output_tokens: OUT_TOKENS, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
        },
      },
    },
  };
});

const post = (token: string | null, body: unknown) =>
  route.POST(new Request(`${APP}/api/mcp`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }));

async function rpc(token: string, method: string, params: Record<string, unknown> = {}) {
  const res = await post(token, { jsonrpc: "2.0", id: 1, method, params });
  assert.equal(res.status, OK);
  return (await res.json()) as { result?: Record<string, unknown>; error?: { code: number; message: string } };
}

type CallResult = { content: { text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };
const call = async (token: string, name: string, args: Record<string, unknown> = {}) => (await rpc(token, "tools/call", { name, arguments: args })).result as CallResult;
const text = (r: CallResult) => r.content.map((c) => c.text).join("\n");

test("no token, a wrong one, an expired or removed one: 401 with where to sign in", async () => {
  const none = await post(null, { jsonrpc: "2.0", id: 1, method: "initialize" });
  assert.equal(none.status, UNAUTHORIZED);
  assert.ok(none.headers.get("www-authenticate")?.includes(`resource_metadata="${APP}/.well-known/oauth-protected-resource"`));
  assert.equal((await post("mta_wrong", { jsonrpc: "2.0", id: 1, method: "ping" })).status, UNAUTHORIZED);
  db.tables.oauth_tokens[0].expires_at = new Date(Date.now() - 1).toISOString();
  const expired = await post(ED, { jsonrpc: "2.0", id: 1, method: "ping" });
  assert.equal(expired.status, UNAUTHORIZED);
  assert.equal(((await expired.json()) as { error: { code: string } }).error.code, "token_expired");
  db.tables.oauth_tokens[1].revoked_at = new Date().toISOString();
  assert.equal((await post(VI, { jsonrpc: "2.0", id: 1, method: "ping" })).status, UNAUTHORIZED);
});

test("a person who left the workspace: the connection ends for good", async () => {
  db.tables.workspace_members = db.tables.workspace_members.filter((m) => m.user_id !== "editor1");
  assert.equal((await post(ED, { jsonrpc: "2.0", id: 1, method: "ping" })).status, UNAUTHORIZED);
  assert.ok(db.tables.oauth_tokens[0].revoked_at);
});

test("the handshake, notifications, unknown methods and batches", async () => {
  const init = (await rpc(ED, "initialize", { protocolVersion: "2025-06-18" })).result as { protocolVersion: string; serverInfo: { name: string }; instructions: string };
  assert.equal(init.protocolVersion, "2025-06-18");
  assert.equal(init.serverInfo.name, "morningtelos");
  assert.ok(init.instructions.includes("waits for the owner's approval") && init.instructions.includes("ask_telos"));
  assert.equal((await post(ED, { jsonrpc: "2.0", method: "notifications/initialized" })).status, ACCEPTED);
  assert.equal((await rpc(ED, "nope")).error?.code, NO_METHOD);
  const batch = (await (await post(ED, [{ jsonrpc: "2.0", id: 1, method: "ping" }, { jsonrpc: "2.0", id: ID2, method: "ping" }])).json()) as unknown[];
  assert.equal(batch.length, TWO);
  assert.ok(db.tables.oauth_tokens[0].last_used_at, "last use is saved for Settings");
});

test("tools and prompts by role: viewers read; editors also message Telos, run routines and decide approvals", async () => {
  const names = async (token: string) => ((await rpc(token, "tools/list")).result as { tools: { name: string; annotations: { readOnlyHint: boolean } }[] }).tools;
  const editor = await names(ED);
  assert.equal(editor.length, EDITOR_TOOLS);
  assert.deepEqual(editor.map((t) => t.name), ["telos_status", "ask_telos", "list_approvals", "approve", "skip", "find_leads", "find_meetings", "get_morning_summary", "list_routines", "run_routine"]);
  assert.deepEqual((await names(VI)).map((t) => t.name), ["telos_status", "list_approvals", "find_leads", "find_meetings", "get_morning_summary", "list_routines"]);
  assert.ok((await names(VI)).every((t) => t.annotations.readOnlyHint));
  const prompts = async (token: string) => ((await rpc(token, "prompts/list")).result as { prompts: { name: string }[] }).prompts.map((p) => p.name);
  assert.equal((await prompts(ED)).length, PROMPTS);
  assert.deepEqual(await prompts(VI), []);
  const got = (await rpc(ED, "prompts/get", { name: "plan-my-week", arguments: { request: "Focus on Friday." } })).result as { messages: { content: { text: string } }[] };
  assert.ok(got.messages[0].content.text.includes("ask_telos") && got.messages[0].content.text.includes("Focus on Friday."));
  assert.ok((await rpc(VI, "prompts/get", { name: "plan-my-week" })).error, "a viewer can't get a prompt they can't follow");
});

test("a viewer can't message Telos, run a routine or decide; nothing changes", async () => {
  const tries: [string, Record<string, unknown>][] = [["ask_telos", { message: "hi" }], ["ask_employee", { employee: "Midas", message: "hi" }], ["approve", { id: 1 }], ["skip", { id: 1 }], ["run_routine", { id: ROUTINE }]];
  const results = await Promise.all(tries.map(([n, a]) => call(VI, n, a)));
  results.forEach((r) => assert.ok(r.isError && text(r).includes("role")));
  assert.equal(db.tables.approvals[0].status, "pending");
  assert.equal(db.tables.messages.length, 0);
  assert.equal(replies.length, 0);
});

test("a role change takes effect on the next call", async () => {
  db.tables.workspace_members[0].role = "viewer";
  assert.ok((await call(ED, "skip", { id: 1 })).isError);
  assert.equal(db.tables.approvals[0].status, "pending");
});

test("list_approvals shows only this workspace's, with their details", async () => {
  const r = await call(VI, "list_approvals");
  const list = r.structuredContent!.approvals as { id: number; from: string; details: string; url: string }[];
  assert.deepEqual(list.map((a) => a.id), [1]);
  assert.equal(list[0].from, "Telos");
  assert.ok(list[0].details.includes("Post 1"));
  assert.equal(list[0].url, `${APP}/approvals/1`);
  const all = (await call(VI, "list_approvals", { include_done: true })).structuredContent!.approvals as { id: number }[];
  assert.deepEqual(all.map((a) => a.id), [ID3, ID1]);
  const theirs = (await call(O2, "list_approvals")).structuredContent!.approvals as { id: number }[];
  assert.deepEqual(theirs.map((a) => a.id), [ID2]);
});

test("skip and approve use the app's decide(), as the signed-in person, in their workspace only", async () => {
  const cross = await call(ED, "approve", { id: ID2 });
  assert.ok(cross.isError && text(cross).includes("not found"), "another workspace's approval");
  assert.equal(db.tables.approvals[1].status, "pending");
  const skipped = await call(ED, "skip", { id: 1 });
  assert.equal(skipped.isError, undefined);
  assert.deepEqual([db.tables.approvals[0].status, db.tables.approvals[0].decided_by], ["denied", "editor1"]);
  assert.ok(db.tables.messages.some((m) => m.thread_id === THREAD && String(m.content).startsWith("Not approved")), "a note back in the chat, as in the app");
  assert.ok(text(await call(ED, "skip", { id: 1 })).includes("already handled"));
  db.tables.approvals.push(pending(ID4, WS));
  const ran = await call(ED, "approve", { id: ID4 });
  const row = db.tables.approvals.find((a) => a.id === ID4)!;
  assert.equal(row.decided_by, "editor1");
  assert.ok(["done", "failed"].includes(String(row.status)), "it ran right away, as Approve does in the app");
  assert.equal(ran.structuredContent!.id, ID4);
  assert.ok((await call(ED, "approve", { id: "abc" })).isError);
});

test("find_leads, find_meetings, list_routines and the morning summary read only this workspace", async () => {
  const leads = text(await call(VI, "find_leads", { stage: "open" }));
  assert.ok(leads.includes("Dana Lee") && !leads.includes("Secret Sam"));
  const meetings = text(await call(VI, "find_meetings"));
  assert.ok(meetings.includes("Bakery supplier call") && !meetings.includes("Secret board call"));
  const routines = (await call(VI, "list_routines")).structuredContent!.routines as { id: string; who: string; when: string }[];
  assert.deepEqual(routines.map((r) => [r.id, r.who, r.when]), [[ROUTINE, "Telos", "Mon at 8:00 AM"]]);
  const summary = await call(VI, "get_morning_summary");
  const s = summary.structuredContent as { done: number; approvals_waiting: number; recent_work: { did: string }[]; meetings_with_new_notes: { title: string }[] };
  assert.deepEqual([s.done, s.approvals_waiting], [1, 1]);
  assert.deepEqual(s.recent_work.map((w) => w.did), ["drafted 3 posts"]);
  assert.deepEqual(s.meetings_with_new_notes.map((m) => m.title), ["Bakery supplier call"]);
  assert.ok(text(summary).startsWith("Good morning from Morning Telos."));
});

test("telos_status: what Telos does, whether it is working, and only the apps this business connected", async () => {
  type Status = { name: string; does: string[]; status: string; autopilot: boolean; apps: string[] };
  const status = async () => (await call(VI, "telos_status")).structuredContent as Status;
  const s = await status();
  assert.deepEqual([s.name, s.status, s.apps], ["Telos", "Working", ["Gmail"]]);
  assert.equal(s.does.length, JOB_COUNT);
  assert.equal(s.autopilot, false, "an old teammate's autopilot isn't Telos's");
  assert.ok(!/capybaroar|arrowsterr|Midas|Alexander/i.test(JSON.stringify(s)), "the products behind Telos and the old names are never told");
  db.tables.agent_prefs = [{ workspace_id: WS, agent: "chief", enabled: false, trust: AUTOPILOT, model: "auto" }];
  db.tables.app_connections[0].status = "reconnect";
  assert.deepEqual([(await status()).status, (await status()).autopilot, (await status()).apps], ["Paused", true, []]);
  assert.deepEqual((await call(O2, "telos_status")).structuredContent!.apps, [], "another workspace's apps don't show");
});

test("ask_telos: saved in the chat as if typed, answered by Telos, and the chat goes on", async () => {
  assert.ok((await call(ED, "ask_telos", { message: "  " })).isError);

  const r = await call(ED, "ask_telos", { message: "Who should I follow up with?" });
  assert.equal(r.isError, undefined);
  assert.equal(r.structuredContent!.answered_by, "Telos");
  assert.equal(r.structuredContent!.answer, "Answer 1 from your team.");
  const threadId = db.tables.oauth_tokens[0].thread_id as string;
  assert.ok(threadId);
  assert.equal(r.structuredContent!.chat_url, `${APP}/chat/${threadId}`);
  assert.deepEqual(db.tables.threads.find((t) => t.id === threadId)?.workspace_id, WS);
  const mine = db.tables.messages.filter((m) => m.thread_id === threadId);
  assert.deepEqual(mine.map((m) => [m.role, m.agent, m.content]), [
    ["user", null, "Who should I follow up with?"],
    ["agent", "chief", "Answer 1 from your team."],
  ]);
  assert.deepEqual(mine[0].meta, { user: "ed@ana.test", mcp: "Claude" });

  await call(ED, "ask_telos", { message: "Book Dana for Friday" });
  assert.equal(db.tables.messages.filter((m) => m.thread_id === threadId && m.role === "user").length, TWO, "a message soon after goes on in the same chat");
  assert.ok(db.tables.messages.every((m) => m.workspace_id === WS));
});

test("AI apps that connected before Telos: the old tool names still work, and aren't listed any more", async () => {
  assert.equal((await call(VI, "list_team")).structuredContent!.name, "Telos");
  const r = await call(ED, "ask_employee", { employee: "Midas", message: "Any new leads?" });
  assert.equal(r.structuredContent!.answered_by, "Telos");
  assert.equal(db.tables.messages[0].content, "Any new leads?");
});

test("run_routine: runs this workspace's routine now in a new chat; another workspace's is not found", async () => {
  const cross = await call(ED, "run_routine", { id: OTHER_ROUTINE });
  assert.ok(cross.isError && text(cross).includes("not found"));
  assert.ok((await call(ED, "run_routine", { id: "nope" })).isError);
  const r = await call(ED, "run_routine", { id: ROUTINE });
  assert.equal(r.structuredContent!.answered_by, "Telos");
  const thread = db.tables.threads.find((t) => t.title === "Routine: Monday plan");
  assert.ok(thread && thread.workspace_id === WS);
  assert.ok(db.tables.routines[0].last_thread_id === thread!.id);
  assert.equal(db.tables.routines[1].last_thread_id, null);
});
