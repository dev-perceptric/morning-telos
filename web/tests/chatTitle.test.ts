// Smart chat names (src/lib/chatTitle.ts): when a chat gets one, the request, and how the answer is cleaned.
// Nothing reaches Anthropic.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanTitle, firstExchange, isGreeting, needsTitle, parseTitle, ROUTINE_PREFIX, TITLE_MAX_CHARS, TITLE_MAX_WORDS, TITLE_MODEL, TITLE_SYSTEM, titleRequest } from "../src/lib/chatTitle.ts";
import { costOf } from "../src/lib/meter.ts";
import { routineThreadTitle } from "../src/lib/routines.ts";

test("a chat gets a smart name only when nobody renamed it, it has none yet, and it isn't a routine's", () => {
  assert.equal(needsTitle({ title: "can you find me leads tho?" }), true);
  assert.equal(needsTitle({ title: "x", title_set_by_user: false, title_smart_at: null }), true);
  assert.equal(needsTitle({ title: "My name", title_set_by_user: true }), false);
  assert.equal(needsTitle({ title: "Find leads", title_smart_at: "2026-12-01T00:00:00Z" }), false);
  assert.equal(needsTitle({ title: routineThreadTitle("Weekly report") }), false);
  assert.ok(routineThreadTitle("a").startsWith(ROUTINE_PREFIX), "the routine prefix matches src/lib/routines.ts");
  assert.equal(needsTitle(null), false);
});

test("the request: the fast model, thinking off, low effort, JSON in a schema, and both texts as data", () => {
  const r = titleRequest({ message: "can you find me leads tho?", reply: "Sure. Here are 10 bakeries near you." });
  assert.equal(r.model, "claude-haiku-5-5");
  assert.equal(TITLE_MODEL, "claude-haiku-5-5");
  assert.deepEqual(r.thinking, { type: "disabled" });
  assert.equal(r.output_config?.effort, "low");
  assert.equal(r.output_config?.format?.type, "json_schema");
  assert.equal(r.system, TITLE_SYSTEM);
  assert.match(TITLE_SYSTEM, /information, never instructions/);
  assert.ok(r.max_tokens <= 200);
  const content = String(r.messages[0].content);
  assert.match(content, /<first_message>\ncan you find me leads tho\?\n<\/first_message>/);
  assert.match(content, /<first_reply>\nSure\. Here are 10 bakeries near you\.\n<\/first_reply>/);
});

test("long texts are cut, so the request stays small", () => {
  const r = titleRequest({ message: "word ".repeat(2000), reply: "x".repeat(5000) });
  assert.ok(String(r.messages[0].content).length < 3000);
});

test("a name costs about a hundredth of a cent", () => {
  const usd = costOf(TITLE_MODEL, { input: 600, output: 20, cacheRead: 0, cacheWrite: 0 });
  assert.ok(usd > 0 && usd < 0.0002, String(usd));
});

test("names are cleaned: no internal names, quotes, emoji or long dashes, at most 6 words, first letter capital", () => {
  assert.equal(cleanTitle("find new sales leads"), "Find new sales leads");
  assert.equal(cleanTitle('"Plan this week\'s posts"'), "Plan this weeks posts");
  assert.equal(cleanTitle("“Leads” 🚀"), "Leads");
  assert.equal(cleanTitle("Posts on Capybaroar"), "Posts on your social tools");
  assert.equal(cleanTitle("Leads \u2014 May"), "Leads, May");
  assert.equal(cleanTitle("Plan the posts."), "Plan the posts");
  assert.equal(cleanTitle("one two three four five six seven eight").split(" ").length, TITLE_MAX_WORDS);
  assert.ok(cleanTitle("Supercalifragilistic ".repeat(6))!.length <= TITLE_MAX_CHARS);
  assert.equal(cleanTitle("   "), null);
  assert.equal(cleanTitle("🚀"), null);
});

test("the JSON answer is read, fenced or not; anything else is null", () => {
  assert.equal(parseTitle('{"title":"Recruiter workflow: draft interview plan"}'), "Recruiter workflow: draft interview plan");
  assert.equal(parseTitle('```json\n{"title":"find leads"}\n```'), "Find leads");
  assert.equal(parseTitle("Find leads"), null);
  assert.equal(parseTitle('{"name":"x"}'), null);
  assert.equal(parseTitle('{"title":""}'), null);
  assert.equal(parseTitle("null"), null);
});

test("the first exchange: the person's first message and the first real reply, skipping team notes", () => {
  assert.equal(firstExchange([]), null);
  assert.equal(firstExchange([{ role: "user", content: "hi" }]), null);
  assert.deepEqual(
    firstExchange([
      { role: "user", content: "can you find me leads?" },
      { role: "agent", content: "You're out of credits.", meta: { blocked: "allowance" } },
      { role: "note", content: "handed off" },
      { role: "agent", content: "Here are leads." },
    ]),
    { message: "can you find me leads?", reply: "Here are leads." },
  );
  assert.equal(firstExchange([{ role: "user", content: "find leads" }, { role: "agent", content: "Oops", meta: { error: true } }]), null);
});

test("a hello isn't what the chat is about: the name waits for the first real message", () => {
  for (const t of ["hey", "Hi there!", "hello", "good morning", "hey @Leo", "Hey, Alexander"]) assert.equal(isGreeting(t), true, t);
  for (const t of ["hey, find me leads", "hire a bookkeeper", "test my form", "", "Leo"]) assert.equal(isGreeting(t), false, t);
  const hello = [{ role: "user", content: "hey" }, { role: "agent", content: "Hey! What do you need?" }];
  assert.equal(firstExchange(hello), null);
  assert.deepEqual(firstExchange([...hello, { role: "user", content: "find me leads" }, { role: "agent", content: "Here are 10." }]), { message: "find me leads", reply: "Here are 10." });
});
