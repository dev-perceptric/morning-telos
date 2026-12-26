// How a redraw finds the elements that are still there (src/draw.js).
import assert from "node:assert/strict";
import test from "node:test";
import { pair } from "../src/draw.js";

test("pair keeps what's still there, and marks only new things as new", () => {
  assert.deepEqual(pair(["a", "b", "c"], ["a", "b", "c"]), [0, 1, 2]);
  assert.deepEqual(pair(["a", "b", "c"], ["a", "c"]), [0, 2], "one gone from the middle");
  assert.deepEqual(pair(["b", "c"], ["a", "b", "c"]), [-1, 0, 1], "one new at the start");
  assert.deepEqual(pair(["x", "x", "y"], ["x", "x", "x", "y"]), [0, 1, -1, 2], "same kind, one more");
  assert.deepEqual(pair([], ["a"]), [-1]);
});

test("pair never uses one old element twice", () => {
  const at = pair(["a", "b"], ["b", "a", "b"]).filter((i) => i >= 0);
  assert.equal(new Set(at).size, at.length);
});
