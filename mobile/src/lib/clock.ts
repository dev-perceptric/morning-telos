const HOUR = 3600;
const two = (n: number) => String(n).padStart(2, "0");
/** Seconds as a clock: "04:09", or "1:02:03" past an hour. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const rest = `${two(Math.floor((s % HOUR) / 60))}:${two(s % 60)}`;
  return s >= HOUR ? `${Math.floor(s / HOUR)}:${rest}` : rest;
}

/** The day a moment fell on, by this phone's own clock: "2027-01-05". */
export function dayOnPhone(at: string): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** A date as the two lines of a calendar tile. */
export function dayOf(at: string): { day: string; month: string } {
  const d = new Date(at);
  return { day: String(d.getDate()), month: d.toLocaleString("en-US", { month: "short" }) };
}
