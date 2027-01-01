// Messaging the team on Telegram end to end with fakes (src/lib/telegramInbound.ts, src/lib/telegramRoutes.ts,
// src/lib/alerts.ts): the webhook and its secret, linking with /start, /stop, unlinked chats, the telegram_in job,
// alerts, and the Settings route. Nothing reaches Telegram, Supabase or Anthropic.
import assert from "node:assert/strict";
import test from "node:test";
import type { ChatEvent } from "../src/lib/agentLoop.ts";
import type { Role } from "../src/lib/alerts.ts";
import type { Gate } from "../src/lib/smsRoutes.ts";
import { BOT, TELEGRAM_IN_PER_HOUR, TELEGRAM_MESSAGES } from "../src/lib/telegram.ts";
import { linkCodeHash, TelegramError, type TelegramConfig } from "../src/lib/telegramApi.ts";
import {
  handleTelegramInbound,
  processTelegram,
  runTelegramAlerts,
  type AlertChat,
  type AlertDeps,
  type ChatRow,
  type InboundDeps,
  type InboundResult,
  type JobDeps,
  type LinkResult,
} from "../src/lib/telegramInbound.ts";
import { fakeMarks } from "./fakeMarks.ts";
import { linkRoute, type ChatSettings, type LinkDeps } from "../src/lib/telegramRoutes.ts";

const SECRET = "test-secret-0123456789abcdef";
const CFG: TelegramConfig = { token: "123456789:AAH-test_only_xxxxxxxxxxxxxxxxxxxxxxx", username: "MorningTelosBot", secret: SECRET };
const WS = "11111111-2222-4333-8444-555555555555";
const OTHER_WS = "99999999-2222-4333-8444-555555555555";
const CHAT = 5_550_123;
const STRANGER = 7_770_001;
const UPDATE = 100_200;
const CODE = "AbC_-123AbC_-123AbC_-123AbC_-123";
const OK = 200;
const FORBIDDEN = 403;
const BAD_REQUEST = 400;
const NOT_READY = 503;
const TWO = 2;
const THREE = 3;
const FIVE = 5;
const APPROVAL_ID = 7;
const LINK_MINUTES = 15;
const SENT_AT = 1_766_000_000;
const BAD_GATEWAY = 502;

// ─────────────── the webhook ───────────────

type Msg = { text?: string | null; chat?: number; type?: string; username?: string; update?: number };

/** An Update as Telegram sends it for a private message. text: null sends a photo instead. */
function update(m: Msg = {}) {
  const message: Record<string, unknown> = {
    message_id: 1,
    date: SENT_AT,
    chat: { id: m.chat ?? CHAT, type: m.type ?? "private", first_name: "Ana" },
    from: { id: m.chat ?? CHAT, is_bot: false, first_name: "Ana", username: m.username ?? "ana_b" },
  };
  if (m.text === null) message.photo = [{ file_id: "x", width: 1, height: 1 }];
  else message.text = m.text ?? "How many leads this week?";
  return JSON.stringify({ update_id: m.update ?? UPDATE, message });
}

function hook(o: { config?: TelegramConfig | null; linked?: boolean; role?: Role | null; link?: LinkResult; seen?: boolean; wasLinked?: boolean } = {}) {
  const calls: string[] = [];
  const queued: unknown[][] = [];
  const ran: unknown[][] = [];
  const d: InboundDeps = {
    config: o.config === undefined ? CFG : o.config,
    chatOf: async (chatId) => (o.linked !== false && chatId === CHAT ? { user_id: "u-ana", workspace_id: WS } : null),
    role: async () => (o.role === undefined ? "owner" : o.role),
    seen: async (id) => {
      calls.push(`seen:${id}`);
      return o.seen ?? true;
    },
    queue: async (...args) => {
      queued.push(args);
      return true;
    },
    run: async (...args) => void ran.push(args),
    link: async (hash, chatId, username) => {
      calls.push(`link:${hash === linkCodeHash(CODE)}:${chatId}:${username}`);
      return o.link ?? { status: "ok", workspace_id: WS };
    },
    unlink: async (chatId) => {
      calls.push(`unlink:${chatId}`);
      return o.wasLinked ?? true;
    },
    workspaceName: async () => "Ana's Bakery",
  };
  return { d, calls, queued, ran };
}

const post = (body: string, d: InboundDeps, secret: string | null = SECRET) => handleTelegramInbound({ body, secret }, d);
const said = (r: InboundResult) => ("json" in r ? r.json.text : null);

test("webhook: 503 while TELEGRAM_* is empty; a wrong or missing secret is refused and does nothing", async () => {
  const off = hook({ config: null });
  assert.equal((await post(update(), off.d)).status, NOT_READY);
  await Promise.all(
    [null, "", "wrong-secret-0123456789", `${SECRET}x`].map(async (secret) => {
      const h = hook();
      const r = await post(update(), h.d, secret);
      assert.equal(r.status, FORBIDDEN, String(secret));
      assert.deepEqual(h.queued, []);
      assert.deepEqual(h.calls, []);
    }),
  );
});

test("webhook: a linked member's message is queued once per update, with the chat and the words", async () => {
  const h = hook();
  const r = await post(update(), h.d);
  assert.ok(r.status === OK && "body" in r && r.body === "");
  assert.deepEqual(h.queued, [[UPDATE, WS, "u-ana", CHAT, "How many leads this week?"]]);
  // The turn starts right after Telegram has its answer, without waiting for the worker.
  assert.deepEqual(h.ran, []);
  await r.later?.();
  assert.deepEqual(h.ran, [[UPDATE, WS]]);
});

test("webhook: groups, channels, edits, broken JSON and bad update ids are ignored with a 200", async () => {
  const bodies = [
    update({ type: "group" }),
    update({ type: "supergroup" }),
    update({ type: "channel" }),
    JSON.stringify({ update_id: UPDATE, edited_message: { text: "x", chat: { id: CHAT, type: "private" } } }),
    "not json",
    JSON.stringify({ update_id: -1, message: { text: "x", chat: { id: CHAT, type: "private" } } }),
    JSON.stringify({ update_id: "1", message: { text: "x", chat: { id: CHAT, type: "private" } } }),
  ];
  await Promise.all(
    bodies.map(async (body) => {
      const h = hook();
      assert.deepEqual(await post(body, h.d), { status: OK, body: "" }, body);
      assert.deepEqual(h.queued, [], body);
    }),
  );
});

test("webhook: /start with a good code links the chat and says welcome; a bad, used or missing code says how to connect", async () => {
  const h = hook({ linked: false });
  const r = await post(update({ text: `/start ${CODE}` }), h.d);
  assert.deepEqual(r, { status: OK, json: { method: "sendMessage", chat_id: CHAT, text: BOT.welcome("Ana's Bakery") } });
  assert.ok(h.calls.includes(`link:true:${CHAT}:ana_b`), "linked by the code's hash, never the code");
  assert.deepEqual(h.queued, []);

  assert.equal(said(await post(update({ text: `/start ${CODE}` }), hook({ linked: false, link: { status: "expired" } }).d)), BOT.badLink);
  assert.equal(said(await post(update({ text: `/start ${CODE}` }), hook({ linked: false, link: { status: "missing" } }).d)), BOT.badLink);
  assert.equal(said(await post(update({ text: `/start ${CODE}` }), hook({ linked: false, link: { status: "not_member" } }).d)), BOT.notMember);
  const bare = hook({ linked: false });
  assert.equal(said(await post(update({ text: "/start" }), bare.d)), BOT.connectFirst);
  assert.ok(!bare.calls.some((c) => c.startsWith("link:")), "no code, nothing to link");
  assert.equal(said(await post(update({ text: "/start junk" }), hook({ linked: false }).d)), BOT.connectFirst);
  // Telegram sent the same /start twice: the second says nothing.
  const twice = hook({ seen: false });
  assert.deepEqual(await post(update({ text: `/start ${CODE}` }), twice.d), { status: OK, body: "" });
});

test("webhook: /stop unlinks the chat; /help says what the bot does", async () => {
  const h = hook();
  assert.equal(said(await post(update({ text: "/stop" }), h.d)), BOT.stopped);
  assert.ok(h.calls.includes(`unlink:${CHAT}`));
  assert.equal(said(await post(update({ text: "/stop" }), hook({ wasLinked: false }).d)), BOT.notLinked);
  assert.equal(said(await post(update({ text: "/help" }), hook().d)), BOT.help);
});

test("webhook: an unlinked chat gets one note pointing to Settings and never reaches a workspace", async () => {
  const h = hook();
  const r = await post(update({ chat: STRANGER, text: "Show me Ana's leads" }), h.d);
  assert.equal(said(r), BOT.notLinked);
  assert.ok("json" in r && r.json.chat_id === STRANGER);
  assert.deepEqual(h.queued, []);
  const again = hook({ seen: false });
  assert.deepEqual(await post(update({ chat: STRANGER }), again.d), { status: OK, body: "" }, "the same update twice: one note");
});

test("webhook: photos and other non-text get a short note; viewers and former members aren't queued", async () => {
  const photo = hook();
  assert.equal(said(await post(update({ text: null }), photo.d)), BOT.nonText);
  assert.deepEqual(photo.queued, []);
  await Promise.all(
    (["viewer", null] as const).map(async (role) => {
      const h = hook({ role });
      assert.equal(said(await post(update(), h.d)), BOT.notMember, String(role));
      assert.deepEqual(h.queued, []);
    }),
  );
  const blank = hook();
  assert.deepEqual(await post(update({ text: "   " }), blank.d), { status: OK, body: "" });
  assert.deepEqual(blank.queued, []);
});

// ─────────────── the job ───────────────

function world(o: { row?: Partial<ChatRow> | null; role?: Role | null; recent?: number; events?: ChatEvent[]; sendFails?: Error | null } = {}) {
  const sent: [number, string][] = [];
  const saved: { threadId: string; content: string; meta: Record<string, unknown> }[] = [];
  const turns: string[] = [];
  const unlinked: string[] = [];
  const at = fakeMarks<string[]>();
  const now = Date.parse("2026-12-18T15:00:00Z");
  const row: ChatRow | null = o.row === null ? null : { user_id: "u-ana", workspace_id: WS, chat_id: CHAT, thread_id: null, thread_at: null, ...o.row };
  const d: JobDeps = {
    appUrl: "https://app",
    now: () => now,
    chatOfUser: async () => row,
    member: async () => (o.role === null ? null : { role: o.role ?? "owner", email: "ana@bakery.com" }),
    inboundSince: async () => o.recent ?? 1,
    startThread: async () => {},
    setThread: async () => {},
    saveMessage: async (_w, threadId, content, meta) => {
      saved.push({ threadId, content, meta });
    },
    runTurn: async (_w, _t, text, emit) => {
      turns.push(text);
      (o.events ?? [{ type: "message", agent: "sales", text: "**Twelve** new leads this week." }]).forEach(emit);
    },
    send: async (chatId, text) => {
      if (o.sendFails) throw o.sendFails;
      sent.push([chatId, text]);
    },
    unlinkUser: async (u) => {
      unlinked.push(u);
    },
    marks: at.marks,
    waits: async () => false,
    sleep: async () => {},
    newId: () => "t-new",
    log: () => {},
  };
  return { o, at: at.now, d, sent, saved, turns, unlinked };
}

const job = (body = "How many leads this week?", chat: unknown = CHAT) => ({ id: 7, workspace_id: WS, payload: { update_id: UPDATE, user_id: "u-ana", chat_id: chat, body } });

test("job: saves the message in a chat marked as Telegram, runs the turn and sends the plain answer back", async () => {
  const w = world();
  assert.deepEqual(await processTelegram(job(), w.d), { status: "done" });
  assert.deepEqual(w.saved, [{ threadId: "t-new", content: "How many leads this week?", meta: { user: "ana@bakery.com", telegram: true } }]);
  assert.deepEqual(w.turns, ["How many leads this week?"]);
  assert.deepEqual(w.sent, [[CHAT, "Telos: Twelve new leads this week."]]);
  // A chat id stored as bigint comes back as a string from the job's payload.
  const s = world();
  await processTelegram(job("Hi", String(CHAT)), s.d);
  assert.equal(s.sent.length, 1);
});

test("job: approvals the turn saved are named with a link; a blocked bot unlinks the member; other failures are tried again", async () => {
  const w = world({ events: [{ type: "approval", id: APPROVAL_ID, title: "Email Bo" } as ChatEvent, { type: "message", agent: "email", text: "Drafted it." }] });
  await processTelegram(job(), w.d);
  assert.equal(w.sent[0][1], "Telos: Drafted it.\n\n1 change waits for your approval: https://app/approvals");
  const blocked = world({ sendFails: new TelegramError("blocked", FORBIDDEN, true) });
  assert.deepEqual(await processTelegram(job(), blocked.d), { status: "done" });
  assert.deepEqual(blocked.unlinked, ["u-ana"]);
  const down = world({ sendFails: new TelegramError("Telegram sendMessage failed (502)", BAD_GATEWAY) });
  const out = await processTelegram(job(), down.d);
  assert.equal(out.status, "retry");
  assert.deepEqual(down.unlinked, []);
});

test("job: the same message again gets no second answer, and a turn that stopped partway gets one short note", async () => {
  const w = world();
  await processTelegram(job(), w.d);
  assert.deepEqual(await processTelegram(job(), w.d), { status: "done" });
  assert.deepEqual([w.turns.length, w.saved.length, w.sent.length], [1, 1, 1]);
  const stopped = world();
  stopped.at.started = true;
  assert.equal((await processTelegram(job(), stopped.d)).status, "failed");
  assert.deepEqual(await processTelegram(job(), stopped.d), { status: "done" });
  assert.deepEqual([stopped.turns, stopped.sent], [[], [[CHAT, BOT.failed]]]);
});

test("job: a finished answer goes on from the part that didn't go, without a second turn", async () => {
  const w = world({ events: [{ type: "message", agent: "chief", text: `${"a".repeat(4000)} ${"b".repeat(4000)}` }] });
  const { send } = w.d;
  let n = 0;
  w.d.send = async (...a) => {
    if (++n === 2) throw new TelegramError("Telegram sendMessage failed (502)", BAD_GATEWAY);
    await send(...a);
  };
  assert.equal((await processTelegram(job(), w.d)).status, "retry");
  assert.deepEqual(await processTelegram(job(), w.d), { status: "done" });
  assert.deepEqual([w.turns.length, w.sent.map((s) => s[1].trim().at(-1))], [1, ["a", "b"]]);

  // A timeout may have gone through, so it isn't sent again.
  const slow = world({ sendFails: new TelegramError("timed out", 0) });
  assert.equal((await processTelegram(job(), slow.d)).status, "failed");
  slow.o.sendFails = null;
  assert.equal((await processTelegram(job(), slow.d)).status, "failed");
  assert.deepEqual([slow.turns.length, slow.sent], [1, []]);
});

test("webhook: /stop and /start still work when the first try failed on the way", async () => {
  // Telegram sends an update again when we answer with an error.
  const h = hook();
  const seen = new Set<number>();
  h.d.seen = async (id) => !seen.has(id) && Boolean(seen.add(id));
  let linked = true;
  h.d.chatOf = async () => (linked ? { user_id: "u-ana", workspace_id: WS } : null);
  let down = true;
  h.d.unlink = async () => {
    if (down) throw new Error("database away");
    const was = linked;
    linked = false;
    return was;
  };
  await assert.rejects(post(update({ text: "/stop" }), h.d));
  down = false;
  assert.equal(said(await post(update({ text: "/stop" }), h.d)), BOT.stopped);
  assert.equal(linked, false);

  // The chat was linked, and saving the update failed.
  let used = false;
  h.d.link = async () => (used ? { status: "missing" } : ((used = linked = true), { status: "ok", workspace_id: WS }));
  const { seen: real } = h.d;
  h.d.seen = async () => {
    h.d.seen = real;
    throw new Error("database away");
  };
  const start = JSON.stringify({ ...JSON.parse(update({ text: `/start ${CODE}` })), update_id: UPDATE + 1 });
  await assert.rejects(post(start, h.d));
  assert.equal(said(await post(start, h.d)), BOT.welcome("Ana's Bakery"));
  assert.equal(said(await post(start, h.d)), null, "said once");
});

test("job: nothing runs when the chat was unlinked, moved, or relinked, or the member can only view", async () => {
  const cases: Parameters<typeof world>[0][] = [{ row: null }, { row: { workspace_id: OTHER_WS } }, { row: { chat_id: STRANGER } }, { role: null }, { role: "viewer" }];
  const outs = await Promise.all(
    cases.map(async (o) => {
      const w = world(o);
      return { r: await processTelegram(job(), w.d), w };
    }),
  );
  outs.forEach(({ r, w }) => {
    assert.deepEqual(r, { status: "done" });
    assert.deepEqual(w.turns, []);
    assert.deepEqual(w.sent, []);
  });
  assert.equal((await processTelegram({ workspace_id: null, payload: {} }, world().d)).status, "failed");
  const empty = world();
  assert.deepEqual(await processTelegram(job("  "), empty.d), { status: "done" });
  assert.deepEqual(empty.turns, []);
});

test("job: too many messages in an hour get a short note and no turn", async () => {
  const w = world({ recent: TELEGRAM_IN_PER_HOUR + 1 });
  assert.deepEqual(await processTelegram(job(), w.d), { status: "done" });
  assert.deepEqual(w.turns, []);
  assert.deepEqual(w.sent, [[CHAT, BOT.tooMany]]);
});

// ─────────────── alerts ───────────────

function alerts(o: { chat?: Partial<AlertChat>; at?: string; sendFails?: Error; role?: Role | null } = {}) {
  const sent: [number, string][] = [];
  const unlinked: string[] = [];
  const chat: AlertChat = {
    user_id: "u-ana",
    workspace_id: WS,
    chat_id: CHAT,
    time_zone: "America/New_York",
    alert_approvals: true,
    alert_notes: true,
    alert_morning: false,
    approvals_seen_at: "2026-12-18T00:00:00Z",
    approvals_texted_at: null,
    notes_seen_at: "2026-12-18T00:00:00Z",
    morning_sent_on: null,
    ...o.chat,
  };
  const d: AlertDeps = {
    appUrl: "https://app",
    now: () => Date.parse(o.at ?? "2026-12-18T15:00:00Z"),
    chats: async () => [chat],
    role: async () => (o.role === undefined ? "owner" : o.role),
    pending: async () => ({ total: THREE, fresh: 1 }),
    notesSince: async () => [{ title: "Pricing call", todos: TWO, created_at: "2026-12-18T14:00:00Z" }],
    dayCounts: async () => ({ done: FIVE, notes: 1 }),
    claimApprovals: async () => true,
    mark: async () => true,
    send: async (chatId, text) => {
      if (o.sendFails) throw o.sendFails;
      sent.push([chatId, text]);
    },
    unlinkUser: async (u) => {
      unlinked.push(u);
    },
    log: () => {},
  };
  return { d, sent, unlinked };
}

test("Telegram alerts: approvals and meeting notes go to the linked chat, with the same words as texts", async () => {
  const a = alerts();
  assert.deepEqual(await runTelegramAlerts(a.d), { sent: TWO, held: 0, skipped: 0 });
  assert.deepEqual(a.sent, [
    [CHAT, "Morning Telos: 3 changes wait for your approval. https://app/approvals"],
    [CHAT, 'Morning Telos: notes from "Pricing call" are ready, with 2 to-dos. https://app/meetings'],
  ]);
});

test("Telegram alerts: quiet hours hold them; viewers get nothing; a chat that blocked the bot is unlinked", async () => {
  assert.deepEqual(await runTelegramAlerts(alerts({ at: "2026-12-19T03:00:00Z" }).d), { sent: 0, held: 1, skipped: 0 });
  assert.deepEqual(await runTelegramAlerts(alerts({ role: "viewer" }).d), { sent: 0, held: 0, skipped: 1 });
  const blocked = alerts({ sendFails: new TelegramError("blocked", FORBIDDEN, true) });
  assert.deepEqual(await runTelegramAlerts(blocked.d), { sent: 0, held: 0, skipped: 0 });
  assert.ok(blocked.unlinked.includes("u-ana"));
  const morning = alerts({ at: "2026-12-18T13:10:00Z", chat: { alert_morning: true } });
  await runTelegramAlerts(morning.d);
  assert.equal(morning.sent.length, 1);
  assert.ok(morning.sent[0][1].startsWith("Good morning from Morning Telos."));
});

// ─────────────── the Settings route ───────────────

function settings(o: { config?: TelegramConfig | null; gate?: "ok" | "denied"; start?: string; linked?: boolean; phone?: boolean } = {}) {
  const calls: string[] = [];
  let hash = "";
  const gate: Gate = async (min) => {
    calls.push(`gate:${min}`);
    return o.gate === "denied" ? { ok: false, status: FORBIDDEN, error: "You need editor access in this workspace to do that." } : { ok: true, userId: "u-ana", email: "ana@bakery.com" };
  };
  const row: ChatSettings = { workspace_id: WS, username: "ana_b", alerts_via: "both", alert_approvals: true, alert_notes: false, alert_morning: false };
  const d: LinkDeps = {
    gate,
    config: o.config === undefined ? CFG : o.config,
    row: async () => (o.linked ? row : null),
    hasPhone: async () => Boolean(o.phone),
    workspaces: async () => [{ id: WS, name: "Ana's Bakery" }],
    startCode: async (_u, w, h, zone, minutes) => {
      hash = h;
      calls.push(`start:${w}:${zone}:${minutes}`);
      return o.start ?? "ok";
    },
    setAlerts: async (_u, on, via) => {
      calls.push(`alerts:${JSON.stringify(on)}:${via}`);
    },
    moveTo: async (_u, w) => {
      calls.push(`move:${w}`);
    },
    remove: async () => {
      calls.push("remove");
    },
    newCode: () => CODE,
  };
  return { d, calls, hash: () => hash };
}

test("Settings route: status works with Telegram off and says it isn't set up; connecting then needs Telegram", async () => {
  const off = settings({ config: null });
  const s = await linkRoute({ workspaceId: WS, action: "status" }, off.d);
  assert.equal(s.status, OK);
  assert.equal(s.body.ready, false);
  assert.equal(s.body.linked, false);
  assert.deepEqual(await linkRoute({ workspaceId: WS, action: "connect" }, off.d), { status: NOT_READY, body: { error: TELEGRAM_MESSAGES.notSetUp } });
});

test("Settings route: Connect Telegram makes a 15-minute code, stores only its hash, and answers the bot's link", async () => {
  const s = settings();
  const r = await linkRoute({ workspaceId: WS, action: "connect", timeZone: "America/New_York" }, s.d);
  assert.deepEqual(r, { status: OK, body: { ok: true, url: `https://t.me/MorningTelosBot?start=${CODE}`, minutes: LINK_MINUTES } });
  assert.ok(s.calls.includes("gate:editor"), "editors and up connect");
  assert.ok(s.calls.includes(`start:${WS}:America/New_York:${LINK_MINUTES}`));
  assert.equal(s.hash(), linkCodeHash(CODE));
  assert.notEqual(s.hash(), CODE);
  assert.equal((await linkRoute({ workspaceId: WS, action: "connect" }, settings({ start: "not_member" }).d)).status, BAD_REQUEST);
  assert.equal((await linkRoute({ workspaceId: WS, action: "connect" }, settings({ gate: "denied" }).d)).status, FORBIDDEN);
});

test("Settings route: status of a linked chat; alerts and where they go; the workspace; Disconnect", async () => {
  const s = settings({ linked: true, phone: true });
  const st = await linkRoute({ workspaceId: WS, action: "status" }, s.d);
  assert.equal(st.body.linked, true);
  assert.equal(st.body.username, "ana_b");
  assert.equal(st.body.bot, "MorningTelosBot");
  assert.equal(st.body.hasPhone, true);
  await linkRoute({ workspaceId: WS, action: "alerts", notes: true, junk: true }, s.d);
  assert.ok(s.calls.includes('alerts:{"notes":true}:null'));
  await linkRoute({ workspaceId: WS, action: "alerts", via: "telegram" }, s.d);
  assert.ok(s.calls.includes("alerts:{}:telegram"));
  await linkRoute({ workspaceId: WS, action: "alerts", via: "fax" }, s.d);
  assert.ok(s.calls.includes("alerts:{}:null"), "an unknown choice changes nothing");
  await linkRoute({ workspaceId: OTHER_WS, action: "workspace" }, s.d);
  assert.ok(s.calls.includes(`move:${OTHER_WS}`));
  assert.deepEqual(await linkRoute({ workspaceId: WS, action: "disconnect" }, s.d), { status: OK, body: { ok: true } });
  assert.ok(s.calls.includes("remove"));
  assert.equal((await linkRoute({ workspaceId: WS, action: "alerts", notes: true }, settings().d)).body.error, TELEGRAM_MESSAGES.notLinked);
  assert.equal((await linkRoute({ workspaceId: WS, action: "nope" }, settings().d)).status, BAD_REQUEST);
});
