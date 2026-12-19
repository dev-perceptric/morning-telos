// The workspace's Activepieces login (supabase/056_automations.sql, automation_accounts, server only), read and saved
// with the full-access client. Every read is for one workspace, and a row for another workspace is never returned.
// Not "server-only", so the tests load it; only server code imports it.

import type { SupabaseClient } from "@supabase/supabase-js";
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
