import { loudness, PILLARS, underVoice } from "../src/figures/hairline.ts";
import { initials, tintFor } from "../src/lib/people.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { inPieces } from "../src/lib/chunks.ts";
import { clock } from "../src/lib/clock.ts";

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

test("clock", () => {
  assert.deepEqual([0, 9.9, 249, 3723, -1].map(clock), ["00:00", "00:09", "04:09", "1:02:03", "00:00"]);
});

test("people keep their initials and color", () => {
  assert.equal(initials("Bo Lee"), "BL");
  assert.equal(initials(""), "?");
  assert.equal(tintFor("bo@shop.test"), tintFor("bo@shop.test"));
});

test("the pillars hear quiet and loud, and the middle moves first", () => {
  assert.deepEqual([loudness(undefined), loudness(-90), loudness(0)], [0, 0, 1]);
  const mid = PILLARS.find((p) => p.away === 0)!, edge = PILLARS.find((p) => p.away > 4)!;
  assert.ok(underVoice(mid, [1, 0, 0, 0, 0, 0, 0]) > 50);
  assert.equal(underVoice(edge, [1, 0, 0, 0, 0, 0, 0]), 4);
});
