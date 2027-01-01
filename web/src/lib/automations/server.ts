// Automations wired to the server: ACTIVEPIECES_URL and our admin from the environment, the workspace's login row
// (store.ts) with the full-access client, SEALING_KEYS, and one token cache for the process (tenant.ts).
import "server-only";
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { open, seal } from "../sealing.ts";
import { effectivePlan } from "../plans.ts";
import { TOOLKITS } from "../composio/catalog.ts";
import { composioOn, connectable } from "../composio/composio.ts";
import { subscription } from "../composio/events.ts";
import { connectionsOf, markReconnect } from "../composio/store.ts";
import type { EventDeps, StepDeps } from "./appRuns.ts";
import { restart, switchOff, type AppLink } from "./apps.ts";
import { apSettings } from "./client.ts";
import { oauthClients, type OAuthClient } from "./connect.ts";
import { listFlows } from "./flows.ts";
import { claimEvent, countStarted, loadAccount, loadStarted, removeStarted, saveAccount, saveStarted, startedBy, startedIn, unclaimEvent } from "./store.ts";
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

// ─────────────── apps connected on the Integrations page ───────────────

/** Keeps a step's pass apart from anything else sealed with the same key. */
const PASS_AAD = "automation-step";
const SECRET_BYTES = 24;
/** APP_URL, or "" when it isn't set. Composio only sends events to an https address. */
const appUrl = () => process.env.APP_URL?.trim().replace(/\/+$/, "") ?? "";

/** What automations need to use the workspace's connected apps. Undefined without Composio or our own address. */
export function appLink(db: SupabaseClient, log?: (m: string) => void): AppLink | undefined {
  if (!composioOn() || !appUrl()) return undefined;
  return {
    connections: (ws) => connectionsOf(db, ws),
    connectable: (toolkit) => connectable(TOOLKITS[toolkit]),
    stepUrl: `${process.env.AUTOMATIONS_STEP_URL?.trim().replace(/\/+$/, "") || appUrl()}/api/automations/step`,
    eventUrl: `${appUrl()}/api/automations/event`,
    seal: (pass) => seal(JSON.stringify(pass), PASS_AAD),
    secret: () => randomBytes(SECRET_BYTES).toString("base64url"),
    started: {
      get: (ws, flow) => loadStarted(db, ws, flow),
      save: (row) => saveStarted(db, row),
      remove: (ws, flow) => removeStarted(db, ws, flow),
      count: (trigger) => countStarted(db, trigger),
    },
    log,
  };
}

async function ended(db: SupabaseClient, ws: string): Promise<boolean> {
  const { data, error } = await db.from("workspaces").select("plan, status, trial_ends_at").eq("id", ws).maybeSingle();
  if (error) throw new Error(`Workspace wasn't read: ${error.message}`);
  return !data || effectivePlan(data).plan === "expired";
}

export function stepDeps(db: SupabaseClient, log?: (m: string) => void): StepDeps {
  return {
    open: (sealed) => open(sealed, PASS_AAD),
    session: (ws) => sessionOf(db, ws, false),
    connections: (ws) => connectionsOf(db, ws),
    ended: (ws) => ended(db, ws),
    markReconnect: (ws, toolkit, why, account) => markReconnect(db, ws, toolkit, why, account),
    log,
  };
}

const SECRET_TTL_MS = 600_000;
/** A bad signature asks Composio for the secret again at most this often, so junk calls can't flood it. */
const SECRET_RETRY_MS = 60_000;
let hookSecret: { at: number; value: string } | null = null;
async function secretNow(fresh: boolean): Promise<string> {
  const age = hookSecret ? Date.now() - hookSecret.at : Infinity;
  if (!hookSecret || age > (fresh ? SECRET_RETRY_MS : SECRET_TTL_MS)) hookSecret = { at: Date.now(), value: (await subscription())?.secret ?? "" };
  return hookSecret.value;
}

export function eventDeps(db: SupabaseClient, base: string, log?: (m: string) => void): EventDeps {
  return {
    secret: secretNow,
    startedBy: (trigger) => startedBy(db, trigger),
    claim: (flow, event) => claimEvent(db, flow, event),
    unclaim: (flow, event) => unclaimEvent(db, flow, event),
    session: (ws) => sessionOf(db, ws, false),
    ended: (ws) => ended(db, ws),
    base,
    log,
  };
}

/** An app was connected again: the automations it starts are watched on the new connection. Best effort, never throws. */
export async function restartAutomations(db: SupabaseClient, ws: string, toolkit: string, log?: (m: string) => void): Promise<void> {
  try {
    const link = appLink(db, log);
    const rows = await startedIn(db, ws, toolkit);
    const s = link && rows.length ? await sessionOf(db, ws, false) : null;
    if (link && s) await restart(s, rows.map((r) => r.flow_id), link);
  } catch (e) {
    log?.(`Automations in workspace ${ws} that start from ${toolkit} weren't started again: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** A workspace that is deleted or closed: its automations are turned off. Best effort, never throws. */
export async function closeAutomations(db: SupabaseClient, ws: string, log?: (m: string) => void): Promise<void> {
  try {
    const s = await sessionOf(db, ws, false);
    if (!s) return;
    const on = (await listFlows(s)).filter((f) => f.status === "ENABLED");
    const link = appLink(db, log);
    await Promise.all(on.map((f) => switchOff(s, f.id, link)));
  } catch (e) {
    log?.(`Automations for workspace ${ws} weren't turned off at close: ${e instanceof Error ? e.message : String(e)}`);
  }
}
