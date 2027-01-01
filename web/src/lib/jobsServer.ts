// Running a claimed job against the database (supabase/006_jobs.sql, 068_jobs_and_messages.sql): the job stays held while
// it runs, and its result is saved only while it's still this run's. Used by the worker (src/app/api/worker/route.ts)
// and by messages that are answered right after they come in.
import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runJob, type Alert, type Handler, type Job, type JobOutcome } from "./jobs.ts";

/** A claimed job. run_id names this run: when the job is claimed again it gets a new one. */
export type ClaimedJob = Job & { run_id: string };

/** How long a job is held, the same in claim_jobs, and how often that is renewed while it runs. */
const LEASE_MS = 5 * 60_000;
export const LEASE = "5 minutes";
const HOLD_EVERY_MS = 60_000;
/** A run this long is stuck. It isn't held anymore, so the worker can take over. */
const MAX_HOLD_MS = 30 * 60_000;
const leaseEnd = () => new Date(Date.now() + LEASE_MS).toISOString();

/** Runs a job this server just claimed and saves how it went. */
export async function runClaimed(db: SupabaseClient, job: ClaimedJob, handlers: Record<string, Handler>, alert: Alert): Promise<JobOutcome> {
  const mine = (patch: Record<string, unknown>) => db.from("jobs").update(patch).eq("id", job.id).eq("run_id", job.run_id).is("done_at", null).select("id").maybeSingle();
  const started = Date.now();
  const hold = setInterval(() => {
    if (Date.now() - started > MAX_HOLD_MS) return clearInterval(hold);
    void mine({ locked_until: leaseEnd() }).then(({ error }) => error && console.error(`Job ${job.id} wasn't held: ${error.message}`));
  }, HOLD_EVERY_MS);
  const out = await runJob(job, handlers, { now: () => new Date(), alert }).finally(() => clearInterval(hold));
  // No run_id, so a hold that's still on its way changes nothing either.
  const { data, error } = await mine({ ...out.patch, run_id: null });
  // The hold runs out on its own, so a job whose row couldn't be saved comes back later.
  if (error) console.error(`Job ${job.id} could not be saved: ${error.message}`);
  else if (!data) console.error(`Job ${job.id} ran again since, so this run's result (${out.outcome}) was left out.`);
  return out;
}

/**
 * Runs one new job right away. The worker only looks about once a minute, too slow for a chat. Does nothing when the
 * worker has the job already, and the worker picks it up when this server stops in the middle.
 * which: the columns that find it, such as { id: 7 }.
 */
export async function runNow(db: SupabaseClient, kind: string, which: Record<string, string | number>, handlers: Record<string, Handler>, alert: Alert): Promise<void> {
  let q = db.from("jobs").update({ locked_until: leaseEnd(), attempts: 1, run_id: randomUUID() }).eq("kind", kind).eq("attempts", 0).is("done_at", null);
  for (const [column, value] of Object.entries(which)) q = q.eq(column, value);
  const { data, error } = await q.select("id, kind, workspace_id, payload, attempts, max_attempts, run_id").maybeSingle();
  if (error) throw new Error(`The ${kind} job wasn't claimed: ${error.message}`);
  if (data) await runClaimed(db, data as ClaimedJob, handlers, alert);
}
