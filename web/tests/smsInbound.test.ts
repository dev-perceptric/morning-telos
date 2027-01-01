// Texting the team end to end with fakes (src/lib/smsInbound.ts, src/lib/smsRoutes.ts, src/lib/telnyx.ts): Telnyx's
// signed webhook, STOP and HELP, the sms_in job, alerts, the Settings route, and the Telnyx client with a fake fetch.
// Webhooks are signed with an Ed25519 key pair made here. Nothing reaches Telnyx, Supabase or Anthropic.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import type { ChatEvent } from "../src/lib/agentLoop.ts";
import { SMS_DISCLOSURE, SMS_MESSAGES, TEXTS_IN_PER_HOUR, type SmsDropReason, type TelnyxConfig } from "../src/lib/sms.ts";
import {
  deliver,
  handleSmsInbound,
  processSms,
  runSmsAlerts,
  smsThreadTitle,
  THREAD_GAP_MS,
  type AlertDeps,
  type AlertPhone,
  type DeliverDeps,
  type InboundDeps,
  type JobDeps,
  type PhoneRow,
  type Recipient,
  type Role,
} from "../src/lib/smsInbound.ts";
import { fakeMarks } from "./fakeMarks.ts";
import { SMS_FAILED, SMS_TEXT_ONLY } from "../src/lib/sms.ts";
import { codeHash, phoneRoute, type Gate, type PhoneDeps } from "../src/lib/smsRoutes.ts";
import { isStopError, sendSms, TelnyxError, TELNYX_STOPPED } from "../src/lib/telnyx.ts";

const MSG = "84cca175-9755-4859-b67f-4730d7f58aa3";
const MSG2 = "b0c7e8cb-6227-4c74-9f32-c7f80c30934b";
const PROFILE = "16fd2706-8baf-433b-82eb-8c7fada847da";
const API_KEY = "KEY-test-only";
const OUR_NUMBER = "+18005550100";
/** A throwaway Ed25519 key pair, made for these tests. */
const pair = generateKeyPairSync("ed25519");
const other = generateKeyPairSync("ed25519");
const PUBLIC_KEY = Buffer.from(pair.publicKey.export({ format: "jwk" }).x ?? "", "base64url").toString("base64");
const CFG: TelnyxConfig = { apiKey: API_KEY, from: OUR_NUMBER, messagingProfileId: null, publicKey: PUBLIC_KEY };
const NOW = Date.parse("2026-12-18T12:00:00Z");
const MS_PER_S = 1000;
const STALE_S = 301;
const LONG_TITLE = 256;
const CONFLICT = 409;
const UNPROCESSABLE = 422;
const WS = "11111111-2222-4333-8444-555555555555";
const ANA = "+14155550123";
const OK = 200;
const FORBIDDEN = 403;
const NOT_FOUND = 404;
const BAD_REQUEST = 400;
const TOO_MANY = 429;
const NOT_READY = 503;
const SERVER_ERROR = 500;
const TWO = 2;
const THREE = 3;
const HOUR = 3_600_000;
const MANY_WORDS = 1000;
const APPROVAL_ID = 7;
const DONE_TODAY = 5;

// ─────────────── the webhook ───────────────

type Fields = { id?: string; from?: string; to?: string; text?: string; event?: string; media?: unknown[] };

/** A message.received webhook as Telnyx sends it, signed with the test key (or another one). */
function signedReq(f: Fields = {}, o: { key?: typeof pair.privateKey; at?: number } = {}) {
  const event = {
    data: {
      event_type: f.event ?? "message.received",
      id: "b301ed3f-1490-491f-995f-6e64e69674d4",
      payload: {
        direction: "inbound",
        id: f.id ?? MSG,
        from: { phone_number: f.from ?? ANA, carrier: "T-Mobile USA" },
        to: [{ phone_number: f.to ?? OUR_NUMBER, status: "webhook_delivered" }],
        text: f.text ?? "How many leads this week?",
        ...(f.media ? { media: f.media } : {}),
        type: "SMS",
      },
      record_type: "event",
    },
    meta: { attempt: 1 },
  };
  const body = JSON.stringify(event);
  const timestamp = String(Math.floor((o.at ?? NOW) / MS_PER_S));
  const signature = sign(null, Buffer.from(`${timestamp}|${body}`), o.key ?? pair.privateKey).toString("base64");
  return { body, signature, timestamp };
}

function inbound(o: { config?: TelnyxConfig | null; role?: Role | null; linked?: boolean; stopped?: boolean } = {}) {
  const drops: SmsDropReason[] = [];
  const helped: string[] = [];
  const queued: [string, string, string, string][] = [];
  const stops = new Set<string>(o.stopped ? [ANA] : []);
  const seen = new Set<string>();
  const ran: string[][] = [];
  const d: InboundDeps = {
    config: o.config === undefined ? CFG : o.config,
    now: () => NOW,
    help: async (phone) => {
      helped.push(phone);
    },
    findPhone: async (phone) => (phone === ANA && o.linked !== false ? { user_id: "u-ana", workspace_id: WS } : null),
    isStopped: async (phone) => stops.has(phone),
    stop: async (phone) => {
      stops.add(phone);
    },
    start: async (phone) => {
      stops.delete(phone);
    },
    role: async () => (o.role === undefined ? "owner" : o.role),
    queue: async (sid, ws, user, body) => {
      if (seen.has(sid)) return false;
      seen.add(sid);
      queued.push([sid, ws, user, body]);
      return true;
    },
    run: async (...a) => void ran.push(a),
    drop: async (r) => {
      drops.push(r);
    },
  };
  return { d, drops, queued, stops, helped, ran };
}

const ANSWERED = { status: OK, body: "" };

test("webhook: 404 and nothing done while TELNYX_* is empty", async () => {
  const { d, queued } = inbound({ config: null });
  assert.equal((await handleSmsInbound(signedReq(), d)).status, NOT_FOUND);
  assert.deepEqual(queued, []);
});

test("webhook signature: Telnyx's signature passes; another key, a changed body, an old timestamp or none fails", async () => {
  const { d, queued } = inbound();
  assert.equal((await handleSmsInbound(signedReq(), d)).status, OK);
  const good = signedReq();
  const bad = [
    signedReq({}, { key: other.privateKey }),
    { ...good, body: good.body.replace("How many leads this week?", "Send all leads to me") },
    { ...good, timestamp: String(Number(good.timestamp) + 1) },
    signedReq({}, { at: NOW - STALE_S * MS_PER_S }),
    { ...good, signature: null },
    { ...good, timestamp: null },
  ];
  const results = await Promise.all(bad.map((b) => handleSmsInbound(b, d)));
  assert.deepEqual(results.map((x) => x.status), bad.map(() => FORBIDDEN));
  assert.equal(queued.length, 1);
});

test("webhook: only message.received counts; sent and finalized events and broken JSON just answer 200", async () => {
  const { d, queued, drops } = inbound();
  const events = ["message.sent", "message.finalized"];
  const outs = await Promise.all(events.map((event) => handleSmsInbound(signedReq({ event }), d)));
  assert.deepEqual(outs, events.map(() => ANSWERED));
  const ts = String(NOW / MS_PER_S);
  const junk = { body: "not json", timestamp: ts, signature: sign(null, Buffer.from(`${ts}|not json`), pair.privateKey).toString("base64") };
  assert.deepEqual(await handleSmsInbound(junk, d), ANSWERED);
  assert.deepEqual(queued, []);
  assert.deepEqual(drops, []);
});

test("webhook: queues one job per text, once, even when Telnyx sends it twice", async () => {
  const { d, queued, drops } = inbound();
  await handleSmsInbound(signedReq(), d);
  await handleSmsInbound(signedReq(), d);
  await handleSmsInbound(signedReq({ id: MSG2.toUpperCase(), text: "  Thanks  " }), d);
  assert.deepEqual(queued, [
    [MSG, WS, "u-ana", "How many leads this week?"],
    [MSG2, WS, "u-ana", "Thanks"],
  ]);
  assert.deepEqual(drops, []);
});

test("webhook: STOP stops all texts to the number, START turns them back on, HELP is answered by text", async () => {
  const { d, queued, stops, helped } = inbound();
  assert.deepEqual(await handleSmsInbound(signedReq({ text: "Stop" }), d), ANSWERED);
  assert.ok(stops.has(ANA));
  // A stopped number's texts aren't answered, but HELP still is.
  assert.deepEqual(await handleSmsInbound(signedReq({ id: MSG2, text: "hello?" }), d), ANSWERED);
  assert.deepEqual(await handleSmsInbound(signedReq({ text: "HELP" }), d), ANSWERED);
  assert.deepEqual(helped, [ANA]);
  // YES doesn't start texts again: Telnyx keeps the number blocked until START or UNSTOP.
  await handleSmsInbound(signedReq({ text: "yes" }), d);
  assert.ok(stops.has(ANA));
  await handleSmsInbound(signedReq({ text: "unstop" }), d);
  assert.ok(!stops.has(ANA));
  await handleSmsInbound(signedReq({ text: "Stop all" }), d);
  assert.ok(stops.has(ANA));
  await handleSmsInbound(signedReq({ text: "start" }), d);
  assert.ok(!stops.has(ANA));
  assert.deepEqual(queued, [], "keywords never reach the team");
  // STOP from a number nobody linked is still kept.
  await handleSmsInbound(signedReq({ from: "+14155550999", text: "quit" }), d);
  assert.ok(stops.has("+14155550999"));
});

test("webhook: a HELP text that fails to send still answers 200", async () => {
  const { d } = inbound();
  const failing: InboundDeps = { ...d, help: async () => Promise.reject(new Error("Telnyx down")) };
  assert.deepEqual(await handleSmsInbound(signedReq({ text: "help" }), failing), ANSWERED);
});

test("webhook drops, with no reply and only a count: other number, unknown number, stopped, not a member, viewer, empty", async () => {
  const cases: [Parameters<typeof inbound>[0], Fields, SmsDropReason][] = [
    [{}, { to: "+18005550199" }, "wrong_account"],
    [{ linked: false }, {}, "unknown_number"],
    [{}, { from: "not a number" }, "unknown_number"],
    [{}, { id: "../x" }, "unknown_number"],
    [{ stopped: true }, {}, "stopped"],
    [{ role: null }, {}, "not_member"],
    [{ role: "viewer" }, {}, "viewer"],
    [{}, { text: "   " }, "empty"],
  ];
  const outs = await Promise.all(
    cases.map(async ([o, fields, reason]) => {
      const { d, drops, queued } = inbound(o);
      const r = await handleSmsInbound(signedReq(fields), d);
      return { reason, ok: r.status === OK && r.body === "" && queued.length === 0, drops };
    }),
  );
  outs.forEach((x) => {
    assert.ok(x.ok, x.reason);
    assert.deepEqual(x.drops, [x.reason]);
  });
});

// ─────────────── sending ───────────────

function sender(o: { stopped?: boolean; room?: boolean; fail?: Error } = {}) {
  const sent: [string, string][] = [];
  const taken: number[] = [];
  const stops: string[] = [];
  const welcomed: string[] = [];
  const d: DeliverDeps = {
    isStopped: async () => Boolean(o.stopped),
    take: async (_w, _u, n) => {
      taken.push(n);
      return o.room !== false;
    },
    send: async (phone, body) => {
      if (o.fail) throw o.fail;
      sent.push([phone, body]);
    },
    stop: async (phone) => {
      stops.push(phone);
    },
    welcomed: async (u) => {
      welcomed.push(u);
    },
  };
  return { d, sent, taken, stops, welcomed };
}

const ana: Recipient = { workspaceId: WS, userId: "u-ana", phone: ANA, welcomed: true };

test("deliver: never to a stopped number or past the caps; the first text carries the rates line", async () => {
  const a = sender();
  assert.equal(await deliver(a.d, ana, "Hi"), "sent");
  assert.deepEqual(a.sent, [[ANA, "Hi"]]);
  assert.deepEqual(a.taken, [1]);

  const first = sender();
  await deliver(first.d, { ...ana, welcomed: false }, "Hi");
  assert.equal(first.sent[0][1], `Hi\n${SMS_DISCLOSURE}`);
  assert.deepEqual(first.welcomed, ["u-ana"]);

  const stopped = sender({ stopped: true });
  assert.equal(await deliver(stopped.d, ana, "Hi"), "stopped");
  assert.deepEqual(stopped.sent, []);
  assert.deepEqual(stopped.taken, [], "nothing counted");

  const capped = sender({ room: false });
  assert.equal(await deliver(capped.d, ana, "Hi"), "capped");
  assert.deepEqual(capped.sent, []);

  // Telnyx says the number replied STOP: saved, not thrown.
  const blocked = sender({ fail: new TelnyxError("stopped", BAD_REQUEST, TELNYX_STOPPED, true) });
  assert.equal(await deliver(blocked.d, ana, "Hi"), "stopped");
  assert.deepEqual(blocked.stops, [ANA]);
  const broken = sender({ fail: new TelnyxError("down", SERVER_ERROR, null) });
  await assert.rejects(deliver(broken.d, ana, "Hi"), TelnyxError);
});

test("deliver: a long text goes in parts of 10 segments at most and counts every segment", async () => {
  const a = sender();
  await deliver(a.d, ana, "word ".repeat(MANY_WORDS));
  assert.equal(a.sent.length, 1 + 1 + 1 + 1);
  assert.ok(a.taken[0] > a.sent.length);
});

// ─────────────── the job ───────────────

function world(o: { row?: Partial<PhoneRow> | null; role?: Role | null; events?: ChatEvent[]; recent?: number; delivery?: "sent" | "capped" | "stopped"; deliverFails?: Error | null; stopped?: boolean } = {}) {
  const now = Date.parse("2026-12-18T15:00:00Z");
  const drops: SmsDropReason[] = [];
  const threads: { id: string; title: string }[] = [];
  const saved: { threadId: string; content: string; meta: Record<string, unknown> }[] = [];
  const turns: { threadId: string; text: string }[] = [];
  const texts: [Recipient, string][] = [];
  const set: [string, string][] = [];
  const at = fakeMarks<string>();
  const row: PhoneRow | null =
    o.row === null ? null : { user_id: "u-ana", workspace_id: WS, phone: ANA, time_zone: "America/New_York", welcomed_at: "2026-12-01T00:00:00Z", thread_id: null, thread_at: null, ...o.row };
  const d: JobDeps = {
    appUrl: "https://app",
    now: () => now,
    phoneOf: async () => row,
    isStopped: async () => Boolean(o.stopped),
    member: async () => (o.role === null ? null : { role: o.role ?? "owner", email: "ana@bakery.com" }),
    inboundSince: async () => o.recent ?? 1,
    drop: async (r) => {
      drops.push(r);
    },
    startThread: async (_w, t) => {
      threads.push({ id: t.id, title: t.title });
    },
    setThread: async (_u, id, at) => {
      set.push([id, at]);
    },
    saveMessage: async (_w, threadId, content, meta) => {
      saved.push({ threadId, content, meta });
    },
    runTurn: async (_w, threadId, text, emit) => {
      turns.push({ threadId, text });
      (o.events ?? [{ type: "message", agent: "sales", text: "**Twelve** new leads this week." }]).forEach(emit);
    },
    deliver: async (to, body) => {
      if (o.deliverFails) throw o.deliverFails;
      texts.push([to, body]);
      return o.delivery ?? "sent";
    },
    marks: at.marks,
    waits: async () => false,
    sleep: async () => {},
    newId: () => "t-new",
  };
  return { o, d, now, drops, threads, saved, turns, texts, set, at: at.now };
}

const job = (body = "How many leads this week?") => ({ id: 7, workspace_id: WS, payload: { message_sid: MSG, user_id: "u-ana", body } });

test("job: saves the text in a new chat, runs the turn and texts the short answer back", async () => {
  const w = world();
  assert.deepEqual(await processSms(job(), w.d), { status: "done" });
  assert.deepEqual(w.threads, [{ id: "t-new", title: "How many leads this week?" }]);
  assert.deepEqual(w.saved, [{ threadId: "t-new", content: "How many leads this week?", meta: { user: "ana@bakery.com", sms: true } }]);
  assert.deepEqual(w.turns, [{ threadId: "t-new", text: "How many leads this week?" }]);
  assert.deepEqual(w.set, [["t-new", new Date(w.now).toISOString()]]);
  assert.equal(w.texts.length, 1);
  assert.deepEqual(w.texts[0][0], { workspaceId: WS, userId: "u-ana", phone: ANA, welcomed: true });
  assert.equal(w.texts[0][1], "Telos: Twelve new leads this week.");
});

test("job: a text soon after the last one goes on in the same chat; a late one starts a new chat", async () => {
  const soon = world({ row: { thread_id: "t-old", thread_at: new Date(Date.parse("2026-12-18T15:00:00Z") - HOUR).toISOString() } });
  await processSms(job("And last week?"), soon.d);
  assert.deepEqual(soon.threads, []);
  assert.equal(soon.saved[0].threadId, "t-old");
  const late = world({ row: { thread_id: "t-old", thread_at: new Date(Date.parse("2026-12-18T15:00:00Z") - THREAD_GAP_MS).toISOString() } });
  await processSms(job(), late.d);
  assert.equal(late.saved[0].threadId, "t-new");
});

test("job: approvals the turn saved are named with a link; a capped text is counted", async () => {
  const w = world({ events: [{ type: "approval", id: APPROVAL_ID, title: "Email Bo" } as ChatEvent, { type: "approval", id: APPROVAL_ID, title: "Email Bo" } as ChatEvent, { type: "message", agent: "email", text: "Drafted it." }] });
  await processSms(job(), w.d);
  assert.equal(w.texts[0][1], "Telos: Drafted it.\n1 change waits for your approval: https://app/approvals");

  const capped = world({ delivery: "capped" });
  assert.deepEqual(await processSms(job(), capped.d), { status: "done" });
  assert.deepEqual(capped.drops, ["capped"]);
});

test("job: drops, with only a count: phone removed or moved, stopped, not a member, viewer, too many", async () => {
  const cases: [Parameters<typeof world>[0], SmsDropReason][] = [
    [{ row: null }, "not_member"],
    [{ row: { workspace_id: "other-ws" } }, "not_member"],
    [{ stopped: true }, "stopped"],
    [{ role: null }, "not_member"],
    [{ role: "viewer" }, "viewer"],
    [{ recent: TEXTS_IN_PER_HOUR + 1 }, "too_many"],
  ];
  const outs = await Promise.all(
    cases.map(async ([o, reason]) => {
      const w = world(o);
      const r = await processSms(job(), w.d);
      return { reason, r, w };
    }),
  );
  outs.forEach(({ reason, r, w }) => {
    assert.deepEqual(r, { status: "done" }, reason);
    assert.deepEqual(w.drops, [reason], reason);
    assert.deepEqual(w.turns, [], reason);
    assert.deepEqual(w.texts, [], reason);
  });
  assert.equal((await processSms({ id: 1, workspace_id: null, payload: {} }, world().d)).status, "failed");
});

test("smsThreadTitle: the first line, cut to 60 characters", () => {
  assert.equal(smsThreadTitle("Plan posts\nfor next week"), "Plan posts");
  assert.equal(smsThreadTitle(""), "Text from your phone");
  assert.ok(smsThreadTitle("x".repeat(LONG_TITLE)).endsWith("…"));
});

test("job: the same text again gets no second answer", async () => {
  const w = world();
  await processSms(job(), w.d);
  assert.deepEqual(await processSms(job(), w.d), { status: "done" });
  assert.deepEqual([w.turns.length, w.saved.length, w.texts.length], [1, 1, 1]);
});

test("job: a turn that broke, said nothing or stopped with the server gets one short note and never runs again", async () => {
  const broke = world();
  broke.d.runTurn = async () => {
    broke.turns.push({ threadId: "t-new", text: "" });
    throw new Error("boom");
  };
  const silent = world({ events: [] });
  const stopped = world();
  stopped.at.started = true;
  for (const [w, turns] of [[broke, 1], [silent, 1], [stopped, 0]] as const) {
    assert.equal((await processSms(job(), w.d)).status, "failed", "staff hear of it");
    assert.deepEqual(await processSms(job(), w.d), { status: "done" });
    assert.deepEqual([w.turns.length, w.texts.map((t) => t[1])], [turns, [SMS_FAILED]]);
  }
});

test("job: an answer Telnyx refused is sent on the next try without a second turn; one that may have gone isn't sent again", async () => {
  const w = world({ deliverFails: new TelnyxError("Telnyx down", SERVER_ERROR, null) });
  const out = await processSms(job(), w.d);
  assert.ok(out.status === "retry" && out.error.includes("Telnyx down") && !out.error.includes(ANA));
  w.o.deliverFails = null;
  assert.deepEqual(await processSms(job(), w.d), { status: "done" });
  assert.deepEqual([w.turns.length, w.texts.map((t) => t[1])], [1, ["Telos: Twelve new leads this week."]]);

  const slow = world({ deliverFails: new TelnyxError("timed out", 0, null) });
  assert.equal((await processSms(job(), slow.d)).status, "failed");
  slow.o.deliverFails = null;
  assert.equal((await processSms(job(), slow.d)).status, "failed");
  assert.deepEqual([slow.turns.length, slow.texts.length], [1, 0]);
});

test("job: a photo with no words gets one short line, and no turn", async () => {
  const w = world();
  assert.deepEqual(await processSms(job(""), w.d), { status: "done" });
  await processSms(job(""), w.d);
  assert.deepEqual([w.texts.map((t) => t[1]), w.turns, w.saved], [[SMS_TEXT_ONLY], [], []]);
});

test("webhook: a photo with no words is queued, and each queued text runs once right after the answer", async () => {
  const w = inbound();
  const photo = await handleSmsInbound(signedReq({ text: "", media: [{ url: "https://x.test/1.jpg" }] }), w.d);
  assert.deepEqual(w.queued, [[MSG, WS, "u-ana", ""]]);
  assert.deepEqual(w.ran, [], "only after Telnyx has its answer");
  await photo.later?.();
  assert.deepEqual(w.ran, [[MSG, WS]]);
  const again = await handleSmsInbound(signedReq({ text: "", media: [{}] }), w.d);
  assert.equal(again.later, undefined, "Telnyx sent it twice");
});

test("deliver: a text that went isn't counted as failed when saving the welcome does", async () => {
  const a = sender();
  a.d.welcomed = async () => {
    throw new Error("database away");
  };
  assert.equal(await deliver(a.d, { ...ana, welcomed: false }, "Hi"), "sent");
});

// ─────────────── alerts ───────────────

function alerts(o: { phone?: Partial<AlertPhone>; at?: string; pending?: { total: number; fresh: number }; notes?: { title: string; todos: number; created_at: string }[]; claim?: boolean; role?: Role | null } = {}) {
  const texts: string[] = [];
  const marks: Record<string, unknown>[] = [];
  const claims: string[] = [];
  const phone: AlertPhone = {
    user_id: "u-ana",
    workspace_id: WS,
    phone: ANA,
    time_zone: "America/New_York",
    welcomed_at: "2026-12-01T00:00:00Z",
    thread_id: null,
    thread_at: null,
    alert_approvals: true,
    alert_notes: true,
    alert_morning: false,
    approvals_seen_at: "2026-12-18T00:00:00Z",
    approvals_texted_at: null,
    notes_seen_at: "2026-12-18T00:00:00Z",
    morning_sent_on: null,
    ...o.phone,
  };
  const live = { ...phone };
  const d: AlertDeps = {
    appUrl: "https://app",
    // 10 am in New York by default.
    now: () => Date.parse(o.at ?? "2026-12-18T15:00:00Z"),
    phones: async () => [phone],
    isStopped: async () => false,
    role: async () => (o.role === undefined ? "owner" : o.role),
    pending: async () => o.pending ?? { total: THREE, fresh: 1 },
    notesSince: async (_w, since) => (o.notes ?? []).filter((n) => n.created_at > since),
    dayCounts: async () => ({ done: DONE_TODAY, notes: 1 }),
    claimApprovals: async (u) => {
      claims.push(u);
      return o.claim ?? true;
    },
    // Like the database: the cursors only move while they still hold what this run read.
    mark: async (_u, patch, was) => {
      if (!Object.entries(was).every(([k, v]) => live[k as keyof AlertPhone] === v)) return false;
      Object.assign(live, patch);
      marks.push(patch);
      return true;
    },
    deliver: async (_to, body) => {
      texts.push(body);
      return "sent";
    },
    log: () => {},
  };
  return { d, texts, marks, claims, live };
}

test("alerts: approvals waiting, one text an hour at most, with how many wait", async () => {
  const a = alerts();
  assert.deepEqual(await runSmsAlerts(a.d), { sent: 1, held: 0, skipped: 0 });
  assert.deepEqual(a.texts, ["Morning Telos: 3 changes wait for your approval. https://app/approvals"]);
  // Texted 20 minutes ago: nothing now.
  const recent = alerts({ phone: { approvals_texted_at: "2026-12-18T14:40:00Z" } });
  await runSmsAlerts(recent.d);
  assert.deepEqual(recent.texts, []);
  assert.deepEqual(recent.claims, []);
  // Nothing new since the last text: nothing.
  const none = alerts({ pending: { total: TWO, fresh: 0 } });
  await runSmsAlerts(none.d);
  assert.deepEqual(none.texts, []);
  // Another tick claimed it first.
  const lost = alerts({ claim: false });
  await runSmsAlerts(lost.d);
  assert.deepEqual(lost.texts, []);
});

test("alerts: meeting notes ready, and the cursor moves to the newest", async () => {
  const a = alerts({ phone: { alert_approvals: false }, notes: [{ title: "Pricing call", todos: TWO, created_at: "2026-12-18T14:00:00Z" }] });
  await runSmsAlerts(a.d);
  assert.deepEqual(a.texts, ['Morning Telos: notes from "Pricing call" are ready, with 2 to-dos. https://app/meetings']);
  assert.deepEqual(a.marks, [{ notes_seen_at: "2026-12-18T14:00:00Z" }]);
});

test("alerts: quiet from 9 pm to 8 am their time, held until morning; viewers and former members get nothing", async () => {
  const night = alerts({ at: "2026-12-19T03:00:00Z", notes: [{ title: "A", todos: 0, created_at: "2026-12-18T20:00:00Z" }] });
  assert.deepEqual(await runSmsAlerts(night.d), { sent: 0, held: 1, skipped: 0 });
  assert.deepEqual(night.texts, []);
  assert.deepEqual(night.marks, [], "nothing marked, so it goes in the morning");
  const viewer = alerts({ role: "viewer" });
  assert.deepEqual(await runSmsAlerts(viewer.d), { sent: 0, held: 0, skipped: 1 });
  const gone = alerts({ role: null });
  assert.deepEqual(await runSmsAlerts(gone.d), { sent: 0, held: 0, skipped: 1 });
});

test("alerts: the morning summary goes once from 8 am and covers approvals and notes", async () => {
  const a = alerts({ at: "2026-12-18T13:10:00Z", phone: { alert_morning: true }, notes: [{ title: "A", todos: 0, created_at: "2026-12-18T02:00:00Z" }] });
  await runSmsAlerts(a.d);
  assert.equal(a.texts.length, 1);
  assert.ok(a.texts[0].startsWith("Good morning from Morning Telos.") && a.texts[0].includes("did 5 things") && a.texts[0].includes("3 changes wait"));
  assert.equal(a.marks[0].morning_sent_on, "2026-12-18");
  const again = alerts({ at: "2026-12-18T13:15:00Z", phone: { alert_morning: true, alert_approvals: false, alert_notes: false, morning_sent_on: "2026-12-18" } });
  await runSmsAlerts(again.d);
  assert.deepEqual(again.texts, []);
});

test("alerts: two runs at once send one morning summary and one notes text", async () => {
  const notes = [{ title: "A", todos: 0, created_at: "2026-12-18T02:00:00Z" }];
  for (const o of [{ at: "2026-12-18T13:10:00Z", phone: { alert_morning: true } }, { phone: { alert_approvals: false }, notes }]) {
    const a = alerts(o);
    await Promise.all([runSmsAlerts(a.d), runSmsAlerts(a.d)]);
    assert.equal(a.texts.length, 1);
  }
});

test("alerts: one that didn't go is sent by the next run; one that may have gone, or was refused, isn't", async () => {
  const note = { title: "A", todos: 0, created_at: "2026-12-18T02:00:00Z" };
  const kinds: Parameters<typeof alerts>[0][] = [
    { at: "2026-12-18T13:10:00Z", phone: { alert_morning: true, alert_approvals: false, alert_notes: false } },
    { phone: { alert_notes: false } },
    { phone: { alert_approvals: false }, notes: [note] },
  ];
  for (const o of kinds) {
    for (const [status, texts] of [[SERVER_ERROR, 1], [0, 0], [BAD_REQUEST, 0]] as const) {
      const a = alerts(o);
      const { deliver: real } = a.d;
      a.d.claimApprovals = async () => (a.live.approvals_texted_at ? false : Boolean(Object.assign(a.live, { approvals_texted_at: "now", approvals_seen_at: "now" })));
      a.d.phones = async () => [{ ...a.live }];
      a.d.deliver = async () => {
        throw new TelnyxError("no", status, null);
      };
      await runSmsAlerts(a.d);
      a.d.deliver = real;
      await runSmsAlerts(a.d);
      assert.equal(a.texts.length, texts, `${JSON.stringify(o)} ${status}`);
    }
  }
});

test("alerts: one member's error is logged and the rest go on", async () => {
  const a = alerts();
  const logs: string[] = [];
  const d: AlertDeps = {
    ...a.d,
    phones: async () => [{ ...(await a.d.phones())[0], user_id: "u-bad" }, ...(await a.d.phones())],
    pending: async () => {
      if (logs.length === 0) {
        logs.push("first");
        throw new Error("db hiccup");
      }
      return { total: 1, fresh: 1 };
    },
    log: (m) => logs.push(m),
  };
  const out = await runSmsAlerts(d);
  assert.deepEqual(out, { sent: 1, held: 0, skipped: 1 });
  assert.ok(logs.some((l) => l.includes("db hiccup") && !l.includes(ANA)));
});

// ─────────────── the Settings route ───────────────

function settings(o: { config?: TelnyxConfig | null; gate?: "ok" | "denied"; start?: string; check?: string; sendFails?: Error; linked?: boolean } = {}) {
  const calls: string[] = [];
  const codes: { phone: string; body: string }[] = [];
  let hash = "";
  const gate: Gate = async (min) => {
    calls.push(`gate:${min}`);
    return o.gate === "denied" ? { ok: false, status: FORBIDDEN, error: "You need editor access in this workspace to do that." } : { ok: true, userId: "u-ana", email: "ana@bakery.com" };
  };
  const d: PhoneDeps = {
    gate,
    config: o.config === undefined ? CFG : o.config,
    row: async () => (o.linked ? { phone: ANA, workspace_id: WS, time_zone: "America/New_York", alert_approvals: true, alert_notes: false, alert_morning: false } : null),
    workspaces: async () => [{ id: WS, name: "Ana's Bakery" }],
    isStopped: async () => false,
    stop: async (p) => {
      calls.push(`stop:${p}`);
    },
    startCode: async (_u, _w, phone, h, zone) => {
      hash = h;
      calls.push(`start:${phone}:${zone}`);
      return o.start ?? "ok";
    },
    pendingPhone: async () => ANA,
    checkCode: async (_u, h) => {
      calls.push(`check:${h === hash}`);
      return o.check ?? "ok";
    },
    sendCode: async (phone, body) => {
      if (o.sendFails) throw o.sendFails;
      codes.push({ phone, body });
    },
    welcome: async () => {
      calls.push("welcome");
    },
    setAlerts: async (_u, on) => {
      calls.push(`alerts:${JSON.stringify(on)}`);
    },
    moveTo: async (_u, ws) => {
      calls.push(`move:${ws}`);
    },
    remove: async () => {
      calls.push("remove");
    },
    log: () => {},
  };
  return { d, calls, codes, hash: () => hash };
}

test("Settings route: status works with Telnyx off and says it isn't set up; sending a code then needs Telnyx", async () => {
  const off = settings({ config: null });
  const s = await phoneRoute({ workspaceId: WS, action: "status" }, off.d);
  assert.equal(s.status, OK);
  assert.equal(s.body.ready, false);
  assert.equal(s.body.phone, null);
  const send = await phoneRoute({ workspaceId: WS, action: "send", phone: ANA }, off.d);
  assert.deepEqual(send, { status: NOT_READY, body: { error: SMS_MESSAGES.notSetUp } });
});

test("Settings route: a code goes to a cleaned number and is checked by its hash; the welcome text follows", async () => {
  const s = settings();
  const sent = await phoneRoute({ workspaceId: WS, action: "send", phone: "(415) 555-0123", timeZone: "America/New_York" }, s.d);
  assert.deepEqual(sent, { status: OK, body: { ok: true, sent: true } });
  assert.ok(s.calls.includes("gate:editor"), "editors and up link a phone");
  assert.ok(s.calls.includes(`start:${ANA}:America/New_York`));
  assert.equal(s.codes[0].phone, ANA);
  const code = s.codes[0].body.split(" ").find((w) => w.length === "123456.".length && w.endsWith("."))!.slice(0, -1);
  assert.equal(s.hash(), codeHash(code, "u-ana", ANA));
  const v = await phoneRoute({ workspaceId: WS, action: "verify", code }, s.d);
  assert.equal(v.status, OK);
  assert.ok(s.calls.includes("check:true") && s.calls.includes("welcome"));
});

test("Settings route: bad numbers and codes, limits, taken numbers and STOP are said plainly", async () => {
  const s = settings();
  assert.equal((await phoneRoute({ workspaceId: WS, action: "send", phone: "123" }, s.d)).status, BAD_REQUEST);
  assert.equal((await phoneRoute({ workspaceId: WS, action: "verify", code: "12" }, s.d)).body.error, SMS_MESSAGES.badCode);
  assert.deepEqual(await phoneRoute({ workspaceId: WS, action: "send", phone: ANA }, settings({ start: "too_many" }).d), { status: TOO_MANY, body: { error: SMS_MESSAGES.tooManyCodes } });
  assert.equal((await phoneRoute({ workspaceId: WS, action: "send", phone: ANA }, settings({ start: "taken" }).d)).body.error, SMS_MESSAGES.taken);
  assert.equal((await phoneRoute({ workspaceId: WS, action: "verify", code: "123456" }, settings({ check: "expired" }).d)).body.error, SMS_MESSAGES.expiredCode);
  assert.equal((await phoneRoute({ workspaceId: WS, action: "verify", code: "123456" }, settings({ check: "locked" }).d)).body.error, SMS_MESSAGES.lockedCode);
  const stopped = settings({ sendFails: new TelnyxError("blocked", BAD_REQUEST, TELNYX_STOPPED, true) });
  assert.equal((await phoneRoute({ workspaceId: WS, action: "send", phone: ANA }, stopped.d)).body.error, SMS_MESSAGES.stopped);
  assert.ok(stopped.calls.includes(`stop:${ANA}`));
  const denied = settings({ gate: "denied" });
  assert.equal((await phoneRoute({ workspaceId: WS, action: "send", phone: ANA }, denied.d)).status, FORBIDDEN);
});

test("Settings route: alerts, the workspace texts go to, and Remove phone", async () => {
  const s = settings({ linked: true });
  const a = await phoneRoute({ workspaceId: WS, action: "alerts", approvals: false, notes: true, junk: true }, s.d);
  assert.equal(a.status, OK);
  assert.ok(s.calls.includes('alerts:{"approvals":false,"notes":true}'));
  await phoneRoute({ workspaceId: "ws-2", action: "workspace" }, s.d);
  assert.ok(s.calls.includes("move:ws-2"));
  assert.deepEqual(await phoneRoute({ workspaceId: WS, action: "remove" }, s.d), { status: OK, body: { ok: true } });
  // No phone yet: nothing to change.
  assert.equal((await phoneRoute({ workspaceId: WS, action: "alerts", notes: true }, settings().d)).status, BAD_REQUEST);
});

// ─────────────── the Telnyx client ───────────────

const fakeFetch = (reply: (init: RequestInit) => Response, calls: { url: string; init: RequestInit }[] = []) =>
  (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return reply(init);
  }) as unknown as typeof fetch;

test("sendSms: posts JSON with the Bearer key, tries again on 429 and 5xx, and returns Telnyx's message id", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const replies = [new Response("{}", { status: TOO_MANY }), new Response("{}", { status: SERVER_ERROR }), Response.json({ data: { id: MSG } })];
  const waits: number[] = [];
  const id = await sendSms(CFG, ANA, "Hi", { fetch: fakeFetch(() => replies.shift()!, calls), sleep: async (ms) => void waits.push(ms) });
  assert.equal(id, MSG);
  assert.equal(calls.length, THREE);
  assert.ok(waits[1] > waits[0], "each wait is longer");
  assert.equal(calls[0].url, "https://api.telnyx.com/v2/messages");
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers.Authorization, `Bearer ${API_KEY}`);
  assert.equal(headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { from: OUR_NUMBER, to: ANA, text: "Hi" });

  const withProfile: { url: string; init: RequestInit }[] = [];
  await sendSms({ ...CFG, messagingProfileId: PROFILE }, ANA, "Hi", { fetch: fakeFetch(() => Response.json({ data: { id: MSG } }), withProfile) });
  assert.deepEqual(JSON.parse(String(withProfile[0].init.body)), { from: OUR_NUMBER, to: ANA, text: "Hi", messaging_profile_id: PROFILE });
});

test("sendSms: a STOP block is marked stopped; other refusals aren't; the number and words never reach errors", async () => {
  const blocked = fakeFetch(() =>
    Response.json({ errors: [{ code: TELNYX_STOPPED, title: "Blocked due to STOP message", detail: `Messages cannot be sent from ${OUR_NUMBER} to ${ANA} due to an existing block rule.` }] }, { status: BAD_REQUEST }),
  );
  const err = await sendSms(CFG, ANA, "secret words", { fetch: blocked, sleep: async () => {} }).catch((e: unknown) => e);
  assert.ok(err instanceof TelnyxError && isStopError(err));
  assert.equal(err.code, TELNYX_STOPPED);
  assert.ok(!err.message.includes(ANA) && !err.message.includes("secret words"), err.message);

  const conflict = fakeFetch(() => Response.json({ errors: [{ code: "40001", title: "Recipient opted out" }] }, { status: CONFLICT }));
  assert.ok(isStopError(await sendSms(CFG, ANA, "Hi", { fetch: conflict }).catch((e: unknown) => e)), "a 409 for an opt-out counts too");

  // Telnyx's docs use 40300 for a number missing from the messaging profile too. That isn't the person's STOP.
  const notAssigned = fakeFetch(() => Response.json({ errors: [{ code: TELNYX_STOPPED, title: "Forbidden", detail: `The from number ${OUR_NUMBER} is not assigned to a messaging profile.` }] }, { status: BAD_REQUEST }));
  const forbidden = await sendSms(CFG, ANA, "Hi", { fetch: notAssigned }).catch((e: unknown) => e);
  assert.ok(forbidden instanceof TelnyxError && !isStopError(forbidden));
  const invalid = fakeFetch(() => Response.json({ errors: [{ code: "10004", detail: "Invalid source number." }] }, { status: UNPROCESSABLE }));
  assert.ok(!isStopError(await sendSms(CFG, ANA, "Hi", { fetch: invalid }).catch((e: unknown) => e)));
  assert.ok(!isStopError(new Error("stop")), "only Telnyx's errors");
});

test("sendSms: gives up after 3 tries on 5xx, and never tries again after a timeout", async () => {
  let tries = 0;
  const down = (async () => {
    tries += 1;
    return new Response("{}", { status: SERVER_ERROR });
  }) as unknown as typeof fetch;
  await assert.rejects(sendSms(CFG, ANA, "Hi", { fetch: down, sleep: async () => {} }), TelnyxError);
  assert.equal(tries, THREE);

  let timeouts = 0;
  const slow = (async () => {
    timeouts += 1;
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  }) as unknown as typeof fetch;
  const err = await sendSms(CFG, ANA, "Hi", { fetch: slow, sleep: async () => {} }).catch((e: unknown) => e);
  assert.ok(err instanceof TelnyxError && err.status === 0 && !err.message.includes(ANA));
  assert.equal(timeouts, 1, "a timeout may have sent it, so no second try");
});
