// The workspace's Activepieces login (supabase/056_automations.sql, automation_accounts, server only), read and saved
// with the full-access client. Every read is for one workspace, and a row for another workspace is never returned.
// Not "server-only", so the tests load it; only server code imports it.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Started } from "./apps.ts";
import type { AccountRow } from "./tenant.ts";

const COLS = "workspace_id, sealed_login, ap_user_id, ap_project_id";
/**
 * Postgres's "no such table" text for this table. Matches "relation automation_accounts does not exist", not "timeout".
 * https://regex101.com/?flavor=javascript&regex=automation_accounts&testString=relation%20automation_accounts%20does%20not%20exist%0Atimeout
 */
const MISSING = /automation_accounts/;
const noTable = (m: string) => (MISSING.test(m) ? "Run supabase/056_automations.sql first." : m);

export async function loadAccount(db: SupabaseClient, ws: string): Promise<AccountRow | null> {
  const { data, error } = await db.from("automation_accounts").select(COLS).eq("workspace_id", ws).maybeSingle();
  if (error) throw new Error(`Automations weren't read: ${noTable(error.message)}`);
  const row = (data as AccountRow | null) ?? null;
  return row && row.workspace_id === ws ? row : null;
}

/** Saves the workspace's login unless it has one already (two first calls at once). Returns the row saved now. */
export async function saveAccount(db: SupabaseClient, row: AccountRow): Promise<AccountRow> {
  const { error } = await db.from("automation_accounts").upsert(row, { onConflict: "workspace_id", ignoreDuplicates: true });
  if (error) throw new Error(`Automations weren't saved: ${noTable(error.message)}`);
  const saved = await loadAccount(db, row.workspace_id);
  if (!saved) throw new Error("Automations weren't saved.");
  return saved;
}

// ─────────────── what starts an automation (057_automation_events.sql) ───────────────

const STARTED = "flow_id, workspace_id, toolkit, trigger_id";
const DUPLICATE = "23505";
const EVENTS_KEPT_MS = 172_800_000;
const check = (error: { message: string } | null, what: string) => {
  if (error) throw new Error(`${what}: ${error.message}`);
};

export async function loadStarted(db: SupabaseClient, ws: string, flowId: string): Promise<Started | null> {
  const { data, error } = await db.from("automation_triggers").select(STARTED).eq("workspace_id", ws).eq("flow_id", flowId).maybeSingle();
  check(error, "Automation trigger wasn't read");
  return (data as Started | null) ?? null;
}

export async function saveStarted(db: SupabaseClient, row: Started): Promise<void> {
  const { error } = await db.from("automation_triggers").upsert(row, { onConflict: "flow_id" });
  check(error, "Automation trigger wasn't saved");
}

export async function removeStarted(db: SupabaseClient, ws: string, flowId: string): Promise<void> {
  const { error } = await db.from("automation_triggers").delete().eq("workspace_id", ws).eq("flow_id", flowId);
  check(error, "Automation trigger wasn't removed");
}

/** The automations a Composio trigger starts. */
export async function startedBy(db: SupabaseClient, triggerId: string): Promise<Started[]> {
  const { data, error } = await db.from("automation_triggers").select(STARTED).eq("trigger_id", triggerId);
  check(error, "Automation triggers weren't read");
  return (data ?? []) as Started[];
}
export const countStarted = async (db: SupabaseClient, triggerId: string): Promise<number> => (await startedBy(db, triggerId)).length;

/** The workspace's automations that start from one app. */
export async function startedIn(db: SupabaseClient, ws: string, toolkit: string): Promise<Started[]> {
  const { data, error } = await db.from("automation_triggers").select(STARTED).eq("workspace_id", ws).eq("toolkit", toolkit);
  check(error, "Automation triggers weren't read");
  return (data ?? []) as Started[];
}

/** Marks an event as passed on to an automation. False when it already was. Clears that automation's old marks. */
export async function claimEvent(db: SupabaseClient, flowId: string, eventId: string, now = Date.now()): Promise<boolean> {
  const { error } = await db.from("automation_events").insert({ flow_id: flowId, event_id: eventId });
  if (error?.code === DUPLICATE) return false;
  check(error, "Automation event wasn't saved");
  await db.from("automation_events").delete().eq("flow_id", flowId).lt("created_at", new Date(now - EVENTS_KEPT_MS).toISOString());
  return true;
}

export async function unclaimEvent(db: SupabaseClient, flowId: string, eventId: string): Promise<void> {
  const { error } = await db.from("automation_events").delete().eq("flow_id", flowId).eq("event_id", eventId);
  check(error, "Automation event wasn't cleared");
}
