// The parts of alerts (src/lib/alerts.ts) every channel reads the same way over Supabase (service role): approvals
// waiting, meeting notes and the day's counts, each for one workspace, and which members want alerts by text.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { RunAlertDeps } from "./alerts.ts";
import { alertsGoBy, cleanVia, type AlertsVia } from "./telegram.ts";

const MAX_NOTES = 20;

const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
};

/** pending, notesSince and dayCounts for the alert runner. Every query names the workspace. */
export function workspaceAlertDeps(db: SupabaseClient): Pick<RunAlertDeps<never>, "pending" | "notesSince" | "dayCounts"> {
  const count = async (q: PromiseLike<{ count: number | null; error: { message: string } | null }>, what: string) => {
    const r = await q;
    if (r.error) throw new Error(`${what}: ${r.error.message}`);
    return r.count ?? 0;
  };
  const head = { count: "exact" as const, head: true };
  return {
    pending: async (w, since) => {
      const [total, fresh] = await Promise.all([
        count(db.from("approvals").select("id", head).eq("workspace_id", w).eq("status", "pending"), "Approvals weren't counted"),
        count(db.from("approvals").select("id", head).eq("workspace_id", w).eq("status", "pending").gt("created_at", since), "Approvals weren't counted"),
      ]);
      return { total, fresh };
    },
    notesSince: async (w, since) => {
      const rows = (must(await db.from("meetings").select("title, todos, created_at").eq("workspace_id", w).gt("created_at", since).order("created_at", { ascending: true }).limit(MAX_NOTES), "Meetings weren't read") ?? []) as { title: string; todos: unknown; created_at: string }[];
      return rows.map((r) => ({ title: r.title, todos: Array.isArray(r.todos) ? r.todos.length : 0, created_at: r.created_at }));
    },
    dayCounts: async (w, since) => {
      const [done, notes] = await Promise.all([
        count(db.from("activity").select("id", head).eq("workspace_id", w).gte("created_at", since), "Activity wasn't counted"),
        count(db.from("meetings").select("id", head).eq("workspace_id", w).gte("created_at", since), "Meetings weren't counted"),
      ]);
      return { done, notes };
    },
  };
}

/** Each member's choice of where alerts go, for those who linked Telegram. Members not in the map text only. */
async function alertsViaOf(db: SupabaseClient, userIds: string[]): Promise<Map<string, AlertsVia>> {
  if (!userIds.length) return new Map();
  const rows = (must(await db.from("telegram_chats").select("user_id, alerts_via").in("user_id", userIds), "Telegram choices weren't read") ?? []) as { user_id: string; alerts_via: string }[];
  return new Map(rows.map((r) => [r.user_id, cleanVia(r.alerts_via)]));
}

/** Of these text alert rows, the ones whose member wants alerts by text (src/lib/telegram.ts alertsGoBy). */
export async function textAlertRows<R extends { user_id: string }>(db: SupabaseClient, rows: R[]): Promise<R[]> {
  const via = await alertsViaOf(db, rows.map((r) => r.user_id));
  return rows.filter((r) => alertsGoBy(via.get(r.user_id) ?? null, "sms"));
}
