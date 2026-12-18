// Messaging the team on Telegram, the pure parts (src/lib/telegram.ts, src/lib/telegramApi.ts, src/lib/channelTurn.ts):
// the feature flag, the secret check, link codes, commands, where alerts go, the answer format, splitting long
// messages, and the Bot API client with a fake fetch. Nothing reaches Telegram.
import assert from "node:assert/strict";
import test from "node:test";
import type { ChatEvent } from "../src/lib/agentLoop.ts";
import { historyFor } from "../src/lib/agentLoop.ts";
import { channelTurn, threadTitle, THREAD_GAP_MS, type TurnDeps } from "../src/lib/channelTurn.ts";
import { alertsGoBy, cleanVia, commandOf, isTelegramMeta, linkUrl, telegramAnswer, telegramBlock, TELEGRAM_SAYS } from "../src/lib/telegram.ts";
import {
  callTelegram,
  isBlockedError,
  linkCodeHash,
  LINK_MINUTES,
  newLinkCode,
  secretMatches,
  sendTelegram,
  setWebhook,
  splitMessage,
  telegramConfig,
  TelegramError,
  TELEGRAM_MAX_CHARS,
  type TelegramConfig,
} from "../src/lib/telegramApi.ts";

const TOKEN = "123456789:AAH-test_only_xxxxxxxxxxxxxxxxxxxxxxx";
const SECRET = "test-secret-0123456789abcdef";
const CFG: TelegramConfig = { token: TOKEN, username: "MorningTelosBot", secret: SECRET };
const OK = 200;
const FORBIDDEN = 403;
const TOO_MANY = 429;
const BAD_GATEWAY = 502;
const BAD_REQUEST = 400;
const LINK_CODE_CHARS = 32;
const HASH_CHARS = 64;
const TWO = 2;
const THREE = 3;
const LONG = 9000;
const SMALL = 10;
const HOUR = 3_600_000;
const RETRY_AFTER_S = 2;
const MS_PER_S = 1000;
const QUARTER_HOUR = 15;
const APPROVAL_ID = 7;
const CHAT = 42;

test("telegramConfig: off until a good token, username and secret are all set", () => {
  const env = { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_BOT_USERNAME: "@MorningTelosBot", TELEGRAM_WEBHOOK_SECRET: SECRET };
  assert.deepEqual(telegramConfig(env), CFG, "the @ BotFather shows is dropped");
  assert.equal(telegramConfig({}), null);
  assert.equal(telegramConfig({ ...env, TELEGRAM_BOT_TOKEN: "" }), null);
  assert.equal(telegramConfig({ ...env, TELEGRAM_BOT_TOKEN: "not-a-token" }), null);
  assert.equal(telegramConfig({ ...env, TELEGRAM_BOT_USERNAME: "" }), null);
  assert.equal(telegramConfig({ ...env, TELEGRAM_BOT_USERNAME: "a b" }), null);
  assert.equal(telegramConfig({ ...env, TELEGRAM_WEBHOOK_SECRET: "" }), null, "no secret, no webhook");
  assert.equal(telegramConfig({ ...env, TELEGRAM_WEBHOOK_SECRET: "short" }), null);
  assert.equal(telegramConfig({ ...env, TELEGRAM_WEBHOOK_SECRET: "has spaces in it, not allowed" }), null);
});

test("secretMatches: only the exact secret; empty or missing never matches", () => {
  assert.equal(secretMatches(SECRET, SECRET), true);
  assert.equal(secretMatches(`${SECRET}x`, SECRET), false);
  assert.equal(secretMatches("x", SECRET), false);
  assert.equal(secretMatches(null, SECRET), false);
  assert.equal(secretMatches("", ""), false);
  assert.equal(secretMatches(SECRET, ""), false);
});

test("link codes: random, 32 URL-safe characters, stored only as a SHA-256 hash; the link opens the bot", () => {
  const a = newLinkCode();
  const b = newLinkCode();
  assert.equal(a.length, LINK_CODE_CHARS);
  // Only base64url characters. Matches "AbC_-1", rejects "a+b/".
  // https://regex101.com/?regex=%5E%5BA-Za-z0-9_-%5D%2B%24&testString=AbC_-1
  assert.match(a, /^[A-Za-z0-9_-]+$/);
  assert.notEqual(a, b);
  const h = linkCodeHash(a);
  assert.equal(h.length, HASH_CHARS);
  assert.ok(!h.includes(a));
  assert.equal(h, linkCodeHash(a), "the same code, the same hash");
  assert.equal(LINK_MINUTES, QUARTER_HOUR);
  assert.equal(linkUrl("MorningTelosBot", a), `https://t.me/MorningTelosBot?start=${a}`);
  assert.deepEqual(commandOf(`/start ${a}`), { kind: "start", code: a }, "the link's code comes back in /start");
});

test("commandOf: /start with or without a code, /stop, /help, the bot's name after the command; anything else is a message", () => {
  const code = "AbC_-123AbC_-123AbC_-123AbC_-123";
  assert.deepEqual(commandOf(`/start ${code}`), { kind: "start", code });
  assert.deepEqual(commandOf(`/start@MorningTelosBot ${code}`), { kind: "start", code });
  assert.deepEqual(commandOf("/start"), { kind: "start", code: null });
  assert.deepEqual(commandOf("/start ../../etc"), { kind: "start", code: null });
  assert.deepEqual(commandOf("/START short"), { kind: "start", code: null });
  assert.deepEqual(commandOf("/stop"), { kind: "stop" });
  assert.deepEqual(commandOf("  /Stop@MorningTelosBot "), { kind: "stop" });
  assert.deepEqual(commandOf("/help"), { kind: "help" });
  assert.equal(commandOf("/other"), null);
  assert.equal(commandOf("stop"), null, "a plain word goes to the team");
  assert.equal(commandOf("How many leads?"), null);
  assert.equal(commandOf(null), null);
});

test("alertsGoBy: text only without Telegram; with it, the member's pick of text, Telegram or both", () => {
  assert.equal(alertsGoBy(null, "sms"), true);
  assert.equal(alertsGoBy(null, "telegram"), false);
  assert.equal(alertsGoBy("sms", "sms"), true);
  assert.equal(alertsGoBy("sms", "telegram"), false);
  assert.equal(alertsGoBy("telegram", "sms"), false);
  assert.equal(alertsGoBy("telegram", "telegram"), true);
  assert.equal(alertsGoBy("both", "sms"), true);
  assert.equal(alertsGoBy("both", "telegram"), true);
  assert.equal(cleanVia("telegram"), "telegram");
  assert.equal(cleanVia("fax"), "both");
});

test("telegramAnswer: name first, plain words, then changes waiting for an OK", () => {
  assert.equal(telegramAnswer({ name: "Midas", text: "**Twelve** new leads.", approvals: 0, approvalsUrl: "https://app/approvals" }), "Midas: Twelve new leads.");
  assert.equal(
    telegramAnswer({ name: "Cyrus", text: "Drafted it.", approvals: TWO, approvalsUrl: "https://app/approvals" }),
    "Cyrus: Drafted it.\n\n2 changes wait for your OK: https://app/approvals",
  );
});

test("a Telegram message in the chat asks the teammate for a short, plain answer; other messages don't", () => {
  const rows = [
    { role: "user" as const, agent: null, content: "How many leads this week?", meta: { user: "a@b.com", telegram: true } },
    { role: "agent" as const, agent: "sales" as const, content: "Twelve.", meta: {} },
    { role: "user" as const, agent: null, content: "Thanks", meta: { user: "a@b.com" } },
  ];
  assert.ok(isTelegramMeta(rows[0].meta) && !isTelegramMeta(rows[2].meta) && !isTelegramMeta(null));
  assert.ok(telegramBlock("Hi").startsWith(TELEGRAM_SAYS));
  const h = historyFor(rows, "sales");
  assert.ok(JSON.stringify(h[0].content).includes("messaged the team on Telegram"));
  assert.ok(!JSON.stringify(h.at(-1)?.content).includes("on Telegram"));
});

test("splitMessage: 4096 characters at most per part, cut at a line break or a space", () => {
  assert.deepEqual(splitMessage("  "), []);
  assert.deepEqual(splitMessage("Hi there"), ["Hi there"]);
  const long = Array.from({ length: LONG / SMALL }, (_, i) => `word${String(i).padStart("0000".length, "0")}`).join(" ");
  const parts = splitMessage(long);
  assert.ok(parts.length >= TWO);
  assert.ok(parts.every((p) => p.length <= TELEGRAM_MAX_CHARS));
  assert.equal(parts.join(" "), long, "nothing lost, words kept whole");
  assert.deepEqual(splitMessage("abcdefghij", THREE), ["abc", "def", "ghi", "j"], "no space: a hard cut");
  assert.deepEqual(splitMessage("ab cd\nef", "ab cd".length), ["ab cd", "ef"]);
});

// ─────────────── the Bot API client ───────────────

type Call = { url: string; body: Record<string, unknown> };
const fakeFetch = (reply: (n: number) => Response, calls: Call[] = []) =>
  (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return reply(calls.length);
  }) as unknown as typeof fetch;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("sendTelegram: posts sendMessage per part to the bot's address, plain text with no link previews", async () => {
  const calls: Call[] = [];
  await sendTelegram(CFG, CHAT, "Hello", { fetch: fakeFetch(() => json(OK, { ok: true, result: { message_id: 1 } }), calls) });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://api.telegram.org/bot${TOKEN}/sendMessage`);
  assert.deepEqual(calls[0].body, { chat_id: CHAT, text: "Hello", link_preview_options: { is_disabled: true } });
  assert.ok(!("parse_mode" in calls[0].body), "plain text: nothing is read as Markdown");

  const many: Call[] = [];
  await sendTelegram(CFG, CHAT, "x ".repeat(LONG), { fetch: fakeFetch(() => json(OK, { ok: true, result: {} }), many) });
  assert.ok(many.length >= TWO && many.every((c) => String(c.body.text).length <= TELEGRAM_MAX_CHARS));
});

test("callTelegram: waits Telegram's retry_after on 429, tries again on 5xx, gives up after 3 tries", async () => {
  const waits: number[] = [];
  const sleep = async (ms: number) => {
    waits.push(ms);
  };
  const calls: Call[] = [];
  const replies = [json(TOO_MANY, { ok: false, description: "Too Many Requests", parameters: { retry_after: RETRY_AFTER_S } }), json(BAD_GATEWAY, {}), json(OK, { ok: true, result: { done: 1 } })];
  assert.deepEqual(await callTelegram(CFG, "sendMessage", { chat_id: 1, text: "x" }, { fetch: fakeFetch((n) => replies[n - 1], calls), sleep }), { done: 1 });
  assert.equal(calls.length, THREE);
  assert.equal(waits[0], RETRY_AFTER_S * MS_PER_S);

  const down = callTelegram(CFG, "sendMessage", {}, { fetch: fakeFetch(() => json(BAD_GATEWAY, { ok: false, description: "Bad Gateway" })), sleep });
  await assert.rejects(down, (e: unknown) => e instanceof TelegramError && e.status === BAD_GATEWAY && !e.blocked);
});

test("callTelegram: a blocked bot is marked; errors never hold the token", async () => {
  const blocked = callTelegram(CFG, "sendMessage", {}, { fetch: fakeFetch(() => json(FORBIDDEN, { ok: false, description: "Forbidden: bot was blocked by the user" })) });
  await assert.rejects(blocked, (e: unknown) => isBlockedError(e) && !String((e as Error).message).includes(TOKEN));
  const bad = callTelegram(CFG, "sendMessage", {}, { fetch: fakeFetch(() => json(BAD_REQUEST, { ok: false, description: `Bad Request: chat not found for ${TOKEN}` })) });
  await assert.rejects(bad, (e: unknown) => !isBlockedError(e) && String((e as Error).message).includes("<token>") && !String((e as Error).message).includes(TOKEN));
  const network = (async () => {
    throw new Error(`connect failed https://api.telegram.org/bot${TOKEN}/sendMessage`);
  }) as unknown as typeof fetch;
  const calls: number[] = [];
  const sleep = async () => {
    calls.push(1);
  };
  await assert.rejects(callTelegram(CFG, "sendMessage", {}, { fetch: network, sleep }), (e: unknown) => !String((e as Error).message).includes(TOKEN));
  assert.deepEqual(calls, [], "a network error isn't tried again, so a message never goes twice");
});

test("setWebhook: sends the address and our secret, for messages only", async () => {
  const calls: Call[] = [];
  await setWebhook(CFG, "https://chat.example/api/telegram/inbound", { fetch: fakeFetch(() => json(OK, { ok: true, result: true }), calls) });
  assert.equal(calls[0].url, `https://api.telegram.org/bot${TOKEN}/setWebhook`);
  assert.deepEqual(calls[0].body, { url: "https://chat.example/api/telegram/inbound", secret_token: SECRET, allowed_updates: ["message"] });
});

// ─────────────── one turn from outside the app ───────────────

function turnWorld() {
  const log: string[] = [];
  const d: TurnDeps = {
    startThread: async (_w, t) => {
      log.push(`start:${t.id}:${t.title}`);
    },
    setThread: async (id) => {
      log.push(`set:${id}`);
    },
    saveMessage: async (_w, id, content, meta) => {
      log.push(`save:${id}:${content}:${JSON.stringify(meta)}`);
    },
    runTurn: async (_w, _t, _text, emit) => {
      const events: ChatEvent[] = [
        { type: "approval", id: APPROVAL_ID, title: "Email Bo" } as ChatEvent,
        { type: "approval", id: APPROVAL_ID, title: "Email Bo" } as ChatEvent,
        { type: "message", agent: "email", text: "Drafted it." },
      ];
      events.forEach(emit);
    },
    newId: () => "t-new",
  };
  return { d, log };
}

test("channelTurn: a new chat after a long gap, the same chat soon after; the last answer and approvals come back", async () => {
  const now = Date.parse("2026-12-18T15:00:00Z");
  const base = { workspaceId: "w", userId: "u", body: "Plan posts\nnext week", meta: { telegram: true }, fallbackTitle: "From Telegram", now };
  const fresh = turnWorld();
  const out = await channelTurn({ ...base, thread: { id: null, at: null } }, fresh.d);
  assert.deepEqual(out, { threadId: "t-new", answer: { agent: "email", text: "Drafted it." }, approvals: 1 });
  assert.deepEqual(fresh.log.slice(0, TWO), ["start:t-new:Plan posts", 'save:t-new:Plan posts\nnext week:{"telegram":true}']);
  const soon = turnWorld();
  assert.equal((await channelTurn({ ...base, thread: { id: "t-old", at: new Date(now - HOUR).toISOString() } }, soon.d)).threadId, "t-old");
  assert.ok(!soon.log.some((l) => l.startsWith("start:")));
  const late = turnWorld();
  assert.equal((await channelTurn({ ...base, thread: { id: "t-old", at: new Date(now - THREAD_GAP_MS).toISOString() } }, late.d)).threadId, "t-new");
  assert.equal(threadTitle("  ", "From Telegram"), "From Telegram");
});
