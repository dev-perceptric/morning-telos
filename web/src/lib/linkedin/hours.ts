// When Midas may send on LinkedIn: weekday work hours in the account's own time zone (Omniscient's
// src/lib/automation/engine.ts nextInWindow and pace.ts, with Morning Telos's fixed hours: Monday to Friday, 9:00 to
// 17:00). Pure, shared with the tests.

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const DAY_MINUTES = HOURS_PER_DAY * MINUTES_PER_HOUR;
const MONDAY = 1;
const FRIDAY = 5;
const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Steps a window search takes at most: a day at a time, so a week and a half is plenty. */
const MAX_STEPS = 24;
const START_HOUR = 9;
const END_HOUR = 17;

/** A window: weekdays (0 is Sunday) and the minutes past midnight it opens and closes, in a time zone. */
export type Window = { timezone: string; days: number[]; from: number; to: number };

const WEEKDAYS = Array.from({ length: FRIDAY - MONDAY + 1 }, (_, i) => MONDAY + i);

/** A time zone the server knows, or UTC. */
export function knownZone(tz: string | null | undefined): string {
  if (!tz) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

/** The account's work hours: weekdays, 9:00 to 17:00, in its time zone. */
export const workHours = (tz: string | null | undefined): Window => ({ timezone: knownZone(tz), days: WEEKDAYS, from: START_HOUR * MINUTES_PER_HOUR, to: END_HOUR * MINUTES_PER_HOUR });

/** The weekday (0 Sunday) and minutes past midnight at an instant, in a time zone. */
export function localClock(at: number, tz: string): { day: number; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(at));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { day: WEEKDAY_NAMES.indexOf(get("weekday")), minutes: Number(get("hour")) * MINUTES_PER_HOUR + Number(get("minute")) };
}

/**
 * The first moment at or after `t` inside the window. Steps a day at a time, so daylight saving moves are read from
 * the zone itself.
 */
export function nextInWindow(t: number, w: Window): number {
  const tz = knownZone(w.timezone);
  if (w.from >= w.to || !w.days.length) return t;
  const step = (at: number, left: number): number => {
    const c = localClock(at, tz);
    const today = w.days.includes(c.day);
    if (today && c.minutes >= w.from && c.minutes < w.to) return at;
    if (left <= 0) return at;
    const ahead = today && c.minutes < w.from ? w.from - c.minutes : DAY_MINUTES - c.minutes + w.from;
    // Land on the minute, so the window's first minute counts.
    return step(Math.floor(at / MINUTE_MS) * MINUTE_MS + ahead * MINUTE_MS, left - 1);
  };
  return step(t, MAX_STEPS);
}

export const inWindow = (t: number, w: Window) => nextInWindow(t, w) === t;
