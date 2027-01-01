// Every plan's price and AI allowance, in one place. Billing, the AI meter and the pricing page all read from here,
// so changing a plan is a change to this file only (and a run of scripts/stripe-setup.mjs for a new price).
// Shared by the server and the browser. Copied from Arrowsterr's plans.ts and Omniscient's planOf.

// One plan is sold, with every feature. The owner picks how many credits a month it comes with: base, pro or max.
export type PlanId = "trial" | "base" | "pro" | "max" | "internal";
/** What a workspace has right now: a plan, or "expired" when the trial ended or the plan was canceled. */
export type EffectivePlan = PlanId | "expired";
export type Interval = "month";

export type Plan = {
  id: PlanId;
  name: string;
  price: number; // US dollars a month. 0 for the trial.
  aiAllowance: number; // US dollars of Claude a month, the most one workspace can spend on AI
  // AI questions Telos tracks in Arrowsterr. Each one is asked of every AI tool daily, about $0.27 a month (Arrowsterr's cost_ledger).
  aiQuestions: number;
  /** Most new-lead searches Telos may run a day on MoltSets (042_lead_search.sql). Each one returns up to 25 people. */
  leadSearches: number;
  /** Most meetings the team writes AI notes for in a month (048_meeting_notes.sql). Each one is one Claude call. */
  meetingNotes: number;
  /** Most text segments the workspace's members may get a day, answers and alerts together (049_sms.sql sms_take). */
  textSegments: number;
};

export const TRIAL_DAYS = 14;

export const PLANS: Record<PlanId, Plan> = {
  // 14 days free, no card. Starts when the person signs up (trial_from_signup in schema.sql).
  trial: { id: "trial", name: "Free trial", price: 0, aiAllowance: 5, aiQuestions: 15, leadSearches: 3, meetingNotes: 5, textSegments: 30 },
  base: { id: "base", name: "4,000 credits a month", price: 59, aiAllowance: 20, aiQuestions: 15, leadSearches: 15, meetingNotes: 50, textSegments: 200 },
  pro: { id: "pro", name: "10,000 credits a month", price: 149, aiAllowance: 50, aiQuestions: 40, leadSearches: 25, meetingNotes: 100, textSegments: 400 },
  max: { id: "max", name: "20,000 credits a month", price: 295, aiAllowance: 100, aiQuestions: 80, leadSearches: 50, meetingNotes: 200, textSegments: 800 },
  // Our own workspaces. Never sold and never set by Stripe: staff set it in the database (015_internal_plan.sql).
  // The allowance is high enough to never stop the team.
  internal: { id: "internal", name: "Internal", price: 0, aiAllowance: 1_000_000, aiQuestions: 500, leadSearches: 100, meetingNotes: 500, textSegments: 2000 },
};

/** Plans sold by card. */
export type PaidPlan = Exclude<PlanId, "trial" | "internal">;
export const PAID_PLANS: PaidPlan[] = ["base", "pro", "max"];
export const isPaidPlan = (p: unknown): p is PaidPlan => typeof p === "string" && (PAID_PLANS as string[]).includes(p);

/** The Stripe lookup key for a plan's price, like morningtelos_pro_month. Made by scripts/stripe-setup.mjs, never hard-coded ids. */
export const lookupKey = (plan: PaidPlan, interval: Interval = "month") => `morningtelos_${plan}_${interval}`;
/** What Stripe charges for each billing period, in cents. */
export const priceCents = (plan: PaidPlan) => Math.round(PLANS[plan].price * CENTS_PER_DOLLAR);
const CENTS_PER_DOLLAR = 100;
/** Which plan and interval a lookup key stands for. Keys from other products never match. */
export function planOfLookup(key: string | null | undefined): { plan: PaidPlan; interval: Interval } | null {
  // Our plan keys only: matches "morningtelos_pro_month", rejects "omniscient_pro_month" and "morningtelos_trial_month".
  // Try it: https://regex101.com/?regex=%5Emorningtelos_(base%7Cpro%7Cmax)_(month)%24&testString=morningtelos_pro_month%0Aomniscient_pro_month%0Amorningtelos_trial_month
  const m = key?.match(/^morningtelos_(base|pro|max)_(month)$/);
  return m ? { plan: m[1] as PaidPlan, interval: m[2] as Interval } : null;
}

// ─────────────── credits ───────────────
// People see the AI allowance as credits. Inside, the meter keeps US dollars of AI cost (meter.ts, ai_usage).
// One credit is half a cent of AI cost, so a top-up sold at $20 per 1,000 credits ($5 of AI) keeps a 4x margin. A top-up
// costs more per credit than any size sold (tests/plans.test.ts checks), so a bigger monthly size is always the better deal.
// A plan's monthly credits reset each period and don't roll over. Top-up credits never expire and are used only once
// the monthly credits run out (ai_record_usage in supabase/053_ai_credits.sql).

/** Credits in one US dollar of AI cost. */
export const CREDITS_PER_USD = 200;
/** Rounding slack, so 12 dollars is 2,400 credits and never 2,399. */
const CREDIT_SLACK = 1e-6;
/** Whole credits in an amount of AI cost, rounded down so a balance is never shown bigger than it is. */
export const creditsOf = (usd: number) => (Number.isFinite(usd) && usd > 0 ? Math.floor(usd * CREDITS_PER_USD + CREDIT_SLACK) : 0);
/** US dollars of AI cost that a number of credits pays for. */
export const usdOfCredits = (credits: number) => credits / CREDITS_PER_USD;
/** A plan's credits for a month (for the trial, for the whole trial). */
export const monthlyCredits = (plan: PlanId) => creditsOf(PLANS[plan].aiAllowance);
/** "2,400": credits as people read them. */
export const formatCredits = (credits: number) => Math.max(0, Math.floor(credits)).toLocaleString("en-US");

/** Top-up packs, one-time payments. Credits from a pack never expire. */
export type CreditPack = "1000" | "5000";
const SMALL_PACK_CREDITS = 1000;
const SMALL_PACK_PRICE = 20;
const BIG_PACK_CREDITS = 5000;
// A 10% discount for the bigger pack.
const BIG_PACK_PRICE = 90;
const SMALL_PACK = { credits: SMALL_PACK_CREDITS, price: SMALL_PACK_PRICE };
const BIG_PACK = { credits: BIG_PACK_CREDITS, price: BIG_PACK_PRICE };
export const CREDIT_PACKS: Record<CreditPack, { credits: number; price: number }> = { "1000": SMALL_PACK, "5000": BIG_PACK };
export const PACK_IDS = Object.keys(CREDIT_PACKS) as CreditPack[];
export const isCreditPack = (p: unknown): p is CreditPack => typeof p === "string" && Object.hasOwn(CREDIT_PACKS, p);
/** The Stripe lookup key for a pack's price, like morningtelos_credits_1000. Made by scripts/stripe-setup.mjs. */
export const creditLookupKey = (pack: CreditPack) => `morningtelos_credits_${pack}`;
/** What Stripe charges for a pack, in cents. */
export const packCents = (pack: CreditPack) => Math.round(CREDIT_PACKS[pack].price * CENTS_PER_DOLLAR);
/** US dollars of AI cost a pack adds to the top-up balance. */
export const packUsd = (pack: CreditPack) => usdOfCredits(CREDIT_PACKS[pack].credits);
/**
 * The credits part of POST /api/billing/usage. Monthly numbers are null on the internal plan, which has no limit.
 * trial: they're the free trial's credits (PlanState.trialCredits).
 */
export type CreditsView = { monthly: number | null; monthlyLeft: number | null; topup: number; resetsAt: string | null; canBuy: boolean; trial?: boolean };

/** "Jan 5", in UTC, so the server and the browser agree. */
const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** The line under the Billing page's meter: credits left, and when they reset. */
export function creditsLine(plan: string, c: CreditsView): string {
  if (c.monthly === null || c.monthlyLeft === null) return "No limits for the Morning Telos team.";
  const left = `${formatCredits(c.monthlyLeft)} of ${formatCredits(c.monthly)}`;
  if (plan === "trial") return `${left} trial credits left.${c.resetsAt ? ` They last until your trial ends on ${shortDate(c.resetsAt)}.` : ""}`;
  if (c.trial) return `${left} trial credits left. Your plan's credits start with your first payment${c.resetsAt ? ` on ${shortDate(c.resetsAt)}` : ""}.`;
  return `${left} monthly credits left.${c.resetsAt ? ` Resets ${shortDate(c.resetsAt)}.` : ""}`;
}

/** Plans that may buy top-ups: paid plans. The trial picks a plan instead. */
export const canBuyCredits = (plan: EffectivePlan) => isPaidPlan(plan);

/** Stripe statuses that mean the plan is paid for. Past due keeps the plan while Stripe retries the card. */
export const PAID_STATUSES = ["trialing", "active", "past_due"];

export type PlanFields = { plan?: string | null; status?: string | null; trial_ends_at?: string | null };
export type PlanState = {
  /** The plan in force. */
  plan: EffectivePlan;
  /** True during the free trial. */
  trial: boolean;
  /** Days left in the trial, 0 otherwise. */
  daysLeft: number;
  /** True when a subscription pays for the plan. */
  paid: boolean;
  /** Stripe's word for the subscription (active, past_due, canceled...), or trialing before any. */
  status: string | null;
  /** US dollars of AI the workspace may use this month. */
  aiAllowance: number;
  /** True while the AI credits are the free trial's: during the trial, and on a plan picked then until its first charge. */
  trialCredits: boolean;
};

/**
 * The plan a workspace is on right now. Same rule as effective_plan() in supabase/002_billing.sql
 * (tests/rls.test.ts checks they agree):
 *   the internal plan is always internal (our own workspaces, no subscription);
 *   a paid plan with a trialing, active or past_due subscription is that plan;
 *     its own AI credits start with the first charge, so while it's trialing it has the trial's;
 *   otherwise the trial, while it lasts;
 *   otherwise expired (the trial ended, or the plan was canceled).
 */
export function effectivePlan(ws: PlanFields, now = Date.now()): PlanState {
  const status = ws.status ?? null;
  if (ws.plan === "internal") return { plan: "internal", trial: false, daysLeft: 0, paid: true, status, aiAllowance: PLANS.internal.aiAllowance, trialCredits: false };
  if (isPaidPlan(ws.plan) && status && PAID_STATUSES.includes(status)) {
    const trialCredits = status === "trialing";
    return { plan: ws.plan, trial: false, daysLeft: 0, paid: true, status, aiAllowance: PLANS[trialCredits ? "trial" : ws.plan].aiAllowance, trialCredits };
  }
  const ends = ws.trial_ends_at ? Date.parse(ws.trial_ends_at) : NaN;
  if (Number.isFinite(ends) && ends > now) {
    return { plan: "trial", trial: true, daysLeft: Math.ceil((ends - now) / 864e5), paid: false, status, aiAllowance: PLANS.trial.aiAllowance, trialCredits: true };
  }
  return { plan: "expired", trial: false, daysLeft: 0, paid: false, status, aiAllowance: 0, trialCredits: false };
}

/** How often, and how many times, Billing looks for a plan that was just paid for: about a minute. */
const PLAN_CHECKS = 30;
const PLAN_CHECK_MS = 2_000;

/**
 * Waits for a plan that was just paid for: Stripe tells us about it a moment after it sends the owner back. Reads the
 * plan until it's a paid one. False when it's still not there after every try. A read that fails counts as one try.
 */
export async function planArrived(read: () => Promise<string>, o: { tries?: number; sleep?: (ms: number) => Promise<void> } = {}): Promise<boolean> {
  const sleep = o.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let i = o.tries ?? PLAN_CHECKS; i > 0; i--) {
    if (isPaidPlan(await read().catch(() => null))) return true;
    if (i > 1) await sleep(PLAN_CHECK_MS);
  }
  return false;
}

/** Whether the workspace ever picked a plan. One whose first payment never went through doesn't count. */
export const hadPlan = (ws: PlanFields): boolean => isPaidPlan(ws.plan) && !ws.status?.startsWith("incomplete");

/** Stripe Checkout needs a trial to end at least 48 hours out. The extra hour covers the time to open it. */
const MIN_FREE_MS = 49 * 3_600_000;

/**
 * When a plan picked now is first charged: when the trial ends, or in 49 hours when less than that is left. Null means
 * right away: the trial is over, or the workspace had a plan before.
 */
export function firstChargeAt(ws: PlanFields, now = Date.now()): Date | null {
  const ends = ws.trial_ends_at ? Date.parse(ws.trial_ends_at) : NaN;
  return !hadPlan(ws) && ends > now ? new Date(Math.max(ends, now + MIN_FREE_MS)) : null;
}

/** Most new-lead searches a day on this plan. None once the plan has ended. */
export const leadSearchLimit = (plan: EffectivePlan) => (plan === "expired" ? 0 : PLANS[plan].leadSearches);
/** Most meetings with AI notes a month on this plan. None once the plan has ended. */
export const meetingNoteLimit = (plan: EffectivePlan) => (plan === "expired" ? 0 : PLANS[plan].meetingNotes);
/** Most text segments a day on this plan. None once the plan has ended. */
export const textSegmentLimit = (plan: EffectivePlan) => (plan === "expired" ? 0 : PLANS[plan].textSegments);

/** How many AI questions Telos may track for a workspace on this plan. None once the plan has ended. */
export const questionLimit = (plan: EffectivePlan) => (plan === "expired" ? 0 : PLANS[plan].aiQuestions);
