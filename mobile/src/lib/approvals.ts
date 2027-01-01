import type { Approval } from "@web/approvals.ts";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { useWork } from "./app";
import { sb } from "./supabase";

const COLUMNS = "id, thread_id, agent, product, tool, input, title, why, status, result, created_at, decided_at";
export type Ask = Pick<Approval, "id" | "thread_id" | "agent" | "product" | "tool" | "input" | "title" | "why" | "status" | "result" | "created_at" | "decided_at">;

/** What's waiting for a yes, read again each time the screen comes back. */
export function useWaiting() {
  const { ws } = useWork();
  const [rows, setRows] = useState<Ask[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const { data, error: e } = await sb.from("approvals").select(COLUMNS).eq("workspace_id", ws.id).eq("status", "pending").order("id", { ascending: false }).limit(100);
    setError(e ? "We couldn't load what's waiting. Try again." : "");
    if (!e) setRows((data ?? []) as Ask[]);
  }, [ws.id]);
  useFocusEffect(useCallback(() => void load(), [load]));
  return { rows, error, load };
}

export async function oneAsk(ws: string, id: number): Promise<Ask | null> {
  const { data, error } = await sb.from("approvals").select(COLUMNS).eq("workspace_id", ws).eq("id", id).maybeSingle();
  if (error) throw new Error("We couldn't load this. Try again.");
  return data as Ask | null;
}
