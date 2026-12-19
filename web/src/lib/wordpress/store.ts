// WordPress connections saved before website building was removed (supabase/020_wordpress.sql): wordpress_sites,
// which members read, and wordpress_logins, server only, with the sealed Application Password. Nothing connects or
// uses them now. They stay until the workspace closes, when closeWordpress removes them.
// Not "server-only", so the tests load it; only server code imports it.

import type { SupabaseClient } from "@supabase/supabase-js";

export type WpSiteRow = { workspace_id: string; site_url: string; user_login: string; status: "active" | "reconnect"; connected_by: string | null; created_at: string };

const SITE_COLS = "workspace_id, site_url, user_login, status, connected_by, created_at";
const MISSING = /wordpress_(sites|logins)|save_wordpress/;
const noTable = (m: string) => (MISSING.test(m) ? "Run supabase/020_wordpress.sql first." : m);

/** The workspace's WordPress site as members see it, or null. Null before 020 runs. */
export async function wordpressSite(db: SupabaseClient, ws: string): Promise<WpSiteRow | null> {
  const { data, error } = await db.from("wordpress_sites").select(SITE_COLS).eq("workspace_id", ws).maybeSingle();
  if (error) {
    if (MISSING.test(error.message)) return null;
    throw new Error(`WordPress wasn't read: ${error.message}`);
  }
  const row = (data as WpSiteRow | null) ?? null;
  return row && row.workspace_id === ws ? row : null;
}

/** Remove the workspace's WordPress connection (its login goes with it). True when there was one. */
export async function removeWordpress(db: SupabaseClient, ws: string): Promise<boolean> {
  const had = await wordpressSite(db, ws);
  if (!had) return false;
  const { error } = await db.from("wordpress_sites").delete().eq("workspace_id", ws);
  if (error) throw new Error(noTable(error.message));
  return true;
}

/** A workspace that is deleted or closed: its WordPress login is removed here. Best effort, never throws. */
export async function closeWordpress(db: SupabaseClient, ws: string, log?: (m: string) => void): Promise<void> {
  try {
    await removeWordpress(db, ws);
  } catch (e) {
    log?.(`WordPress for workspace ${ws} wasn't removed at close: ${e instanceof Error ? e.message : String(e)}`);
  }
}
