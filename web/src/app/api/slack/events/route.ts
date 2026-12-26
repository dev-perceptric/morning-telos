import * as Sentry from "@sentry/nextjs";
import { after } from "next/server";
import { teamClient } from "@/lib/claude";
import { appUrl } from "@/lib/emailKit";
import { adminClient } from "@/lib/serverAuth";
import { slackConfig } from "@/lib/slackApi";
import { handleSlackEvent } from "@/lib/slackInbound";
import { eventDeps, runSlackJob } from "@/lib/slackServer";

// Slack's Event Subscriptions address for our app (https://chat.morningtelos.com/api/slack/events, set in the app's
// settings at api.slack.com). One address for every customer's Slack. While SLACK_* is empty this answers 503 and does
// nothing. src/lib/slackInbound.ts has the rules. Slack wants an answer within 3 seconds, so the team's turn runs after.
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function log(message: string) {
  console.error(message);
  Sentry.captureMessage(message, { level: "warning", tags: { area: "slack" } });
}

const reply = (status: number, body: string) => new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const config = slackConfig(process.env);
  if (!config) return reply(503, "Slack is not set up yet.");
  const db = adminClient();
  if (!db) return reply(500, "Add SUPABASE_SECRET_KEY to the server's settings.");
  try {
    const run = (jobId: number) => runSlackJob(db, jobId, { client: teamClient, log, alert: (m) => log(m) }, appUrl());
    const out = await handleSlackEvent(
      { body: await request.text(), signature: request.headers.get("x-slack-signature"), timestamp: request.headers.get("x-slack-request-timestamp") },
      eventDeps(db, config, run, { client: teamClient, log }),
    );
    const { later } = out;
    if (later) after(() => later().catch((e) => log(`Slack event failed after the answer: ${e instanceof Error ? e.message : String(e)}`)));
    return reply(out.status, out.body);
  } catch (e) {
    // Slack sends it again, and queue_slack() makes sure each message is only queued once.
    log(`Slack event failed: ${e instanceof Error ? e.message : String(e)}`);
    return reply(500, "Try again.");
  }
}
