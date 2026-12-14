// The open times a live site's booking section offers: Cleo's booking rules (src/lib/booking.ts) in the workspace's
// time zone, for the next days, minus times already asked for (supabase/038_site_bookings.sql). Visitors pick one and
// the owner confirms it. Shared by the browser (the Pages tab preview) and the server. Pure.
import type { Booking } from "../booking.ts";

export type Slot = { at: string; label: string };
export type SlotDay = { label: string; slots: Slot[] };

const MINUTE_MS = 60_000;
const HOUR_MIN = 60;
const DAY_MS = 86_400_000;
/** A visitor can't ask for a time sooner than this many minutes from now. */
export const MIN_NOTICE_MIN = 120;
/** How many days ahead the booking section looks. */
export const LOOK_AHEAD_DAYS = 21;
/** At most this many days with open times are offered, so the list stays short. */
export const MAX_DAYS = 6;
/** Sunday from Date#getUTCDay, which Cleo's rules call 7. */
const SUNDAY_JS = 0;
const SUNDAY = 7;
const DEFAULT_ZONE = "America/Chicago";

const minutesOf = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * HOUR_MIN + m;
};

/** A time zone the browser and server know, or the default. */
export function zoneOf(tz: string | null | undefined): string {
  try {
    if (tz) {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return tz;
    }
  } catch {
    // An unknown zone falls through to the default.
  }
  return DEFAULT_ZONE;
}

/** How far the zone's clock is ahead of UTC at this moment, in ms. */
function offsetAt(t: number, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(new Date(t));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute")) - Math.floor(t / MINUTE_MS) * MINUTE_MS;
}

/** The moment a wall-clock time on a day in a zone happens, in ms since 1970. Right across daylight saving changes. */
export function zonedTime(dayUtc: number, minutes: number, tz: string): number {
  const guess = dayUtc + minutes * MINUTE_MS;
  const first = guess - offsetAt(guess, tz);
  return guess - offsetAt(first, tz);
}

/** Midnight UTC of the zone's calendar day at this moment, as a stand-in for that day. */
function zoneDay(t: number, tz: string): number {
  const local = t + offsetAt(t, tz);
  return local - (((local % DAY_MS) + DAY_MS) % DAY_MS);
}

const dayLabel = (t: number, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long", month: "long", day: "numeric" }).format(new Date(t));
const timeLabel = (t: number, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(t));

/** "Friday, January 8 at 9:00 AM", for emails and the thanks page. */
export const whenText = (at: string, tz: string): string => `${dayLabel(Date.parse(at), zoneOf(tz))} at ${timeLabel(Date.parse(at), zoneOf(tz))}`;

/**
 * The open times from now on: each rule day's meetings, start to end, every length plus gap minutes, skipping times
 * too soon and times already asked for. At most MAX_DAYS days that have times.
 */
export function openSlots(rules: Booking, timezone: string | null | undefined, now: Date, taken: ReadonlySet<string> = new Set()): SlotDay[] {
  const tz = zoneOf(timezone);
  const today = zoneDay(now.getTime(), tz);
  const soonest = now.getTime() + MIN_NOTICE_MIN * MINUTE_MS;
  const step = rules.length + rules.gap;
  const first = minutesOf(rules.start);
  const count = Math.max(0, Math.floor((minutesOf(rules.end) - first - rules.length) / step) + 1);
  const days = Array.from({ length: LOOK_AHEAD_DAYS }, (_, i) => today + i * DAY_MS)
    .filter((d) => rules.days.includes(new Date(d).getUTCDay() === SUNDAY_JS ? SUNDAY : new Date(d).getUTCDay()))
    .map((d) => {
      const slots = Array.from({ length: count }, (_, k) => zonedTime(d, first + k * step, tz))
        .filter((t) => t >= soonest)
        .map((t) => ({ at: new Date(t).toISOString(), label: timeLabel(t, tz) }))
        .filter((s) => !taken.has(s.at));
      return { label: dayLabel(zonedTime(d, first, tz), tz), slots };
    })
    .filter((d) => d.slots.length > 0);
  return days.slice(0, MAX_DAYS);
}

/** Whether this time is one of the open ones right now. */
export const isOpen = (days: readonly SlotDay[], at: string): boolean => days.some((d) => d.slots.some((s) => s.at === at));
