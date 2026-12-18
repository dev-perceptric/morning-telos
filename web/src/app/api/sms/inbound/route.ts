import * as Sentry from "@sentry/nextjs";
import { adminClient } from "@/lib/serverAuth";
import { telnyxConfig } from "@/lib/sms";
import { handleSmsInbound } from "@/lib/smsInbound";
import { inboundDeps } from "@/lib/smsServer";

// Telnyx's webhook for texts to the Morning Telos number (https://chat.morningtelos.com/api/sms/inbound). Set it up in
// the Telnyx portal: Messaging, the messaging profile the number is in, Inbound, "Send a webhook to this URL", this
// address, API version 2. While TELNYX_* is empty this answers 404 and does nothing. src/lib/smsInbound.ts has the
// rules; the worker's sms_in job does the rest.
export const dynamic = "force-dynamic";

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
    const out = await handleSmsInbound(
      { body, signature: request.headers.get("telnyx-signature-ed25519"), timestamp: request.headers.get("telnyx-timestamp") },
      inboundDeps(db, config, log),
    );
    return reply(out.status, out.body);
  } catch (e) {
    // Telnyx tries again, and queue_sms() makes sure each text is only queued once.
    log(`Text webhook failed: ${e instanceof Error ? e.message : String(e)}`);
    return reply(SERVER_ERROR, "Try again.");
  }
}
