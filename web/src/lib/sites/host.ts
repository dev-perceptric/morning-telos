// Which requests are for a customer's live site. Sites show only on the customer's own domain, which points at
// customers.<SITES_DOMAIN> (our Cloudflare zone for them), never on the app's. src/proxy.ts sends every request for a
// site host to src/app/sites-render, and that route refuses the app's own hosts. Hosts on SITES_DOMAIN itself reach
// that route too and find no site. Pure.

export type HostEnv = { sitesDomain: string; appHost: string };

// A host name with an optional port. Matches "www.lopezplumbing.com:443" and keeps "www.lopezplumbing.com".
// https://regex101.com/?flavor=javascript&regex=%5E(%5B%5E%3A%5D%2B)(%3F%3A%3A%5Cd%2B)%3F%24&testString=www.lopezplumbing.com%3A443
const HOST_RE = /^([^:]+)(?::\d+)?$/;
// Four numbers with dots, an IP address. Matches "149.56.19.140"; rejects "lopez.com".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%2B%5C.%5Cd%2B%5C.%5Cd%2B%5C.%5Cd%2B%24&testString=149.56.19.140
const IP_RE = /^\d+\.\d+\.\d+\.\d+$/;

// A dot at the very end of a host name. Matches the last "." in "lopez.com."; rejects "lopez.com".
// https://regex101.com/?flavor=javascript&regex=%5C.%24&testString=lopez.com.
const TRAILING_DOT_RE = /\.$/;
// Dots at either end of a domain. Matches the dots in ".sites.example."; rejects "sites.example".
// https://regex101.com/?flavor=javascript&flags=g&regex=%5E%5C.%2B%7C%5C.%2B%24&testString=.sites.example.
const EDGE_DOTS_RE = /^\.+|\.+$/g;

/** The bare, lowercase host of a Host header, without the port. */
export function hostOf(header: string | null | undefined): string {
  const m = HOST_RE.exec(String(header ?? "").trim().toLowerCase());
  return m ? m[1].replace(TRAILING_DOT_RE, "") : "";
}

/** The host of a URL like APP_URL, or "". */
export function urlHost(url: string | undefined): string {
  try {
    return url ? new URL(url).hostname.toLowerCase() : "";
  } catch {
    return "";
  }
}

/** The site settings from the server's environment. */
export function hostEnv(env: Record<string, string | undefined>): HostEnv {
  return { sitesDomain: (env.SITES_DOMAIN ?? "").trim().toLowerCase().replace(EDGE_DOTS_RE, ""), appHost: urlHost(env.APP_URL) || "chat.morningtelos.com" };
}

/** Our own hosts, which never show a customer site. */
const isOurs = (host: string, env: HostEnv): boolean => host === env.appHost || host === "morningtelos.com" || host.endsWith(".morningtelos.com");

/**
 * True when a request for this host may be for a customer's site: a domain a customer connected, or a name on
 * SITES_DOMAIN (which shows "no site here"). Hosts without a dot (the app's own container name, localhost) and IP addresses are the app's.
 * With no SITES_DOMAIN, no host is a site.
 */
export function isSiteHost(header: string | null | undefined, env: HostEnv): boolean {
  const host = hostOf(header);
  if (!env.sitesDomain || !host.includes(".") || IP_RE.test(host) || isOurs(host, env)) return false;
  return host !== env.sitesDomain;
}

const SLUG_MAX = 40;
const BASE36 = 36;
/** Characters of the time stamp that makes a slug unique when every number is taken. */
const STAMP = 8;
// Runs of characters that can't be in a slug. Matches " & " in "Lopez & Sons".
// https://regex101.com/?flavor=javascript&flags=g&regex=%5B%5Ea-z0-9%5D%2B&testString=lopez%20%26%20sons
const NOT_SLUG_RE = /[^a-z0-9]+/g;
// Dashes at either end. Matches the "-" in "-lopez-".
// https://regex101.com/?flavor=javascript&flags=g&regex=%5E-%2B%7C-%2B%24&testString=-lopez-
const EDGE_DASH_RE = /^-+|-+$/g;
// Accent marks left after splitting letters from them. Matches the mark in "é".
// https://regex101.com/?flavor=javascript&flags=g&regex=%5B%5Cu0300-%5Cu036f%5D&testString=Jose%CC%81
const MARKS_RE = /[̀-ͯ]/g;

/** A free slug for a site name: "Lopez & Sons Plumbing" becomes lopez-sons-plumbing, then -2, -3 when taken. */
export function slugFor(name: string, taken: ReadonlySet<string>): string {
  const base = name.normalize("NFKD").replace(MARKS_RE, "").toLowerCase().replace(NOT_SLUG_RE, "-").replace(EDGE_DASH_RE, "").slice(0, SLUG_MAX).replace(EDGE_DASH_RE, "") || "site";
  const tries = Array.from({ length: SLUG_MAX }, (_, i) => (i === 0 ? base : `${base.slice(0, SLUG_MAX - String(i + 1).length - 1).replace(EDGE_DASH_RE, "")}-${i + 1}`));
  const stamp = Date.now().toString(BASE36).slice(-STAMP);
  return tries.find((t) => !taken.has(t)) ?? `${base.slice(0, SLUG_MAX - STAMP - 1)}-${stamp}`;
}
