// What pages keep in memory between visits (src/lib/kept.ts): it comes back, and it never crosses to another person.
import assert from "node:assert/strict";
import { test } from "node:test";
import { keep, keepFor, KEPT_MAX, recall } from "../src/lib/kept.ts";

test("a page gets back what it last showed, for its own business only", () => {
  keepFor("ann");
  keep("routines:a", ["one"]);
  assert.deepEqual(recall("routines:a"), ["one"]);
  assert.equal(recall("routines:b"), null);
  keepFor("ann");
  assert.deepEqual(recall("routines:a"), ["one"], "a refreshed sign-in keeps it");
});

test("signing out or in as someone else clears everything", () => {
  keepFor("ann");
  keep("mail:a", ["private"]);
  keepFor("bob");
  assert.equal(recall("mail:a"), null);
  keep("mail:a", ["bob's"]);
  keepFor(null);
  assert.equal(recall("mail:a"), null);
  keep("mail:a", ["late answer"]);
  assert.equal(recall("mail:a"), null, "nothing is kept while signed out");
});

test("a page that hasn't loaded keeps nothing, but an empty list counts as loaded", () => {
  keepFor("cat");
  keep("x", null);
  assert.equal(recall("x"), null);
  keep("x", []);
  assert.deepEqual(recall("x"), []);
});

test("it holds a set number of things, and drops the oldest", () => {
  keepFor("dan");
  for (let i = 0; i <= KEPT_MAX; i++) keep(`k${i}`, i);
  assert.equal(recall("k0"), null);
  assert.equal(recall(`k${KEPT_MAX}`), KEPT_MAX);
});
