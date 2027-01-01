// The AI meter (src/lib/meter.ts): cost math, the price table, when a period starts, and the caps.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { aiBlock, CAP_MESSAGES, costOf, creditsResetAt, meterCap, PRICES, spendWindowStart, tokensOf, UNKNOWN_PRICE } from "../src/lib/meter.ts";
import { MODELS } from "../src/lib/models.ts";
import { PAID_PLANS, PLANS, TRIAL_DAYS } from "../src/lib/plans.ts";

const NOW = Date.parse("2026-11-18T12:00:00Z");
const day = (n: number) => new Date(NOW + n * 864e5).toISOString();

test("every model the team can run has a price", () => {
  for (const id of new Set(Object.values(MODELS))) assert.ok(PRICES[id], `${id} has no price in meter.ts`);
});

test("cache writes cost 1.25x input on every model", () => {
  for (const [id, p] of Object.entries(PRICES)) {
    assert.equal(p.cacheWrite, p.input * 1.25, id);
    if (p.long) assert.equal(p.long.cacheWrite, p.long.input * 1.25, `${id} long`);
  }
});

test("costOf: input, output, cache reads and writes, to the millionth", () => {
  assert.equal(costOf("claude-opus-5-5", { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 }), 4);
  assert.equal(costOf("claude-opus-5-5", { input: 0, output: 1_000_000, cacheRead: 0, cacheWrite: 0 }), 20);
  assert.equal(costOf("claude-opus-5-5", { input: 0, output: 0, cacheRead: 1_000_000, cacheWrite: 0 }), 0.2);
  assert.equal(costOf("claude-opus-5-5", { input: 0, output: 0, cacheRead: 0, cacheWrite: 1_000_000 }), 5);
  // 1000 x $2 + 500 x $10 + 10,000 x $0.10 + 2000 x $2.50 per million
  assert.equal(costOf("claude-sonnet-5-5", { input: 1000, output: 500, cacheRead: 10_000, cacheWrite: 2000 }), 0.013);
  assert.equal(costOf("claude-haiku-5-5", { input: 1000, output: 1000, cacheRead: 0, cacheWrite: 0 }), 0.0006);
  assert.equal(costOf("claude-opus-5-5", { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 }), 0.000004);
  assert.equal(costOf("claude-opus-5-5", { input: -5, output: Number.NaN, cacheRead: 0, cacheWrite: 0 }), 0);
});

test("cache reads: $0.10 on Sonnet 5.5, $0.20 on Opus 5.5 and Sonnet 5, 0.1x input on Haiku 5.5 and the Opus fallbacks", () => {
  const reads = Object.fromEntries(Object.entries(PRICES).map(([id, p]) => [id, p.cacheRead]));
  assert.deepEqual(reads, { "claude-opus-5-5": 0.2, "claude-sonnet-5-5": 0.1, "claude-haiku-5-5": 0.01, "claude-opus-5": 0.5, "claude-opus-4-8": 0.5, "claude-sonnet-5": 0.2 });
  assert.equal(PRICES["claude-haiku-5-5"].long?.cacheRead, 0.05);
  assert.equal(costOf("claude-sonnet-5-5", { input: 0, output: 0, cacheRead: 1_000_000, cacheWrite: 0 }), 0.1);
});

test("every model a refused call can fall back to has a price", () => {
  // fallbacks: "default" sends Opus 5.5 to Opus 5 or Opus 4.8, and Sonnet 5.5 to Sonnet 5.
  ["claude-opus-5", "claude-opus-4-8", "claude-sonnet-5"].forEach((id) => assert.ok(PRICES[id], id));
});

test("Haiku 5.5 prompts over 100K tokens use the higher rates", () => {
  assert.equal(costOf("claude-haiku-5-5", { input: 100_000, output: 0, cacheRead: 0, cacheWrite: 0 }), 0.01);
  assert.equal(costOf("claude-haiku-5-5", { input: 100_001, output: 1000, cacheRead: 0, cacheWrite: 0 }), Math.round(((100_001 * 0.5 + 1000 * 2.5) / 1e6) * 1e6) / 1e6);
  // Cached tokens count toward the prompt size.
  assert.ok(costOf("claude-haiku-5-5", { input: 10, output: 0, cacheRead: 200_000, cacheWrite: 0 }) > costOf("claude-haiku-5-5", { input: 10, output: 0, cacheRead: 90_000, cacheWrite: 0 }) * 2);
});

test("an unknown model is priced at Opus 5 rates, never free", () => {
  const t = { input: 1000, output: 1000, cacheRead: 0, cacheWrite: 0 };
  assert.equal(costOf("claude-something-new", t), costOf("claude-opus-5", t));
  assert.ok(UNKNOWN_PRICE.input >= PRICES["claude-opus-5-5"].input);
});

test("tokensOf reads the API's usage, missing fields as 0", () => {
  assert.deepEqual(tokensOf({ input_tokens: 5, output_tokens: 6, cache_read_input_tokens: null, cache_creation_input_tokens: 7 }), { input: 5, output: 6, cacheRead: 0, cacheWrite: 7 });
  assert.deepEqual(tokensOf(undefined), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
});

test("spendWindowStart: the trial counts from its start, a paid plan from its billing period", () => {
  assert.equal(spendWindowStart({ plan: "trial", status: "trialing", trial_ends_at: day(10), created_at: day(-4) }, NOW), day(-4));
  assert.equal(spendWindowStart({ plan: "pro", status: "active", trial_ends_at: day(-40), period_start: day(-12) }, NOW), day(-12));
  // A period start older than a month (a missed webhook) or in the future counts the last 31 days.
  assert.equal(spendWindowStart({ plan: "pro", status: "active", trial_ends_at: day(-90), period_start: day(-60) }, NOW), day(-31));
  assert.equal(spendWindowStart({ plan: "base", status: "active", trial_ends_at: day(-90), period_start: day(2) }, NOW), day(-31));
  assert.equal(spendWindowStart({ plan: "base", status: "active", trial_ends_at: day(-90), period_start: null }, NOW), day(-31));
});

test("a longer trial keeps the spend it already had, whatever staff add", () => {
  for (const ends of [10, 17, 30, 90]) {
    const ws = { plan: "trial", status: "trialing", trial_ends_at: day(ends), created_at: day(-4) };
    assert.equal(spendWindowStart(ws, NOW), day(-4), `ends in ${ends} days`);
    assert.deepEqual(meterCap(ws, NOW), { since: day(-4), allowanceUsd: 5 });
  }
  // Extended after it had ended.
  assert.equal(spendWindowStart({ plan: "trial", status: "trialing", trial_ends_at: day(30), created_at: day(-40) }, NOW), day(-40));
  // With no start to read, it still never starts counting in the future.
  assert.equal(spendWindowStart({ plan: "trial", status: "trialing", trial_ends_at: day(90) }, NOW), day(-TRIAL_DAYS));
});

test("a plan picked during the trial uses the trial's credits until its first charge", () => {
  for (const plan of PAID_PLANS) {
    const ws = { plan, status: "trialing", trial_ends_at: day(10), created_at: day(-4), period_start: day(-1) };
    assert.deepEqual(meterCap(ws, NOW), { since: day(-4), allowanceUsd: PLANS.trial.aiAllowance }, plan);
    assert.equal(creditsResetAt(ws, NOW), day(10), "the plan's own credits start with the first charge");
    assert.equal(aiBlock(ws, 4.99, NOW), null);
    assert.deepEqual(aiBlock(ws, 5, NOW), { reason: "allowance", text: CAP_MESSAGES.trialPicked });
    assert.equal(aiBlock(ws, 5, NOW, 5), null, "top-ups work right away");
    assert.deepEqual(meterCap({ ...ws, status: "active", period_start: day(0) }, NOW), { since: day(0), allowanceUsd: PLANS[plan].aiAllowance });
  }
});

test("every place that reads a workspace for the meter reads when it was made", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
  const reads = files.flatMap((f) => [...readFileSync(`src/${f}`, "utf8").matchAll(/\.select\("([^"]*\bperiod_start\b[^"]*)"\)/g)].map((m) => ({ f, cols: m[1].split(", ") })));
  assert.ok(reads.length >= 5);
  assert.deepEqual(reads.filter((r) => !r.cols.includes("created_at")), []);
});

test("aiBlock: expired plans stop, the allowance stops at its limit, under it runs", () => {
  const trial = { plan: "trial", status: "trialing", trial_ends_at: day(3) };
  assert.equal(aiBlock(trial, 0, NOW), null);
  assert.equal(aiBlock(trial, PLANS.trial.aiAllowance - 0.01, NOW), null);
  assert.deepEqual(aiBlock(trial, PLANS.trial.aiAllowance, NOW), { reason: "allowance", text: CAP_MESSAGES.trialAllowance });
  assert.deepEqual(aiBlock({ ...trial, trial_ends_at: day(-1) }, 0, NOW), { reason: "expired", text: CAP_MESSAGES.trialOver });
  const base = { plan: "base", status: "active", trial_ends_at: day(-30) };
  assert.equal(aiBlock(base, 19.99, NOW), null);
  assert.deepEqual(aiBlock(base, 20, NOW), { reason: "allowance", text: CAP_MESSAGES.allowance });
  assert.equal(aiBlock({ plan: "pro", status: "past_due", trial_ends_at: day(-30) }, 49, NOW), null, "past due keeps the plan while Stripe retries");
  assert.deepEqual(aiBlock({ plan: "pro", status: "canceled", trial_ends_at: day(-30) }, 0, NOW), { reason: "expired", text: CAP_MESSAGES.stopped });
  assert.deepEqual(aiBlock({ plan: "pro", status: "unpaid", trial_ends_at: day(-30) }, 0, NOW), { reason: "expired", text: CAP_MESSAGES.stopped });
});

test("aiBlock: top-up credits keep the team working after the month's credits run out", () => {
  const base = { plan: "base", status: "active", trial_ends_at: day(-30) };
  assert.equal(aiBlock(base, 20, NOW, 5), null);
  assert.equal(aiBlock(base, 24.99, NOW, 5), null);
  assert.deepEqual(aiBlock(base, 25, NOW, 5), { reason: "allowance", text: CAP_MESSAGES.allowance });
  // A bad balance counts as none.
  assert.deepEqual(aiBlock(base, 20, NOW, Number.NaN), { reason: "allowance", text: CAP_MESSAGES.allowance });
  assert.deepEqual(aiBlock(base, 20, NOW, -3), { reason: "allowance", text: CAP_MESSAGES.allowance });
  // Top-ups never bring back a plan that ended.
  assert.deepEqual(aiBlock({ plan: "pro", status: "canceled", trial_ends_at: day(-30) }, 0, NOW, 50), { reason: "expired", text: CAP_MESSAGES.stopped });
  assert.match(CAP_MESSAGES.allowance, /Buy more credits/);
  assert.match(CAP_MESSAGES.trialAllowance, /credits/);
});

test("meterCap: the window and the month's allowance in dollars, for ai_record_usage", () => {
  const pro = { plan: "pro", status: "active", trial_ends_at: day(-40), period_start: day(-12) };
  assert.deepEqual(meterCap(pro, NOW), { since: day(-12), allowanceUsd: 50 });
  assert.deepEqual(meterCap({ plan: "trial", status: "trialing", trial_ends_at: day(10), created_at: day(-4) }, NOW), { since: day(-4), allowanceUsd: 5 });
  assert.deepEqual(meterCap({ plan: "pro", status: "canceled", trial_ends_at: day(-40) }, NOW).allowanceUsd, 0);
});

test("creditsResetAt: a month after the paid period started, the trial's end, none otherwise", () => {
  assert.equal(creditsResetAt({ plan: "pro", status: "active", trial_ends_at: day(-40), period_start: "2026-11-05T10:00:00.000Z" }, NOW), "2026-12-05T10:00:00.000Z");
  assert.equal(creditsResetAt({ plan: "trial", status: "trialing", trial_ends_at: day(10) }, NOW), day(10));
  // A period that started on the 31st ends on the next month's last day.
  assert.equal(creditsResetAt({ plan: "pro", status: "active", period_start: "2027-01-31T10:00:00.000Z" }, Date.parse("2027-02-01T00:00:00Z")), "2027-02-28T10:00:00.000Z");
  assert.equal(creditsResetAt({ plan: "pro", status: "active", period_start: "2026-12-31T10:00:00.000Z" }, Date.parse("2027-01-01T00:00:00Z")), "2027-01-31T10:00:00.000Z");
  assert.equal(creditsResetAt({ plan: "internal", status: "active", trial_ends_at: null }, NOW), null);
  assert.equal(creditsResetAt({ plan: "pro", status: "canceled", trial_ends_at: day(-40) }, NOW), null);
});

test("cap messages are plain: short sentences, no dashes", () => {
  for (const m of Object.values(CAP_MESSAGES)) {
    assert.doesNotMatch(m, /[—–]/);
    for (const s of m.split(/(?<=\.)\s/)) assert.ok(s.split(" ").length <= 16, `long sentence: ${s}`);
  }
});
