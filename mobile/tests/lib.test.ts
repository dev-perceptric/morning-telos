import { card, cardAt, lean, lift, loudness, MOST, PILLARS, tray, underVoice } from "../src/figures/hairline.ts";
import { firstName, initials, tintFor, waitingLine } from "../src/lib/people.ts";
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

test("the inbox headline names who is waiting", () => {
  assert.equal(waitingLine([]), "Nobody is waiting on you");
  assert.equal(waitingLine(["Bo Lee"]), "Bo is waiting on you");
  assert.equal(waitingLine(["Bo Lee", "Bo Lee", "priya@shop.test"]), "Bo and priya are waiting on you");
  assert.equal(waitingLine(["Bo", "Priya", "Sam"]), "Bo, Priya and Sam are waiting on you");
  assert.equal(waitingLine(["Bo", "Priya", "Sam", "Ana", "Kim"]), "Bo, Priya and 3 more are waiting on you");
});

test("people keep their initials and color", () => {
  assert.equal(initials("Bo Lee"), "BL");
  assert.equal(initials(""), "?");
  assert.equal(tintFor("bo@shop.test"), tintFor("bo@shop.test"));
  assert.equal(firstName("Bartholomew Jones"), "Bartholo…");
});

test("a finger across the tray reaches every card, and the drawing stays in its frame", () => {
  for (let n = 1; n <= MOST; n++) {
    const T = tray(n);
    const found = new Set(Array.from({ length: 401 }, (_, x) => cardAt(T, x)));
    assert.equal(found.size, n, `${n} cards`);
    for (let on = 0; on < n; on++)
      for (let i = 0; i < n; i++) {
        const p = card(T, i, lean(i, on), lift(i, on));
        const xy = (p.face + p.back).match(/-?[\d.]+ -?[\d.]+/g)!.map((q) => q.split(" ").map(Number));
        assert.ok(xy.every(([x, y]) => x >= 0 && x <= 400 && y >= T.top && y <= T.top + T.tall), `${n} cards, ${on} pulled, card ${i}`);
      }
  }
});

test("the pillars hear quiet and loud, and the middle moves first", () => {
  assert.deepEqual([loudness(undefined), loudness(-90), loudness(0)], [0, 0, 1]);
  const mid = PILLARS.find((p) => p.away === 0)!, edge = PILLARS.find((p) => p.away > 4)!;
  assert.ok(underVoice(mid, [1, 0, 0, 0, 0, 0, 0]) > 50);
  assert.equal(underVoice(edge, [1, 0, 0, 0, 0, 0, 0]), 4);
});
