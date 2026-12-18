// The worker's LinkedIn sending jobs (src/lib/linkedin/jobs.ts, 045) against a fake database and a fake LinkedIn: a
// claimed send runs as a dry run while LINKEDIN_LIVE is off, a load that fails is counted and the rest go on, the
// chat check before a message (a reply, a hand-typed message, ours and invite notes), the accept sweep and withdraw
// with nothing to do, and the canary telling staff by email. Nothing here reaches LinkedIn or Resend.
// Run with: node --conditions=react-server --test tests/server/*.test.ts (part of npm test).

import { randomBytes } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fakeDb } from "./fakeDb.ts";
import * as F from "./linkedinFixtures.ts";
import type * as T from "../../src/lib/linkedin/transport.ts";

register("./tsResolve.mjs", import.meta.url);

const J = await import("../../src/lib/linkedin/jobs.ts");
const { dryRunWhy } = await import("../../src/lib/linkedin/send.ts");

const OK = 200;
const KEY_BYTES = 32;
const ENV = { NODE_ENV: "test", SEALING_KEYS: `t1:${randomBytes(KEY_BYTES).toString("base64")}` } as NodeJS.ProcessEnv;
const NO_GAP = { read: [0, 0] as [number, number], write: [0, 0] as [number, number] };
const TUESDAY_10 = Date.parse("2026-11-03T10:00:00Z");
const MINUTE = 60_000;
const BEFORE = -10;
const AFTER = 5;
const LATER = 8;
const ID_BYTES = 4;
const WITHDRAW_DAYS = 28;

type Call = { url: string; init: Record<string, unknown> };
const at = (minutes: number) => F.SENT_AT + minutes * MINUTE;

function reply(body: unknown): Response {
  const text = JSON.stringify(body);
  const headers = new Headers();
  Object.assign(headers, { getSetCookie: () => [] });
  return { status: OK, headers, text: async () => text, json: async () => JSON.parse(text) } as unknown as Response;
}

/** A fake LinkedIn account: the inbox has Alice's conversation with `history` in it. */
function account(history: unknown[]) {
  const calls: Call[] = [];
  const fetcher: T.Fetcher = async (url, init) => {
    calls.push({ url, init });
    if (url.includes("messengerConversations")) return reply(F.graphql("messengerConversationsByCategoryQuery", [F.conversation("alice", F.alice, at(LATER))]));
    return reply(F.graphql("messengerMessagesBySyncToken", decodeURIComponent(url).includes("deliveredAt") ? [] : history));
  };
  const acc: T.Account = { id: `acct-${randomBytes(ID_BYTES).toString("hex")}`, memberId: F.SELF, session: { jar: { li_at: "x", JSESSIONID: '"ajax:1"' }, userAgent: "Mozilla/5.0 Test", timeZone: "UTC", proxy: null }, fetcher, env: ENV, gaps: NO_GAP };
  return { acc, calls };
}

test("the chat check counts only what came after the approval; ours and invite notes aren't hand-typed", async () => {
  const history = [F.message("old", F.alice, "Earlier hello", at(BEFORE)), F.message("h1", F.self, "Nice to connect", at(AFTER)), F.message("h2", F.alice, "Thanks", at(LATER))];
  const since = F.SENT_AT;
  const plain = await J.chatSince(account(history).acc, { memberId: F.ALICE, ours: new Set(), notes: [], since });
  assert.deepEqual(plain, { conversationUrn: F.conversationUrn("alice"), manual: true, inbound: 1 });
  const ours = await J.chatSince(account(history).acc, { memberId: F.ALICE, ours: new Set([F.messageUrn("h1")]), notes: [], since });
  assert.equal(ours.manual, false);
  const note = await J.chatSince(account(history).acc, { memberId: F.ALICE, ours: new Set(), notes: ["Nice to connect"], since });
  assert.equal(note.manual, false);
  const none = await J.chatSince(account(history).acc, { memberId: F.CAROL, ours: new Set(), notes: [], since });
  assert.deepEqual(none, { conversationUrn: null, manual: false, inbound: 0 });
});

const loadOf = (id: string) => ({
  send: { id, workspace_id: "w1", lead_id: "l1", kind: "invite", body: "Hi {{first_name}}", attempts: 0, created_at: new Date(TUESDAY_10).toISOString() },
  lead: { name: "Ana Diaz", linkedin: "https://www.linkedin.com/in/ana-diaz", member_id: null },
  live: true,
  mine: null,
  sticky: null,
  team: [],
  ours: [],
  notes: [],
});

test("a claimed send is a dry run while LINKEDIN_LIVE is off; a load that fails doesn't stop the rest", async () => {
  const db = fakeDb();
  const ends: Record<string, unknown>[] = [];
  db.rpcs.linkedin_send_claim = () => [
    { send_id: "s1", claim_id: "c1" },
    { send_id: "s2", claim_id: "c2" },
    { send_id: "s3", claim_id: "c3" },
  ];
  db.rpcs.linkedin_send_load = (a) => {
    if (a.p_send === "s2") throw new Error("boom");
    return a.p_send === "s3" ? null : loadOf(String(a.p_send));
  };
  db.rpcs.linkedin_send_end = (a) => (ends.push(a), true);
  const failing = db.rpc;
  db.rpc = async (name: string, args: Record<string, unknown> = {}) => {
    try {
      return await failing(name, args);
    } catch (e) {
      return { data: null, error: { message: (e as Error).message } };
    }
  };
  const logs: string[] = [];
  const counts = await J.linkedinSends(db as unknown as SupabaseClient, { env: ENV, now: () => TUESDAY_10, rand: () => 0, log: (m) => void logs.push(m) });
  assert.deepEqual([counts.dry, counts.failed, counts.lost, counts.sent], [1, 1, 1, 0]);
  assert.deepEqual([ends[0]!.p_send, ends[0]!.p_claim, ends[0]!.p_status, ends[0]!.p_reason], ["s1", "c1", "skipped", dryRunWhy("invite", "Ana Diaz")]);
  assert.ok(logs.some((l) => l.includes("s2")));
});

test("each part of the tick runs on its own: a failed claim is logged, and the rest go on", async () => {
  const db = fakeDb();
  const asked: string[] = [];
  db.rpcs.linkedin_accept_claim = () => (asked.push("accept"), []);
  db.rpcs.linkedin_withdraw_claim = () => (asked.push("withdraw"), []);
  const logs: string[] = [];
  const r = await J.linkedinWork(db as unknown as SupabaseClient, { env: ENV, log: (m) => void logs.push(m) });
  assert.deepEqual(r, { sends: { sent: 0, done: 0, dry: 0, waiting: 0, ended: 0, lost: 0, failed: 0 }, accepted: 0, withdrawn: 0, canary: null });
  assert.deepEqual(asked, ["accept", "withdraw"]);
  assert.ok(logs.some((l) => l.startsWith("LinkedIn send claim failed")));
});

test("the accept sweep and withdraw skip an account with nothing waiting or no session", async () => {
  const db = fakeDb();
  const opened: string[] = [];
  db.rpcs.linkedin_accept_claim = () => ["acc1"];
  db.rpcs.linkedin_invites_waiting = () => [];
  db.rpcs.linkedin_withdraw_claim = () => [{ account_id: "acc1", withdraw_days: WITHDRAW_DAYS, withdrawn_today: 0 }];
  db.rpcs.linkedin_open = (a) => (opened.push(String(a.p_account)), null);
  assert.equal(await J.linkedinAccepts(db as unknown as SupabaseClient, { env: ENV }), 0);
  assert.deepEqual(opened, [], "no invite waits, so LinkedIn isn't read");
  assert.equal(await J.linkedinWithdraw(db as unknown as SupabaseClient, { env: ENV }), 0);
  assert.deepEqual(opened, ["acc1"]);
});

test("the canary: off without LINKEDIN_CANARY_ACCOUNT, once a day, and a failure emails staff", async () => {
  const db = fakeDb();
  const due: unknown[] = [];
  db.rpcs.linkedin_canary_due = (a) => (due.push(a.p_account), true);
  db.rpcs.linkedin_open = () => null;
  assert.equal(await J.linkedinCanary(db as unknown as SupabaseClient, { env: ENV }), null);
  assert.deepEqual(due, []);
  const mails: { to: string[]; subject: string }[] = [];
  const resend = {
    key: "re_test",
    from: "Morning Telos <hi@test.dev>",
    fetch: (async (_u: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { to: string[]; subject: string };
      mails.push({ to: body.to, subject: body.subject });
      return new Response("{}", { status: OK });
    }) as unknown as typeof fetch,
  };
  const logs: string[] = [];
  const env = { ...ENV, LINKEDIN_CANARY_ACCOUNT: "canary1", STAFF_EMAILS: "ops@test.dev" } as NodeJS.ProcessEnv;
  assert.equal(await J.linkedinCanary(db as unknown as SupabaseClient, { env, resend, log: (m) => void logs.push(m) }), false);
  assert.deepEqual(due, ["canary1"]);
  assert.deepEqual(mails.map((m) => m.to), [["ops@test.dev"]]);
  assert.ok(logs[0]!.includes("daily LinkedIn check failed"));
  db.rpcs.linkedin_canary_due = () => false;
  assert.equal(await J.linkedinCanary(db as unknown as SupabaseClient, { env, resend }), null, "not due again today");
  assert.equal(mails.length, 1);
});
