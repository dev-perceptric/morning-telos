// The Approvals screen stays put when you pick another approval: the page isn't rebuilt from scratch,
// and while something loads it shows placeholders, never "Nothing to review" beside a pending count.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (f: string) => readFileSync(new URL(`../src/components/${f}`, import.meta.url), "utf8");

test("picking another approval keeps the page on screen", () => {
  const app = read("App.tsx");
  const stay = app.match(/const STAY = new Set\(\[([^\]]*)\]\)/);
  assert.ok(stay, "App.tsx keeps a STAY list of pages that survive an id change");
  assert.match(stay[1], /"approvals"/);
  assert.match(app, /key=\{STAY\.has\(route\.page\) \? route\.page : path\}/);
});

test("loading shows placeholders, not an empty review pane", () => {
  const src = read("Approvals.tsx");
  assert.match(src, /list\.rows === null \? \(\s*<ListSkeleton \/>/);
  assert.match(src, /: finding \? \(\s*<ReviewSkeleton \/>/);
  assert.match(src, /!picked && !finding \?/);
});
