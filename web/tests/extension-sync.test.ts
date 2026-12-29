// The Chrome extension (../extension) keeps its own copies of a few app rules, because it is built apart from the
// app. These tests fail when the two drift: the block list, the size caps, Telos and the connect messages.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { TEST_ID } from "../src/lib/cors.ts";
import { CONNECTED, EXTENSION_MARK, handoverMessage, HANDOVER, isConnected } from "../src/lib/extensionConnect.ts";
import { BLOCKED_HOSTS, PAGE_TEXT_MAX, SELECTION_MAX, SHOT_MAX, TITLE_MAX } from "../src/lib/pageContext.ts";
import { agentFace, AGENTS, LEAD } from "../src/lib/team.ts";

const ext = (p: string) => new URL(`../../extension/${p}`, import.meta.url);
const guard = await import(ext("src/guard.js").href);
const config = await import(ext("src/config.js").href);
const team = await import(ext("src/team.js").href);

test("the test build's id, which Chrome works out from its key, is the one the server lets in", async () => {
  const { TEST_KEY } = await import(ext("scripts/build.mjs").href);
  const hex = createHash("sha256").update(Buffer.from(TEST_KEY, "base64")).digest("hex").slice(0, 32);
  assert.equal([...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join(""), TEST_ID);
});

test("the extension's block list is the server's", () => {
  assert.deepEqual(guard.BLOCKED_HOSTS, [...BLOCKED_HOSTS]);
});

test("the extension cuts pages to the server's limits", () => {
  assert.deepEqual(config.LIMITS, { text: PAGE_TEXT_MAX, selection: SELECTION_MAX, title: TITLE_MAX });
  assert.equal(config.SHOT_MAX, SHOT_MAX);
});

test("the extension has the app's one Telos, with the app's face, and no old teammates", () => {
  assert.deepEqual(team.TELOS, { key: LEAD, god: AGENTS[LEAD].god, name: AGENTS[LEAD].name });
  assert.ok(readFileSync(ext("src/sidepanel.js"), "utf8").includes(`}${agentFace()}\``), "the panel shows the app's picture");
  const files = [...readdirSync(ext("src")).filter((f) => /\.(js|html)$/.test(f)).map((f) => `src/${f}`), "manifest.json", "store-listing.json"];
  for (const f of files) {
    const s = readFileSync(ext(f), "utf8").replace(/^\/\/.*$/gm, "");
    assert.doesNotMatch(s, /\b(Alexander|Midas|Irene|Cleo|Cyrus|Leo|Theseus|Archon)\b|img\/agents|AI team/, f);
  }
});

test("Settings and the extension's content script use the same connect messages", () => {
  const script = readFileSync(ext("src/content-app.js"), "utf8");
  assert.ok(script.includes(`dataset.${EXTENSION_MARK} = "1"`));
  assert.ok(script.includes(`"${HANDOVER}"`));
  assert.ok(script.includes(`"${CONNECTED}"`));
});

test("handoverMessage passes on a whole connect answer only", () => {
  const out = { session: { access_token: "a.b.c", refresh_token: "r", expires_at: 1 }, supabaseUrl: "https://db.test", publishableKey: "sb_publishable_x", app: "https://app.test" };
  assert.deepEqual(handoverMessage(out), { type: HANDOVER, ...out });
  assert.equal(handoverMessage({ ...out, session: { access_token: "a", refresh_token: "r" } as never }), null);
  assert.equal(handoverMessage({ ...out, publishableKey: undefined }), null);
  assert.equal(handoverMessage(null), null);
  assert.equal(isConnected({ type: CONNECTED, ok: true }), true);
  assert.equal(isConnected({ type: CONNECTED, ok: false }), false);
  assert.equal(isConnected("x"), false);
});
