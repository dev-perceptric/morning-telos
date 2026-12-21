// The "How it works" strips on the Connections settings: each section shows one, and the step copy follows the
// voice rules in CLAUDE.md (no em dashes, no hype words, short lines).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (f: string) => readFileSync(new URL(`../src/components/${f}`, import.meta.url), "utf8");
const FILES = ["ConnectedApps.tsx", "Extension.tsx", "TeamEmail.tsx", "Settings.tsx"];
const steps = (src: string) => [...src.matchAll(/\{\s*title: "([^"]+)",\s*text: [`"]([^`"]+)[`"]/g)].map((m) => ({ title: m[1], text: m[2] }));

test("each Connections section shows how it works", () => {
  for (const f of FILES) assert.match(read(f), /<(HowItWorks|TextFlow|Flow)\b/, f);
  assert.match(read("Settings.tsx"), /<TextFlow \/>/);
});

test("every strip has three or four steps with short, plain copy", () => {
  const BANNED = /—|\b(seamless|leverage|unlock|robust|supercharge|simply|obviously|quietly|delve)\b/i;
  let total = 0;
  for (const f of FILES) {
    const s = steps(read(f));
    if (f !== "Settings.tsx") assert.ok(s.length >= 3 && s.length <= 4, `${f} has ${s.length} steps`);
    for (const { title, text } of s) {
      total++;
      assert.ok(title.length <= 32, `title too long: ${title}`);
      assert.ok(text.length <= 110, `step text too long: ${text}`);
      assert.doesNotMatch(`${title} ${text}`, BANNED, `${f}: ${title}`);
    }
  }
  assert.ok(total >= 14, `found ${total} steps`);
});
