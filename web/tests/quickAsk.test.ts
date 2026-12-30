// The quick question to Claude Haiku (src/lib/quickAsk.ts), with a fake client. Nothing reaches Anthropic.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MODELS } from "../src/lib/models.ts";
import { QUICK_MODEL, quickAsk, type QuickParams } from "../src/lib/quickAsk.ts";

const PARAMS: QuickParams = { model: QUICK_MODEL, max_tokens: 50, messages: [{ role: "user", content: "Is this for us?" }] };
const TIMEOUT_MS = 4000;

test("quickAsk: the cheap model, one try, cut off at the timeout, and stopped with the caller's signal", async () => {
  assert.equal(QUICK_MODEL, MODELS.haiku);
  const seen: unknown[][] = [];
  const answer = { id: "m" };
  const ask = quickAsk({ beta: { messages: { create: async (...args: unknown[]) => (seen.push(args), answer as never) } } }, TIMEOUT_MS);
  const { signal } = new AbortController();
  assert.equal(await ask(PARAMS, signal), answer);
  assert.deepEqual(seen, [[PARAMS, { signal, timeout: TIMEOUT_MS, maxRetries: 0 }]]);
});

test("quickAsk: a failed call fails, so the caller picks what to do without an answer", async () => {
  const ask = quickAsk({ beta: { messages: { create: async () => Promise.reject(new Error("timed out")) } } }, TIMEOUT_MS);
  await assert.rejects(ask(PARAMS, new AbortController().signal), /timed out/);
});
