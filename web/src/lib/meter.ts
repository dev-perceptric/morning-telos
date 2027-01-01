// The AI meter: what each Claude call cost, and whether a workspace may start another turn.
// Pure, so the server and the tests share it. Every call's tokens and dollars are saved to ai_usage
// (supabase/011_ai_team.sql); staff read cost_by_workspace. Copied from Arrowsterr's meter.ts (CLAUDE price table,
// claudeCost) and the old app's costOf and canRun (app/lib/agents.js).

import { effectivePlan, TRIAL_DAYS, type PlanFields } from "./plans.ts";

/** US dollars per million tokens. */
export type Price = {
  input: number;
  output: number;
  /** Cache reads. */
  cacheRead: number;
  /** Cache writes with the 5-minute TTL (1.25x input). */
  cacheWrite: number;
  /** Long prompts priced higher: from `over` prompt tokens (input + cache), these rates apply instead. */
  long?: { over: number; input: number; output: number; cacheRead: number; cacheWrite: number };
};

// Prices from the claude-api skill's model table (cached 2026-11-03), its model notes and its prompt-caching notes:
// cache writes are 1.25x input for the 5-minute TTL. Cache reads are 0.05x input on Opus 5.5 ($0.20) and Sonnet 5.5
// ($0.10, half Sonnet 5's), and 0.1x input on the others.
export const PRICES: Record<string, Price> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  // $0.10 / $0.50 up to 100K prompt tokens, $0.50 / $2.50 above.
  "claude-haiku-5-5": {
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite: 0.125,
    long: { over: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 },
  },
  // Models a refused request can fall back to (fallbacks: "default"): Opus 5.5 falls back to Opus 5 or Opus 4.8,
  // Sonnet 5.5 to Sonnet 5.
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
};

/** A model we have no price for is counted at Opus 5 rates, so the allowance is never under-counted by much. */
export const UNKNOWN_PRICE: Price = PRICES["claude-opus-5"];

export type Tokens = { input: number; output: number; cacheRead: number; cacheWrite: number };

/** What one call cost, in US dollars, to the millionth. */
export function costOf(model: string, t: Tokens): number {
  const p = PRICES[model] ?? UNKNOWN_PRICE;
  const prompt = t.input + t.cacheRead + t.cacheWrite;
  const r = p.long && prompt > p.long.over ? p.long : p;
  const usd = (n(t.input) * r.input + n(t.output) * r.output + n(t.cacheRead) * r.cacheRead + n(t.cacheWrite) * r.cacheWrite) / 1e6;
  return Math.round(usd * 1e6) / 1e6;
}
const n = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);

/** The token counts from an API response's usage. Missing fields count as 0. */
export function tokensOf(u: { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } | null | undefined): Tokens {
  return { input: u?.input_tokens ?? 0, output: u?.output_tokens ?? 0, cacheRead: u?.cache_read_input_tokens ?? 0, cacheWrite: u?.cache_creation_input_tokens ?? 0 };
}

// ─────────────── caps ───────────────

/** created_at: when the workspace was made, which is when its trial started. */
export type MeterWorkspace = PlanFields & { period_start?: string | null; created_at?: string | null };

/** Stripe statuses that mean the plan was stopped, not just that the trial ran out. */
const STOPPED = ["canceled", "unpaid", "incomplete_expired", "paused"];
/** A paid period lasts a month. If the saved start is older than this (a missed webhook), count the last 31 days. */
const LONGEST_PERIOD_MS = 31 * 864e5;

/**
 * When this period's AI spend starts counting. The trial's allowance covers the whole trial, however long staff make
 * it, up to the first charge. A paid plan's covers the billing period that started at period_start (written by the
 * Stripe webhook).
 */
export function spendWindowStart(ws: MeterWorkspace, now = Date.now()): string {
  if (effectivePlan(ws, now).trialCredits) {
    const made = ws.created_at ? Date.parse(ws.created_at) : NaN;
    return new Date(Number.isFinite(made) ? made : now - TRIAL_DAYS * 864e5).toISOString();
  }
  const start = ws.period_start ? Date.parse(ws.period_start) : NaN;
  const floor = now - LONGEST_PERIOD_MS;
  return new Date(Number.isFinite(start) && start > floor && start <= now ? start : floor).toISOString();
}

/**
 * When this period's credits reset: a month after the paid period started (the month's last day when it's shorter), or
 * the trial's end (the trial's credits cover the whole trial and don't reset). Null with no plan, or on the internal plan, which has no limit.
 */
export function creditsResetAt(ws: MeterWorkspace, now = Date.now()): string | null {
  const plan = effectivePlan(ws, now);
  if (plan.trialCredits) return ws.trial_ends_at ?? null;
  if (!plan.paid || plan.plan === "internal") return null;
  const next = new Date(spendWindowStart(ws, now));
  const day = next.getUTCDate();
  next.setUTCMonth(next.getUTCMonth() + 1);
  // The 31st of a shorter month lands in the month after it, so go back to the last day.
  if (next.getUTCDate() !== day) next.setUTCDate(0);
  return next.toISOString();
}

export type Blocked = { reason: "expired" | "allowance"; text: string };

/** What the team says when it can't start a turn. Plain words, shown in the chat. */
export const CAP_MESSAGES = {
  trialOver: "Your free trial has ended. Pick a plan to keep Telos working.",
  stopped: "Your plan isn't active right now. Pick a plan to keep Telos working.",
  trialAllowance: "Telos has used all the AI credits in the free trial. Pick a plan to keep Telos working.",
  // A plan picked during the trial, before its first charge.
  trialPicked: "Telos has used all the AI credits in your free trial. Your plan's credits start with your first payment. Buy more credits to keep working now.",
  allowance: "Telos has used this month's AI credits. Buy more credits to keep working now. Or wait for your credits to reset next month.",
  startingUp: "Telos is starting up. Please try again in a few minutes.",
} as const;

/**
 * Whether the workspace may start a turn. Null means yes. Checked before every turn and between its steps:
 * the plan in force must not be expired, and this period's spend must be under the plan's monthly credits plus any
 * top-up credits left. `spentUsd` is this period's spend from the monthly credits (ai_spend); `topupUsd` is the
 * top-up balance left (ai_topup_balance). Both are US dollars.
 */
export function aiBlock(ws: MeterWorkspace, spentUsd: number, now = Date.now(), topupUsd = 0): Blocked | null {
  const plan = effectivePlan(ws, now);
  if (plan.plan === "expired") {
    const stopped = ws.plan !== "trial" && STOPPED.includes(ws.status ?? "");
    return { reason: "expired", text: stopped ? CAP_MESSAGES.stopped : CAP_MESSAGES.trialOver };
  }
  const extra = Number.isFinite(topupUsd) && topupUsd > 0 ? topupUsd : 0;
  if (spentUsd >= plan.aiAllowance + extra) return { reason: "allowance", text: plan.trial ? CAP_MESSAGES.trialAllowance : plan.trialCredits ? CAP_MESSAGES.trialPicked : CAP_MESSAGES.allowance };
  return null;
}

/** What ai_record_usage needs to split a call's cost between the monthly credits and the top-up balance. */
export type MeterCap = { since: string; allowanceUsd: number };
/** The window and monthly allowance the meter charges against right now. Expired plans have none left to use. */
export function meterCap(ws: MeterWorkspace, now = Date.now()): MeterCap {
  return { since: spendWindowStart(ws, now), allowanceUsd: effectivePlan(ws, now).aiAllowance };
}
