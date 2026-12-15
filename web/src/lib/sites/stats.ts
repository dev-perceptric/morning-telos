// The numbers on the Pages tab under a published site: page views (site_visits), form fills (leads from the site,
// booking forms included) and booking requests, over the last 30 days. Shared by the browser and the tests. Pure.

export const STATS_DAYS = 30;
const DAY_MS = 86_400_000;
const DAY_LEN = "2026-01-01".length;

export type SiteStats = { visits: number; forms: number; bookings: number };

/** The first UTC day counted, like "2026-11-15", and the same moment as a time. */
export function statsSince(now = Date.now()): { day: string; at: string } {
  const at = new Date(now - (STATS_DAYS - 1) * DAY_MS).toISOString();
  return { day: at.slice(0, DAY_LEN), at: `${at.slice(0, DAY_LEN)}T00:00:00.000Z` };
}

/** Adds up the views of each day. */
export const sumViews = (rows: readonly { views: number | string | null }[]): number => rows.reduce((n, r) => n + (Number(r.views) || 0), 0);

const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** "Last 30 days: 1,204 visits and 9 form fills, 3 of them booking requests." Booking forms count as form fills too. */
export function statsText(s: SiteStats): string {
  const booked = s.bookings ? `, ${s.bookings.toLocaleString("en-US")} of them ${s.bookings === 1 ? "a booking request" : "booking requests"}` : "";
  return `Last ${STATS_DAYS} days: ${count(s.visits, "visit", "visits")} and ${count(s.forms, "form fill", "form fills")}${booked}.`;
}
