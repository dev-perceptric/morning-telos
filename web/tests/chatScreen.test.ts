// The chat and app screens keep what the person is looking at. CI has no browser, so this reads the source;
// tests/e2e/chat.test.ts plays the same flows in a real one.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (f: string) => readFileSync(new URL(`../src/components/${f}`, import.meta.url), "utf8");

test("every chat that is started gets a page of its own", () => {
  const app = read("App.tsx");
  assert.match(app, /route\.id !== ownThread \? route\.id : `new\$\{chatNo\}`/);
  assert.equal(app.match(/setChatNo\(\(n\) => n \+ 1\);\s*setStart\(\{/g)?.length, app.match(/setStart\(\{/g)?.length);
});

test("a workspace list that fails to refresh keeps the page, and the first load can be tried again", () => {
  assert.match(read("App.tsx"), /if \(error && !list\?\.length\)[\s\S]{0,400}Try again/);
});

test("a decided approval stays open", () => {
  assert.match(read("Approvals.tsx"), /onDecided=\{\(\) => decided\(picked\.id\)\}/);
});

test("the chat only moves the person while they are on it", () => {
  const chat = read("Chat.tsx");
  const left = chat.indexOf("if (!here.current) return announceThreads");
  assert.ok(left > 0 && left < chat.indexOf("navigate(`/chat/${e.id}`, true)"));
});

test("cards and the automation panel wait for the reply being written", () => {
  const chat = read("Chat.tsx");
  assert.match(chat, /while \(running\.current\) await running\.current;\s*await send\(text\)/);
  assert.match(chat, /onAsk=\{editor \? \(text\) => void reply\(text\)/);
});

test("chat messages are read newest first, a page at a time", () => {
  const chat = read("Chat.tsx");
  assert.equal(chat.match(/from\("messages"\)/g)?.length, 1);
  assert.match(chat, /order\("id", \{ ascending: false \}\)\.limit\(PAGE \+ 1\)/);
});

test("Enter that confirms typed characters doesn't send", () => {
  assert.match(read("Chat.tsx"), /nativeEvent\.isComposing \|\| e\.keyCode === 229/);
});
