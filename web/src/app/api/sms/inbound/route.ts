import * as Sentry from "@sentry/nextjs";
import { after } from "next/server";
import { teamClient } from "@/lib/claude";
import { appUrl } from "@/lib/emailKit";
import { runNow } from "@/lib/jobsServer";
import { adminClient } from "@/lib/serverAuth";
import { telnyxConfig } from "@/lib/sms";
import { handleSmsInbound } from "@/lib/smsInbound";
import { inboundDeps, smsJobHandlers } from "@/lib/smsServer";

// Telnyx's webhook for texts to the Morning Telos number (https://chat.morningtelos.com/api/sms/inbound). Set it up in
// the Telnyx portal: Messaging, the messaging profile the number is in, Inbound, "Send a webhook to this URL", this
// address, API version 2. While TELNYX_* is empty this answers 404 and does nothing. src/lib/smsInbound.ts has the
// rules. Telnyx wants an answer within 10 seconds, so the sms_in job runs after it, and the worker picks up what's left.
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const NOT_FOUND = 404;
const SERVER_ERROR = 500;

function log(message: string) {
  console.error(message);
  Sentry.captureMessage(message, { level: "warning", tags: { area: "sms" } });
}

const reply = (status: number, body: string) => new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const config = telnyxConfig(process.env);
  if (!config) return reply(NOT_FOUND, "Not found.");
  const db = adminClient();
  if (!db) return reply(SERVER_ERROR, "Add SUPABASE_SECRET_KEY to the server's settings.");
  try {
    // The signature covers the exact bytes Telnyx sent, so the body is read as text, never parsed and rebuilt first.
    const body = await request.text();
    const run = (id: string, ws: string) => runNow(db, "sms_in", { workspace_id: ws, "payload->>message_sid": id }, smsJobHandlers(db, { client: teamClient, log }, appUrl()), (m) => log(m));
    const out = await handleSmsInbound(
      { body, signature: request.headers.get("telnyx-signature-ed25519"), timestamp: request.headers.get("telnyx-timestamp") },
      inboundDeps(db, config, log, run),
    );
    const { later } = out;
    if (later) after(() => later().catch((e) => log(`A text wasn't answered right away: ${e instanceof Error ? e.message : String(e)}`)));
    return reply(out.status, out.body);
  } catch (e) {
    // Telnyx tries again, and queue_sms() makes sure each text is only queued once.
    log(`Text webhook failed: ${e instanceof Error ? e.message : String(e)}`);
    return reply(SERVER_ERROR, "Try again.");
  }
}
