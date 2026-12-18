import "server-only";
// One connected LinkedIn account, opened for server work from its row, its session and its IP (the inbox sync and
// Midas's tools build the row; 043 has every column): its sealed cookies, its own IP, the request gap shared in
// Postgres, and the hooks that save the cookies LinkedIn turns and mark the account when LinkedIn ends its session
// (linkedin_account_mark). Cookie values never leave this file and transport.ts.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { CookieJar } from "./cookies.ts";
import { dbPacer } from "./pacing.ts";
import { poolMode } from "./proxyPool.ts";
import { sealSession, unsealSession } from "./seal.ts";
import type { Account, Fetcher } from "./transport.ts";

/** One account as server work reads it: linkedin_accounts with its linkedin_sessions row and its linkedin_proxies row. */
export type ClaimedAccount = {
  id: string;
  workspace_id: string;
  user_id: string;
  member_id: string;
  name: string | null;
  user_agent: string | null;
  timezone: string | null;
  last_sync_at: string | null;
  sealed: string;
  cookie_revision: number;
  proxy_id: string | null;
  proxy_host: string | null;
  proxy_port: number | null;
  proxy_country: string | null;
};

const MINUTE_MS = 60_000;
/** Cookies LinkedIn turns that aren't the session itself are saved at most this often. */
const COOKIE_SAVE_MINUTES = 10;
const COOKIE_SAVE_EVERY_MS = COOKIE_SAVE_MINUTES * MINUTE_MS;
const FALLBACK_USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const REASON = { reconnect: "LinkedIn signed this account out", restricted: "LinkedIn asked for a security check" } as const;

// The session cookies last saved per account, and when.
const saved = new Map<string, { li_at?: string; jsessionid?: string; at: number }>();

const sessionChanged = (id: string, jar: CookieJar) => {
  const last = saved.get(id);
  return !last || last.li_at !== jar.li_at || last.jsessionid !== jar.JSESSIONID;
};

/** Saves a jar LinkedIn turned: at once when the session cookies changed, otherwise at most every 10 minutes. */
async function saveJar(db: SupabaseClient, id: string, jar: CookieJar, revision: number, env: NodeJS.ProcessEnv) {
  const last = saved.get(id);
  if (!sessionChanged(id, jar) && last && Date.now() - last.at < COOKIE_SAVE_EVERY_MS) return;
  const { error } = await db
    .from("linkedin_sessions")
    .update({ sealed: sealSession(jar, id, env), cookie_revision: revision, updated_at: new Date().toISOString() })
    .eq("account_id", id)
    .lt("cookie_revision", revision);
  if (!error) saved.set(id, { li_at: jar.li_at, jsessionid: jar.JSESSIONID, at: Date.now() });
}

/**
 * The account, ready for client.ts, or null when it can't be used safely: its cookies don't open, or IPs come from the
 * pool and it has none of its own (a LinkedIn account never goes out through the server's own address).
 */
export function openAccount(db: SupabaseClient, row: ClaimedAccount, o: { env?: NodeJS.ProcessEnv; fetcher?: Fetcher } = {}): Account | null {
  const env = o.env ?? process.env;
  const mode = poolMode(env);
  if (mode === "unconfigured") return null;
  const hasProxy = Boolean(row.proxy_id && row.proxy_host && row.proxy_port);
  if (mode === "pool" && !hasProxy) return null;
  let jar: CookieJar;
  try {
    jar = unsealSession(row.sealed, row.id, env);
  } catch {
    return null;
  }
  if (!saved.has(row.id)) saved.set(row.id, { li_at: jar.li_at, jsessionid: jar.JSESSIONID, at: Date.now() });
  // Outside production with no pool set up, requests go direct (proxyUrlFor refuses an IP it has no template for).
  const proxy = mode === "pool" ? { id: row.proxy_id!, host: row.proxy_host!, port: row.proxy_port!, country: row.proxy_country ?? "" } : null;
  return {
    id: row.id,
    memberId: row.member_id,
    revision: row.cookie_revision,
    session: { jar, userAgent: row.user_agent || FALLBACK_USER_AGENT, timeZone: row.timezone || "UTC", proxy },
    pacer: dbPacer(db, row.id),
    env,
    fetcher: o.fetcher,
    hooks: {
      onCookies: (next, revision) => saveJar(db, row.id, next, revision, env),
      onExpired: async (kind) => {
        await db.rpc("linkedin_account_mark", { p_account: row.id, p_status: kind, p_reason: REASON[kind] });
      },
    },
  };
}
