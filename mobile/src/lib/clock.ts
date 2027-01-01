const HOUR = 3600;
const two = (n: number) => String(n).padStart(2, "0");
/** Seconds as a clock: "04:09", or "1:02:03" past an hour. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const rest = `${two(Math.floor((s % HOUR) / 60))}:${two(s % 60)}`;
  return s >= HOUR ? `${Math.floor(s / HOUR)}:${rest}` : rest;
}
