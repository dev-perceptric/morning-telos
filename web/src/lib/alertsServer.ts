// The parts of alerts (src/lib/alerts.ts) every channel reads the same way over Supabase (service role): approvals
// waiting, meeting notes and the day's counts, each for one workspace, and which members want alerts by text.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AlertPatch, RunAlertDeps } from "./alerts.ts";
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

/** Rows read at a time. textAlertRows puts their member ids in one address, so it stays small. */
export const ALERT_PAGE = 200;

/** Every row, read in pages by user_id. page: the rows after this member, in user_id order, ALERT_PAGE at most. */
export async function allAlertRows<R extends { user_id: string }>(page: (after: string) => Promise<R[]>): Promise<R[]> {
  const all: R[] = [];
  for (let after = "00000000-0000-0000-0000-000000000000"; ; ) {
    const rows = await page(after);
    all.push(...rows);
    if (rows.length < ALERT_PAGE) return all;
    after = rows[rows.length - 1].user_id;
  }
}

/** Moves a member's alert cursors, only while the row still holds the values in `was`. False when it doesn't. */
export async function markAlert(db: SupabaseClient, table: "sms_phones" | "telegram_chats", userId: string, patch: AlertPatch, was: AlertPatch): Promise<boolean> {
  // telegram_chats names it approvals_sent_at.
  const column = (c: string) => (table === "telegram_chats" && c === "approvals_texted_at" ? "approvals_sent_at" : c);
  let q = db.from(table).update(Object.fromEntries(Object.entries(patch).map(([c, v]) => [column(c), v]))).eq("user_id", userId);
  for (const [c, v] of Object.entries(was)) q = v === null ? q.is(column(c), null) : q.eq(column(c), v);
  return Boolean(must(await q.select("user_id").maybeSingle(), "Alert wasn't saved"));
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
