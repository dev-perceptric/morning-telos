// How automations read on screen (src/lib/automationWords.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { runWord, shownIn, stepWord, whenAgo } from "../src/lib/automationWords.ts";

test("runWord: every status in plain words, and one we don't know still reads as a word", () => {
  const words = ["SUCCEEDED", "FAILED", "RUNNING", "QUEUED", "TIMEOUT", "PAUSED"].map(runWord);
  assert.deepEqual(words, ["Worked", "Failed", "Running", "Waiting to run", "Took too long", "Paused"]);
  assert.equal(runWord("MEMORY_LIMIT_EXCEEDED"), "Memory limit exceeded");
  assert.equal(runWord(""), "");
});

test("whenAgo ends a sentence", () => {
  const now = Date.parse("2026-11-20T12:00:00Z");
  assert.equal(whenAgo("2026-11-20T11:59:40Z", now), "just now");
  assert.equal(whenAgo("2026-11-20T11:55:00Z", now), "5m ago");
  assert.equal(whenAgo("2026-11-20T09:00:00Z", now), "3h ago");
  assert.equal(whenAgo("2026-11-18T09:00:00Z", now), "on Nov 18");
  assert.equal(whenAgo("", now), "");
});

test("stepWord: it worked, or the reason it didn't, cut short", () => {
  assert.equal(stepWord({ status: "SUCCEEDED", output: '{"ok":true}' }), "Worked");
  assert.equal(stepWord({ status: "FAILED", output: "No such sheet" }), "Failed: No such sheet");
  assert.equal(stepWord({ status: "TIMEOUT", output: "" }), "Took too long: No reason was given.");
  assert.equal(stepWord({ status: "FAILED", output: "null" }), "Failed: No reason was given.");
  assert.equal(stepWord({ status: "FAILED", output: "x".repeat(500) }), `Failed: ${"x".repeat(160)}`);
});

test("shownIn: all with the ones that are on first, only on, or only off, and the list itself stays as it was", () => {
  const rows = [{ id: "a", on: false }, { id: "b", on: true }, { id: "c", on: false }, { id: "d", on: true }];
  const ids = (v: "all" | "on" | "off") => shownIn(rows, v).map((r) => r.id).join("");
  assert.deepEqual([ids("all"), ids("on"), ids("off")], ["bdac", "bd", "ac"]);
  assert.deepEqual(rows.map((r) => r.id), ["a", "b", "c", "d"]);
});
