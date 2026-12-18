// The LinkedIn IPs in the staff console (/staff): the static IPs each connected LinkedIn goes through
// (linkedin_proxies, 043). Staff list them, add one they bought, and remove one no account uses. Each change goes
// through one SQL function that also writes its staff_actions row. Pure: the staff route wires in the service role.
// Shared with the screens (no server-only imports).

import { knownCountry } from "./countries.ts";
import { REST_MS } from "./proxyPool.ts";

export const LINKEDIN_IP_ACTIONS = ["linkedin_ips", "linkedin_ip_add", "linkedin_ip_remove"] as const;
export type LinkedInIpAction = (typeof LINKEDIN_IP_ACTIONS)[number];
export const isLinkedInIpAction = (a: string): a is LinkedInIpAction => (LINKEDIN_IP_ACTIONS as readonly string[]).includes(a);

/** One row of linkedin_proxies, as staff see it. */
export type LinkedInIpRow = { id: string; host: string; port: number; country: string; account_id: string | null; held_until: string | null; released_at: string | null; created_at: string };
export type LinkedInIpState = "free" | "in use" | "held" | "resting";
export type LinkedInIp = LinkedInIpRow & { state: LinkedInIpState; restsUntil: string | null };

const PORT_MIN = 1;
const PORT_MAX = 65535;
const HOST_MAX = 253;

// An IP address or host name, nothing that could change the proxy URL around it: accepts "203.0.113.7",
// "isp-1.example.net", "2001:db8::1"; refuses "user:pass@x", "x/y", "a b".
// https://regex101.com/?regex=%5E%5BA-Za-z0-9.%3A-%5D%2B%24&testString=203.0.113.7
const HOST = /^[A-Za-z0-9.:-]+$/;
// A port number in digits only: accepts "8080"; refuses "80a", "-1".
// https://regex101.com/?regex=%5E%5Cd%7B1%2C5%7D%24&testString=8080
const PORT = /^\d{1,5}$/;

export const IP_MESSAGES = {
  host: "Enter the IP address or host name only, like 203.0.113.7.",
  port: `Enter a port from ${PORT_MIN} to ${PORT_MAX}.`,
  country: "Enter the two-letter country code, like GB or US.",
  dup: "That IP and port are already in the list.",
  noRemove: "That IP is in use or held by a connect right now, or it's already gone.",
} as const;

/** The host, port and country staff typed, checked; or the line to show. */
export function readIp(body: Record<string, unknown>): { ok: true; host: string; port: number; country: string } | { ok: false; error: string } {
  const host = typeof body.host === "string" ? body.host.trim() : "";
  if (!host || host.length > HOST_MAX || !HOST.test(host)) return { ok: false, error: IP_MESSAGES.host };
  const rawPort = String(body.port ?? "").trim();
  const port = PORT.test(rawPort) ? Number(rawPort) : NaN;
  if (!(port >= PORT_MIN && port <= PORT_MAX)) return { ok: false, error: IP_MESSAGES.port };
  const country = typeof body.country === "string" ? body.country.trim().toUpperCase() : "";
  if (!knownCountry(country)) return { ok: false, error: IP_MESSAGES.country };
  return { ok: true, host, port, country };
}

/** What an IP is doing now: carrying an account, held by a connect, resting after a disconnect, or free. */
export function ipState(r: LinkedInIpRow, now = Date.now()): LinkedInIp {
  const released = r.released_at ? Date.parse(r.released_at) : NaN;
  const restEnd = Number.isFinite(released) ? released + REST_MS : NaN;
  const held = r.held_until ? Date.parse(r.held_until) : NaN;
  const rests = Number.isFinite(restEnd) && restEnd > now;
  const state = ((): LinkedInIpState => {
    if (r.account_id) return "in use";
    if (Number.isFinite(held) && held > now) return "held";
    return rests ? "resting" : "free";
  })();
  return { ...r, state, restsUntil: state === "resting" ? new Date(restEnd).toISOString() : null };
}

export type IpCaller = { userId: string; email: string };
export type IpDeps = {
  now: () => number;
  list: () => Promise<LinkedInIpRow[]>;
  /** staff_linkedin_ip_add(): null when the IP and port are already there. */
  add: (who: IpCaller, ip: { host: string; port: number; country: string }) => Promise<Record<string, unknown> | null>;
  /** staff_linkedin_ip_remove(): null when it's in use, held or gone. */
  remove: (who: IpCaller, id: string) => Promise<Record<string, unknown> | null>;
};
export type IpResult = { status: number; body: Record<string, unknown> };

const BAD = 400;
const NOT_FOUND = 404;
const CONFLICT = 409;
const OK = 200;

// A uuid: accepts "11111111-2222-4333-8444-555555555555"; refuses "1", "p1".
// https://regex101.com/?regex=%5E%5B0-9a-f%5D%7B8%7D-%5B0-9a-f%5D%7B4%7D-%5B0-9a-f%5D%7B4%7D-%5B0-9a-f%5D%7B4%7D-%5B0-9a-f%5D%7B12%7D%24&testString=11111111-2222-4333-8444-555555555555
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/staff/<action> for the LinkedIn IPs. The caller is already checked as staff.
 *   linkedin_ips        { ips }: every IP and what it's doing, with counts by state
 *   linkedin_ip_add     { host, port, country }
 *   linkedin_ip_remove  { id }
 */
export async function linkedinIpRoute(action: LinkedInIpAction, body: Record<string, unknown>, who: IpCaller, d: IpDeps): Promise<IpResult> {
  if (action === "linkedin_ip_add") {
    const ip = readIp(body);
    if (!ip.ok) return { status: BAD, body: { error: ip.error } };
    const done = await d.add(who, { host: ip.host, port: ip.port, country: ip.country });
    if (!done) return { status: CONFLICT, body: { error: IP_MESSAGES.dup } };
    return { status: OK, body: { ok: true, details: done } };
  }
  if (action === "linkedin_ip_remove") {
    const id = typeof body.id === "string" && UUID.test(body.id) ? body.id : "";
    const done = id ? await d.remove(who, id) : null;
    if (!done) return { status: NOT_FOUND, body: { error: IP_MESSAGES.noRemove } };
    return { status: OK, body: { ok: true, details: done } };
  }
  const now = d.now();
  const ips = (await d.list()).map((r) => ipState(r, now));
  return { status: OK, body: { ips, free: ips.filter((i) => i.state === "free").length } };
}
