import * as Sentry from "@sentry/nextjs";
import { adminClient } from "@/lib/serverAuth";
import { telegramConfig } from "@/lib/telegramApi";
import { handleTelegramInbound } from "@/lib/telegramInbound";
import { inboundDeps } from "@/lib/telegramServer";

// Telegram's webhook for messages to our bot (https://chat.morningtelos.com/api/telegram/inbound). deploy/deploy-web.sh
// points the bot here with setWebhook and our secret on every deploy (scripts/telegram-setup.mjs). While TELEGRAM_* is
// empty this answers 503 and does nothing. src/lib/telegramInbound.ts has the rules; the worker's telegram_in job does
// the rest.
export const dynamic = "force-dynamic";

const NOT_READY = 503;
const SERVER_ERROR = 500;

function log(message: string) {
  console.error(message);
  Sentry.captureMessage(message, { level: "warning", tags: { area: "telegram" } });
}

const reply = (status: number, body: string) => new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const config = telegramConfig(process.env);
  if (!config) return reply(NOT_READY, "Telegram is not set up yet.");
  const db = adminClient();
  if (!db) return reply(SERVER_ERROR, "Add SUPABASE_SECRET_KEY to the server's settings.");
  try {
    const out = await handleTelegramInbound({ body: await request.text(), secret: request.headers.get("x-telegram-bot-api-secret-token") }, inboundDeps(db, config));
    // A short reply rides back in the answer, and Telegram sends it for us.
    if ("json" in out) return Response.json(out.json, { status: out.status, headers: { "Cache-Control": "no-store" } });
    return reply(out.status, out.body);
  } catch (e) {
    // Telegram tries again, and queue_telegram() makes sure each message is only queued once.
    log(`Telegram webhook failed: ${e instanceof Error ? e.message : String(e)}`);
    return reply(SERVER_ERROR, "Try again.");
  }
}
