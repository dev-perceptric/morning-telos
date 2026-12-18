import "server-only";
// The gap between one account's LinkedIn requests, kept in Postgres so the worker processes share it (043,
// linkedin_pace and linkedin_defer on linkedin_accounts.next_action_at). Each request takes the account's next slot
// under a row lock and waits for it; a 429 or 999 pushes the slot out. A slot further off than MAX_WAIT_MS isn't
// waited for: the call answers rate_limited and is tried again later, so a resting account never holds a worker.

import type { SupabaseClient } from "@supabase/supabase-js";
import { LinkedInError } from "./errors.ts";
import { wait, type Pacer } from "./transport.ts";

export const MAX_WAIT_MS = 30_000;

export function dbPacer(db: SupabaseClient, accountId: string): Pacer {
  return {
    take: async (_write, gapMs) => {
      const { data, error } = await db.rpc("linkedin_pace", { p_account: accountId, p_gap_ms: Math.round(gapMs), p_max_wait_ms: MAX_WAIT_MS });
      if (error) throw new LinkedInError("failed");
      const ms = Number(data);
      if (!Number.isFinite(ms) || ms < 0) throw new LinkedInError("rate_limited");
      if (ms > 0) await wait(ms);
    },
    defer: async (ms) => {
      await db.rpc("linkedin_defer", { p_account: accountId, p_ms: Math.round(ms) });
    },
  };
}
