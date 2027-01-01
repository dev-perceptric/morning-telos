// Which trial and lifecycle emails a workspace is due right now. Pure: the hourly lifecycle_emails job
// (src/lib/lifecycleSend.ts) reads the workspaces and asks this file, then sends each email once (email_log in
// supabase/018_email_log.sql). Copied from Arrowsterr's nudges.ts (trial ending, tasks at 80%), with the times
// in the workspace's own time zone so emails land in the morning.
//
// The emails, in order:
//   trial_day7      day 7 of the free trial: what Telos did so far, and how to get more out of it.
//   trial_day12     2 days before the trial ends: pick a plan.
//   trial_last_day  the trial's last day.
//   trial_ended     the morning after a trial ended with no plan: Telos is paused.
//   ai_80           80% of this period's AI allowance is used.
//   weekly_digest   Monday morning: what Telos did last week. People can turn this one off.
//
// The tips (src/lib/teamEmails.ts), to teach what Telos can do:
//   welcome           right after a workspace is made: meet Telos.
//   tip_<topic>       on most mornings of the trial, the next tip the workspace hasn't had and hasn't already done.
//   nudge_first_chat  a day after signup with no chat yet.
//   nudge_approvals   a morning when work has waited more than a day for the owner's approval.
//   weekly_tip        Thursday morning on a paid plan: one thing the workspace hasn't tried yet.
//   winback_<n>       n days after a trial ended with no plan (4, 7, 14 and 30). The 30th is the last.
//   payment_failed    Stripe couldn't take a payment (past_due) and is trying again.
//
// Tips, nudges and win-backs can be turned off like the digest. At most one of those goes out in any 20 hours, so
// the owner never gets a pile of email in one day.

import { spendWindowStart, type MeterWorkspace } from "./meter.ts";
import { effectivePlan, hadPlan, isPaidPlan, TRIAL_DAYS } from "./plans.ts";
import { TOPICS, TRIAL_TOPICS, WINBACK_DAYS, type Usage } from "./teamEmails.ts";

export const LIFECYCLE_KINDS = [
  "trial_day7",
  "trial_day12",
  "trial_last_day",
  "trial_ended",
  "ai_80",
  "weekly_digest",
  "welcome",
  "nudge_first_chat",
  "nudge_approvals",
  "weekly_tip",
  "winback_4",
  "winback_7",
  "winback_14",
  "winback_30",
  "payment_failed",
] as const;
export type LifecycleKind = (typeof LIFECYCLE_KINDS)[number] | `tip_${string}`;

/** Emails a person can turn off in Settings or with the unsubscribe link. Trial and billing emails always go. */
export const OPTIONAL_KINDS: ReadonlySet<string> = new Set<string>(["weekly_digest", "nudge_first_chat", "nudge_approvals", "weekly_tip", "winback_4", "winback_7", "winback_14", "winback_30"]);
export const isOptional = (kind: string) => OPTIONAL_KINDS.has(kind) || kind.startsWith("tip_");

/**
 * Days of the trial that get a tip, counted from 0, the day it started. 0 has the welcome, 6 is "day 7" with its own
 * email (trialTimes), 12 is 2 days before the end and 14 is the last day.
 */
export const TIP_DAYS = [1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 13];
/** At most one optional email in this long. */
export const OPTIONAL_GAP_MS = 20 * 3_600_000;

/** Morning emails go out from this hour, in the workspace's time zone. */
export const SEND_HOUR = 9;
/** Share of the AI allowance that sends the ai_80 email. */
export const AI_WARN_AT = 0.8;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** The trial_ended email still goes this long after its morning, if the worker missed it. */
const ENDED_GRACE_MS = 3 * DAY_MS;
/** A workspace younger than this gets no weekly digest yet. */
const DIGEST_MIN_AGE_MS = 3 * DAY_MS;
/** Same fallback as due_routines() in 014_routines_skills_memory.sql. */
export const DEFAULT_TZ = "America/Chicago";

export type LifecycleWorkspace = MeterWorkspace & { id: string; timezone?: string | null; created_at?: string | null };
export type DueEmail = { kind: LifecycleKind; periodKey: string; topic?: string };

// ─────────────── time zones ───────────────

const formats = new Map<string, Intl.DateTimeFormat>();
function format(tz: string) {
  let f = formats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formats.set(tz, f);
  }
  return f;
}

/** The time zone if the browser's list knows it, else the default. One bad row never stops the rest. */
export function zoneOf(tz: string | null | undefined): string {
  if (!tz) return DEFAULT_TZ;
  try {
    format(tz);
    return tz;
  } catch {
    return DEFAULT_TZ;
  }
}

function parts(at: number, tz: string) {
  const p = Object.fromEntries(format(tz).formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour) % 24, min: Number(p.minute), s: Number(p.second) };
}

/** The date (YYYY-MM-DD) it is at `at` in this time zone. */
export function localDate(at: number, tz: string): string {
  const p = parts(at, tz);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

/** A date plus some days. */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** 0 for Sunday to 6 for Saturday. */
export const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

const offsetAt = (at: number, tz: string) => {
  const p = parts(at, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(at / 1000) * 1000;
};

/** The moment it is `hour`:00 on `date` in this time zone. */
export function zonedTime(date: string, hour: number, tz: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, hour);
  const first = guess - offsetAt(guess, tz);
  const second = guess - offsetAt(first, tz);
  return second;
}

// ─────────────── the trial's emails ───────────────

export type TrialTimes = { day7: number; day12: number; lastDay: number; ended: number };

/**
 * When each trial email goes out, at SEND_HOUR local time: day 7 of the trial, 2 days before the last day, the
 * last day, and the morning after. A trial that ends before SEND_HOUR + 1 gets its last-day email the morning before,
 * so it never comes after the trial is over.
 */
export function trialTimes(trialEndsAt: number, tz: string): TrialTimes {
  const end = localDate(trialEndsAt, tz);
  const start = localDate(trialEndsAt - TRIAL_DAYS * DAY_MS, tz);
  const at = (date: string) => zonedTime(date, SEND_HOUR, tz);
  let lastDay = at(end);
  if (lastDay > trialEndsAt - HOUR_MS) lastDay = at(addDays(end, -1));
  return { day7: at(addDays(start, 6)), day12: at(addDays(end, -2)), lastDay, ended: at(addDays(end, 1)) };
}

/** True when the plan in force needs an AI spend number for the ai_80 email. */
export function needsSpend(ws: LifecycleWorkspace, now: number): boolean {
  const p = effectivePlan(ws, now).plan;
  return p === "trial" || isPaidPlan(p);
}

/**
 * Which allowance period the AI spend counts for. The trial's whole allowance is one period, up to the first charge. A paid plan's is the
 * billing period from period_start, or the calendar month when period_start is missing or stale (a missed webhook),
 * so the email never goes out again every day.
 */
export function allowancePeriod(ws: LifecycleWorkspace, now: number): string {
  const plan = effectivePlan(ws, now);
  const since = spendWindowStart(ws, now);
  if (plan.trialCredits) return `trial:${since.slice(0, 10)}`;
  const start = ws.period_start ? Date.parse(ws.period_start) : NaN;
  if (Number.isFinite(start) && new Date(start).toISOString() === since) return `${plan.plan}:${since.slice(0, 10)}`;
  return `${plan.plan}:${new Date(now).toISOString().slice(0, 7)}`;
}

/** The week a Monday digest covers: last Monday at midnight to this Monday at midnight, local time. */
export function digestWeek(now: number, tz: string): { from: string; to: string } {
  const today = localDate(now, tz);
  const monday = addDays(today, -((weekday(today) + 6) % 7));
  return { from: new Date(zonedTime(addDays(monday, -7), 0, tz)).toISOString(), to: new Date(zonedTime(monday, 0, tz)).toISOString() };
}

/** The hour of the day it is at `at` in this time zone, 0 to 23. */
export const localHour = (at: number, tz: string) => parts(at, tz).h;

/** Whole days from one date (YYYY-MM-DD) to another. */
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** A workspace this young gets the welcome email. */
const WELCOME_WINDOW_MS = 2 * DAY_MS;

/**
 * True when the team emails need to know what this workspace has done (Usage), so the job reads it only then: during
 * the trial, in the first days, and in the morning hour when the daily nudges and weekly tips go.
 */
export function needsUsage(ws: LifecycleWorkspace, now: number): boolean {
  const plan = effectivePlan(ws, now).plan;
  if (plan === "expired") return false;
  if (plan === "trial") return true;
  const created = ws.created_at ? Date.parse(ws.created_at) : NaN;
  if (Number.isFinite(created) && now - created < 3 * DAY_MS) return true;
  return localHour(now, zoneOf(ws.timezone)) === SEND_HOUR;
}

/** The next trial tip for this workspace: the first it hasn't had and hasn't already done, or null. */
export function nextTrialTip(u: Usage): string | null {
  const had = new Set(u.sent.map((s) => s.kind));
  for (const id of TRIAL_TOPICS) {
    const t = TOPICS.find((x) => x.id === id)!;
    if (!had.has(`tip_${id}`) && !t.done?.(u)) return id;
  }
  return null;
}

/** This week's tip for a paying workspace: one of the topics it hasn't done, a different one each week. */
export function weeklyTopic(u: Usage, today: string): string | null {
  const open = TOPICS.filter((t) => !t.done?.(u));
  if (!open.length) return null;
  const week = Math.floor(Date.parse(`${today}T00:00:00Z`) / (7 * DAY_MS));
  return open[week % open.length].id;
}

/**
 * The emails this workspace is due right now, each with the key that makes it once only. Run it every hour: each
 * email has a window, and a run outside it (too early, or the next email's turn already) returns nothing for it.
 * `spentUsd` is this period's AI spend, or null when it wasn't read (see needsSpend). `usage` is what the workspace
 * has done, or null when it wasn't read (see needsUsage): then no tip or nudge is due.
 */
export function dueEmails(ws: LifecycleWorkspace, o: { now: number; spentUsd: number | null; usage?: Usage | null }): DueEmail[] {
  const { now } = o;
  const tz = zoneOf(ws.timezone);
  const plan = effectivePlan(ws, now);
  const out: DueEmail[] = [];
  const created = ws.created_at ? Date.parse(ws.created_at) : NaN;

  const ends = ws.trial_ends_at ? Date.parse(ws.trial_ends_at) : NaN;
  if (Number.isFinite(ends)) {
    const t = trialTimes(ends, tz);
    const key = new Date(ends).toISOString().slice(0, 10);
    if (plan.plan === "trial") {
      // A workspace made after day 7 (a second workspace starts with what's left of the person's trial) skips it.
      if (t.day7 <= now && now < t.day12 && !(created > t.day7)) out.push({ kind: "trial_day7", periodKey: key });
      // Someone who picked a plan and then canceled it knows: they aren't asked to pick one again.
      const asked = hadPlan(ws);
      if (!asked && t.day12 <= now && now < t.lastDay) out.push({ kind: "trial_day12", periodKey: key });
      if (!asked && t.lastDay <= now && now < ends) out.push({ kind: "trial_last_day", periodKey: key });
    }
    // Only a trial that ended with no plan. A first payment still going through ('incomplete') is left to Stripe.
    if (plan.plan === "expired" && ws.plan === "trial" && ws.status !== "incomplete" && t.ended <= now && now < t.ended + ENDED_GRACE_MS) {
      out.push({ kind: "trial_ended", periodKey: key });
    }
  }

  if (o.spentUsd !== null && needsSpend(ws, now) && plan.aiAllowance > 0 && o.spentUsd >= plan.aiAllowance * AI_WARN_AT) {
    out.push({ kind: "ai_80", periodKey: allowancePeriod(ws, now) });
  }

  if (plan.plan !== "expired") {
    const today = localDate(now, tz);
    const young = Number.isFinite(created) && now - created < DIGEST_MIN_AGE_MS;
    if (weekday(today) === 1 && zonedTime(today, SEND_HOUR, tz) <= now && !young) out.push({ kind: "weekly_digest", periodKey: today });
  }

  // ─── the team emails ───
  if (plan.plan !== "expired" && Number.isFinite(created) && created <= now && now - created < WELCOME_WINDOW_MS) out.push({ kind: "welcome", periodKey: "once" });

  if (plan.paid && ws.status === "past_due") out.push({ kind: "payment_failed", periodKey: allowancePeriod(ws, now) });

  // Win-backs: like trial_ended, only a trial that ended with no plan.
  if (Number.isFinite(ends) && plan.plan === "expired" && ws.plan === "trial" && ws.status !== "incomplete") {
    const end = localDate(ends, tz);
    for (const d of WINBACK_DAYS) {
      const at = zonedTime(addDays(end, d), SEND_HOUR, tz);
      if (at <= now && now < at + ENDED_GRACE_MS) out.push({ kind: `winback_${d}`, periodKey: end });
    }
  }

  const u = o.usage;
  if (u && plan.plan !== "expired") {
    const today = localDate(now, tz);
    const morning = zonedTime(today, SEND_HOUR, tz);
    if (Number.isFinite(created) && created + DAY_MS <= now && now < created + 3 * DAY_MS && u.chats === 0) out.push({ kind: "nudge_first_chat", periodKey: "once" });
    if (u.waiting && now - Date.parse(u.waiting.at) >= DAY_MS && localHour(now, tz) === SEND_HOUR) out.push({ kind: "nudge_approvals", periodKey: `approval_${u.waiting.id}` });
    if (plan.plan === "trial" && Number.isFinite(ends) && morning <= now && created < morning) {
      const day = daysBetween(localDate(ends - TRIAL_DAYS * DAY_MS, tz), today);
      const topic = TIP_DAYS.includes(day) ? nextTrialTip(u) : null;
      if (topic) out.push({ kind: `tip_${topic}`, periodKey: new Date(ends).toISOString().slice(0, 10), topic });
    }
    if (plan.paid && weekday(today) === 4 && morning <= now) {
      const topic = weeklyTopic(u, today);
      if (topic) out.push({ kind: "weekly_tip", periodKey: today, topic });
    }
  }

  // At most one optional email in OPTIONAL_GAP_MS, the first in this list that wasn't sent yet. Trial and billing emails
  // always go.
  const had = (e: DueEmail) => (u?.sent ?? []).some((s) => s.kind === e.kind && s.key === e.periodKey);
  const recent = (u?.sent ?? []).some((s) => isOptional(s.kind) && now - Date.parse(s.at) < OPTIONAL_GAP_MS);
  let room = recent ? 0 : 1;
  return out.filter((e) => !isOptional(e.kind) || (!had(e) && room-- > 0));
}
