// The sidebar's chat list (src/lib/threadList.ts) and a chat's credits (src/lib/threadUsage.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { arrangeThreads, DEFAULT_VIEW, nameLike, parseView, renamed, RENAME_MAX, SORT_COLUMN, tabTitle, TAB_TITLE_MAX, threadLink, TITLE_CHECKS_MS, type ThreadRow } from "../src/lib/threadList.ts";
import { BEHIND_SCENES, creditsText, threadUsage } from "../src/lib/threadUsage.ts";

test("the saved view: mine or everyone, by activity or creation; anything else is the default", () => {
  assert.deepEqual(parseView(null), DEFAULT_VIEW);
  assert.deepEqual(DEFAULT_VIEW, { who: "all", sort: "activity" });
  assert.deepEqual(parseView('{"who":"mine","sort":"created"}'), { who: "mine", sort: "created" });
  assert.deepEqual(parseView('{"who":"boss","sort":"name"}'), DEFAULT_VIEW);
  assert.deepEqual(parseView("{not json"), DEFAULT_VIEW);
  assert.equal(SORT_COLUMN.activity, "updated_at");
  assert.equal(SORT_COLUMN.created, "created_at");
});

const row = (id: string): ThreadRow => ({ id, title: id, updated_at: "2026-12-01T00:00:00Z" });

test("pinned chats go on top in pin order, and leave the recent list", () => {
  const { pinned, recent } = arrangeThreads([row("a"), row("b"), row("c")], [row("z")], ["z", "b", "gone"]);
  assert.deepEqual(pinned.map((t) => t.id), ["z", "b"]);
  assert.deepEqual(recent.map((t) => t.id), ["a", "c"]);
  assert.deepEqual(arrangeThreads([row("a")], [], []), { pinned: [], recent: [row("a")] });
});

test("links, the tab's name and renames", () => {
  assert.equal(threadLink("https://chat.morningtelos.com/", "abc"), "https://chat.morningtelos.com/chat/abc");
  assert.equal(tabTitle(""), "Chat");
  assert.equal(tabTitle("Find leads"), "Find leads");
  assert.ok(tabTitle("x".repeat(200)).length <= TAB_TITLE_MAX);
  assert.equal(renamed("  New   name ", "Old"), "New name");
  assert.equal(renamed("Old", "Old"), null);
  assert.equal(renamed("   ", "Old"), null);
  assert.equal(renamed("y".repeat(500), "Old")!.length, RENAME_MAX);
  assert.ok(TITLE_CHECKS_MS.length >= 2 && TITLE_CHECKS_MS.every((n) => n > 0));
});

test("a chat's credits: Telos on one line, whatever old keys the rows carry, then the small calls behind the scenes", () => {
  const u = threadUsage([
    { agent: null, usd: "0.0004" },
    { agent: "social", usd: 0.2 },
    { agent: "chief", usd: "0.06" },
    { agent: "nobody", usd: 0 },
  ]);
  assert.equal(u.credits, 52);
  assert.deepEqual(
    u.parts.map((p) => [p.label, p.credits]),
    [
      ["Telos", 52],
      [BEHIND_SCENES, 0],
    ],
  );
  assert.deepEqual(threadUsage([]), { credits: 0, usd: 0, parts: [] });
  assert.equal(creditsText(52, 0.26), "52");
  assert.equal(creditsText(0, 0.0004), "Less than 1");
  assert.equal(creditsText(0, 0), "0");
  assert.equal(creditsText(1234, 6.17), "1,234");
});

test("the Chats page's search looks for the words as typed, anywhere in the name", () => {
  assert.equal(nameLike("quote"), "%quote%");
  assert.equal(nameLike("50% off_now"), "%50\\% off\\_now%");
  assert.equal(nameLike("a\\b"), "%a\\\\b%");
});
