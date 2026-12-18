// Adapted from Omentir (https://github.com/vanshyadav1408/Omentir), MIT License, Copyright (c) the Omentir authors.
// The LinkedIn session as a cookie jar: checking what the paste form in Settings, LinkedIn hands over, the
// csrf token LinkedIn wants back, and the cookies LinkedIn rotates on its answers. Pure: no network, no secrets kept.

export type CookieJar = Record<string, string>;
export type SessionInput = { li_at: string; jsessionid: string };
export type CheckedSession = { ok: true; jar: CookieJar } | { ok: false; error: string };

export const LI_AT_MAX = 8192;
export const JSESSIONID_MAX = 1024;
export const USER_AGENT_MAX = 1024;
export const TIME_ZONE_MAX = 100;

// One cookie value with nothing that could end it or start a header: accepts "AQEDARx-abc"; refuses "a; b", "a\r\nb".
// https://regex101.com/?regex=%5E%5B%5E%3B%5Cr%5Cn%5D%2B%24&testString=AQEDAR
const COOKIE_VALUE = /^[^;\r\n]+$/;
// LinkedIn's JSESSIONID, quoted or not: accepts "ajax:123", "\"ajax:1234_ab\""; refuses "abc", "ajax:1;x".
// https://regex101.com/?regex=%5E%22%3Fajax%3A%5BA-Za-z0-9_-%5D%2B%22%3F%24&testString=ajax%3A123
const JSESSIONID = /^"?ajax:[A-Za-z0-9_-]+"?$/;
// The quotes around a stored JSESSIONID: accepts "\"ajax:1\"" (both ends); refuses "ajax:1" (no match).
// https://regex101.com/?regex=%5E%22%7C%22%24&testString=%22ajax%3A1%22
const QUOTES = /^"|"$/g;
// A browser's user agent: accepts "Mozilla/5.0 (Macintosh)"; refuses "curl/8.0".
// https://regex101.com/?regex=Mozilla%2F5%5C.0&testString=Mozilla%2F5.0%20(Macintosh)
const BROWSER = /Mozilla\/5\.0/;
// One header line: accepts "Mozilla/5.0 (Macintosh; Intel)"; refuses "a\r\nx: y".
// https://regex101.com/?regex=%5E%5B%5E%5Cr%5Cn%5D%2B%24&testString=Mozilla%2F5.0%20(Macintosh%3B%20Intel)
const ONE_LINE = /^[^\r\n]+$/;
// An IANA time zone name: accepts "Europe/London", "America/Argentina/Salta", "UTC"; refuses "Europe/../x", "a b".
// https://regex101.com/?regex=%5E%5BA-Za-z0-9_%2B-%5D%2B(%3F%3A%2F%5BA-Za-z0-9_%2B-%5D%2B)%7B0%2C2%7D%24&testString=Europe%2FLondon
const TIME_ZONE = /^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+){0,2}$/;

/** Checks the two cookies a session needs; the jar keeps JSESSIONID quoted, the way the browser sends it. */
export function checkSession(input: Partial<Record<keyof SessionInput, unknown>>): CheckedSession {
  const liAt = typeof input.li_at === "string" ? input.li_at.trim() : "";
  const js = typeof input.jsessionid === "string" ? input.jsessionid.trim() : "";
  if (!liAt || liAt.length > LI_AT_MAX || !COOKIE_VALUE.test(liAt)) return { ok: false, error: "Check the li_at value and try again." };
  if (!js || js.length > JSESSIONID_MAX || !JSESSIONID.test(js)) return { ok: false, error: "Check the JSESSIONID value and try again." };
  return { ok: true, jar: { li_at: liAt, JSESSIONID: `"${js.replace(QUOTES, "")}"` } };
}

/** The browser's user agent, or null when it isn't one: LinkedIn ties a session to the browser it came from. */
export function cleanUserAgent(v: unknown): string | null {
  const ua = typeof v === "string" ? v.trim() : "";
  return ua && ua.length <= USER_AGENT_MAX && BROWSER.test(ua) && ONE_LINE.test(ua) ? ua : null;
}

/** The rep's time zone as the browser reports it, or UTC. */
export function cleanTimeZone(v: unknown): string {
  const tz = typeof v === "string" ? v.trim() : "";
  return tz && tz.length <= TIME_ZONE_MAX && TIME_ZONE.test(tz) ? tz : "UTC";
}

/** The csrf-token header is JSESSIONID without its quotes. */
export const csrfToken = (jar: CookieJar) => (jar.JSESSIONID ?? "").replace(QUOTES, "");

export const serializeCookies = (jar: CookieJar) =>
  Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");

const expiredAttr = (attributes: string[]) =>
  attributes.some((a) => {
    const [key, raw] = a.split("=");
    const k = key?.trim().toLowerCase();
    if (k === "max-age") return Number(raw) <= 0;
    if (k === "expires") {
      const at = Date.parse(raw ?? "");
      return Number.isFinite(at) && at < Date.now();
    }
    return false;
  });

type SetCookie = { name: string; value: string | null };

/** One Set-Cookie header as a name and its new value, or null when it deletes the cookie. */
function parseSetCookie(header: string): SetCookie | null {
  const [pair, ...attributes] = header.split(";");
  const i = pair.indexOf("=");
  if (i <= 0) return null;
  const name = pair.slice(0, i).trim();
  const value = pair.slice(i + 1).trim();
  const gone = !value || value === '""' || value.toLowerCase() === "delete me" || expiredAttr(attributes);
  return { name, value: gone ? null : value };
}

/** Applies Set-Cookie headers. The changed jar, or null when nothing changed. A jar without li_at was signed out. */
export function mergeSetCookies(jar: CookieJar, setCookies: string[]): CookieJar | null {
  const next = setCookies
    .map(parseSetCookie)
    .filter((c): c is SetCookie => !!c)
    .reduce<CookieJar>((acc, c) => {
      if (c.value === null) {
        return Object.fromEntries(Object.entries(acc).filter(([k]) => k !== c.name));
      }
      return { ...acc, [c.name]: c.value };
    }, { ...jar });
  const keys = new Set([...Object.keys(jar), ...Object.keys(next)]);
  return [...keys].some((k) => jar[k] !== next[k]) ? next : null;
}
