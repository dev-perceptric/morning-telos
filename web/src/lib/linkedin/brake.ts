// The invite brake (Omniscient's src/lib/linkedin/brake.ts and docs/linkedin-plan.md, "Invite brake"): a 429 on an
// invite, or 3 different leads refused in 24 hours, pauses that account's invites. The first pause lasts 6 hours; if
// invites are still refused after it, the next waits 3 days or until Monday 9:00 in the account's time zone, whichever
// comes first, and the owner hears of it. A pause that is still running is kept as it is. Any invite that goes clears
// it (linkedin_send_end, 045). Pure.

import { nextInWindow } from "./hours.ts";

const HOUR_MS = 3_600_000;
const FIRST_PAUSE_HOURS = 6;
const LATER_PAUSE_DAYS = 3;
const DAY_HOURS = 24;
const MONDAY = 1;
const NINE_AM_HOUR = 9;
const MINUTES_PER_HOUR = 60;
const NINE_AM_MINUTES = NINE_AM_HOUR * MINUTES_PER_HOUR;
const FIRST_STEP = 1;
const LATER_STEP = 2;
const MINUTES_IN_WINDOW = 1;
/** Different leads refused (cannot_resend) within a day that pause invites. */
export const REFUSALS_TO_PAUSE = 3;

export type Pause = { until: number; step: number; started: boolean; notify: boolean };

/** The next Monday at 9:00 in a time zone, from `now`. */
export const nextMondayNine = (now: number, zone: string) => nextInWindow(now + 1, { timezone: zone, days: [MONDAY], from: NINE_AM_MINUTES, to: NINE_AM_MINUTES + MINUTES_IN_WINDOW });

/**
 * The pause after a refusal. `prior` is the account's current pause: still running, it stays as it is. The first
 * step is 6 hours and quiet (one 429 can pass); the next step is 3 days or next Monday 9:00, and the owner hears of it.
 */
export function invitePause(prior: { until: string | null; step: number }, now: number, zone: string): Pause {
  const until = prior.until ? Date.parse(prior.until) : 0;
  if (until > now) return { until, step: prior.step, started: false, notify: false };
  if (prior.step < FIRST_STEP) return { until: now + FIRST_PAUSE_HOURS * HOUR_MS, step: FIRST_STEP, started: true, notify: false };
  return { until: Math.min(now + LATER_PAUSE_DAYS * DAY_HOURS * HOUR_MS, nextMondayNine(now, zone)), step: LATER_STEP, started: true, notify: true };
}
