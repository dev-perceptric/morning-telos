// Telegram's Bot API with fetch and node:crypto, no SDK: the feature flag (TELEGRAM_* in .env.example), the webhook's
// secret header check, one-time link codes, sendMessage and setWebhook. Server only. It imports nothing from the app,
// so scripts/telegram-setup.mjs can run it in the image on its own (deploy/deploy-web.sh).
// Never logs a message's words or the bot token.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

type Env = Record<string, string | undefined>;

export type TelegramConfig = {
  /** The bot token from BotFather, like 123456789:AA... Only ever in the API address, never logged. */
  token: string;
  /** The bot's username from BotFather, without the @. Settings links to https://t.me/<username>. */
  username: string;
  /** Telegram sends it back in X-Telegram-Bot-Api-Secret-Token on every webhook. */
  secret: string;
};

// A bot token: the bot's id, a colon, then the key. Matches "123456789:AAH-x_9aaaaaaaaaaaaaaaaaaaaaaaaaaaaa", rejects "abc:def".
// https://regex101.com/?regex=%5E%5Cd%7B3%2C20%7D%3A%5BA-Za-z0-9_-%5D%7B30%2C64%7D%24&testString=123456789%3AAAH-x_9aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
const TOKEN = /^\d{3,20}:[A-Za-z0-9_-]{30,64}$/;
// A bot username: a letter, then letters, digits or _, 5 to 32 in all. Matches "MorningTelosBot", rejects "1bot" and "a b".
// https://regex101.com/?regex=%5E%5BA-Za-z%5D%5BA-Za-z0-9_%5D%7B4%2C31%7D%24&testString=MorningTelosBot
const USERNAME = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;
// The webhook secret: Telegram allows only letters, digits, _ and -, up to 256. We ask for 16 at least.
// Matches "a1b2c3d4e5f6g7h8", rejects "short" and "has space here!!".
// https://regex101.com/?regex=%5E%5BA-Za-z0-9_-%5D%7B16%2C256%7D%24&testString=a1b2c3d4e5f6g7h8
const SECRET = /^[A-Za-z0-9_-]{16,256}$/;

/**
 * TELEGRAM_BOT_TOKEN, TELEGRAM_BOT_USERNAME and TELEGRAM_WEBHOOK_SECRET, or null when any is missing or wrong. Null
 * turns Telegram off: Settings says it is not set up yet and /api/telegram/inbound answers 503.
 */
export function telegramConfig(env: Env): TelegramConfig | null {
  const token = (env.TELEGRAM_BOT_TOKEN ?? "").trim();
  const raw = (env.TELEGRAM_BOT_USERNAME ?? "").trim();
  // BotFather shows the name with a leading @, which the link doesn't take.
  const username = raw.startsWith("@") ? raw.slice("@".length) : raw;
  const secret = (env.TELEGRAM_WEBHOOK_SECRET ?? "").trim();
  if (!TOKEN.test(token) || !USERNAME.test(username) || !SECRET.test(secret)) return null;
  return { token, username, secret };
}

const sha256 = (s: string) => createHash("sha256").update(s).digest();

/** Whether the webhook's secret header is ours. Timing-safe; false when either is empty. */
export function secretMatches(given: string | null | undefined, expected: string | null | undefined): boolean {
  if (!given || !expected) return false;
  return timingSafeEqual(sha256(given), sha256(expected));
}

// ─────────────── link codes ───────────────

/** 24 random bytes: 32 base64url characters, which Telegram's /start takes as they are. */
const CODE_BYTES = 24;
/** A Connect Telegram link works this long. */
export const LINK_MINUTES = 15;

/** A new one-time code for the Connect Telegram link. Unguessable: 192 random bits. */
export const newLinkCode = () => randomBytes(CODE_BYTES).toString("base64url");

/** The code as stored: its SHA-256 in hex, so the table never holds a code that works. */
export const linkCodeHash = (code: string) => sha256(code).toString("hex");

// ─────────────── sending ───────────────

const API = "https://api.telegram.org";
/** Telegram's longest message, in UTF-16 units (what String.length counts). Longer ones go in parts. */
export const TELEGRAM_MAX_CHARS = 4096;
const TRIES = 3;
const FIRST_WAIT_MS = 500;
/** Each wait is twice the one before. */
const GROWTH = 2;
/** Telegram's retry_after is in seconds. We wait at most this long for it. */
const MAX_RETRY_AFTER_S = 30;
const MS_PER_S = 1000;
const TIMEOUT_MS = 15_000;
const TOO_MANY = 429;
const FORBIDDEN = 403;
const SERVER_ERROR = 500;
const ERROR_CHARS = 200;

export class TelegramError extends Error {
  readonly status: number;
  /** True when the person blocked the bot or deleted the chat: it can't message them anymore. */
  readonly blocked: boolean;
  constructor(message: string, status: number, blocked = false) {
    super(message);
    this.name = "TelegramError";
    this.status = status;
    this.blocked = blocked;
  }
}

/** True when a send failed because the person blocked the bot. Callers unlink the chat. */
export const isBlockedError = (e: unknown) => e instanceof TelegramError && e.blocked;

export type SendDeps = { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void> };
type Reply = { ok?: boolean; description?: unknown; parameters?: { retry_after?: unknown }; result?: unknown };

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// The first half of an emoji, at the end of a cut. https://developer.mozilla.org/docs/Glossary/Surrogate_pair
const FIRST_HALF = /[\uD800-\uDBFF]$/;

/** Splits text into parts of at most `max` characters, at a line break or a space where it can. */
export function splitMessage(text: string, max = TELEGRAM_MAX_CHARS): string[] {
  const t = text.trim();
  if (!t) return [];
  if (t.length <= max) return [t];
  // Like cutText (src/lib/cutText.ts), which this file can't import: an emoji on the edge goes whole in the next part.
  const head = t.slice(0, max).replace(FIRST_HALF, "");
  // A part that already ends right before a space or line break is cut there, whole.
  const clean = t[max].trim() === "";
  const at = Math.max(head.lastIndexOf("\n"), head.lastIndexOf(" "));
  const cut = clean || at <= 0 ? head.length : at;
  return [t.slice(0, cut).trim(), ...splitMessage(t.slice(cut), max)];
}

/** One Bot API call. Tries again on 429 (after Telegram's retry_after) and 5xx. Throws TelegramError when it says no. */
export async function callTelegram(cfg: TelegramConfig, method: string, params: Record<string, unknown>, deps: SendDeps = {}): Promise<unknown> {
  const net = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? wait;
  // The token is in the address, so no error below ever names the address, and any text that holds the token loses it.
  const clean = (s: string) => s.split(cfg.token).join("<token>").slice(0, ERROR_CHARS);
  const attempt = async (n: number): Promise<unknown> => {
    let res: Response;
    try {
      res = await net(`${API}/bot${cfg.token}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      // A timeout may still have sent the message, so it isn't tried again: the person would get it twice.
      throw new TelegramError(`Telegram ${method} failed: ${clean(String((e as Error)?.message ?? e))}`, 0);
    }
    const data = (await res.json().catch(() => ({}))) as Reply;
    if (res.ok && data.ok) return data.result;
    if ((res.status === TOO_MANY || res.status >= SERVER_ERROR) && n + 1 < TRIES) {
      const after = Number(data.parameters?.retry_after);
      await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, MAX_RETRY_AFTER_S) * MS_PER_S : FIRST_WAIT_MS * GROWTH ** n);
      return attempt(n + 1);
    }
    const why = typeof data.description === "string" ? clean(data.description) : `HTTP ${res.status}`;
    throw new TelegramError(`Telegram ${method} failed (${res.status}): ${why}`, res.status, res.status === FORBIDDEN);
  };
  return attempt(0);
}

/** Sends plain text to a chat, in parts of 4096 characters at most. */
export async function sendTelegram(cfg: TelegramConfig, chatId: number, text: string, deps: SendDeps = {}): Promise<void> {
  await splitMessage(text).reduce<Promise<void>>(async (before, part) => {
    await before;
    await callTelegram(cfg, "sendMessage", { chat_id: chatId, text: part, link_preview_options: { is_disabled: true } }, deps);
  }, Promise.resolve());
}

/** Points the bot at our webhook with our secret, for messages only. Safe to run again: Telegram just saves it. */
export async function setWebhook(cfg: TelegramConfig, url: string, deps: SendDeps = {}): Promise<void> {
  await callTelegram(cfg, "setWebhook", { url, secret_token: cfg.secret, allowed_updates: ["message"] }, deps);
}
