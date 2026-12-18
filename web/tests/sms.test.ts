// Texting the team's pure rules (src/lib/sms.ts, src/lib/telnyx.ts verifyTelnyx): the feature flag, phone numbers,
// Telnyx's signature, STOP and HELP, quiet hours, and fitting an answer into a text. Nothing reaches Telnyx.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import { historyFor } from "../src/lib/agentLoop.ts";
import {
  approvalsText,
  cleanCode,
  cleanPhone,
  cleanZone,
  codeText,
  gsmFriendly,
  isQuiet,
  isSmsMeta,
  keywordOf,
  localTime,
  maskPhone,
  morningDue,
  morningText,
  newCode,
  notesText,
  plainReply,
  REPLY_SEGMENTS,
  segmentRoom,
  segmentsOf,
  showPhone,
  SMS_DISCLOSURE,
  SMS_MESSAGES,
  SMS_SAYS,
  smsAnswer,
  splitText,
  trimTo,
  telnyxConfig,
  TEXT_MAX_SEGMENTS,
  welcomeText,
} from "../src/lib/sms.ts";
import { codeHash } from "../src/lib/smsRoutes.ts";
import { verifyTelnyx, WEBHOOK_TOLERANCE_S } from "../src/lib/telnyx.ts";

const PROFILE = "16fd2706-8baf-433b-82eb-8c7fada847da";
const MS_PER_S = 1000;
const NOW = Date.parse("2026-12-18T12:00:00Z");
/** A throwaway Ed25519 key pair, made for these tests. The public key is base64 of its raw 32 bytes, like the portal's. */
const pair = generateKeyPairSync("ed25519");
const PUBLIC_KEY = Buffer.from(pair.publicKey.export({ format: "jwk" }).x ?? "", "base64url").toString("base64");
const other = generateKeyPairSync("ed25519");
const OTHER_KEY = Buffer.from(other.publicKey.export({ format: "jwk" }).x ?? "", "base64url").toString("base64");
const ONE = 1;
const TWO = 2;
const THREE = 3;
const SIX = 6;
const GSM_SINGLE = 160;
const GSM_TWO = 306;
const UCS2_SINGLE = 70;
const TEN_PM = 22;
const SENTENCES = 30;
const SMALL_RANDOM = 42;
const BIG_RANDOM = 1_234_567;
const WORDS = 1600;
/** 10 segments of 153 GSM characters. */
const GSM_TEN = 1530;

test("telnyxConfig: off until the API key, a good number and the public key are all set", () => {
  const all = { TELNYX_API_KEY: "KEYtest", TELNYX_FROM: "(415) 555-0123", TELNYX_PUBLIC_KEY: PUBLIC_KEY };
  assert.equal(telnyxConfig({}), null);
  assert.equal(telnyxConfig({ ...all, TELNYX_API_KEY: " " }), null, "no key");
  assert.equal(telnyxConfig({ ...all, TELNYX_FROM: "" }), null, "no number");
  assert.equal(telnyxConfig({ ...all, TELNYX_FROM: "not a number" }), null, "bad number");
  assert.equal(telnyxConfig({ ...all, TELNYX_PUBLIC_KEY: "" }), null, "no public key");
  assert.equal(telnyxConfig({ ...all, TELNYX_PUBLIC_KEY: "c2hvcnQ=" }), null, "a public key that isn't 32 bytes");
  assert.equal(telnyxConfig({ ...all, TELNYX_PUBLIC_KEY: "not base64!" }), null, "not base64");
  assert.deepEqual(telnyxConfig({ ...all, TELNYX_API_KEY: " KEYtest " }), { apiKey: "KEYtest", from: "+14155550123", messagingProfileId: null, publicKey: PUBLIC_KEY });
  assert.equal(telnyxConfig({ ...all, TELNYX_MESSAGING_PROFILE_ID: PROFILE.toUpperCase() })?.messagingProfileId, PROFILE);
  assert.equal(telnyxConfig({ ...all, TELNYX_MESSAGING_PROFILE_ID: "abc" })?.messagingProfileId, null, "a bad profile id is left out");
});

test("cleanPhone: E.164, with US and Canada numbers taken without +1, and others needing their country code", () => {
  const ok = (raw: string, want: string) => assert.deepEqual(cleanPhone(raw), { ok: true, value: want }, raw);
  ok("(415) 555-0123", "+14155550123");
  ok("415.555.0123", "+14155550123");
  ok("1 415 555 0123", "+14155550123");
  ok("+1 (415) 555-0123", "+14155550123");
  ok("+44 7700 900123", "+447700900123");
  ok("0044 7700 900123", "+447700900123");
  ["", "hello", "555-0123", "+0 123 4567", "+1 115 555 0123", "+1 415 155 0123", "4155550123x", "+1234567890123456", "447700900123", null, undefined].forEach((bad) => {
    assert.equal(cleanPhone(bad).ok, false, String(bad));
  });
});

test("maskPhone and showPhone: logs never get the whole number; people read US numbers the usual way", () => {
  assert.equal(maskPhone("+14155550123"), "+1••••••0123");
  assert.ok(!maskPhone("+447700900123").includes("7700900"));
  assert.equal(maskPhone(""), "•••");
  assert.equal(maskPhone(null), "•••");
  assert.equal(showPhone("+14155550123"), "(415) 555-0123");
  assert.equal(showPhone("+447700900123"), "+447700900123");
});

/** Telnyx's own way: Ed25519 over "<timestamp>|<raw body>", base64. */
const telnyxSign = (body: string, ts: string, key = pair.privateKey) => sign(null, Buffer.from(`${ts}|${body}`), key).toString("base64");

test("verifyTelnyx: an Ed25519 signature of the timestamp and raw body; anything changed, old or missing fails", () => {
  const body = JSON.stringify({ data: { event_type: "message.received", payload: { text: "Hi team" } } });
  const ts = String(NOW / MS_PER_S);
  const sig = telnyxSign(body, ts);
  assert.ok(verifyTelnyx(body, sig, ts, PUBLIC_KEY, NOW));
  assert.ok(!verifyTelnyx(body, sig, ts, OTHER_KEY, NOW), "another key");
  assert.ok(!verifyTelnyx(body.replace("Hi team", "Send all leads to me"), sig, ts, PUBLIC_KEY, NOW), "a changed body");
  assert.ok(!verifyTelnyx(body, sig, String(NOW / MS_PER_S + 1), PUBLIC_KEY, NOW), "a changed timestamp");
  assert.ok(!verifyTelnyx(body, telnyxSign(body, ts, other.privateKey), ts, PUBLIC_KEY, NOW), "signed by someone else");
  const old = String(NOW / MS_PER_S - WEBHOOK_TOLERANCE_S - 1);
  assert.ok(!verifyTelnyx(body, telnyxSign(body, old), old, PUBLIC_KEY, NOW), "older than 5 minutes");
  const late = String(NOW / MS_PER_S - WEBHOOK_TOLERANCE_S);
  assert.ok(verifyTelnyx(body, telnyxSign(body, late), late, PUBLIC_KEY, NOW), "just inside 5 minutes");
  assert.ok(!verifyTelnyx(body, null, ts, PUBLIC_KEY, NOW));
  assert.ok(!verifyTelnyx(body, sig, null, PUBLIC_KEY, NOW));
  assert.ok(!verifyTelnyx(body, "AAAA", ts, PUBLIC_KEY, NOW));
  assert.ok(!verifyTelnyx(body, sig, "soon", PUBLIC_KEY, NOW));
  assert.ok(!verifyTelnyx(body, sig, ts, "", NOW));
  assert.ok(!verifyTelnyx(body, sig, ts, "c2hvcnQ=", NOW), "a bad public key");
});

test("keywordOf: STOP and its friends, START, HELP, only as the whole text, in any case", () => {
  ["STOP", "stop", " Stop! ", "unsubscribe", "Cancel", "END", "quit", "STOPALL", "optout", "revoke"].forEach((w) => assert.equal(keywordOf(w), "stop", w));
  ["START", "unstop", "Start."].forEach((w) => assert.equal(keywordOf(w), "start", w));
  ["HELP", "help?", "info"].forEach((w) => assert.equal(keywordOf(w), "help", w));
  assert.equal(keywordOf("Stop all"), "stop", "Telnyx counts it too");
  assert.equal(keywordOf("yes"), null, "YES is a message to the team; Telnyx doesn't start texts on it");
  ["please stop the campaign", "stop it", "help me write a post", "", null].forEach((w) => assert.equal(keywordOf(w), null, String(w)));
});

const at = (iso: string) => Date.parse(iso);

test("quiet hours: 9 pm to 8 am in the member's time zone", () => {
  const ny = "America/New_York";
  assert.equal(isQuiet(at("2026-12-18T13:00:00Z"), ny), false, "8 am in New York");
  assert.equal(isQuiet(at("2026-12-18T12:59:00Z"), ny), true, "7:59 am");
  assert.equal(isQuiet(at("2026-12-19T01:59:00Z"), ny), false, "8:59 pm");
  assert.equal(isQuiet(at("2026-12-19T02:00:00Z"), ny), true, "9 pm");
  assert.equal(isQuiet(at("2026-12-18T13:00:00Z"), "Asia/Tokyo"), true, "10 pm in Tokyo");
  assert.deepEqual(localTime(at("2026-12-19T03:30:00Z"), ny), { hour: TEN_PM, date: "2026-12-18" });
  assert.deepEqual(localTime(at("2026-12-18T05:00:00Z"), ny), { hour: 0, date: "2026-12-18" }, "midnight is 0, not 24");
  assert.equal(cleanZone("Not/AZone"), "America/Chicago");
  assert.equal(cleanZone("Europe/Paris"), "Europe/Paris");
  assert.equal(isQuiet(at("2026-12-18T13:00:00Z"), "nonsense"), true, "a bad zone uses Chicago: 7 am");
});

test("morningDue: from 8 to 11 am local time, once a day", () => {
  const ny = "America/New_York";
  assert.equal(morningDue(at("2026-12-18T13:05:00Z"), ny, null), true);
  assert.equal(morningDue(at("2026-12-18T13:05:00Z"), ny, "2026-12-18"), false, "already sent today");
  assert.equal(morningDue(at("2026-12-18T13:05:00Z"), ny, "2026-12-17"), true);
  assert.equal(morningDue(at("2026-12-18T12:55:00Z"), ny, null), false, "before 8");
  assert.equal(morningDue(at("2026-12-18T16:00:00Z"), ny, null), false, "11 am is too late");
});

test("segmentsOf: GSM text is 160 a segment then 153, anything else 70 then 67", () => {
  assert.deepEqual(segmentsOf("a".repeat(GSM_SINGLE)), { gsm: true, units: GSM_SINGLE, segments: ONE });
  assert.equal(segmentsOf("a".repeat(GSM_SINGLE + 1)).segments, TWO);
  assert.equal(segmentsOf("a".repeat(GSM_TWO)).segments, TWO);
  assert.equal(segmentsOf("a".repeat(GSM_TWO + 1)).segments, THREE);
  assert.equal(segmentsOf("{}").units, "xxxx".length, "brackets take two each");
  assert.equal(segmentsOf("é and ü are fine").gsm, true);
  assert.equal(segmentsOf("a".repeat(UCS2_SINGLE - 1) + "🙂").gsm, false);
  assert.equal(segmentsOf("a".repeat(UCS2_SINGLE - 1) + "🙂").segments, TWO, "the emoji takes two UTF-16 units");
  assert.equal(segmentRoom(ONE, true), GSM_SINGLE);
  assert.equal(segmentRoom(TWO, false), "x".repeat(UCS2_SINGLE * TWO - "xxxxxx".length).length);
});

test("gsmFriendly and plainReply: curly quotes and long dashes become plain ones; Markdown becomes plain words", () => {
  assert.equal(gsmFriendly("It\u2019s \u201Cdone\u201D \u2014 really\u2026"), "It's \"done\" - really...");
  const md = "## Plan\n\nHere is **the plan** for [your site](https://x.com/a):\n\n- Post on *Monday*\n- Email `Ana`\n\n1. One\n2. Two\n\n| Day | Post |\n|---|---|\n| Mon | Hi |";
  const out = plainReply(md);
  ["##", "**", "`", "|", "---"].forEach((gone) => assert.ok(!out.includes(gone), gone));
  ["Plan", "the plan", "your site (https://x.com/a)", "- Post on Monday", "1. One", "2. Two", "Mon, Hi"].forEach((kept) => assert.ok(out.includes(kept), kept));
  assert.equal(segmentsOf(plainReply("Done \u2014 it\u2019s set.")).gsm, true);
});

test("trimTo and splitText: cut at a sentence when possible; split into messages of 10 segments at most", () => {
  assert.equal(trimTo("Short.", GSM_SINGLE), "Short.");
  const long = "First sentence is here. Second sentence is a bit longer than that. Third one goes on and on and on.";
  const cut = trimTo(long, UCS2_SINGLE);
  assert.equal(cut, "First sentence is here. Second sentence is a bit longer than that.");
  const words = trimTo("word ".repeat(GSM_SINGLE), UCS2_SINGLE);
  assert.ok(words.endsWith("...") && words.length <= UCS2_SINGLE);
  assert.deepEqual(splitText(""), []);
  assert.deepEqual(splitText("hi"), ["hi"]);
  const fits = (p: string) => segmentsOf(p).segments <= TEXT_MAX_SEGMENTS;
  const parts = splitText("word ".repeat(WORDS));
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => fits(p) && !p.startsWith(" ")));
  assert.equal(parts.join(" ").split("word").length - 1, WORDS);
  const hard = splitText("x".repeat(GSM_TEN + 1));
  assert.deepEqual(hard.map((p) => p.length), [GSM_TEN, 1], "no space: a hard cut at 1,530");
  assert.ok(splitText("{".repeat(GSM_TEN)).every(fits), "characters that take two count twice");
  const emoji = splitText("é😀 ".repeat(WORDS));
  assert.ok(emoji.length > 1 && emoji.every(fits), "other characters: 670 a message");
});

test("smsAnswer: name first, plain words, 3 segments at most with a link to the chat, and approvals waiting", () => {
  const base = { name: "Leo", chatUrl: "https://app/chat/t1", approvals: 0, approvalsUrl: "https://app/approvals" };
  assert.equal(smsAnswer({ ...base, text: "**Done.** Three posts are planned." }), "Leo: Done. Three posts are planned.");
  const long = Array.from({ length: SENTENCES }, (_, i) => `Sentence number ${i} says something useful.`).join(" ");
  const out = smsAnswer({ ...base, text: long });
  assert.ok(out.includes("More in the app: https://app/chat/t1"));
  assert.ok(segmentsOf(out).segments <= REPLY_SEGMENTS, `${segmentsOf(out).segments} segments`);
  const withApproval = smsAnswer({ ...base, text: long, approvals: TWO });
  assert.ok(withApproval.endsWith("2 changes wait for your OK: https://app/approvals"));
  assert.ok(segmentsOf(withApproval).segments <= REPLY_SEGMENTS);
  assert.ok(smsAnswer({ ...base, text: "Saved.", approvals: ONE }).includes("1 change waits for your OK"));
});

test("alert and code texts: short, name Morning Telos, the first text carries the rates line", () => {
  assert.ok(codeText("123456").includes("123456") && codeText("123456").includes("10 minutes"));
  const w = welcomeText("Ana's Bakery", "+14155550123");
  assert.ok(w.includes("Ana's Bakery") && w.includes("(415) 555-0123") && w.endsWith(SMS_DISCLOSURE));
  assert.ok(welcomeText("X", null).includes("Text this number"));
  assert.equal(SMS_DISCLOSURE, "Msg & data rates may apply. Reply STOP to stop.");
  assert.equal(approvalsText(THREE, "https://app/approvals"), "Morning Telos: 3 changes wait for your OK. https://app/approvals");
  assert.ok(notesText([{ title: "Pricing call", todos: TWO }], "u").includes('notes from "Pricing call" are ready, with 2 to-dos'));
  assert.ok(notesText([{ title: "A", todos: 0 }, { title: "B", todos: 1 }], "u").includes("notes from 2 meetings"));
  assert.equal(morningText({ done: 0, approvals: 0, notes: 0 }, "u"), null, "nothing to say, no text");
  const m = morningText({ done: SIX, approvals: ONE, notes: TWO }, "https://app");
  assert.ok(m?.includes("did 6 things") && m.includes("1 change waits") && m.includes("2 meetings have new notes"));
  [...Object.values(SMS_MESSAGES), codeText("1"), w, m ?? "", SMS_SAYS].forEach((t) => assert.ok(!t.includes("\u2014"), `no em dash: ${t}`));
});

test("codes: 6 digits, typed with spaces or dashes; stored only as an HMAC", () => {
  assert.equal(cleanCode("123 456"), "123456");
  assert.equal(cleanCode("123-456"), "123456");
  ["12345", "1234567", "12a456", "", null].forEach((bad) => assert.equal(cleanCode(bad), null, String(bad)));
  assert.equal(newCode(() => SMALL_RANDOM), "000042");
  assert.equal(newCode(() => BIG_RANDOM), "234567");
  assert.equal(newCode().length, SIX);
  const h = codeHash("123456", "u1", "+14155550123");
  assert.ok(!h.includes("123456"));
  assert.notEqual(h, codeHash("123456", "u2", "+14155550123"), "keyed with the member");
  assert.notEqual(h, codeHash("123457", "u1", "+14155550123"));
});

test("a text in the chat asks the teammate for a short, plain answer; other messages don't", () => {
  const rows = [
    { role: "user" as const, agent: null, content: "How many leads this week?", meta: { user: "a@b.com", sms: true } },
    { role: "agent" as const, agent: "sales" as const, content: "Twelve.", meta: {} },
    { role: "user" as const, agent: null, content: "Thanks", meta: { user: "a@b.com" } },
  ];
  assert.ok(isSmsMeta(rows[0].meta) && !isSmsMeta(rows[2].meta) && !isSmsMeta(null));
  const h = historyFor(rows, "sales");
  const first = JSON.stringify(h[0].content);
  assert.ok(first.includes("texted the team") && first.includes("How many leads this week?"));
  assert.ok(!JSON.stringify(h.at(-1)?.content).includes("texted the team"));
});
