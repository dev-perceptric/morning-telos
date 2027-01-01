import * as Sentry from "@sentry/nextjs";
import { sendDue } from "@/lib/campaignSend";
import { sendDeps } from "@/lib/campaignSendServer";
import type { SupabaseClient } from "@supabase/supabase-js";
import { brandJobHandlers, expireTrialsHandler } from "@/lib/closeoutDb";
import { teamClient } from "@/lib/claude";
import { cronAllowed } from "@/lib/cronAuth";
import { STALE_AFTER } from "@/lib/approvals";
import { goalJobHandlers } from "@/lib/goalsServer";
import type { Handler, Job } from "@/lib/jobs";
import { LEASE, runClaimed, type ClaimedJob } from "@/lib/jobsServer";
import { lifecycleEmailsHandler } from "@/lib/lifecycleDb";
import { mailJobHandlers } from "@/lib/mailServer";
import { meetingJobHandlers } from "@/lib/meetingServer";
import { partnerFor, type Product } from "@/lib/partner";
import { provision, type ServicePatch, type ServiceStatus } from "@/lib/provision";
import { routineJobHandlers } from "@/lib/routinesServer";
import { seal } from "@/lib/sealing";
import { knowledgeJobHandlers } from "@/lib/siteScanDb";
import { adminClient } from "@/lib/serverAuth";
import { appUrl } from "@/lib/emailKit";
import { teamEmailDomain } from "@/lib/teamEmail";
import { teamEmailJobHandlers } from "@/lib/teamEmailServer";
import { smsJobHandlers } from "@/lib/smsServer";
import { slackJobHandlers } from "@/lib/slackServer";
import { telegramJobHandlers } from "@/lib/telegramServer";
import { markWorkerTick } from "@/lib/workerTick";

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
// Ticks may overlap: claim_jobs skips jobs another tick holds, and a job's lease brings it back if a tick dies. After its
// last try, fail_lost_jobs() ends it instead (supabase/068_jobs_and_messages.sql).
// Daily jobs need no cron line of their own: each tick calls queue_daily_jobs() (supabase/010_expire_trials.sql),
// which queues each one once per UTC day. Hourly jobs the same way with queue_hourly_jobs() (018_email_log.sql).
// Routines the same way: queue_routine_runs() queues each due one once. Goal check-ins too: queue_goal_checkins().
// When the worker image (plan: Deploy, morningtelos-worker) lands, it calls this in a loop instead of cron.

export const maxDuration = 300;
export const dynamic = "force-dynamic";

const CONCURRENCY = 4;
/** No new job starts after this long, so a tick ends before the cron's own limit of 280 seconds. */
const CLAIM_FOR_MS = 120_000;
/** Inboxes queued per tick. Other jobs wait behind them, so it stays small. */
const MAILBOXES = 25;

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
    // A text from a member's linked phone: the team answers by text. Every 5 minutes: alerts by text (src/lib/smsInbound.ts).
    ...smsJobHandlers(db, { client: teamClient, log: (m) => warn(m, "sms") }, appUrl()),
    // A message from a member's linked Telegram chat: the team answers there. Every 5 minutes: alerts on Telegram (src/lib/telegramInbound.ts).
    ...telegramJobHandlers(db, { client: teamClient, log: (m) => warn(m, "telegram") }, appUrl()),
    // A Slack message whose turn didn't start or finish right after it came (src/lib/slackInbound.ts).
    ...slackJobHandlers(db, { client: teamClient, log: (m) => warn(m, "slack") }, appUrl()),
    // Every 30 minutes: new call transcripts in Google Meet and Zoom become meeting notes (src/lib/meetingSync.ts).
    ...meetingJobHandlers(db, { log: (m) => warn(m, "meeting_sync") }),
    // Every 5 minutes: each person's own inbox is sorted and gets reply drafts (src/lib/mailSync.ts).
    ...mailJobHandlers(db, { log: (m) => warn(m, "mailbox_sync") }),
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

export async function POST(request: Request) {
  if (!cronAllowed(request.headers.get("authorization"), process.env.CRON_SECRET)) return Response.json({ error: "Wrong or missing CRON_SECRET." }, { status: 401 });
  const db = adminClient();
  if (!db) return Response.json({ error: "Add SUPABASE_SECRET_KEY to the server's settings." }, { status: 500 });

  // A missing daily job must not stop the jobs that are due, so a problem here is only logged.
  const daily = await db.rpc("queue_daily_jobs");
  if (daily.error) warn(/queue_daily_jobs/.test(daily.error.message) ? "Run supabase/010_expire_trials.sql in Supabase." : `Daily jobs: ${daily.error.message}`);
  const hourly = await db.rpc("queue_hourly_jobs");
  if (hourly.error) warn(/queue_hourly_jobs/.test(hourly.error.message) ? "Run supabase/018_email_log.sql in Supabase." : `Hourly jobs: ${hourly.error.message}`);
  // Routines due in each workspace's time zone, queued once each. One that's more than 3 hours late is skipped with a
  // note its owner sees (supabase/071_room_to_grow.sql).
  const routines = await db.rpc("queue_routine_runs");
  if (routines.error) warn(/queue_routine_runs/.test(routines.error.message) ? "Run supabase/014_routines_skills_memory.sql in Supabase." : `Routines: ${routines.error.message}`, "routines");

  // Monday check-ins for active goals, once a week each in the workspace's time zone (supabase/024_goals.sql).
  const checkins = await db.rpc("queue_goal_checkins");
  if (checkins.error) warn(/queue_goal_checkins/.test(checkins.error.message) ? "Run supabase/024_goals.sql in Supabase." : `Goal check-ins: ${checkins.error.message}`, "goal_checkin");

  // Every 30 minutes, each workspace with Google Meet or Zoom connected looks for new transcripts (supabase/048_meeting_notes.sql).
  const meetings = await db.rpc("queue_meeting_checks");
  if (meetings.error) warn(/queue_meeting_checks/.test(meetings.error.message) ? "Run supabase/048_meeting_notes.sql in Supabase." : `Meeting checks: ${meetings.error.message}`, "meeting_sync");

  // Every 5 minutes, each connected inbox reads its new email, a few inboxes a tick (supabase/066_mail_sync.sql).
  const mailboxes = await db.rpc("queue_mailbox_syncs", { p_max: MAILBOXES });
  if (mailboxes.error) warn(mailboxes.error.message.includes("queue_mailbox_syncs") ? "Run supabase/058_mailboxes.sql in Supabase." : `Inboxes: ${mailboxes.error.message}`, "mailbox_sync");

  // Every 5 minutes, while any member has a text alert on, one sms_alerts job (supabase/049_sms.sql).
  const smsAlerts = await db.rpc("queue_sms_alerts");
  if (smsAlerts.error) warn(/queue_sms_alerts/.test(smsAlerts.error.message) ? "Run supabase/049_sms.sql in Supabase." : `Text alerts: ${smsAlerts.error.message}`, "sms");
  // The same for Telegram alerts (supabase/051_telegram.sql).
  const telegramAlerts = await db.rpc("queue_telegram_alerts");
  if (telegramAlerts.error) warn(telegramAlerts.error.message.includes("queue_telegram_alerts") ? "Run supabase/051_telegram.sql in Supabase." : `Telegram alerts: ${telegramAlerts.error.message}`, "telegram");

  // An approved change whose call never finished (the server restarted mid-call) is failed, so a person checks it.
  const stale = await db.rpc("fail_stale_approvals", { p_older: STALE_AFTER });
  if (stale.error) warn(/fail_stale_approvals/.test(stale.error.message) ? "Run supabase/013_approvals.sql in Supabase." : `Stale approvals: ${stale.error.message}`);

  // Telos's scheduled campaigns, a few emails a minute from each business's own inbox (src/lib/campaignSend.ts).
  try {
    const mail = await sendDue(sendDeps(db));
    if (mail.failed) warn(`Campaigns: ${mail.failed} emails didn't go out this run.`, "campaigns");
  } catch (e) {
    warn(`Campaigns: ${e instanceof Error ? e.message : String(e)}`, "campaigns");
  }

  // A job whose last try stopped with the server never comes back on its own, so it's marked as failed here and we hear of it.
  const lost = await db.rpc("fail_lost_jobs");
  if (lost.error) warn(lost.error.message.includes("fail_lost_jobs") ? "Run supabase/068_jobs_and_messages.sql in Supabase." : `Lost jobs: ${lost.error.message}`);
  for (const job of (lost.data ?? []) as Job[]) alert(`Job ${job.id} (${job.kind}${job.workspace_id ? `, workspace ${job.workspace_id}` : ""}) stopped with the server and won't run again on its own.`, job);

  // Finished jobs go after 30 days, a few each tick.
  const old = await db.rpc("clear_old_jobs");
  if (old.error) warn(old.error.message.includes("clear_old_jobs") ? "Run supabase/071_room_to_grow.sql in Supabase." : `Old jobs: ${old.error.message}`);

  // Each lane takes a job only when it can start it, so a job never waits while its hold runs out. The lanes go on until
  // the queue is empty or the time is up, so a long queue doesn't wait for the next tick.
  const until = Date.now() + CLAIM_FOR_MS;
  const run = handlers(db);
  const counts = { claimed: 0, done: 0, retry: 0, failed: 0 };
  let problem = "";
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (Date.now() < until) {
      const { data, error } = await db.rpc("claim_jobs", { n: 1, lease: LEASE });
      if (error) problem = error.message;
      else markWorkerTick();
      const job = ((data ?? []) as ClaimedJob[])[0];
      if (!job) return;
      counts.claimed++;
      const out = await runClaimed(db, job, run, alert);
      counts[out.outcome]++;
      if (out.error) console.error(`Job ${job.id} (${job.kind}) ${out.outcome}: ${out.error}`);
    }
  }));
  if (problem) return Response.json({ error: /claim_jobs/.test(problem) ? "Run supabase/006_jobs.sql in Supabase." : `Queue: ${problem}` }, { status: 500 });
  return Response.json(counts, { headers: { "Cache-Control": "no-store" } });
}
