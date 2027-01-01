// Texting the team: a member links their phone in Settings, then texts the Morning Telos number to reach their AI
// team and gets the answer back by text, plus the alerts they turn on. Only members are ever texted, never customers.
// This file is the pure part (and safe in the browser), shared by the server (src/lib/smsInbound.ts, src/lib/smsServer.ts), the Settings screen
// (src/components/TextTeam.tsx), the agent loop and tests: the feature flag, phone numbers, the
// STOP and HELP words, quiet hours, and fitting an answer into a text.
//
// The tables and their rules are supabase/049_sms.sql. Nothing here reads the environment: callers pass it in.
import { cutText } from "./cutText.ts";
import { parseMarkdown, plainText, type Block, type Inline, type List } from "./markdown.ts";

type Env = Record<string, string | undefined>;

// ─────────────── the feature flag ───────────────

export type TelnyxConfig = {
  /** The API key (KEY...), sent as a Bearer token. */
  apiKey: string;
  /** The Morning Telos number texts come from, in E.164. Also the number Settings shows. */
  from: string;
  /** The messaging profile the number is in, or null. Sent with each text when set. */
  messagingProfileId: string | null;
  /** The portal's public key (base64), for checking webhook signatures. */
  publicKey: string;
};

// A Telnyx id: a lowercase UUID. Matches "16fd2706-8baf-433b-82eb-8c7fada847da", rejects "16fd2706" and "x-y".
// https://regex101.com/?regex=%5E%5B0-9a-f%5D%7B8%7D-%5B0-9a-f%5D%7B4%7D-%5B0-9a-f%5D%7B4%7D-%5B0-9a-f%5D%7B4%7D-%5B0-9a-f%5D%7B12%7D%24&testString=16fd2706-8baf-433b-82eb-8c7fada847da
export const TELNYX_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ED25519_KEY_BYTES = 32;
// Standard base64. Matches "AAAA+/8=", rejects "AA-_" and "a b".
// https://regex101.com/?regex=%5E%5BA-Za-z0-9%2B%2F%5D%2B%3D%7B0%2C2%7D%24&testString=AAAA%2B%2F8%3D
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** How many bytes a base64 string holds, without decoding it (this file runs in the browser too). BASE64 above keeps "=" at the end only. */
const base64Bytes = (s: string) => Math.floor((s.length * "xxx".length) / "xxxx".length) - (s.split("=").length - 1);

/**
 * TELNYX_API_KEY, TELNYX_FROM and TELNYX_PUBLIC_KEY, plus TELNYX_MESSAGING_PROFILE_ID when set, or null when any
 * needed one is missing or wrong. Null turns texting off: Settings says it isn't set up yet and /api/sms/inbound
 * answers 404.
 */
export function telnyxConfig(env: Env): TelnyxConfig | null {
  const apiKey = (env.TELNYX_API_KEY ?? "").trim();
  const from = cleanPhone((env.TELNYX_FROM ?? "").trim());
  const publicKey = (env.TELNYX_PUBLIC_KEY ?? "").trim();
  const profile = (env.TELNYX_MESSAGING_PROFILE_ID ?? "").trim().toLowerCase();
  if (!apiKey || !from.ok) return null;
  if (!BASE64.test(publicKey) || base64Bytes(publicKey) !== ED25519_KEY_BYTES) return null;
  return { apiKey, from: from.value, messagingProfileId: TELNYX_ID.test(profile) ? profile : null, publicKey };
}

// ─────────────── phone numbers ───────────────

const NANP_DIGITS = 10;
const NANP_WITH_ONE = 11;
// E.164: a plus, a first digit that isn't 0, then 7 to 14 more digits. Matches "+14155550123", rejects "+0123" and "4155550123".
// https://regex101.com/?regex=%5E%5C%2B%5B1-9%5D%5Cd%7B7%2C14%7D%24&testString=%2B14155550123
const E164 = /^\+[1-9]\d{7,14}$/;
// A US or Canada number after +1: area code and exchange start with 2 to 9. Matches "+14155550123", rejects "+11155550123".
// https://regex101.com/?regex=%5E%5C%2B1%5B2-9%5D%5Cd%7B2%7D%5B2-9%5D%5Cd%7B6%7D%24&testString=%2B14155550123
const NANP = /^\+1[2-9]\d{2}[2-9]\d{6}$/;
// What people type around the digits: spaces, dashes, dots, brackets. Matches " ", "-", "(", rejects "5" and "+".
// https://regex101.com/?regex=%5B%5Cs().%5C-%5D&testString=(415)%20555-0123
const PUNCTUATION = /[\s().-]/g;
// Only digits, after an optional leading plus. Matches "+14155550123" and "4155550123", rejects "415x555".
// https://regex101.com/?regex=%5E%5C%2B%3F%5Cd%2B%24&testString=%2B14155550123
const DIGITS = /^\+?\d+$/;

export const PHONE_MESSAGES = {
  bad: "Enter a mobile number, like (415) 555-0123 or +44 7700 900123.",
} as const;

/**
 * A phone number as E.164 (+14155550123). Ten digits, or eleven starting with 1, are taken as US or Canada. Other
 * countries need their + and country code. 00 at the start counts as +.
 */
export function cleanPhone(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const bad = { ok: false as const, error: PHONE_MESSAGES.bad };
  const s = String(raw ?? "").replace(PUNCTUATION, "");
  if (!DIGITS.test(s)) return bad;
  const plus = s.startsWith("00") ? `+${s.slice("00".length)}` : s;
  const digits = plus.replace("+", "");
  const local = plus.startsWith("+") ? plus : "";
  const us = digits.length === NANP_DIGITS ? `+1${digits}` : "";
  const usOne = digits.length === NANP_WITH_ONE && digits.startsWith("1") ? `+${digits}` : "";
  const value = local || us || usOne;
  if (!E164.test(value)) return bad;
  if (value.startsWith("+1") && !NANP.test(value)) return bad;
  return { ok: true, value };
}

const SHOWN_DIGITS = 4;
/** A number for logs and staff: the country part and the last 4 digits only, like +1•••••••0123. Never the whole number. */
export function maskPhone(phone: string | null | undefined): string {
  const p = String(phone ?? "");
  if (p.length <= SHOWN_DIGITS + "+1".length) return "•••";
  return `${p.slice(0, "+1".length)}${"•".repeat(p.length - SHOWN_DIGITS - "+1".length)}${p.slice(-SHOWN_DIGITS)}`;
}

const US_LOCAL = 3;
const US_EXCHANGE = 6;
/** A number as people read it: (415) 555-0123 for US and Canada, else as stored. */
export function showPhone(phone: string): string {
  if (!NANP.test(phone)) return phone;
  const d = phone.slice("+1".length);
  return `(${d.slice(0, US_LOCAL)}) ${d.slice(US_LOCAL, US_EXCHANGE)}-${d.slice(US_EXCHANGE)}`;
}

// ─────────────── STOP, START and HELP ───────────────

/**
 * The words carriers and Telnyx treat as stop, start and help, plus OPTOUT and REVOKE. A text that is just one of
 * them, in any case. "Stop all" counts too, since spaces are dropped first.
 */
export const STOP_WORDS: readonly string[] = ["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "OPTOUT", "REVOKE"];
export const START_WORDS: readonly string[] = ["START", "UNSTOP"];
export const HELP_WORDS: readonly string[] = ["HELP", "INFO"];

export type Keyword = "stop" | "start" | "help" | null;

// Spaces and the punctuation people add after a word. Matches " ", "!", ".", rejects "A" and "7".
// https://regex101.com/?regex=%5B%5Cs.!%3F%5D&testString=Stop!
const KEYWORD_NOISE = /[\s.!?]/g;

/** Whether a text is a STOP, START or HELP word. */
export function keywordOf(body: unknown): Keyword {
  const w = String(body ?? "").replace(KEYWORD_NOISE, "").toUpperCase();
  if (STOP_WORDS.includes(w)) return "stop";
  if (START_WORDS.includes(w)) return "start";
  if (HELP_WORDS.includes(w)) return "help";
  return null;
}

// ─────────────── quiet hours ───────────────

/** No alerts from 9 pm to 8 am in the member's time zone. Nothing is urgent, so alerts wait until 8 am. */
export const QUIET_FROM_HOUR = 21;
export const QUIET_UNTIL_HOUR = 8;
/** The morning summary goes from 8 am, and not at all once it's this late, so a late one never arrives at night. */
export const MORNING_LAST_HOUR = 11;

const DEFAULT_ZONE = "America/Chicago";
const HOURS_IN_DAY = 24;

/** A time zone the server knows, else the default. */
export function cleanZone(zone: unknown): string {
  const z = typeof zone === "string" ? zone.trim() : "";
  if (!z) return DEFAULT_ZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: z });
    return z;
  } catch {
    return DEFAULT_ZONE;
  }
}

/** The hour (0 to 23) and the date (YYYY-MM-DD) at this moment in a time zone. */
export function localTime(now: number, zone: string): { hour: number; date: string } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: cleanZone(zone), year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { hour: Number(get("hour")) % HOURS_IN_DAY, date: `${get("year")}-${get("month")}-${get("day")}` };
}

/** True from 9 pm to 8 am in the member's time zone. */
export function isQuiet(now: number, zone: string): boolean {
  const { hour } = localTime(now, zone);
  return hour >= QUIET_FROM_HOUR || hour < QUIET_UNTIL_HOUR;
}

/** True when the morning summary is due: 8 to 11 am local time, and not sent yet today. */
export function morningDue(now: number, zone: string, sentOn: string | null): boolean {
  const { hour, date } = localTime(now, zone);
  return hour >= QUIET_UNTIL_HOUR && hour < MORNING_LAST_HOUR && sentOn !== date;
}

// ─────────────── fitting an answer into a text ───────────────

/** Most carriers take at most 10 segments in one message (1,530 GSM characters, or 670 others). Telnyx refuses more. */
export const TEXT_MAX_SEGMENTS = 10;
/** Answers by text are kept to 3 segments (about 450 characters). Anything longer ends with a link to the chat. */
export const REPLY_SEGMENTS = 3;
const GSM_SINGLE = 160;
const GSM_PART = 153;
const UCS2_SINGLE = 70;
const UCS2_PART = 67;

// The GSM-7 alphabet every phone reads. A text with only these costs 160 characters a segment, else 70.
const GSM_BASIC =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
// These take two GSM characters each.
const GSM_EXTRA = "^{}\\[~]|€\f";

/** How a text is sent and how many segments (billed parts) it takes. */
export function segmentsOf(text: string): { gsm: boolean; units: number; segments: number } {
  const chars = [...text];
  const gsm = chars.every((c) => GSM_BASIC.includes(c) || GSM_EXTRA.includes(c));
  const units = gsm ? chars.reduce((n, c) => n + (GSM_EXTRA.includes(c) ? "xx".length : 1), 0) : text.length;
  const single = gsm ? GSM_SINGLE : UCS2_SINGLE;
  const part = gsm ? GSM_PART : UCS2_PART;
  return { gsm, units, segments: units <= single ? 1 : Math.ceil(units / part) };
}

/** The most characters that fit in this many segments. */
export const segmentRoom = (segments: number, gsm: boolean) => {
  if (segments <= 1) return gsm ? GSM_SINGLE : UCS2_SINGLE;
  return segments * (gsm ? GSM_PART : UCS2_PART);
};

/** Curly quotes, long dashes and the like, as GSM characters, so a text isn't sent as 70-character segments. */
const SWAPS: readonly [string, string][] = [
  ["\u2018", "'"],
  ["\u2019", "'"],
  ["\u201C", '"'],
  ["\u201D", '"'],
  ["\u2013", "-"],
  ["\u2014", "-"],
  ["\u2026", "..."],
  ["\u00A0", " "],
  ["\u2022", "-"],
];
export const gsmFriendly = (text: string) => SWAPS.reduce((t, [from, to]) => t.split(from).join(to), text);

const inline = (parts: Inline[]) => parts.map((p) => (p.kind === "link" && p.href !== p.text ? `${p.text} (${p.href})` : p.text)).join("");
const listText = (l: List): string[] =>
  l.items.flatMap((item, i) => [`${l.kind === "ol" ? `${l.start + i}.` : "-"} ${inline(item.parts)}`, ...(item.sub ? listText(item.sub) : [])]);
const TABLE_ROWS = 5;
function blockText(b: Block): string {
  if (b.kind === "p") return b.lines.map(inline).join("\n");
  if (b.kind === "h") return plainText(b.parts);
  if (b.kind === "ul" || b.kind === "ol") return listText(b).join("\n");
  if (b.kind === "quote") return b.blocks.map(blockText).join("\n");
  if (b.kind === "code") return b.text;
  if (b.kind === "table") return b.rows.slice(0, TABLE_ROWS).map((r) => r.map(inline).join(", ")).join("\n");
  return "";
}

/** A reply written in Markdown as plain text: no stars, hashes or tables, just words and line breaks. */
export function plainReply(markdown: string): string {
  return gsmFriendly(
    parseMarkdown(String(markdown ?? ""))
      .map(blockText)
      .filter((t) => t.trim())
      .join("\n\n")
      .trim(),
  );
}

// A sentence end: ., ! or ? and then a space or a line break. Matches "Done. Next", rejects "3.5" and "e.g.x".
// https://regex101.com/?regex=%5B.!%3F%5D(%3F%3D%5Cs)&testString=Done.%20Next
const SENTENCE_END = /[.!?](?=\s)/g;

/** Cuts text to at most `max` characters at the last sentence end, else the last space, with "..." when cut. */
export function trimTo(text: string, max: number): string {
  if (text.length <= max) return text;
  const room = cutText(text, max - "...".length);
  const ends = [...room.matchAll(SENTENCE_END)].map((m) => (m.index ?? 0) + 1);
  const lastEnd = ends.at(-1) ?? 0;
  const half = Math.floor(max / "xx".length);
  if (lastEnd > half) return room.slice(0, lastEnd).trim();
  const space = room.lastIndexOf(" ");
  return `${(space > half ? room.slice(0, space) : room).trim()}...`;
}

/** How many characters from the start of `t` fit in `segments` segments, counting GSM characters that take two. */
function fits(t: string, room: number, segments: number): number {
  const s = segmentsOf(t.slice(0, room));
  const most = segmentRoom(segments, s.gsm);
  // A character takes at most two units, so dropping half the overshoot never drops too much.
  return s.units <= most ? room : fits(t, room - Math.ceil((s.units - most) / "xx".length), segments);
}

/** Splits text into messages of at most 10 segments each (what Telnyx sends), at line breaks or spaces where it can. */
export function splitText(text: string, segments = TEXT_MAX_SEGMENTS): string[] {
  const t = text.trim();
  if (!t) return [];
  if (segmentsOf(t).segments <= segments) return [t];
  const max = fits(t, segmentRoom(segments, segmentsOf(t).gsm), segments);
  const head = cutText(t, max);
  const at = Math.max(head.lastIndexOf("\n"), head.lastIndexOf(" "));
  const cut = at > 0 ? at : head.length;
  return [t.slice(0, cut).trim(), ...splitText(t.slice(cut), segments)];
}

export type SmsAnswer = {
  /** The teammate's answer, in Markdown. */
  text: string;
  /** Who answered, by name. */
  name: string;
  /** The chat in the app, for anything that doesn't fit. */
  chatUrl: string;
  /** How many changes this turn saved for the owner's approval, and where to see them. */
  approvals: number;
  approvalsUrl: string;
};

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/**
 * The text that goes back: "Telos: " and the answer as plain words, cut to 3 segments with a link to the chat when it's
 * longer, then a line about changes waiting for approval.
 */
export function smsAnswer(a: SmsAnswer): string {
  const waits = a.approvals ? `\n${plural(a.approvals, "change waits", "changes wait")} for your approval: ${a.approvalsUrl}` : "";
  const body = `${a.name}: ${plainReply(a.text)}`;
  const whole = `${body}${waits}`;
  const info = segmentsOf(whole);
  if (info.segments <= REPLY_SEGMENTS) return whole;
  const more = `\nMore in the app: ${a.chatUrl}`;
  const room = segmentRoom(REPLY_SEGMENTS, info.gsm) - more.length - waits.length;
  return `${trimTo(body, room)}${more}${waits}`;
}

// ─────────────── words ───────────────

export const SMS_DISCLOSURE = "Msg & data rates may apply. Reply STOP to stop.";

export const SMS_MESSAGES = {
  title: "Text Telos",
  intro: "Text Telos from your phone and get answers back by text. You can also get a text when something needs you.",
  notSetUp: "Texting isn't set up yet for Morning Telos. Check back soon.",
  phone: "Your mobile number",
  sendCode: "Send code",
  resend: "Send a new code",
  code: "The 6-digit code we texted you",
  verify: "Verify",
  codeSent: "We texted you a code. It works for 10 minutes.",
  linked: "Your phone is linked.",
  textUs: "Text Telos at",
  remove: "Remove phone",
  removed: "Your phone was removed. We won't text it again.",
  workspace: "Texts go to",
  alerts: "Text me when",
  alertApprovals: "Changes wait for my approval",
  alertApprovalsHint: "At most one text an hour, with how many wait.",
  alertNotes: "Meeting notes are ready",
  alertNotesHint: "When notes from a call are ready to read.",
  alertMorning: "Every morning",
  alertMorningHint: "A short summary of what Telos did, at 8 am.",
  quiet: "We never text from 9 pm to 8 am in your time zone. Alerts wait until morning.",
  stopped: "You replied STOP, so we don't text this number. Text START to turn texts back on.",
  rates: SMS_DISCLOSURE,
  badCode: "That code is wrong. Check the text and try again.",
  expiredCode: "That code expired. Send a new one.",
  lockedCode: "Too many wrong tries. Send a new code.",
  noCode: "Send a code first.",
  tooManyCodes: "Too many codes. Wait an hour and try again.",
  taken: "That number is linked to someone else. Use another number.",
  sendFailed: "We couldn't text that number. Check it and try again.",
  viewers: "Viewers can't text Telos. Ask the owner for editor access.",
  homeTitle: "Text Telos anytime",
  homeText: "Ask Telos anything from your phone, and get a text when something needs you.",
  homeCta: "Set up texting",
} as const;

/** The verification code text. */
export const codeText = (code: string) => `Your Morning Telos code is ${code}. It expires in 10 minutes. If you didn't ask for it, ignore this text.`;

/** The first text after a phone is linked. */
export const welcomeText = (workspace: string, number: string | null) =>
  `Morning Telos: your phone is linked to ${workspace}. ${number ? `Text ${showPhone(number)}` : "Text this number"} anytime to reach Telos. ${SMS_DISCLOSURE}`;

/** What a person gets when the team couldn't answer their text. */
export const SMS_FAILED = "Something went wrong and I couldn't answer. Please try again.";
/** The answer to a photo or a file with no words. */
export const SMS_TEXT_ONLY = "I can only read text messages for now. Please type your message.";

/** The answer to HELP. */
export const HELP_TEXT = "Morning Telos: text this number to reach Telos. Manage texts at chat.morningtelos.com. Reply STOP to stop.";

/** Changes waiting for approval. */
export const approvalsText = (count: number, url: string) => `Morning Telos: ${plural(count, "change waits", "changes wait")} for your approval. ${url}`;

const NOTE_TITLE_CHARS = 60;
/** Meeting notes that are ready. */
export function notesText(notes: { title: string; todos: number }[], url: string): string {
  const first = notes[0];
  if (notes.length === 1 && first) return `Morning Telos: notes from "${trimTo(first.title, NOTE_TITLE_CHARS)}" are ready, with ${plural(first.todos, "to-do", "to-dos")}. ${url}`;
  return `Morning Telos: notes from ${notes.length} meetings are ready. ${url}`;
}

/** The morning summary, or null when there's nothing to say. */
export function morningText(s: { done: number; approvals: number; notes: number }, url: string): string | null {
  if (!s.done && !s.approvals && !s.notes) return null;
  const parts = [
    s.done ? `Since yesterday Telos did ${plural(s.done, "thing", "things")}.` : "",
    s.approvals ? `${plural(s.approvals, "change waits", "changes wait")} for your approval.` : "",
    s.notes ? `${plural(s.notes, "meeting has", "meetings have")} new notes.` : "",
  ].filter(Boolean);
  return `Good morning from Morning Telos. ${parts.join(" ")} ${url}`;
}

/** The line every text turn starts with, so the teammate answers short. */
export const SMS_SAYS =
  "The person texted you from their phone, and your answer goes back by text. Answer in 2 or 3 short, plain sentences, under 300 characters. No Markdown, lists, tables or cards. For anything long, say the full answer is in the chat in the app.";

/** A text's words for Claude, after the line above. */
export const smsBlock = (text: string) => `${SMS_SAYS}\n\n${text}`;

/** True when a stored chat message came by text (meta.sms). */
export const isSmsMeta = (meta: Record<string, unknown> | null | undefined) => meta?.sms === true;

// ─────────────── limits ───────────────

/** Texts one member may send the team in an hour. More are dropped, and only counted. */
export const TEXTS_IN_PER_HOUR = 20;
/** Text segments one member may get a day, answers and alerts together. The plan's cap is per workspace (plans.ts). */
export const MEMBER_SEGMENTS_PER_DAY = 60;
/** Codes: 6 digits, good for 10 minutes and 5 tries. 5 codes an hour per member, 5 a day per number. */
export const CODE_DIGITS = 6;
export const CODE_MINUTES = 10;
export const CODE_TRIES = 5;
export const CODES_PER_HOUR = 5;
export const CODES_PER_NUMBER_DAY = 5;
/** At most one approvals text an hour. */
export const APPROVAL_ALERT_GAP_MS = 3_600_000;

// Exactly 6 digits. Matches "123456", rejects "12345" and "12a456".
// https://regex101.com/?regex=%5E%5Cd%7B6%7D%24&testString=123456
const CODE = /^\d{6}$/;
// Spaces and dashes people type inside a code. Matches " " and "-", rejects "1".
// https://regex101.com/?regex=%5B%5Cs-%5D&testString=123%20456
const CODE_NOISE = /[\s-]/g;
/** A typed code as 6 digits, or null. */
export function cleanCode(raw: unknown): string | null {
  const c = String(raw ?? "").replace(CODE_NOISE, "");
  return CODE.test(c) ? c : null;
}

const CODE_SPACE = 1_000_000;
/** A random 6-digit code, 000000 to 999999. */
export function newCode(random: () => number = () => globalThis.crypto.getRandomValues(new Uint32Array(1))[0]): string {
  return String(random() % CODE_SPACE).padStart(CODE_DIGITS, "0");
}


/** Why an incoming text got no answer. Counted per day, never stored with the number or the words. */
export type SmsDropReason = "unknown_number" | "stopped" | "not_member" | "viewer" | "too_many" | "empty" | "capped" | "wrong_account";
