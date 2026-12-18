import * as Sentry from "@sentry/nextjs";
import { adminClient } from "@/lib/serverAuth";
import { twilioConfig } from "@/lib/sms";
import { handleSmsInbound } from "@/lib/smsInbound";
import { inboundDeps } from "@/lib/smsServer";

// Twilio's webhook for texts to the Morning Telos number (https://chat.morningtelos.com/api/sms/inbound). Set it up in
// Twilio: Phone Numbers, the number, Messaging, "A message comes in", Webhook, HTTP POST, this address. With a
// Messaging Service, set it on the service's Integration page instead. While TWILIO_* is empty this answers 404 and
// does nothing. src/lib/smsInbound.ts has the rules; the worker's sms_in job does the rest.
export const dynamic = "force-dynamic";

const OK = 200;
const NOT_FOUND = 404;
const SERVER_ERROR = 500;

function log(message: string) {
  console.error(message);
  Sentry.captureMessage(message, { level: "warning", tags: { area: "sms" } });
}

const reply = (status: number, body: string) =>
  new Response(body, { status, headers: { "Content-Type": status === OK ? "text/xml; charset=utf-8" : "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** The addresses Twilio may have signed: the public one from APP_URL, the one the proxy says, and the one we got. */
function urlsOf(request: Request): string[] {
  const url = new URL(request.url);
  const path = `${url.pathname}${url.search}`;
  const app = process.env.APP_URL?.trim();
  const base = app?.endsWith("/") ? app.slice(0, -1) : app;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") ?? "https";
  return [...new Set([base ? `${base}${path}` : "", host ? `${proto}://${host}${path}` : "", request.url].filter(Boolean))];
}

export async function POST(request: Request) {
  const config = twilioConfig(process.env);
  if (!config) return reply(NOT_FOUND, "Not found.");
  const db = adminClient();
  if (!db) return reply(SERVER_ERROR, "Add SUPABASE_SECRET_KEY to the server's settings.");
  try {
    const params = [...new URLSearchParams(await request.text()).entries()];
    const out = await handleSmsInbound({ urls: urlsOf(request), params, signature: request.headers.get("x-twilio-signature") }, inboundDeps(db, config, log));
    return reply(out.status, out.body);
  } catch (e) {
    // Twilio tries again, and queue_sms() makes sure each text is only queued once.
    log(`Text webhook failed: ${e instanceof Error ? e.message : String(e)}`);
    return reply(SERVER_ERROR, "Try again.");
  }
}
