// Messaging the team on Telegram: a member taps Connect Telegram in Settings, taps Start in our bot, and then messages
// the bot to reach Telos, plus the alerts they turn on. Telegram goes alongside texting (src/lib/sms.ts).
// This file is the pure part (and safe in the browser), shared by the server (src/lib/telegramInbound.ts,
// src/lib/telegramServer.ts), the Settings screen (src/components/TelegramTeam.tsx), the agent loop and tests: the
// bot's commands, its replies, the answer format and where alerts go.
//
// The tables and their rules are supabase/051_telegram.sql. The Bot API client is src/lib/telegramApi.ts.
import { plainReply } from "./sms.ts";

// ─────────────── commands ───────────────

export type Command = { kind: "start"; code: string | null } | { kind: "stop" } | { kind: "help" } | null;

// A /start code: what our links carry (32 base64url characters), between 16 and 64. Matches "AbC_-123AbC_-123", rejects "short" and "a b".
// https://regex101.com/?regex=%5E%5BA-Za-z0-9_-%5D%7B16%2C64%7D%24&testString=AbC_-123AbC_-123
const LINK_CODE = /^[A-Za-z0-9_-]{16,64}$/;
// One or more spaces, tabs or line breaks. Matches " " in "/start abc", rejects "a" and "_".
// https://regex101.com/?regex=%5Cs%2B&testString=%2Fstart%20abc
const GAP = /\s+/;

/**
 * Whether a message is one of the bot's commands. Telegram may add the bot's name ("/start@MorningTelosBot"), and
 * /start carries the code from the Connect Telegram link after a space.
 */
export function commandOf(text: string | null | undefined): Command {
  const t = String(text ?? "").trim();
  if (!t.startsWith("/")) return null;
  const [head = "", arg = ""] = t.split(GAP, "xx".length);
  const name = head.slice("/".length).split("@")[0].toLowerCase();
  if (name === "start") return { kind: "start", code: LINK_CODE.test(arg) ? arg : null };
  if (name === "stop") return { kind: "stop" };
  if (name === "help") return { kind: "help" };
  return null;
}

/** The Connect Telegram link: opens our bot, and tapping Start sends "/start <code>". */
export const linkUrl = (botUsername: string, code: string) => `https://t.me/${botUsername}?start=${encodeURIComponent(code)}`;

// ─────────────── where alerts go ───────────────

export type AlertsVia = "sms" | "telegram" | "both";
export const ALERTS_VIA: readonly AlertsVia[] = ["sms", "telegram", "both"];

/** A stored choice, or "both" for anything else. */
export const cleanVia = (v: unknown): AlertsVia => (ALERTS_VIA.includes(v as AlertsVia) ? (v as AlertsVia) : "both");

/**
 * Whether alerts go by this channel. `via` is the member's choice on their linked Telegram chat, or null when they
 * have no Telegram chat linked, which means texts only.
 */
export function alertsGoBy(via: AlertsVia | null, channel: "sms" | "telegram"): boolean {
  if (via === null) return channel === "sms";
  return via === "both" || via === channel;
}

// ─────────────── the answer ───────────────

export type TelegramAnswer = {
  /** The teammate's answer, in Markdown. */
  text: string;
  /** Who answered, by name. */
  name: string;
  /** How many changes this turn saved for the owner's approval, and where to see them. */
  approvals: number;
  approvalsUrl: string;
};

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** The message that goes back: "Telos: " and the answer as plain words, then a line about changes waiting for approval. */
export function telegramAnswer(a: TelegramAnswer): string {
  const waits = a.approvals ? `\n\n${plural(a.approvals, "change waits", "changes wait")} for your approval: ${a.approvalsUrl}` : "";
  return `${a.name}: ${plainReply(a.text)}${waits}`;
}

/** The line every Telegram turn starts with, so the teammate answers short and plain. */
export const TELEGRAM_SAYS =
  "The person messaged you on Telegram, and your answer goes back there as plain text. Answer in a few short, plain sentences. No Markdown, tables or cards. For anything long, say the full answer is in the chat in the app.";

/** A Telegram message's words for Claude, after the line above. */
export const telegramBlock = (text: string) => `${TELEGRAM_SAYS}\n\n${text}`;

/** True when a stored chat message came from Telegram (meta.telegram). */
export const isTelegramMeta = (meta: Record<string, unknown> | null | undefined) => meta?.telegram === true;

/** The chat's title in the app when the first message has no words to name it by. */
export const TELEGRAM_THREAD_TITLE = "Message from Telegram";

/** Messages one member may send the team in an hour. More get a short note and no answer. */
export const TELEGRAM_IN_PER_HOUR = 20;

// ─────────────── words ───────────────

/** What the bot says back. */
export const BOT = {
  welcome: (workspace: string) => `You're connected to ${workspace} in Morning Telos. Send a message here anytime to reach Telos. Send /stop to disconnect.`,
  connectFirst: "To use this bot, open Settings in Morning Telos, go to Text Telos, and tap Connect Telegram.",
  badLink: "That link expired or was already used. Open Settings in Morning Telos and tap Connect Telegram again.",
  notLinked: "This chat isn't connected to Morning Telos. Open Settings in Morning Telos and tap Connect Telegram.",
  notMember: "You're no longer on that team in Morning Telos, or you can only view it. Ask the owner for editor access.",
  stopped: "You're disconnected. We won't message you here anymore. You can connect again from Settings in Morning Telos.",
  nonText: "I can only read text messages for now. Please type your message.",
  tooMany: "You sent a lot of messages this hour. Wait a bit and try again.",
  failed: "Something went wrong and I couldn't answer. Please try again.",
  help: "Send a message here to reach your Morning Telos team. Send /stop to disconnect. Turn alerts on or off in Settings at chat.morningtelos.com.",
} as const;

export const TELEGRAM_MESSAGES = {
  title: "Message Telos on Telegram",
  intro: "Connect Telegram to message Telos and get answers back there. You can also get alerts there when something needs you.",
  notSetUp: "Telegram is not set up yet. Check back soon.",
  connect: "Connect Telegram",
  open: "Open Telegram",
  openHint: "Tap Open Telegram, then tap Start in the chat with our bot. This link works for 15 minutes and only once.",
  waiting: "Waiting for you to tap Start in Telegram.",
  linked: "Telegram is connected.",
  linkedAs: "Connected as",
  linkedChat: "Connected to your Telegram",
  openChat: "Open the chat",
  disconnect: "Disconnect",
  disconnected: "Telegram is disconnected. We won't message you there again.",
  workspace: "Messages go to",
  alerts: "Message me on Telegram when",
  via: "Send alerts by",
  viaSms: "Text only",
  viaTelegram: "Telegram only",
  viaBoth: "Text and Telegram",
  viaSmsHint: "Alerts go by text, so the Telegram alerts below are off.",
  quiet: "We never send alerts from 9 pm to 8 am in your time zone. They wait until morning.",
  notLinked: "Connect Telegram first.",
  viewers: "Viewers can't message Telos. Ask the owner for editor access.",
} as const;
