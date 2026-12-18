// Adapted from Omentir (https://github.com/vanshyadav1408/Omentir), MIT License, Copyright (c) the Omentir authors.
// The static IPs (linkedin_proxies, 043). Each connected LinkedIn account goes through one IP of its own, so LinkedIn
// sees the same home-like address every time. A connect holds an IP for 30 minutes while it checks /me; a saved
// account keeps it; a disconnect frees it to rest 30 days before anyone else gets it. IPs are never shared, and a
// connect is refused when none is free rather than put on a shared or changing address.
//   LINKEDIN_ISP_PROXY_URL: the proxy URL with {host} and {port}, e.g. http://user:pass@{host}:{port}.
//   LINKEDIN_PROXY_COUNTRY: the country to pick near when the request doesn't say where the rep is (default GB).
// Without LINKEDIN_ISP_PROXY_URL, a server that isn't production calls LinkedIn directly (local testing only).

import type { SupabaseClient } from "@supabase/supabase-js";
import { countryDistanceKm, knownCountry } from "./countries.ts";
import { LinkedInError } from "./errors.ts";

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const HOLD_MINUTES = 30;
const REST_DAYS = 30;
export const HOLD_MS = HOLD_MINUTES * MINUTE_MS;
export const REST_MS = REST_DAYS * DAY_MS;
const DEFAULT_COUNTRY = "GB";
const MAX_HOLD_TRIES = 5;

export type ProxyRow = {
  id: string;
  host: string;
  port: number;
  country: string;
  held_until: string | null;
  held_by: string | null;
  released_at: string | null;
  account_id: string | null;
};
export type Proxy = Pick<ProxyRow, "id" | "host" | "port" | "country">;
/** pool: static IPs are set up. direct: no proxy, and this isn't production. unconfigured: production with no proxy. */
export type PoolMode = "pool" | "direct" | "unconfigured";

const time = (v: string | null) => (v ? Date.parse(v) : NaN);

/** Free for this person: no account has it, no one else's hold is live, and it isn't resting. */
export function isFree(p: ProxyRow, userId: string, now = Date.now()): boolean {
  if (p.account_id) return false;
  const held = time(p.held_until);
  if (Number.isFinite(held) && held > now && p.held_by !== userId) return false;
  const released = time(p.released_at);
  return !Number.isFinite(released) || now - released >= REST_MS;
}

/**
 * The free IPs in the order to try them: the rep's country first, then the nearest; within one country, IPs that never
 * carried an account, then the ones that rested longest.
 */
export function rankProxies(rows: ProxyRow[], userId: string, country: string | undefined, now = Date.now()): ProxyRow[] {
  const dist = (p: ProxyRow) => (country ? countryDistanceKm(country, p.country) : 0);
  return rows
    .filter((p) => isFree(p, userId, now))
    .sort((a, b) => dist(a) - dist(b) || (a.released_at ?? "").localeCompare(b.released_at ?? "") || a.port - b.port);
}

/** Where the rep is: the country header a proxy in front of the app sets, else LINKEDIN_PROXY_COUNTRY, else GB. */
export function requestCountry(headers: Headers, env: NodeJS.ProcessEnv = process.env): string {
  const fromHeader = (headers.get("cf-ipcountry") ?? headers.get("x-vercel-ip-country") ?? "").trim().toUpperCase();
  if (knownCountry(fromHeader)) return fromHeader;
  const fallback = (env.LINKEDIN_PROXY_COUNTRY ?? "").trim().toUpperCase();
  return knownCountry(fallback) ? fallback : DEFAULT_COUNTRY;
}

export function poolMode(env: NodeJS.ProcessEnv = process.env): PoolMode {
  if (env.LINKEDIN_ISP_PROXY_URL?.trim()) return "pool";
  return env.NODE_ENV === "production" ? "unconfigured" : "direct";
}

/** The proxy URL for one IP, or undefined to call directly (only outside production, with no pool set up). */
export function proxyUrlFor(proxy: Pick<Proxy, "host" | "port"> | null, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const template = env.LINKEDIN_ISP_PROXY_URL?.trim();
  if (!proxy) {
    if (poolMode(env) === "direct") return undefined;
    throw new LinkedInError("unconfigured");
  }
  // Never quietly send an account somewhere other than its own IP.
  if (!template || !template.includes("{port}")) throw new LinkedInError("unconfigured");
  return template.replaceAll("{host}", proxy.host).replaceAll("{port}", String(proxy.port));
}

async function tryHold(db: SupabaseClient, userId: string, list: ProxyRow[]): Promise<Proxy | null> {
  const [first, ...rest] = list;
  if (!first) return null;
  const { data, error } = await db.rpc("linkedin_proxy_hold", { p_proxy: first.id, p_user: userId });
  if (error) throw new Error(error.message);
  if (data === true) return { id: first.id, host: first.host, port: first.port, country: first.country };
  return tryHold(db, userId, rest);
}

/** Holds the best free IP for this person's connect. Null when the pool is full. Two connects never get one IP. */
export async function holdProxy(db: SupabaseClient, userId: string, country: string | undefined): Promise<Proxy | null> {
  const { data, error } = await db.from("linkedin_proxies").select("id, host, port, country, held_until, held_by, released_at, account_id").is("account_id", null);
  if (error) throw new Error(error.message);
  const ranked = rankProxies((data ?? []) as ProxyRow[], userId, country).slice(0, MAX_HOLD_TRIES);
  const held = await tryHold(db, userId, ranked);
  if (!held) console.error("LinkedIn IP pool is full: a connect was refused. Add IPs.", JSON.stringify({ country: country ?? null }));
  return held;
}

/** Gives back an IP a connect held but didn't keep. */
export async function releaseProxy(db: SupabaseClient, proxyId: string, userId: string): Promise<void> {
  await db.rpc("linkedin_proxy_release", { p_proxy: proxyId, p_user: userId });
}
