// The reply being written, as the chat screen follows the stream (src/lib/liveReply.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatEvent } from "../src/lib/agentLoop.ts";
import { IDLE, LIVE_WORDS, started, step, type Live } from "../src/lib/liveReply.ts";

const run = (s: Live, events: ChatEvent[]) => events.reduce(step, s);

test("right after Send: Telos is thinking", () => {
  assert.deepEqual(started(), { answering: "chief", text: "", line: "Telos is thinking", used: [] });
});

test("status, then deltas: the line says Telos is thinking, then the text takes its place as it grows", () => {
  let s = run(started(), [{ type: "thread", id: "t" }, { type: "status", agent: "chief", text: "Thinking" }]);
  assert.equal(s.line, "Telos is thinking");
  s = run(s, [
    { type: "delta", agent: "chief", text: "Traffic ", start: true },
    { type: "delta", agent: "chief", text: "is up." },
  ]);
  assert.deepEqual(s, { answering: "chief", text: "Traffic is up.", line: null, used: [] });
  assert.deepEqual(step(s, { type: "message", agent: "chief", text: "Traffic is up." }), IDLE);
});

test("tools: the progress line updates, the used list grows once per tool, and a new step's text starts over", () => {
  const s = run(started(), [
    { type: "delta", agent: "chief", text: "Let me look.", start: true },
    { type: "tool", agent: "chief", text: "SEO and AI visibility: domain overview", line: "Telos is checking katalon.com", used: "domain overview" },
    { type: "tool", agent: "chief", text: "SEO and AI visibility: keyword research", line: "Telos is researching keywords", used: "keyword research" },
    { type: "tool", agent: "chief", text: "SEO and AI visibility: domain overview", line: "Telos is checking katalon.com", used: "domain overview" },
    { type: "status", agent: "chief", text: "Working" },
  ]);
  assert.equal(s.line, "Telos is checking katalon.com", "the tool line stays between steps");
  assert.deepEqual(s.used, ["domain overview", "keyword research"]);
  assert.equal(s.text, "Let me look.");
  const next = step(s, { type: "delta", agent: "chief", text: "katalon.com gets", start: true });
  assert.equal(next.text, "katalon.com gets");
  assert.equal(next.line, null);
});

test("a tool event from an older server, with only its label, still shows a line", () => {
  assert.equal(step(started(), { type: "tool", agent: "chief", text: "Searching Knowledge" }).line, "Searching Knowledge");
});

test("the screen's words are plain, short and have no em dashes", () => {
  for (const w of [LIVE_WORDS.jump, LIVE_WORDS.copy, LIVE_WORDS.copied, LIVE_WORDS.retry, LIVE_WORDS.stop, LIVE_WORDS.answering]) {
    assert.doesNotMatch(w, /[–—]/);
    assert.ok(w.split(" ").length <= 5, w);
  }
});
