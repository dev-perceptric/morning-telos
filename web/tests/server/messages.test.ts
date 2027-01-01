// Texts, Telegram messages and team emails through the worker's own jobs, over a fake database: one answer each, in
// order, and answered right after they come in. Fake Telnyx, Telegram, Resend and AI: any other address fails the test.
// Run with: node --conditions=react-server --test tests/server/*.test.ts (part of npm test).
import assert from "node:assert/strict";
import { register } from "node:module";
import { beforeEach, test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LoopClient } from "../../src/lib/agentLoop.ts";
import type { Handler } from "../../src/lib/jobs.ts";
import { fakeDb } from "./fakeDb.ts";

register("./tsResolve.mjs", import.meta.url);
const { runNow } = await import("../../src/lib/jobsServer.ts");
const { smsJobHandlers } = await import("../../src/lib/smsServer.ts");
const { telegramJobHandlers } = await import("../../src/lib/telegramServer.ts");
const { teamEmailJobHandlers } = await import("../../src/lib/teamEmailServer.ts");

const WS = "11111111-2222-4333-8444-555555555555";
const ANA = "aaaaaaaa-2222-4333-8444-000000000001";
const env = { TELNYX_API_KEY: "KEY-test-only", TELNYX_FROM: "+18005550100", TELNYX_PUBLIC_KEY: Buffer.alloc(32, 1).toString("base64"), TELEGRAM_BOT_TOKEN: "123456789:AAH-test_only_xxxxxxxxxxxxxxxxxxxxxxx", TELEGRAM_BOT_USERNAME: "TestBot", TELEGRAM_WEBHOOK_SECRET: "test-secret-0123456789abcdef" };

let db: ReturnType<typeof fakeDb>;
let sent: string[];
let asked: string[];
const alerts: string[] = [];
const client = () => db as unknown as SupabaseClient;

const net = (async (url: RequestInfo | URL, init?: RequestInit) => {
  const { hostname } = new URL(String(url));
  sent.push((JSON.parse(String(init?.body)) as { text: string }).text);
  if (hostname === "api.telnyx.com") return Response.json({ data: { id: "out-1" } });
  if (hostname === "api.telegram.org") return Response.json({ ok: true, result: {} });
  throw new Error(`test tried to reach ${hostname}`);
}) as typeof fetch;

/** Answers with the last thing the person said, a moment later. */
const claude = {
  beta: {
    messages: {
      create: async (p: { model: string; messages: { content: unknown }[] }) => {
        const last = JSON.stringify(p.messages.at(-1)!.content);
        const said = ["first", "second"].find((w) => last.includes(w)) ?? "?";
        asked.push(said);
        await new Promise((r) => setTimeout(r, 20));
        return { id: "m", type: "message", role: "assistant", model: p.model, content: [{ type: "text", text: `About the ${said}.` }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
      },
    },
  },
} as unknown as LoopClient;

beforeEach(() => {
  db = fakeDb({}, { autoId: ["messages", "ai_usage"] });
  sent = [];
  asked = [];
  alerts.length = 0;
  const now = new Date().toISOString();
  Object.assign(db.tables, {
    workspaces: [{ id: WS, name: "Ana's Bakery", website: null, plan: "trial", status: "trialing", trial_ends_at: new Date(Date.now() + 5 * 864e5).toISOString(), period_start: now }],
    workspace_members: [{ workspace_id: WS, user_id: ANA, role: "owner", email: "ana@bakery.test" }],
    sms_phones: [{ user_id: ANA, workspace_id: WS, phone: "+12125550100", time_zone: "America/New_York", welcomed_at: now, thread_id: null, thread_at: null }],
    sms_inbound: ["s1", "s2"].map((message_sid) => ({ message_sid, workspace_id: WS, user_id: ANA, received_at: now })),
    telegram_chats: [{ user_id: ANA, workspace_id: WS, chat_id: 55, thread_id: null, thread_at: null }],
    telegram_updates: ["1", "2"].map((update_id) => ({ update_id, workspace_id: WS, user_id: ANA, received_at: now })),
  });
  db.rpcs.ai_spend = () => 0;
  db.rpcs.sms_take = () => true;
  // supabase/068_jobs_and_messages.sql: an earlier job of the same person that isn't finished.
  db.rpcs.message_waits = ({ p_job }) => db.tables.jobs.some((j) => Number(j.id) < Number(p_job) && !j.done_at);
});

/** How each webhook finds the job it queued. */
const KEY: Record<string, string> = { sms_in: "payload->>message_sid", telegram_in: "payload->>update_id" };
const channels: [string, (ids: string[]) => Record<string, unknown>[], () => Record<string, Handler>][] = [
  ["sms_in", (b) => b.map((body, i) => ({ message_sid: `s${i + 1}`, user_id: ANA, body })), () => smsJobHandlers(client(), { client: () => claude, log: (m) => void alerts.push(m), env, fetch: net }, "https://x.test")],
  ["telegram_in", (b) => b.map((body, i) => ({ update_id: String(i + 1), user_id: ANA, chat_id: 55, body })), () => telegramJobHandlers(client(), { client: () => claude, log: (m) => void alerts.push(m), env, fetch: net }, "https://x.test")],
];

for (const [kind, payloads, handlers] of channels) {
  const queue = (...bodies: string[]) =>
    (db.tables.jobs = payloads(bodies).map((payload, i) => ({ id: i + 1, kind, workspace_id: WS, payload, attempts: 0, max_attempts: 3, done_at: null })));

  test(`${kind}: two messages at once go to one chat and are answered in order`, async () => {
    queue("the first question", "the second question");
    await Promise.all([2, 1].map((id) => runNow(client(), kind, { id }, handlers(), (m) => void alerts.push(m))));
    assert.deepEqual(alerts, []);
    assert.equal(db.tables.threads.length, 1);
    assert.deepEqual(asked, ["first", "second"]);
    assert.deepEqual(sent, ["Telos: About the first.", "Telos: About the second."]);
    assert.ok(db.tables.messages.every((m) => m.thread_id === db.tables.threads[0].id));
    assert.ok(db.tables.jobs.every((j) => j.done_at));
  });

  test(`${kind}: a job that runs again after its answer went out does nothing`, async () => {
    queue("the first question");
    const which = { workspace_id: WS, [KEY[kind]]: kind === "sms_in" ? "s1" : "1" };
    const run = () => runNow(client(), kind, which, handlers(), (m) => void alerts.push(m));
    await run();
    Object.assign(db.tables.jobs[0], { attempts: 0, done_at: null });
    await run();
    assert.deepEqual([asked.length, sent.length, db.tables.threads.length, alerts], [1, 1, 1, []]);
    assert.ok(db.tables.jobs[0].done_at);
  });
}

// ─────────────── team email ───────────────

/** A fake Resend that hands out one received email. post answers each send. */
function resend(post: (n: number) => Response) {
  const mails: { text: string; headers: Record<string, string>; key: string | null }[] = [];
  const fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const { origin, pathname } = new URL(String(url));
    assert.equal(origin, "https://api.resend.com", "nothing else is called");
    if (pathname === "/emails/receiving/e1") return Response.json({ id: "e1", from: "ana@bakery.test", to: ["acme@team.test"], subject: "Hours", text: "the first question", headers: {}, authentication: { dkim: "pass", dmarc: "pass" }, message_id: "<in1@mail.test>", attachments: [] });
    mails.push({ ...(JSON.parse(String(init?.body)) as { text: string; headers: Record<string, string> }), key: new Headers(init?.headers).get("idempotency-key") });
    return post(mails.length);
  }) as typeof globalThis.fetch;
  const run = () => runNow(client(), "team_email", { id: 1 }, teamEmailJobHandlers(client(), { client: () => claude, log: (m) => void alerts.push(m), env: { RESEND_API_KEY: "re_test" }, fetch }, "team.test", "https://x.test"), (m) => void alerts.push(m));
  /** The job comes due again. */
  const again = () => (Object.assign(db.tables.jobs[0], { attempts: 0 }), run());
  db.tables.team_email = [{ workspace_id: WS, slug: "acme", enabled: true }];
  db.tables.team_email_inbound = [{ email_id: "e1", workspace_id: WS, received_at: new Date().toISOString() }];
  db.rpcs.team_email_sender = () => [{ kind: "member", user_id: ANA, role: "owner" }];
  db.tables.jobs = [{ id: 1, kind: "team_email", workspace_id: WS, payload: { email_id: "e1" }, attempts: 0, max_attempts: 3, done_at: null }];
  return { mails, run, again };
}

test("team_email: a failure after the email was recorded still gets the person one reply", async () => {
  const r = resend(() => Response.json({ id: "out-1" }));
  db.failNext.set("messages", "database away");
  await r.run();
  await r.again();
  assert.equal(r.mails.length, 1);
  assert.equal(db.tables.threads.length, 1);

  // The same when it failed before the turn started: the next try gives the whole answer.
  db.tables.team_email_messages = [];
  const before = resend(() => Response.json({ id: "out-2" }));
  db.failNext.set("team_email_inbound", "database away");
  await before.run();
  assert.equal(before.mails.length, 0);
  await before.again();
  await before.again();
  assert.equal(before.mails.length, 1);
  assert.match(before.mails[0].text, /About the first\./);
});

test("team_email: a finished answer is sent again with the same key, and one Resend already took counts as sent", async () => {
  const r = resend((n) => (n === 1 ? new Response("oops", { status: 500 }) : Response.json({ name: "invalid_idempotent_request" }, { status: 409 })));
  await r.run();
  assert.equal(db.tables.jobs[0].done_at, null);
  await r.again();
  assert.ok(db.tables.jobs[0].done_at);
  assert.equal(asked.length, 1, "one turn");
  assert.deepEqual([r.mails[0].key, r.mails[0].headers["Message-ID"]], [r.mails[1].key, r.mails[1].headers["Message-ID"]]);
  assert.equal(r.mails[0].headers["Auto-Submitted"], "auto-replied");
  assert.deepEqual([db.tables.team_email_inbound[0].reply, alerts], [null, []]);
});
