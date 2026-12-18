import * as Sentry from "@sentry/nextjs";
import { sendDue } from "@/lib/campaignSend";
import { sendDeps } from "@/lib/campaignSendServer";
import type { SupabaseClient } from "@supabase/supabase-js";
import { brandJobHandlers, expireTrialsHandler } from "@/lib/closeoutDb";
import { teamClient } from "@/lib/claude";
import { cronAllowed } from "@/lib/cronAuth";
import { STALE_AFTER } from "@/lib/approvals";
import { goalJobHandlers } from "@/lib/goalsServer";
import { runJob, type Handler, type Job } from "@/lib/jobs";
import { lifecycleEmailsHandler } from "@/lib/lifecycleDb";
import { linkedinWork } from "@/lib/linkedin/jobs";
import { linkedinSync } from "@/lib/linkedin/sync";
import { partnerFor, type Product } from "@/lib/partner";
import { provision, type ServicePatch, type ServiceStatus } from "@/lib/provision";
import { routineJobHandlers } from "@/lib/routinesServer";
import { seal } from "@/lib/sealing";
import { knowledgeJobHandlers } from "@/lib/siteScanDb";
import { adminClient, resendSettings } from "@/lib/serverAuth";
import { checkPending } from "@/lib/sites/domains";
import { domainDeps } from "@/lib/sites/domainsServer";
import { appUrl } from "@/lib/emailKit";
import { teamEmailDomain } from "@/lib/teamEmail";
import { teamEmailJobHandlers } from "@/lib/teamEmailServer";

// One worker tick: claim the jobs that are due (supabase/006_jobs.sql) and run them a few at a time.
// Copied from Arrowsterr's and Omniscient's /api/worker.
//
// How it runs: the server calls this every minute with the CRON_SECRET, the way Arrowsterr's worker calls its
// /api/worker (scripts/worker.mjs there: POST with "Authorization: Bearer <CRON_SECRET>"). On the VPS, as root:
//   1. Put the header in a file only root can read:
//        printf 'Authorization: Bearer %s\n' "<CRON_SECRET>" > /root/.morningtelos-worker && chmod 600 /root/.morningtelos-worker
//   2. crontab -e, and add:
//        * * * * * curl -fsS -m 280 -X POST -H @/root/.morningtelos-worker https://chat.morningtelos.com/api/worker >/dev/null
// CRON_SECRET is the same value in the web container's settings. A wrong or missing secret gets 401 and runs nothing.
// Ticks may overlap: claim_jobs skips jobs another tick holds, and a job's lease brings it back if a tick dies.
// Daily jobs need no cron line of their own: each tick calls queue_daily_jobs() (supabase/010_expire_trials.sql),
// which queues each one once per UTC day. Hourly jobs the same way with queue_hourly_jobs() (018_email_log.sql).
// Routines the same way: queue_routine_runs() queues each due one once. Goal check-ins too: queue_goal_checkins().
// When the worker image (plan: Deploy, morningtelos-worker) lands, it calls this in a loop instead of cron.

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/** How long a claimed job is held. A provision job makes at most 6 calls of 15 seconds. */
const LEASE = "5 minutes";
const CONCURRENCY = 4;

type ServiceRow = { product: Product; status: ServiceStatus };

/** Every job kind this worker knows. Any other kind fails with a clear last_error. */
function handlers(db: SupabaseClient): Record<string, Handler> {
  return {
    // Closing a deleted or canceled workspace's brands (src/lib/closeout.ts): a revoke that failed at close time,
    // and the brand's removal 30 days later.
    ...brandJobHandlers(db),
    // Once a day: close the brands of trials that ended without a plan, which Stripe tells us nothing about.
    expire_trials: expireTrialsHandler(db),
    // Once an hour: trial and lifecycle emails to each owner, each one once (src/lib/lifecycleSend.ts).
    lifecycle_emails: lifecycleEmailsHandler(db, { log: (m) => warn(m, "lifecycle_emails") }),
    // Reading the customer's website into Knowledge (src/lib/siteScan.ts).
    ...knowledgeJobHandlers(db),
    // A routine's scheduled run: its teammate does the job in a new chat (src/lib/routinesServer.ts).
    ...routineJobHandlers(db, { client: teamClient, log: (m) => warn(m, "run_routine") }),
    // Monday's check-in in each active goal's chat, from its owner (src/lib/goalCheckin.ts).
    ...goalJobHandlers(db, { client: teamClient, log: (m) => warn(m, "goal_checkin") }),
    // An email to the workspace's team address: the team answers by email (src/lib/teamEmailInbound.ts).
    ...teamEmailJobHandlers(db, { client: teamClient, log: (m) => warn(m, "team_email") }, teamEmailDomain(process.env), appUrl()),
    provision: async (job) => {
      const ws = job.workspace_id;
      if (!ws) return { status: "failed", error: "A provision job needs a workspace." };
      const { result, products } = await provision({
        workspace: async () => {
          const { data, error } = await db.from("workspaces").select("id, name, website").eq("id", ws).maybeSingle();
          if (error) throw new Error(`Could not read the workspace: ${error.message}`);
          return data as { id: string; name: string; website: string | null } | null;
        },
        services: async () => {
          const { data, error } = await db.from("services").select("product, status").eq("workspace_id", ws);
          if (error) throw new Error(`Could not read services: ${error.message}`);
          return (data ?? []) as ServiceRow[];
        },
        partner: (product) => partnerFor(product, process.env, fetch),
        seal,
        save: async (product, patch: ServicePatch) => {
          const row: Record<string, unknown> = { workspace_id: ws, product, ...patch, updated_at: new Date().toISOString() };
          const { error } = await db.from("services").upsert(row, { onConflict: "workspace_id,product" });
          if (error) throw new Error(`Could not save the ${product} service: ${error.message}`);
        },
      });
      // A product that won't fix itself (domain_taken, plan_limit, a 403 or 404) is told to staff now, even while the
      // other product's hiccup keeps the job retrying. When the whole job fails, runJob alerts instead.
      if (result.status === "retry") {
        for (const p of products.filter((x) => x.status === "failed" && !x.retryable)) alert(`Provision for workspace ${ws}: ${p.error}`, job);
      }
      return result;
    },
  };
}

/** A job that gave up. Goes to Sentry when it's set up, and to the server log. */
function alert(message: string, job: Job) {
  console.error(message);
  Sentry.captureMessage(message, { level: "error", tags: { job_kind: job.kind }, extra: { job_id: job.id, workspace_id: job.workspace_id } });
}

/** A problem outside any job (the daily jobs couldn't be queued), or inside a routine's turn. Sentry groups repeats of the same line. */
function warn(message: string, kind = "daily") {
  console.error(message);
  Sentry.captureMessage(message, { level: kind === "daily" ? "error" : "warning", tags: { job_kind: kind } });
}

/** One round of LinkedIn inbox reads (src/lib/linkedin/sync.ts). Null when it couldn't run. */
async function readLinkedIn(db: SupabaseClient) {
  try {
    return await linkedinSync(db);
  } catch (e) {
    warn(`LinkedIn sync: ${e instanceof Error ? e.message : String(e)}`, "linkedin_sync");
    return null;
  }
}

/**
 * LinkedIn sending (src/lib/linkedin/jobs.ts), after the inbox read so a fresh reply is seen before a message goes:
 * the approved invites and messages that are due, the accept sweep, the daily withdraw and the daily canary.
 */
async function sendLinkedIn(db: SupabaseClient, read: Promise<unknown>) {
  await read;
  try {
    const work = await linkedinWork(db, { resend: resendSettings(), log: (m) => warn(m, "linkedin_send") });
    if (work.sends.failed) console.error(`LinkedIn: ${work.sends.failed} sends hit an error this run.`);
    return work;
  } catch (e) {
    warn(`LinkedIn sends: ${e instanceof Error ? e.message : String(e)}`, "linkedin_send");
    return null;
  }
}

async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

export async function POST(request: Request) {
  if (!cronAllowed(request.headers.get("authorization"), process.env.CRON_SECRET)) return Response.json({ error: "Wrong or missing CRON_SECRET." }, { status: 401 });
  const db = adminClient();
  if (!db) return Response.json({ error: "Add SUPABASE_SECRET_KEY to the server's settings." }, { status: 500 });

  // A missing daily job must not stop the jobs that are due, so a problem here is only logged.
  const daily = await db.rpc("queue_daily_jobs");
  if (daily.error) warn(/queue_daily_jobs/.test(daily.error.message) ? "Run supabase/010_expire_trials.sql in Supabase." : `Daily jobs: ${daily.error.message}`);
  const hourly = await db.rpc("queue_hourly_jobs");
  if (hourly.error) warn(/queue_hourly_jobs/.test(hourly.error.message) ? "Run supabase/018_email_log.sql in Supabase." : `Hourly jobs: ${hourly.error.message}`);
  // Routines due this minute in each workspace's time zone, queued once each (supabase/014_routines_skills_memory.sql).
  const routines = await db.rpc("queue_routine_runs");
  if (routines.error) warn(/queue_routine_runs/.test(routines.error.message) ? "Run supabase/014_routines_skills_memory.sql in Supabase." : `Routines: ${routines.error.message}`, "routines");

  // Monday check-ins for active goals, once a week each in the workspace's time zone (supabase/024_goals.sql).
  const checkins = await db.rpc("queue_goal_checkins");
  if (checkins.error) warn(/queue_goal_checkins/.test(checkins.error.message) ? "Run supabase/024_goals.sql in Supabase." : `Goal check-ins: ${checkins.error.message}`, "goal_checkin");

  // An approved change whose call never finished (the server restarted mid-call) is failed, so a person checks it.
  const stale = await db.rpc("fail_stale_approvals", { p_older: STALE_AFTER });
  if (stale.error) warn(/fail_stale_approvals/.test(stale.error.message) ? "Run supabase/013_approvals.sql in Supabase." : `Stale approvals: ${stale.error.message}`);

  // Cyrus's scheduled campaigns, a few emails a minute from each business's own inbox (src/lib/campaignSend.ts).
  try {
    const mail = await sendDue(sendDeps(db));
    if (mail.failed) warn(`Campaigns: ${mail.failed} emails didn't go out this run.`, "campaigns");
  } catch (e) {
    warn(`Campaigns: ${e instanceof Error ? e.message : String(e)}`, "campaigns");
  }

  // Custom domains for live sites: checks the ones still waiting for their DNS records (src/lib/sites/domains.ts).
  try {
    const domains = await checkPending(domainDeps(db, (m) => warn(m, "site_domains")));
    if (domains.failed) warn(`Custom domains: ${domains.failed} checks failed this run.`, "site_domains");
  } catch (e) {
    warn(`Custom domains: ${e instanceof Error ? e.message : String(e)}`, "site_domains");
  }

  // LinkedIn inboxes (supabase/044_linkedin_inbox.sql): the accounts due a read (every 5 minutes, 60 when quiet; only in
  // workspaces with the LinkedIn switch on) are read through their own IPs while the jobs below run. Each read is paced,
  // so it doesn't hold up the queue; a tick that dies leaves the claim to run out in 10 minutes.
  const linkedin = readLinkedIn(db);
  const linkedinSends = sendLinkedIn(db, linkedin);

  const limit = Math.min(50, Math.max(1, Number(new URL(request.url).searchParams.get("limit")) || 10));
  const { data, error } = await db.rpc("claim_jobs", { n: limit, lease: LEASE });
  if (error) {
    await linkedinSends;
    return Response.json({ error: /claim_jobs/.test(error.message) ? "Run supabase/006_jobs.sql in Supabase." : `Queue: ${error.message}` }, { status: 500 });
  }

  const jobs = (data ?? []) as Job[];
  const run = handlers(db);
  const counts = { done: 0, retry: 0, failed: 0 };
  await pool(jobs, CONCURRENCY, async (job) => {
    const out = await runJob(job, run, { now: () => new Date(), alert });
    counts[out.outcome]++;
    if (out.error) console.error(`Job ${job.id} (${job.kind}) ${out.outcome}: ${out.error}`);
    const { error } = await db.from("jobs").update(out.patch).eq("id", job.id);
    // The lease runs out on its own, so a job whose row couldn't be saved comes back later.
    if (error) console.error(`Job ${job.id} could not be saved: ${error.message}`);
  });
  const read = await linkedin;
  await linkedinSends;
  if (read?.failed) console.error(`LinkedIn sync: ${read.failed} of ${read.accounts} inboxes weren't read this run.`);
  return Response.json({ claimed: jobs.length, ...counts }, { headers: { "Cache-Control": "no-store" } });
}
