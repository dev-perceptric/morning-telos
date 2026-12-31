import assert from "node:assert/strict";
import { test } from "node:test";
import { dotGap, points, RISE_SECONDS, riseAt } from "../src/lib/sunrise.ts";

test("the sun starts under the water, only goes up, and stays up", () => {
  assert.equal(riseAt(0), 0);
  assert.equal(riseAt(-5), 0);
  assert.equal(riseAt(RISE_SECONDS), 1);
  assert.equal(riseAt(3600), 1);
  for (let t = 0.5; t <= RISE_SECONDS; t += 0.5) assert.ok(riseAt(t) > riseAt(t - 0.5));
});

test("the picture has a sky, a sea, a boat and gulls, and a phone gets fewer dots than a big screen", () => {
  const desk = points(766, 876);
  const phone = points(370, 228);
  assert.equal(desk.length % 3, 0);
  const kinds = new Set(desk.filter((_, i) => i % 3 === 2));
  assert.deepEqual([...kinds].sort(), [0, 1, 2, 3]);
  assert.ok(phone.length < desk.length);
  assert.equal(dotGap(876), 8);
  assert.equal(dotGap(228), 4.5);
  assert.ok(points(2000, 1400).length / 3 < 160_000, "a huge screen stays light enough to draw");
});
