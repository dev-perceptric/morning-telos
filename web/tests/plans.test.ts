import assert from "node:assert/strict";
import test from "node:test";
import { canBuyCredits, CREDIT_PACKS, creditsLine, creditLookupKey, creditsOf, CREDITS_PER_USD, formatCredits, isCreditPack, monthlyCredits, PACK_IDS, packCents, packUsd, PAID_PLANS, PLANS, TRIAL_DAYS, effectivePlan, isPaidPlan, lookupKey, planOfLookup, planArrived, priceCents, questionLimit, textSegmentLimit, usdOfCredits } from "../src/lib/plans.ts";

const now = Date.parse("2026-11-17T12:00:00Z");
const day = 864e5;
const at = (days: number) => new Date(now + days * day).toISOString();

test("prices and AI allowances match the plan", () => {
  assert.equal(TRIAL_DAYS, 14);
  assert.deepEqual(
    Object.values(PLANS).map((p) => [p.id, p.name, p.price, p.aiAllowance]),
    [
      ["trial", "Free trial", 0, 5],
      ["base", "4,000 credits a month", 59, 20],
      ["pro", "10,000 credits a month", 149, 50],
      ["max", "20,000 credits a month", 295, 100],
      ["internal", "Internal", 0, 1_000_000],
    ],
  );
  assert.deepEqual(PAID_PLANS, ["base", "pro", "max"]);
  assert.equal(priceCents("base"), 5900);
  assert.equal(priceCents("pro"), 14900);
});

test("lookup keys name the plan, and other products' keys never match", () => {
  assert.equal(lookupKey("pro"), "morningtelos_pro_month");
  assert.deepEqual(planOfLookup("morningtelos_base_month"), { plan: "base", interval: "month" });
  assert.equal(planOfLookup("morningtelos_trial_month"), null);
  assert.equal(planOfLookup("arrowsterr_v6_scale_month"), null);
  assert.equal(planOfLookup("omniscient_pro_month"), null);
  assert.equal(planOfLookup(null), null);
  assert.equal(isPaidPlan("pro"), true);
  assert.equal(isPaidPlan("trial"), false);
  assert.equal(isPaidPlan("starter"), false, "the old plan is no longer sold");
  assert.equal(planOfLookup("morningtelos_starter_month"), null);
  assert.equal(isPaidPlan("__proto__"), false);
});

test("trial: a new workspace is on the trial with its days left and $5 of AI", () => {
  const s = effectivePlan({ plan: "trial", status: "trialing", trial_ends_at: at(9.2) }, now);
  assert.deepEqual(s, { plan: "trial", trial: true, daysLeft: 10, paid: false, status: "trialing", aiAllowance: 5, trialCredits: true });
});

test("a size picked during the trial: its features right away, the trial's AI until the first charge", () => {
  const s = effectivePlan({ plan: "max", status: "trialing", trial_ends_at: at(9.2) }, now);
  assert.deepEqual([s.plan, s.paid, s.trial, s.aiAllowance, s.trialCredits], ["max", true, false, 5, true]);
  for (const status of ["active", "past_due"]) {
    const paying = effectivePlan({ plan: "max", status, trial_ends_at: at(-1) }, now);
    assert.deepEqual([paying.aiAllowance, paying.trialCredits], [100, false], status);
  }
});

test("trial ended: expired, with no AI allowance", () => {
  const s = effectivePlan({ plan: "trial", status: "trialing", trial_ends_at: at(-1) }, now);
  assert.deepEqual([s.plan, s.trial, s.paid, s.aiAllowance], ["expired", false, false, 0]);
});

test("active: the paid plan wins over the trial", () => {
  const s = effectivePlan({ plan: "base", status: "active", trial_ends_at: at(5) }, now);
  assert.deepEqual([s.plan, s.trial, s.paid, s.aiAllowance], ["base", false, true, 20]);
  assert.equal(effectivePlan({ plan: "pro", status: "active", trial_ends_at: at(-30) }, now).aiAllowance, 50);
});

test("past due: keeps the plan while Stripe retries the card", () => {
  const s = effectivePlan({ plan: "pro", status: "past_due", trial_ends_at: at(-30) }, now);
  assert.deepEqual([s.plan, s.paid], ["pro", true]);
});

test("canceled: expired after the trial, back on the trial while it lasts", () => {
  assert.equal(effectivePlan({ plan: "pro", status: "canceled", trial_ends_at: at(-30) }, now).plan, "expired");
  assert.equal(effectivePlan({ plan: "pro", status: "canceled", trial_ends_at: at(2) }, now).plan, "trial");
  assert.equal(effectivePlan({ plan: "base", status: "unpaid", trial_ends_at: at(-30) }, now).plan, "expired");
});

test("an unknown plan or missing fields never unlock a paid plan", () => {
  assert.equal(effectivePlan({ plan: "enterprise", status: "active", trial_ends_at: at(-1) }, now).plan, "expired");
  assert.equal(effectivePlan({}, now).plan, "expired");
  assert.equal(effectivePlan({ plan: "pro", status: null, trial_ends_at: null }, now).plan, "expired");
});

test("the internal plan is always in force, never expires and is never sold", async () => {
  const { effectivePlan, isPaidPlan, PLANS } = await import("../src/lib/plans.ts");
  const past = new Date(Date.now() - 864e5 * 30).toISOString();
  for (const status of ["active", "canceled", "trialing", null]) {
    const s = effectivePlan({ plan: "internal", status, trial_ends_at: past });
    assert.equal(s.plan, "internal");
    assert.equal(s.paid, true);
    assert.equal(s.aiAllowance, PLANS.internal.aiAllowance);
  }
  assert.equal(isPaidPlan("internal"), false);
});


test("questionLimit: the AI questions Theseus may track on each plan", () => {
  assert.deepEqual(["trial", "base", "pro", "internal", "expired"].map((p) => questionLimit(p as Parameters<typeof questionLimit>[0])), [15, 15, 40, 500, 0]);
});

test("textSegmentLimit: more texts a day on bigger plans, none once the plan ended", () => {
  assert.ok(textSegmentLimit("trial") > 0);
  assert.ok(textSegmentLimit("base") > textSegmentLimit("trial"));
  assert.ok(textSegmentLimit("pro") > textSegmentLimit("base"));
  assert.equal(textSegmentLimit("expired"), 0);
});

test("credits: one credit is half a cent of AI cost, so plans show 1,000 in the trial, then 4,000, 10,000 and 20,000 a month", () => {
  assert.equal(CREDITS_PER_USD, 200);
  assert.equal(monthlyCredits("trial"), 1000);
  assert.equal(monthlyCredits("base"), 4000);
  assert.equal(monthlyCredits("pro"), 10_000);
  assert.equal(usdOfCredits(1000), 5);
  // Rounded down, never shown bigger than it is, and never below 0.
  assert.equal(creditsOf(0.0049), 0);
  assert.equal(creditsOf(0.005), 1);
  assert.equal(creditsOf(11.999), 2399);
  assert.equal(creditsOf(-2), 0);
  assert.equal(creditsOf(Number.NaN), 0);
  assert.equal(formatCredits(10_000), "10,000");
  assert.equal(formatCredits(-4), "0");
});

test("top-up packs: 1,000 credits for $20 and 5,000 for $90, with their own lookup keys", () => {
  assert.deepEqual(PACK_IDS, ["1000", "5000"]);
  assert.deepEqual(CREDIT_PACKS, { "1000": { credits: 1000, price: 20 }, "5000": { credits: 5000, price: 90 } });
  assert.equal(packCents("1000"), 2000);
  assert.equal(packCents("5000"), 9000);
  assert.equal(packUsd("1000"), 5);
  assert.equal(packUsd("5000"), 25);
  assert.equal(creditLookupKey("1000"), "morningtelos_credits_1000");
  assert.equal(creditLookupKey("5000"), "morningtelos_credits_5000");
  // Pack keys never read as plans.
  assert.equal(planOfLookup(creditLookupKey("1000")), null);
  // Every pack sells for well over its AI cost.
  PACK_IDS.forEach((p) => assert.ok(CREDIT_PACKS[p].price >= packUsd(p) * 1.8, p));
  // A top-up costs more per credit than any size, so a bigger size is the better deal for a team that needs more every month.
  for (const pack of PACK_IDS) for (const p of PAID_PLANS) assert.ok(CREDIT_PACKS[pack].price / CREDIT_PACKS[pack].credits > PLANS[p].price / monthlyCredits(p), `${pack} ${p}`);
  assert.equal(isCreditPack("1000"), true);
  assert.equal(isCreditPack(1000), false);
  assert.equal(isCreditPack("toString"), false);
  assert.equal(isCreditPack("250"), false);
});

test("only paid plans can buy top-ups", () => {
  assert.equal(canBuyCredits("base"), true);
  assert.equal(canBuyCredits("pro"), true);
  assert.equal(canBuyCredits("trial"), false);
  assert.equal(canBuyCredits("expired"), false);
  assert.equal(canBuyCredits("internal"), false);
});

test("creditsLine: credits left and when they reset, in plain words", () => {
  const c = { monthly: 2400, monthlyLeft: 1234, topup: 0, resetsAt: "2026-12-05T10:00:00.000Z", canBuy: true };
  assert.equal(creditsLine("base", c), "1,234 of 2,400 monthly credits left. Resets Dec 5.");
  assert.equal(creditsLine("trial", { ...c, monthly: 1000, monthlyLeft: 0, canBuy: false }), "0 of 1,000 trial credits left. They last until your trial ends on Dec 5.");
  assert.equal(creditsLine("pro", { ...c, resetsAt: null }), "1,234 of 2,400 monthly credits left.");
  assert.equal(creditsLine("internal", { ...c, monthly: null, monthlyLeft: null }), "No limits for the Morning Telos team.");
  // A plan picked during the trial: the trial's credits, until the first payment.
  assert.equal(creditsLine("max", { ...c, monthly: 1000, monthlyLeft: 400, trial: true }), "400 of 1,000 trial credits left. Your plan's credits start with your first payment on Dec 5.");
  // No dashes in the words: rejects "left — resets" and "left – resets".
  [creditsLine("base", c), creditsLine("trial", c)].forEach((line) => assert.ok(!line.includes("\u2014") && !line.includes("\u2013"), line));
});

test("planArrived waits for the plan that was just paid for, and gives up after every try", async () => {
  const waits: number[] = [];
  const sleep = async (ms: number) => void waits.push(ms);
  const says = ["trial", new Error("offline"), "pro"];
  const read = async () => {
    const next = says.shift()!;
    if (next instanceof Error) throw next;
    return next as string;
  };
  assert.equal(await planArrived(read, { sleep }), true);
  assert.equal(waits.length, 2);
  assert.equal(await planArrived(async () => "expired", { tries: 3, sleep }), false);
  assert.equal(waits.length, 4);
});
