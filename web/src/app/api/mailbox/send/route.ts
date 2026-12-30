import * as Sentry from "@sentry/nextjs";
import { composioOn } from "@/lib/composio/composio";
import { MAIL_MESSAGES } from "@/lib/mail";
import { adminClient, roleGate } from "@/lib/serverAuth";
import { NEEDS } from "@/lib/workspace";
import { sendReply } from "./sendReply";

// The Inbox page's Send. POST { workspaceId, threadId, text, last }: replies in one of the signed-in person's own
// threads (editors and up). The person's press is the approval. Who it goes to is picked here from the thread itself.
export const dynamic = "force-dynamic";
export const maxDuration = 120;

function log(message: string) {
  console.error(message);
  Sentry.captureMessage(message, { level: "warning", tags: { area: "mailbox" } });
}

const reply = (body: Record<string, unknown>, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const { gate } = roleGate(request, body.workspaceId);
  const who = await gate(NEEDS.connectInbox);
  if (!who.ok) return reply({ error: who.status === 403 ? MAIL_MESSAGES.adminsOnly : who.error }, who.status);
  const ws = String(body.workspaceId);
  const db = adminClient();
  if (!db) return reply({ error: "Add SUPABASE_SECRET_KEY to the server's settings." }, 500);
  if (!composioOn()) return reply({ error: MAIL_MESSAGES.off }, 400);
  try {
    const out = await sendReply(db, { ws, userId: who.userId, threadId: String(body.threadId ?? ""), text: body.text, last: body.last }, { log });
    return reply(out.body, out.status);
  } catch (e) {
    // Only reading the thread or our own database can get here, both before anything was sent.
    log(`Sending a reply for workspace ${ws} failed: ${e instanceof Error ? e.message : String(e)}`);
    return reply({ error: MAIL_MESSAGES.notSent }, 502);
  }
}
