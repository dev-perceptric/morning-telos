// The AI meter's database side: every Claude call's cost goes into ai_usage through ai_record_usage, which pays for it
// from the month's credits first and then from top-up credits, one call at a time per workspace
// (supabase/053_ai_credits.sql). Used by the team (teamStore.ts), the website scan (siteScanDb.ts) and meeting notes
// (meetingServer.ts), all with the server's client.

import type { SupabaseClient } from "@supabase/supabase-js";
import { meterCap, type MeterCap, type MeterWorkspace } from "./meter.ts";

/** One ai_usage row, as every caller writes it. */
export type AiUsageRow = {
  workspace_id: string | null;
  thread_id: string | null;
  agent: string | null;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd: number;
};

/** The workspace's plan fields, for meterCap. Null when the workspace is gone. */
export async function meterWorkspace(db: SupabaseClient, workspaceId: string): Promise<MeterWorkspace | null> {
  const { data, error } = await db.from("workspaces").select("plan, status, trial_ends_at, period_start, created_at").eq("id", workspaceId).maybeSingle();
  if (error) throw new Error(`Workspace plan: ${error.message}`);
  return (data as MeterWorkspace | null) ?? null;
}

/**
 * Saves one call's usage and pays for it. `cap` is the month's window and allowance. With none (the workspace's plan
 * couldn't be read), there are no monthly credits left to use, so only top-ups pay. Returns the US dollars taken from
 * top-up credits.
 */
export async function recordAiUsage(db: SupabaseClient, row: AiUsageRow, cap: MeterCap | null): Promise<number> {
  const { data, error } = await db.rpc("ai_record_usage", {
    p_row: row,
    p_since: cap?.since ?? new Date().toISOString(),
    p_allowance: cap?.allowanceUsd ?? 0,
  });
  if (error) throw new Error(error.message);
  const usd = Number(data);
  return Number.isFinite(usd) ? usd : 0;
}

/** Loads the workspace's plan, then saves and pays for one call (recordAiUsage). */
export async function meterCall(db: SupabaseClient, row: AiUsageRow, now = Date.now()): Promise<number> {
  const ws = row.workspace_id ? await meterWorkspace(db, row.workspace_id) : null;
  return recordAiUsage(db, row, ws ? meterCap(ws, now) : null);
}

/** US dollars of AI the workspace's top-up credits still pay for (ai_topup_balance). */
export async function topupBalance(db: SupabaseClient, workspaceId: string): Promise<number> {
  const { data, error } = await db.rpc("ai_topup_balance", { p_ws: workspaceId });
  if (error) throw new Error(`Top-up credits: ${error.message}`);
  const usd = Number(data);
  return Number.isFinite(usd) && usd > 0 ? usd : 0;
}
