// Automations wired to the server: ACTIVEPIECES_URL and our admin from the environment, the workspace's login row
// (store.ts) with the full-access client, SEALING_KEYS, and one token cache for the process (tenant.ts).
import "server-only";
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { open, seal } from "../sealing.ts";
import { apSettings } from "./client.ts";
import { oauthClients, type OAuthClient } from "./connect.ts";
import { listFlows, turnOff } from "./flows.ts";
import { loadAccount, saveAccount } from "./store.ts";
import { sessionFor, tokenCache, type Session, type TenantDeps } from "./tenant.ts";

const tokens = tokenCache();

/** ACTIVEPIECES_URL, or null when automations are off. */
export const automationsBase = (): string | null => apSettings(process.env)?.url ?? null;

/** Our own OAuth client ids, by app (ACTIVEPIECES_OAUTH_APPS). */
export const oauthApps = (): Record<string, OAuthClient> => oauthClients(process.env.ACTIVEPIECES_OAUTH_APPS);

export function tenantDeps(db: SupabaseClient): TenantDeps | null {
  const s = apSettings(process.env);
  if (!s) return null;
  return {
    base: s.url,
    admin: s.admin,
    load: (ws) => loadAccount(db, ws),
    save: (row) => saveAccount(db, row),
    seal,
    open,
    random: (n) => randomBytes(n).toString("base64url"),
    tokens,
  };
}

/** Calls as the workspace's own Activepieces user. Null when automations are off, or (without create) not used yet. */
export async function sessionOf(db: SupabaseClient, ws: string, create: boolean): Promise<Session | null> {
  const deps = tenantDeps(db);
  return deps ? sessionFor(ws, deps, { create }) : null;
}

/** A workspace that is deleted or closed: its automations are turned off. Best effort, never throws. */
export async function closeAutomations(db: SupabaseClient, ws: string, log?: (m: string) => void): Promise<void> {
  try {
    const s = await sessionOf(db, ws, false);
    if (!s) return;
    const on = (await listFlows(s)).filter((f) => f.status === "ENABLED");
    await Promise.all(on.map((f) => turnOff(s, f.id)));
  } catch (e) {
    log?.(`Automations for workspace ${ws} weren't turned off at close: ${e instanceof Error ? e.message : String(e)}`);
  }
}
