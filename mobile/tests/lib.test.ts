import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { inPieces } from "../src/lib/chunks.ts";
import { clock } from "../src/lib/clock.ts";
import { HOLD_MS, holder } from "../src/lib/hold.ts";

function memory() {
  const m = new Map<string, string>();
  return { m, store: inPieces({ get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v), remove: async (k) => void m.delete(k) }) };
}

test("a long sign-in is saved in small pieces and comes back whole", async () => {
  const { m, store } = memory();
  const long = "añb".repeat(1700);
  await store.setItem("sb:auth token", long);
  assert.equal(await store.getItem("sb:auth token"), long);
  assert.ok([...m].every(([k, v]) => /^[\w.-]+$/.test(k) && Buffer.byteLength(v) <= 2048));
  await store.setItem("sb:auth token", "short");
  assert.equal(await store.getItem("sb:auth token"), "short");
  assert.equal(m.size, 2, "the old pieces are gone");
  await store.removeItem("sb:auth token");
  assert.equal(m.size, 0);
});

test("a save that was cut off reads as signed out, never as half a sign-in", async () => {
  const { m, store } = memory();
  await store.setItem("k", "x".repeat(2500));
  m.delete("k.1");
  assert.equal(await store.getItem("k"), null);
  assert.equal(await store.getItem("other"), null);
});

function fakeClock() {
  const waiting = new Map<number, () => void>();
  let n = 0;
  return { waiting, clock: { set: (fn: () => void, ms: number) => (assert.equal(ms, HOLD_MS), waiting.set(++n, fn), n), clear: (t: unknown) => void waiting.delete(t as number) } };
}

test("Send waits, and Undo takes it back for good", () => {
  const sent: string[] = [];
  const { waiting, clock: c } = fakeClock();
  const h = holder<string>((j) => sent.push(j), c);
  h.hold("a");
  assert.deepEqual(sent, []);
  assert.equal(h.undo(), "a");
  assert.equal(waiting.size, 0);
  h.flush();
  assert.deepEqual(sent, []);
  h.hold("b");
  [...waiting.values()][0]();
  assert.deepEqual(sent, ["b"]);
  assert.equal(h.undo(), null, "too late");
});

test("a second Send lets the first go at once, and leaving the app sends what's held, each one once", () => {
  const sent: string[] = [];
  const { clock: c } = fakeClock();
  const h = holder<string>((j) => sent.push(j), c);
  h.hold("a");
  h.hold("b");
  assert.deepEqual(sent, ["a"]);
  h.flush();
  h.flush();
  assert.deepEqual(sent, ["a", "b"]);
});

test("clock", () => {
  assert.deepEqual([0, 9.9, 249, 3723, -1].map(clock), ["00:00", "00:09", "04:09", "1:02:03", "00:00"]);
});

test("the server sends a connected inbox back to this app's own address", () => {
  const { expo } = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8"));
  assert.ok(readFileSync(new URL("../../web/src/app/api/apps/composio/route.ts", import.meta.url), "utf8").includes(`"${expo.scheme}://inbox"`));
});
