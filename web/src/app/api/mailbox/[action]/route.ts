import * as Sentry from "@sentry/nextjs";
import { APP_MESSAGES, appName, TOOLKITS } from "@/lib/composio/catalog";
import { composioOn, connectable, mailboxUser } from "@/lib/composio/composio";
import { connectLink, signState } from "@/lib/composio/connect";
import { isMailApp, MAIL_MESSAGES } from "@/lib/mail";
import { draftNow } from "@/lib/mailServer";
import { envKeyring } from "@/lib/sealing";
import { adminClient, appOrigin, roleGate, signedInUser } from "@/lib/serverAuth";
import { isStaff } from "@/lib/staff";
import { NEEDS } from "@/lib/workspace";

// The Inbox page's own routes, for the signed-in person's own inbox only (editors and up, since it uses AI credits).
// POST { workspaceId, ... }:
//   connect  { toolkit }   Gmail's or Outlook's sign-in page. It comes back to GET /api/apps/composio.
//   draft    { threadId }  writes a reply draft now and leaves it in the thread. Nothing is sent.
// Only Morning Telos staff (STAFF_EMAILS) for now, while we try it on real inboxes.
// Turning sorting and drafts on or off, and disconnecting, go straight to the database under its policies
// (supabase/058_mailboxes.sql).
export const dynamic = "force-dynamic";
export const maxDuration = 120;

function log(message: string) {
  console.error(message);
  Sentry.captureMessage(message, { level: "warning", tags: { area: "mailbox" } });
}

const reply = (body: Record<string, unknown>, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  if (action !== "connect" && action !== "draft") return reply({ error: "Unknown action." }, 404);
  if (!isStaff(await signedInUser(request), process.env.STAFF_EMAILS)) return reply({ error: "Unknown action." }, 404);
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const { gate } = roleGate(request, body.workspaceId);
  const who = await gate(NEEDS.connectInbox);
  if (!who.ok) return reply({ error: who.status === 403 ? MAIL_MESSAGES.adminsOnly : who.error }, who.status);
  const ws = String(body.workspaceId);
  const db = adminClient();
  if (!db) return reply({ error: "Add SUPABASE_SECRET_KEY to the server's settings." }, 500);
  if (!composioOn()) return reply({ error: MAIL_MESSAGES.off }, 400);
  try {
    if (action === "draft") {
      const out = await draftNow(db, { ws, userId: who.userId, threadId: String(body.threadId ?? "") }, { log });
      return reply(out.body, out.status);
    }
    if (!isMailApp(body.toolkit)) return reply({ error: APP_MESSAGES.unknown }, 400);
    if (!connectable(TOOLKITS[body.toolkit])) return reply({ error: APP_MESSAGES.notYet(appName(body.toolkit)) }, 400);
    const state = signState(envKeyring(), { ws, user: who.userId, toolkit: body.toolkit, own: true });
    const { url } = await connectLink(body.toolkit, mailboxUser(ws, who.userId), `${appOrigin(request)}/api/apps/composio?${new URLSearchParams({ state })}`);
    return reply({ url });
  } catch (e) {
    log(`Mailbox ${action} for workspace ${ws} failed: ${e instanceof Error ? e.message : String(e)}`);
    return reply({ error: action === "draft" ? MAIL_MESSAGES.failed : APP_MESSAGES.failed }, 502);
  }
}
