// Messaging the team in Slack on the server (src/lib/slackServer.ts, /api/slack/link): a real turn with a fake Slack,
// database and Claude. What a channel's turn can see, what a direct message's turn can, one run per job, and staff only.
// Run with: node --conditions=react-server --test tests/server/*.test.ts (part of npm test).
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { register } from "node:module";
import { beforeEach, test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LoopClient } from "../../src/lib/agentLoop.ts";
import { fakeDb } from "./fakeDb.ts";
import { isRouter, routerReply } from "./stubs/claude.ts";
import { auth } from "./stubs/serverAuth.ts";

register("./tsResolve.mjs", import.meta.url);
process.env.SEALING_KEYS = `t1:${randomBytes(32).toString("base64")}`;
process.env.STAFF_EMAILS = "ana@telos.test";
const HEX = "0123456789abcdef0123456789abcdef";
Object.assign(process.env, { SLACK_CLIENT_ID: "111.222", SLACK_CLIENT_SECRET: HEX, SLACK_SIGNING_SECRET: HEX });

const { installDeps, linkDeps, runSlackJob } = await import("../../src/lib/slackServer.ts");
const { open, seal } = await import("../../src/lib/sealing.ts");
const route = await import("../../src/app/api/slack/link/route.ts");

const WS = "11111111-2222-4333-8444-555555555555";
const ANA = "aaaaaaaa-2222-4333-8444-000000000001";
const CHAT = "cccccccc-2222-4333-8444-000000000001";
const TEAM = "T0OURS";
const TOKEN = "xoxb-test-only";

let db: ReturnType<typeof fakeDb>;
let slack: { method: string; auth: string | null; body: Record<string, string> }[];
let asked: { system: unknown; messages: unknown; tools?: { name: string }[] }[];
const alerts: string[] = [];
const client = () => db as unknown as SupabaseClient;

const net = (async (url: RequestInfo | URL, init?: RequestInit) => {
  const u = new URL(String(url));
  assert.equal(u.origin, "https://slack.com", "nothing else is called");
  slack.push({ method: u.pathname.slice("/api/".length), auth: new Headers(init?.headers).get("authorization"), body: Object.fromEntries(new URLSearchParams(String(init?.body))) });
  return Response.json({ ok: true, ts: "99.1" });
}) as typeof fetch;

const claude = {
  beta: {
    messages: {
      create: async (p: (typeof asked)[number] & { model: string }) => {
        if (isRouter(p)) return routerReply("Alexander");
        asked.push(structuredClone(p));
        return { id: "m", type: "message", role: "assistant", model: p.model, content: [{ type: "text", text: "We open at 8." }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
      },
    },
  },
} as unknown as LoopClient;

beforeEach(() => {
  db = fakeDb({}, { autoId: ["messages", "ai_usage"] });
  slack = [];
  asked = [];
  alerts.length = 0;
  const soon = new Date(Date.now() + 5 * 864e5).toISOString();
  Object.assign(db.tables, {
    workspaces: [{ id: WS, name: "Ana's Bakery", website: null, plan: "trial", status: "trialing", trial_ends_at: soon, period_start: new Date().toISOString() }],
    workspace_members: [{ workspace_id: WS, user_id: ANA, role: "owner", email: "ana@telos.test" }],
    slack_teams: [{ workspace_id: WS, team_id: TEAM, team_name: "Bakery", app_id: "A0APP", bot_user: "U0BOT", token_sealed: seal(TOKEN, `slack:${TEAM}`) }],
    slack_people: [{ team_id: TEAM, workspace_id: WS, slack_user: "U0ANA", user_id: ANA, thread_id: null, thread_at: null }],
    slack_threads: [{ team_id: TEAM, workspace_id: WS, channel: "C1", root_ts: "10.1", thread_id: CHAT }],
    slack_events: [{ event_id: "Ev1", workspace_id: WS, user_id: ANA, reply_ts: null, received_at: new Date().toISOString() }],
    threads: [{ id: CHAT, workspace_id: WS, title: "Hours", created_by: ANA }],
    // The channel's chat went on in the app, where an answer held something private.
    messages: [
      { id: 1, thread_id: CHAT, workspace_id: WS, role: "user", agent: null, content: "CHANNEL-QUESTION", meta: { slack: "channel" } },
      { id: 2, thread_id: CHAT, workspace_id: WS, role: "agent", agent: "chief", content: "CHANNEL-ANSWER", meta: { slack: "channel" } },
      { id: 3, thread_id: CHAT, workspace_id: WS, role: "user", agent: null, content: "PRIVATE-QUESTION", meta: {} },
      { id: 4, thread_id: CHAT, workspace_id: WS, role: "agent", agent: "chief", content: "PRIVATE-ANSWER", meta: {} },
    ],
    knowledge_docs: [{ workspace_id: WS, title: "Hours", body: "KNOWLEDGE-HOURS", agent: null, source: "manual", updated_at: new Date().toISOString() }],
    memories: [{ id: 1, workspace_id: WS, agent: null, fact: "SECRET-MEMORY", thread_id: null, created_at: new Date().toISOString() }],
    skills: [],
    agent_prefs: [],
    ai_usage: [],
    jobs: [],
  });
  db.rpcs.ai_spend = () => 0;
  db.rpcs.slack_waits = () => false;
  auth.db = db;
  auth.emails = new Map([[ANA, "ana@telos.test"]]);
  auth.roles = new Map([[`${ANA}:${WS}`, "owner"]]);
});

const queue = (p: Record<string, unknown>) =>
  db.tables.jobs.push({ id: 7, kind: "slack_in", workspace_id: WS, attempts: 0, max_attempts: 2, done_at: null, locked_until: null, payload: { event_id: "Ev1", team_id: TEAM, user_id: ANA, slack_user: "U0ANA", channel: "D1", thread_ts: null, dm: true, body: "When do we open?", ...p } });
const run = () => runSlackJob(client(), 7, { client: () => claude, log: () => {}, call: { fetch: net }, alert: (m) => void alerts.push(m) }, "https://x.test");

test("a channel's turn sees Knowledge and what was said in the channel, and nothing private", async () => {
  queue({ dm: false, channel: "C1", thread_ts: "10.1" });
  await run();
  assert.deepEqual(alerts, []);
  assert.equal(asked.length, 1);
  const seen = JSON.stringify(asked[0]);
  for (const word of ["KNOWLEDGE-HOURS", "CHANNEL-QUESTION", "CHANNEL-ANSWER", "When do we open?"]) assert.ok(seen.includes(word), word);
  for (const word of ["PRIVATE-QUESTION", "PRIVATE-ANSWER", "SECRET-MEMORY"]) assert.ok(!seen.includes(word), `${word} reached a channel`);
  const own = (asked[0].tools ?? []).map((t) => t.name).sort();
  assert.deepEqual(own.filter((n) => n !== "handoff"), ["search_knowledge"], "no app, inbox, client or memory tool");
  assert.deepEqual(slack.map((c) => [c.method, c.auth, c.body.channel]), [["chat.postMessage", `Bearer ${TOKEN}`, "C1"], ["chat.update", `Bearer ${TOKEN}`, "C1"]]);
  assert.equal(slack[0].body.thread_ts, "10.1");
  assert.match(slack[1].body.text, /We open at 8\.$/);
  assert.deepEqual(db.tables.messages.slice(-2).map((m) => (m.meta as { slack?: string }).slack), ["channel", "channel"], "the next mention can read this answer");
});

test("a direct message's turn has the team's tools and memory", async () => {
  queue({});
  await run();
  const seen = JSON.stringify(asked[0]);
  assert.ok(seen.includes("SECRET-MEMORY") && !seen.includes("CHANNEL-QUESTION"), "its own chat, with memory");
  assert.ok((asked[0].tools ?? []).some((t) => t.name === "remember"));
});

test("a job runs once, and is saved as done", async () => {
  queue({});
  await Promise.all([run(), run()]);
  assert.equal(asked.length, 1);
  assert.ok(db.tables.jobs[0].done_at);
  await run();
  assert.equal(asked.length, 1);
});

test("a token that was canceled forgets that install, never one made since", async () => {
  const revoked = (async () => {
    // Another workspace connects this Slack while the job is on its way.
    db.tables.slack_teams = [{ ...db.tables.slack_teams[0], workspace_id: "99999999-2222-4333-8444-555555555555", token_sealed: "v2.new" }];
    return Response.json({ ok: false, error: "token_revoked" });
  }) as typeof fetch;
  queue({});
  await runSlackJob(client(), 7, { client: () => claude, log: () => {}, call: { fetch: revoked }, alert: () => {} }, "https://x.test");
  assert.deepEqual(db.tables.slack_teams.map((t) => t.token_sealed), ["v2.new"]);
  assert.equal(asked.length, 0);
});

test("the token is sealed for its own Slack, and disconnecting cancels it", async () => {
  let saved: Record<string, unknown> = {};
  db.rpcs.slack_install = (a) => ((saved = a), "ok");
  await installDeps(client(), null, "https://x.test").save("hash", { teamId: "T0NEW", teamName: "New", botUser: "U0B", appId: "A0APP", token: "xoxb-new", slackUser: "U0ANA" });
  assert.ok(!JSON.stringify(saved).includes("xoxb-new"), "never saved as it is");
  assert.equal(open(String(saved.p_sealed), "slack:T0NEW"), "xoxb-new");
  assert.throws(() => open(String(saved.p_sealed), `slack:${TEAM}`), "not in another Slack's row");
  await linkDeps(client(), async () => ({ ok: true, userId: ANA, email: null }), null, "", () => {}, { fetch: net }).disconnect(WS);
  assert.deepEqual([db.tables.slack_teams, slack.map((c) => c.method)], [[], ["auth.revoke"]]);
});

const post = (user: string, action: string) =>
  route.POST(new Request("https://app.test/api/slack/link", { method: "POST", headers: { Authorization: `Bearer ${user}` }, body: JSON.stringify({ workspaceId: WS, action }) }));

test("only staff for now, the state goes in a cookie scripts can't read, and status never holds the token", async () => {
  db.rpcs.slack_code_start = () => "ok";
  const res = await post(ANA, "install");
  const { url } = (await res.json()) as { url: string };
  const cookie = res.headers.get("set-cookie") ?? "";
  assert.ok(cookie.startsWith(`mt_slack_state=${new URL(url).searchParams.get("state")};`));
  for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/api/slack"]) assert.ok(cookie.includes(flag), flag);
  const status = await (await post(ANA, "status")).text();
  assert.ok(status.includes("Bakery") && !status.includes("v2.") && !status.includes("xoxb"));
  auth.emails.set(ANA, "ana@customer.test");
  for (const action of ["status", "install", "link", "disconnect"]) assert.equal((await post(ANA, action)).status, 404, action);
});
