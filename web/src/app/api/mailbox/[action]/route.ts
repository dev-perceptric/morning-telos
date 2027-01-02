import * as Sentry from "@sentry/nextjs";
import { APP_MESSAGES, appName, TOOLKITS } from "@/lib/composio/catalog";
import { composioOn, connectable, mailboxUser } from "@/lib/composio/composio";
import { connectLink, signState } from "@/lib/composio/connect";
import { isMailApp, MAIL_MESSAGES } from "@/lib/mail";
import { checkNow, draftNow, threadNow } from "@/lib/mailServer";
import { envKeyring } from "@/lib/sealing";
import { adminClient, appOrigin, roleGate } from "@/lib/serverAuth";
import { NEEDS } from "@/lib/workspace";

// The Inbox page's own routes, for the signed-in person's own inbox only (editors and up, since it uses AI credits).
// POST { workspaceId, ... }:
//   connect  { toolkit }   Gmail's or Outlook's sign-in page. It comes back to GET /api/apps/composio, and with
//                          from: "app" on to the iPhone app (mobile/).
//   check                  reads new email now, unless it was read in the last half minute.
//   thread   { threadId }  the whole conversation, read from the inbox now. Its text is never saved.
//   draft    { threadId }  writes a reply draft now and leaves it in the thread. Nothing is sent.
// Sending is its own route: ../send/route.ts.
// Turning sorting and drafts on or off, and disconnecting, go straight to the database under its policies
// (supabase/058_mailboxes.sql).
export const dynamic = "force-dynamic";
export const maxDuration = 120;

function log(message: string) {
  console.error(message);
  Sentry.captureMessage(message, { level: "warning", tags: { area: "mailbox" } });
}

const SAY = { connect: APP_MESSAGES.failed, check: MAIL_MESSAGES.busy, thread: MAIL_MESSAGES.notRead, draft: MAIL_MESSAGES.failed };

const reply = (body: Record<string, unknown>, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  if (action !== "connect" && action !== "check" && action !== "thread" && action !== "draft") return reply({ error: "Unknown action." }, 404);
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const { gate } = roleGate(request, body.workspaceId);
  const who = await gate(NEEDS.connectInbox);
  if (!who.ok) return reply({ error: who.status === 403 ? MAIL_MESSAGES.adminsOnly : who.error }, who.status);
  const ws = String(body.workspaceId);
  const db = adminClient();
  if (!db) return reply({ error: "Add SUPABASE_SECRET_KEY to the server's settings." }, 500);
  if (!composioOn()) return reply({ error: MAIL_MESSAGES.off }, 400);
  try {
    if (action === "check") {
      const out = await checkNow(db, { ws, userId: who.userId }, { log });
      return reply(out.body, out.status);
    }
    if (action === "thread" || action === "draft") {
      const out = await (action === "thread" ? threadNow : draftNow)(db, { ws, userId: who.userId, threadId: String(body.threadId ?? "") }, { log });
      return reply(out.body, out.status);
    }
    if (!isMailApp(body.toolkit)) return reply({ error: APP_MESSAGES.unknown }, 400);
    if (!connectable(TOOLKITS[body.toolkit])) return reply({ error: APP_MESSAGES.notYet(appName(body.toolkit)) }, 400);
    const state = signState(envKeyring(), { ws, user: who.userId, toolkit: body.toolkit, own: true, ...(body.from === "app" ? { phone: true } : {}) });
    const { url } = await connectLink(body.toolkit, mailboxUser(ws, who.userId), `${appOrigin(request)}/api/apps/composio?${new URLSearchParams({ state })}`);
    return reply({ url });
  } catch (e) {
    log(`Mailbox ${action} for workspace ${ws} failed: ${e instanceof Error ? e.message : String(e)}`);
    return reply({ error: SAY[action] }, 502);
  }
}
