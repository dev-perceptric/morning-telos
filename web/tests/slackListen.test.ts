// Whether a reply in a Slack thread is meant for the team (src/lib/slackListen.ts), with a fake Claude. What it reads,
// when it isn't asked at all, and that anything but a clear yes means the team stays quiet.
import assert from "node:assert/strict";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import type { RouterParams } from "../src/lib/router.ts";
import { isForTeam, LISTEN_LINES, QUIET_AFTER, sideTalk, type Line } from "../src/lib/slackListen.ts";

const reply = (text: string, stop = "end_turn") => ({ model: "m", content: [{ type: "text", text }], stop_reason: stop, usage: { input_tokens: 1, output_tokens: 1 } }) as unknown as Anthropic.Beta.BetaMessage;
const YES = '{"reason":"Asks a question","for_team":true}';
const CHAT: Line[] = [
  { at: 1000, by: "U0ANA", text: "what are our hours?" },
  { at: 3000, by: "team", text: "Weekdays from 9 to 5." },
];
const NEW: Line = { at: 9000, by: "U0BO", text: "and on Sundays?" };

async function check(o: { chat?: Line[]; side?: Line[]; answer?: () => Promise<Anthropic.Beta.BetaMessage>; onReply?: () => Promise<void>; root?: string; newest?: Line } = {}) {
  const asked: RouterParams[] = [];
  const logs: string[] = [];
  let metered = 0;
  const out = await isForTeam({ root: o.root ?? "0.5", chat: o.chat ?? CHAT, side: o.side ?? [] }, o.newest ?? NEW, {
    ask: async (p) => (asked.push(p), o.answer ? o.answer() : reply(YES)),
    onReply: o.onReply ?? (async () => void metered++),
    log: (m) => void logs.push(m),
  });
  return { out, asked, logs, metered };
}

test("it reads the thread in order, with who said what but no names or ids", async () => {
  const r = await check({ side: [{ at: 5000, by: "U0BO", text: "lunch?" }, { at: 2000, by: "U0EVE", text: "good question" }] });
  assert.equal(r.out, true);
  assert.equal(r.metered, 1);
  assert.equal(
    r.asked[0].messages[0].content,
    "<thread>\nPerson 1: what are our hours?\nPerson 2: good question\nMorning Telos: Weekdays from 9 to 5.\nPerson 3: lunch?\n</thread>\n\n<newest_message>\nPerson 3: and on Sundays?\n</newest_message>",
  );
  const long = await check({ chat: Array.from({ length: 30 }, (_, i) => ({ at: i, by: "team", text: "x".repeat(900) })) });
  const body = String(long.asked[0].messages[0].content);
  assert.equal(body.match(/Morning Telos:/g)!.length, LISTEN_LINES);
  assert.ok(body.length < LISTEN_LINES * 450, "each message is cut short");
});

test("anything but a clear yes means quiet", async () => {
  for (const text of ['{"reason":"Says thanks","for_team":false}', '{"for_team":"true"}', "null", "yes", ""]) assert.equal((await check({ answer: async () => reply(text) })).out, false, text);
  assert.equal((await check({ answer: async () => reply(YES, "refusal") })).out, false);
  const down = await check({ answer: async () => Promise.reject(new Error("overloaded")) });
  assert.deepEqual([down.out, down.logs.length], [false, 1]);
  assert.doesNotMatch(down.logs[0], /Sundays/, "the log never holds what people wrote");
  assert.equal((await check({ onReply: async () => Promise.reject(new Error("db")) })).out, true, "a failed meter write doesn't lose the answer");
});

test("it isn't asked when the team was never here, or people have been talking for a while", async () => {
  assert.deepEqual((await check({ chat: [] })).asked, []);
  const talk = (at: number) => Array.from({ length: QUIET_AFTER }, (_, i) => ({ at: at + i, by: "U0BO", text: "hm" }));
  const after = await check({ side: talk(4000) });
  assert.deepEqual([after.out, after.asked], [false, []]);
  assert.equal((await check({ side: talk(1001) })).out, true, "before the team's last answer doesn't count");
  assert.equal((await check({ chat: CHAT.slice(0, 1) })).out, true, "a follow-up sent before the first answer is out");
});

test("one person alone with the team always gets an answer, without the check", async () => {
  const ana = (text: string): Line => ({ at: 9000, by: "U0ANA", text });
  const quiet = async () => reply('{"reason":"Unsure","for_team":false}');
  for (const text of ["Can you reply to me here", "ok, now send it to Sam", "and Sundays?", "2"]) {
    const r = await check({ newest: ana(text), answer: quiet });
    assert.deepEqual([r.out, r.asked.length], [true, 0], text);
  }
  // Small words may end the talk or answer a question, so the check reads them.
  for (const text of ["thanks!", "ok", "Got it, thank you so much", "👍"]) assert.equal((await check({ newest: ana(text), answer: quiet })).asked.length, 1, text);
  // Somebody else is here, or was before the team was asked.
  assert.equal((await check({ newest: ana("lunch?"), side: [{ at: 5000, by: "U0BO", text: "hi" }], answer: quiet })).out, false);
  assert.equal((await check({ newest: ana("on it"), chat: CHAT.map((l) => ({ ...l, at: l.at + 100_000 })), answer: quiet })).asked.length, 1);
});

test("side talk is short, by thread, forgotten after a day, and never grows without end", () => {
  const s = sideTalk(2);
  const line = (at: number, text = "hi"): Line => ({ at, by: "U0BO", text });
  s.add("a", line(1), 1);
  s.add("a", line(1), 1);
  assert.equal(s.read("a", 2).length, 1, "Slack sent it twice");
  for (let i = 2; i < 40; i++) s.add("a", line(i, "y".repeat(900)), i);
  assert.equal(s.read("a", 40).length, QUIET_AFTER);
  assert.ok(s.read("a", 40)[0].text.length <= 400);
  assert.deepEqual(s.read("b", 40), []);
  assert.deepEqual(s.read("a", 86_400_100), []);
  s.add("b", line(50), 50);
  s.add("c", line(60), 60);
  assert.deepEqual([s.read("a", 60).length, s.read("b", 60).length, s.read("c", 60).length], [0, 1, 1], "the oldest thread goes first");
});
