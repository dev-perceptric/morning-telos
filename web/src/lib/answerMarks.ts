// The marks of src/lib/answerOnce.ts over Supabase (service role), on the row each received message has: sms_inbound,
// telegram_updates or team_email_inbound (supabase/068_jobs_and_messages.sql). And its waiting, over message_waits().
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Marks, WaitDeps } from "./answerOnce.ts";

const must = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(`The answer's progress wasn't saved: ${r.error.message}`);
  return r.data;
};

/** match: the columns that name one row, the workspace included. */
export function answerMarks<R>(db: SupabaseClient, table: "sms_inbound" | "telegram_updates" | "team_email_inbound", match: Record<string, string | number>): Marks<R> {
  const now = () => new Date().toISOString();
  const set = async (patch: Record<string, unknown>) => {
    let q = db.from(table).update(patch);
    for (const [column, value] of Object.entries(match)) q = q.eq(column, value);
    must(await q);
  };
  return {
    read: async () => {
      let q = db.from(table).select("started_at, reply, sending_at, answered_at");
      for (const [column, value] of Object.entries(match)) q = q.eq(column, value);
      const r = must(await q.maybeSingle()) as { started_at: string | null; reply: R | null; sending_at: string | null; answered_at: string | null } | null;
      if (!r) throw new Error("The message's row is gone.");
      return { started: Boolean(r.started_at), reply: r.reply ?? null, sending: Boolean(r.sending_at), answered: Boolean(r.answered_at) };
    },
    start: async () => {
      let q = db.from(table).update({ started_at: now() }).is("started_at", null);
      for (const [column, value] of Object.entries(match)) q = q.eq(column, value);
      return Boolean(must(await q.select("received_at").maybeSingle()));
    },
    keep: (reply) => set({ reply }),
    sending: (on) => set({ sending_at: on ? now() : null }),
    // The words are in the chat, so they aren't kept here too.
    answered: () => set({ answered_at: now(), sending_at: null, reply: null }),
  };
}

export const messageWaits = (db: SupabaseClient): WaitDeps => ({
  waits: async (jobId) => {
    const { data, error } = await db.rpc("message_waits", { p_job: jobId });
    if (error) throw new Error(`Earlier messages weren't read: ${error.message}`);
    return Boolean(data);
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});
