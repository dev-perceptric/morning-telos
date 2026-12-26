// The first step after sign-up (src/lib/knowledgeStart.ts).
import assert from "node:assert/strict";
import test from "node:test";
import { buildKnowledgePrompt } from "../src/lib/knowledge.ts";
import { basicsDoc, mayOffer, NO_ANSWERS, QUESTIONS, siteAnswers } from "../src/lib/knowledgeStart.ts";
import { aboutBody } from "../src/lib/siteScan.ts";

const now = Date.parse("2026-12-26T12:00:00Z");
const fresh = { role: "owner", createdAt: "2026-12-26T11:59:00Z", seen: false } as const;

test("mayOffer: once, to the owner of a new workspace", () => {
  assert.equal(mayOffer(fresh, now), true);
  assert.equal(mayOffer({ ...fresh, seen: true }, now), false);
  for (const role of ["admin", "editor", "viewer"] as const) assert.equal(mayOffer({ ...fresh, role }, now), false);
  assert.equal(mayOffer({ ...fresh, createdAt: "2026-12-10T12:00:00Z" }, now), false);
  assert.equal(mayOffer({ ...fresh, createdAt: undefined }, now), false);
});

test("basicsDoc: the answers that were given, under their headings, or nothing", () => {
  assert.equal(basicsDoc("Ana's Bakery", { ...NO_ANSWERS, offer: "  \n " }), null);
  const doc = basicsDoc("Ana's Bakery", { ...NO_ANSWERS, offer: " Cakes from $80. ", rules: "Never promise same-day orders." });
  assert.equal(doc?.title, "The basics of Ana's Bakery");
  assert.match(doc!.body, /What we sell and what it costs:\nCakes from \$80\.\n\nWhat to always or never say:\nNever promise/);
  assert.doesNotMatch(doc!.body, /Where and when/);
  assert.equal(doc!.agent, null, "everyone on the team reads it");
  assert.ok(basicsDoc("x".repeat(400), { ...NO_ANSWERS, offer: "a" })!.title.length <= 200);
});

test("the answers reach every teammate's prompt, and win over the website", () => {
  const doc = basicsDoc("Ana's Bakery", { ...NO_ANSWERS, offer: "Cakes from $80." })!;
  const prompt = buildKnowledgePrompt([{ ...doc, source: "manual", updated_at: "2026-12-26T12:00:00Z" }], "support", 8000);
  assert.match(prompt, /Cakes from \$80\./);
  assert.match(prompt, /If the website says something else, trust this/);
});

test("siteAnswers: what the website doc says for each question", () => {
  const body = aboutBody("Ana's Bakery", "bakery.test", { sell: "We sell cakes.\n\nAnd bread.", customers: "Cafes", area: "Austin", voice: "Warm and casual", prices: "Cakes: from $80", contact: "" });
  assert.deepEqual(siteAnswers(body), { offer: "Cakes: from $80. We sell cakes. And bread.", place: "Austin.", rules: "" });
  assert.deepEqual(siteAnswers("From https://bakery.test\nWelcome"), NO_ANSWERS);
  assert.deepEqual(siteAnswers(""), NO_ANSWERS);
});

test("the words on the step are plain", () => {
  for (const q of QUESTIONS) assert.doesNotMatch(`${q.label} ${q.example} ${q.heading}`, /[–—]/);
});
