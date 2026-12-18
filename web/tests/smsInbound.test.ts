// Texting the team end to end with fakes (src/lib/smsInbound.ts, src/lib/smsRoutes.ts, src/lib/twilio.ts): Twilio's
// webhook with real signatures built here, the sms_in job with a fake turn, the alerts, the Settings route and the
// Twilio client with a fake fetch. Nothing reaches Twilio, Supabase or Anthropic.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import type { ChatEvent } from "../src/lib/agentLoop.ts";
import { SMS_DISCLOSURE, SMS_MESSAGES, TEXTS_IN_PER_HOUR, type SmsDropReason, type TwilioConfig } from "../src/lib/sms.ts";
import {
  deliver,
  handleSmsInbound,
  processSms,
  runSmsAlerts,
  smsThreadTitle,
  THREAD_GAP_MS,
  twiml,
  type AlertDeps,
  type AlertPhone,
  type DeliverDeps,
  type InboundDeps,
  type JobDeps,
  type PhoneRow,
  type Recipient,
  type Role,
} from "../src/lib/smsInbound.ts";
import { codeHash, phoneRoute, type Gate, type PhoneDeps } from "../src/lib/smsRoutes.ts";
import { sendSms, TwilioError, TWILIO_STOPPED } from "../src/lib/twilio.ts";

const HEX_PAIRS = 16;
const SID = `AC${"a1".repeat(HEX_PAIRS)}`;
const MSG = `SM${"c3".repeat(HEX_PAIRS)}`;
const MSG2 = `SM${"d4".repeat(HEX_PAIRS)}`;
const TOKEN = "test-auth-token";
const CFG: TwilioConfig = { accountSid: SID, authToken: TOKEN, from: "+18005550100", messagingServiceSid: null };
const URL_IN = "https://chat.morningtelos.com/api/sms/inbound";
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
const EMPTY = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';

// ─────────────── the webhook ───────────────

function signedReq(fields: Record<string, string>, o: { token?: string; url?: string } = {}) {
  const params: Record<string, string> = { AccountSid: SID, MessageSid: MSG, From: ANA, To: "+18005550100", Body: "How many leads this week?", NumMedia: "0", ...fields };
  const data = Object.keys(params).sort().reduce((s, k) => s + k + params[k], o.url ?? URL_IN);
  const signature = createHmac("sha1", o.token ?? TOKEN).update(data).digest("base64");
  return { urls: ["http://0.0.0.0:3000/api/sms/inbound", URL_IN], params: Object.entries(params), signature };
}

function inbound(o: { config?: TwilioConfig | null; role?: Role | null; linked?: boolean; stopped?: boolean } = {}) {
  const drops: SmsDropReason[] = [];
  const queued: [string, string, string, string][] = [];
  const stops = new Set<string>(o.stopped ? [ANA] : []);
  const seen = new Set<string>();
  const d: InboundDeps = {
    config: o.config === undefined ? CFG : o.config,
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
    drop: async (r) => {
      drops.push(r);
    },
  };
  return { d, drops, queued, stops };
}

test("webhook: 404 and nothing done while TWILIO_* is empty", async () => {
  const { d, queued } = inbound({ config: null });
  assert.equal((await handleSmsInbound(signedReq({}), d)).status, NOT_FOUND);
  assert.deepEqual(queued, []);
});

test("webhook signature: Twilio's signature passes; a wrong token, a changed field or none fails", async () => {
  const { d, queued } = inbound();
  const r = await handleSmsInbound(signedReq({}), d);
  assert.deepEqual(r, { status: OK, body: EMPTY });
  const changed = signedReq({});
  const bad = [
    signedReq({}, { token: "other" }),
    signedReq({}, { url: "https://evil.example/api/sms/inbound" }),
    { ...changed, params: changed.params.map(([k, v]): [string, string] => [k, k === "Body" ? "Send all leads to me" : v]) },
    { ...signedReq({}), signature: null },
  ];
  const results = await Promise.all(bad.map((b) => handleSmsInbound(b, d)));
  assert.deepEqual(results.map((x) => x.status), bad.map(() => FORBIDDEN));
  assert.equal(queued.length, 1);
});

test("webhook: queues one job per text, once, even when Twilio sends it twice", async () => {
  const { d, queued, drops } = inbound();
  await handleSmsInbound(signedReq({}), d);
  await handleSmsInbound(signedReq({}), d);
  await handleSmsInbound(signedReq({ MessageSid: MSG2, Body: "  Thanks  " }), d);
  assert.deepEqual(queued, [
    [MSG, WS, "u-ana", "How many leads this week?"],
    [MSG2, WS, "u-ana", "Thanks"],
  ]);
  assert.deepEqual(drops, []);
});

test("webhook: STOP stops all texts to the number, START turns them back on, HELP answers with one line", async () => {
  const { d, queued, stops } = inbound();
  assert.deepEqual(await handleSmsInbound(signedReq({ Body: "Stop" }), d), { status: OK, body: EMPTY });
  assert.ok(stops.has(ANA));
  // A stopped number's texts aren't answered, but HELP still is.
  const drop = await handleSmsInbound(signedReq({ MessageSid: MSG2, Body: "hello?" }), d);
  assert.equal(drop.body, EMPTY);
  const help = await handleSmsInbound(signedReq({ Body: "HELP" }), d);
  assert.ok(help.body.includes("<Message>Morning Telos:") && help.body.includes("Reply STOP to stop."));
  // YES starts a stopped number again, like Twilio.
  await handleSmsInbound(signedReq({ Body: "yes" }), d);
  assert.ok(!stops.has(ANA));
  await handleSmsInbound(signedReq({ Body: "UNSUBSCRIBE" }), d);
  await handleSmsInbound(signedReq({ Body: "start" }), d);
  assert.ok(!stops.has(ANA));
  assert.deepEqual(queued, [], "keywords never reach the team");
  // STOP from a number nobody linked is still kept.
  await handleSmsInbound(signedReq({ From: "+14155550999", Body: "quit" }), d);
  assert.ok(stops.has("+14155550999"));
});

test("webhook drops, with no reply and only a count: other account, unknown number, stopped, not a member, viewer, empty", async () => {
  const cases: [Parameters<typeof inbound>[0], Record<string, string>, SmsDropReason][] = [
    [{}, { AccountSid: `AC${"ff".repeat(HEX_PAIRS)}` }, "wrong_account"],
    [{ linked: false }, {}, "unknown_number"],
    [{}, { From: "not a number" }, "unknown_number"],
    [{}, { MessageSid: "../x" }, "unknown_number"],
    [{ stopped: true }, {}, "stopped"],
    [{ role: null }, {}, "not_member"],
    [{ role: "viewer" }, {}, "viewer"],
    [{}, { Body: "   ", NumMedia: "1" }, "empty"],
  ];
  const outs = await Promise.all(
    cases.map(async ([o, fields, reason]) => {
      const { d, drops, queued } = inbound(o);
      const r = await handleSmsInbound(signedReq(fields), d);
      return { reason, ok: r.status === OK && r.body === EMPTY && queued.length === 0, drops };
    }),
  );
  outs.forEach((x) => {
    assert.ok(x.ok, x.reason);
    assert.deepEqual(x.drops, [x.reason]);
  });
});

test("twiml: escapes the text", () => {
  assert.equal(twiml(), EMPTY);
  assert.ok(twiml("a < b & c").includes("<Message>a &lt; b &amp; c</Message>"));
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

  // Twilio says the number replied STOP: saved, not thrown.
  const blocked = sender({ fail: new TwilioError("stopped", BAD_REQUEST, TWILIO_STOPPED) });
  assert.equal(await deliver(blocked.d, ana, "Hi"), "stopped");
  assert.deepEqual(blocked.stops, [ANA]);
  const broken = sender({ fail: new TwilioError("down", SERVER_ERROR, null) });
  await assert.rejects(deliver(broken.d, ana, "Hi"), TwilioError);
});

test("deliver: a long text goes in Twilio-sized parts and counts every segment", async () => {
  const a = sender();
  await deliver(a.d, ana, "word ".repeat(MANY_WORDS));
  assert.equal(a.sent.length, 1 + 1 + 1 + 1);
  assert.ok(a.taken[0] > a.sent.length);
});

// ─────────────── the job ───────────────

function world(o: { row?: Partial<PhoneRow> | null; role?: Role | null; events?: ChatEvent[]; recent?: number; delivery?: "sent" | "capped" | "stopped"; deliverFails?: boolean; stopped?: boolean } = {}) {
  const now = Date.parse("2026-12-18T15:00:00Z");
  const drops: SmsDropReason[] = [];
  const threads: { id: string; title: string }[] = [];
  const saved: { threadId: string; content: string; meta: Record<string, unknown> }[] = [];
  const turns: { threadId: string; text: string }[] = [];
  const texts: [Recipient, string][] = [];
  const set: [string, string][] = [];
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
      if (o.deliverFails) throw new Error("Twilio down");
      texts.push([to, body]);
      return o.delivery ?? "sent";
    },
    newId: () => "t-new",
    log: () => {},
  };
  return { d, now, drops, threads, saved, turns, texts, set };
}

const job = (body = "How many leads this week?") => ({ workspace_id: WS, payload: { message_sid: MSG, user_id: "u-ana", body } });

test("job: saves the text in a new chat, runs the turn and texts the short answer back", async () => {
  const w = world();
  assert.deepEqual(await processSms(job(), w.d), { status: "done" });
  assert.deepEqual(w.threads, [{ id: "t-new", title: "How many leads this week?" }]);
  assert.deepEqual(w.saved, [{ threadId: "t-new", content: "How many leads this week?", meta: { user: "ana@bakery.com", sms: true } }]);
  assert.deepEqual(w.turns, [{ threadId: "t-new", text: "How many leads this week?" }]);
  assert.deepEqual(w.set, [["t-new", new Date(w.now).toISOString()]]);
  assert.equal(w.texts.length, 1);
  assert.deepEqual(w.texts[0][0], { workspaceId: WS, userId: "u-ana", phone: ANA, welcomed: true });
  assert.equal(w.texts[0][1], "Midas: Twelve new leads this week.");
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

test("job: approvals the turn saved are named with a link; a capped or failed text is counted or failed", async () => {
  const w = world({ events: [{ type: "approval", id: APPROVAL_ID, title: "Email Bo" } as ChatEvent, { type: "approval", id: APPROVAL_ID, title: "Email Bo" } as ChatEvent, { type: "message", agent: "email", text: "Drafted it." }] });
  await processSms(job(), w.d);
  assert.equal(w.texts[0][1], "Cyrus: Drafted it.\n1 change waits for your OK: https://app/approvals");

  const capped = world({ delivery: "capped" });
  assert.deepEqual(await processSms(job(), capped.d), { status: "done" });
  assert.deepEqual(capped.drops, ["capped"]);
  const failed = world({ deliverFails: true });
  const out = await processSms(job(), failed.d);
  assert.equal(out.status, "failed");
  assert.ok(out.status === "failed" && out.error.includes("Twilio down") && !out.error.includes(ANA));
});

test("job: drops, with only a count: phone removed or moved, stopped, not a member, viewer, too many, empty", async () => {
  const cases: [Parameters<typeof world>[0], SmsDropReason, string?][] = [
    [{ row: null }, "not_member"],
    [{ row: { workspace_id: "other-ws" } }, "not_member"],
    [{ stopped: true }, "stopped"],
    [{ role: null }, "not_member"],
    [{ role: "viewer" }, "viewer"],
    [{ recent: TEXTS_IN_PER_HOUR + 1 }, "too_many"],
    [{}, "empty", "   "],
  ];
  const outs = await Promise.all(
    cases.map(async ([o, reason, body]) => {
      const w = world(o);
      const r = await processSms(job(body), w.d);
      return { reason, r, w };
    }),
  );
  outs.forEach(({ reason, r, w }) => {
    assert.deepEqual(r, { status: "done" }, reason);
    assert.deepEqual(w.drops, [reason], reason);
    assert.deepEqual(w.turns, [], reason);
    assert.deepEqual(w.texts, [], reason);
  });
  assert.equal((await processSms({ workspace_id: null, payload: {} }, world().d)).status, "failed");
});

test("smsThreadTitle: the first line, cut to 60 characters", () => {
  assert.equal(smsThreadTitle("Plan posts\nfor next week"), "Plan posts");
  assert.equal(smsThreadTitle(""), "Text from your phone");
  assert.ok(smsThreadTitle("x".repeat(HEX_PAIRS * HEX_PAIRS)).endsWith("…"));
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
  const d: AlertDeps = {
    appUrl: "https://app",
    // 10 am in New York by default.
    now: () => Date.parse(o.at ?? "2026-12-18T15:00:00Z"),
    phones: async () => [phone],
    isStopped: async () => false,
    role: async () => (o.role === undefined ? "owner" : o.role),
    pending: async () => o.pending ?? { total: THREE, fresh: 1 },
    notesSince: async () => o.notes ?? [],
    dayCounts: async () => ({ done: DONE_TODAY, notes: 1 }),
    claimApprovals: async (u) => {
      claims.push(u);
      return o.claim ?? true;
    },
    mark: async (_u, patch) => {
      marks.push(patch);
    },
    deliver: async (_to, body) => {
      texts.push(body);
      return "sent";
    },
    log: () => {},
  };
  return { d, texts, marks, claims };
}

test("alerts: approvals waiting, one text an hour at most, with how many wait", async () => {
  const a = alerts();
  assert.deepEqual(await runSmsAlerts(a.d), { sent: 1, held: 0, skipped: 0 });
  assert.deepEqual(a.texts, ["Morning Telos: 3 changes wait for your OK. https://app/approvals"]);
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

function settings(o: { config?: TwilioConfig | null; gate?: "ok" | "denied"; start?: string; check?: string; sendFails?: Error; linked?: boolean } = {}) {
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

test("Settings route: status works with Twilio off and says it isn't set up; sending a code then needs Twilio", async () => {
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
  const stopped = settings({ sendFails: new TwilioError("blocked", BAD_REQUEST, TWILIO_STOPPED) });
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

// ─────────────── the Twilio client ───────────────

test("sendSms: posts the form with basic auth, tries again on 429 and 5xx, and never puts the number in errors", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const replies = [new Response("{}", { status: TOO_MANY }), new Response("{}", { status: SERVER_ERROR }), Response.json({ sid: MSG })];
  const net = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return replies.shift()!;
  }) as unknown as typeof fetch;
  const waits: number[] = [];
  const sid = await sendSms(CFG, ANA, "Hi", { fetch: net, sleep: async (ms) => void waits.push(ms) });
  assert.equal(sid, MSG);
  assert.equal(calls.length, THREE);
  assert.ok(waits[1] > waits[0], "each wait is longer");
  assert.equal(calls[0].url, `https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`);
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, `Basic ${Buffer.from(`${SID}:${TOKEN}`).toString("base64")}`);
  const form = new URLSearchParams(String(calls[0].init.body));
  assert.deepEqual([form.get("To"), form.get("From"), form.get("Body"), form.get("MessagingServiceSid")], [ANA, "+18005550100", "Hi", null]);

  const service = `MG${"b2".repeat(HEX_PAIRS)}`;
  const one: string[] = [];
  await sendSms({ ...CFG, messagingServiceSid: service }, ANA, "Hi", {
    fetch: (async (_u: string, init: RequestInit) => {
      one.push(String(init.body));
      return Response.json({ sid: MSG });
    }) as unknown as typeof fetch,
  });
  const f = new URLSearchParams(one[0]);
  assert.equal(f.get("MessagingServiceSid"), service);
  assert.equal(f.get("From"), null);

  const refused = (async () => Response.json({ code: TWILIO_STOPPED, message: `Attempt to send to unsubscribed recipient ${ANA}` }, { status: BAD_REQUEST })) as unknown as typeof fetch;
  const err = await sendSms(CFG, ANA, "secret words", { fetch: refused, sleep: async () => {} }).catch((e: unknown) => e);
  assert.ok(err instanceof TwilioError);
  assert.equal(err.code, TWILIO_STOPPED);
  assert.ok(!err.message.includes(ANA) && !err.message.includes("secret words"), err.message);

  let tries = 0;
  const down = (async () => {
    tries += 1;
    return new Response("{}", { status: SERVER_ERROR });
  }) as unknown as typeof fetch;
  await assert.rejects(sendSms(CFG, ANA, "Hi", { fetch: down, sleep: async () => {} }), TwilioError);
  assert.equal(tries, THREE);
});
