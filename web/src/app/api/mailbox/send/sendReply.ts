// The one place that sends a person's email: a reply they wrote or checked on the Inbox page, after they press Send.
// Nothing in the worker or in Telos's tools may load this file (tests/mail.test.ts checks who imports it).
// The server reads the thread again and picks who the reply goes to, so the browser can't choose an address.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { rateLimiter } from "@/lib/chat";
import { AppSetupError, needsReconnect, runTool } from "@/lib/composio/actions";
import { mailboxUser } from "@/lib/composio/composio";
import { MAIL_MESSAGES, MAX_REPLY, openThread, replyTarget, type Mail, type MailApp } from "@/lib/mail";
import { mailDeps, ownThread, signedOut } from "@/lib/mailServer";
import { readThread } from "@/lib/mailSync";

/** The only action each app may run here. */
export const SEND_ACTION = { gmail: "GMAIL_REPLY_TO_THREAD", outlook: "OUTLOOK_REPLY_EMAIL" } as const satisfies Record<MailApp, string>;

const HOUR_MS = 3_600_000;
export const REPLIES_PER_HOUR = 60;
const limited = rateLimiter(REPLIES_PER_HOUR, HOUR_MS);
/** Threads with a reply on its way, so a second press can't send it twice. */
const sending = new Set<string>();

type Answer = { status: number; body: Record<string, unknown> };
const no = (status: number, error: string): Answer => ({ status, body: { error } });

const argsFor = (app: MailApp, thread: string, target: { mail: Mail; to: string }, text: string): Record<string, unknown> =>
  app === "gmail"
    ? // No Gmail signature is added, so what goes out is what the person read.
      { user_id: "me", thread_id: thread, recipient_email: target.to, message_body: text, is_html: false, include_signature: false }
    : { user_id: "me", message_id: target.mail.id, comment: text, is_html: false };

/** Sends the reply. `last` is the newest message the person saw: if there's a newer one, nothing is sent. */
export async function sendReply(db: SupabaseClient, q: { ws: string; userId: string; threadId: string; text: unknown; last: unknown }, o: { log: (m: string) => void }): Promise<Answer> {
  const text = typeof q.text === "string" ? q.text.trim() : "";
  if (!text) return no(400, MAIL_MESSAGES.empty);
  if (text.length > MAX_REPLY) return no(400, MAIL_MESSAGES.tooLong);
  const own = await ownThread(db, q);
  if ("no" in own) return own.no;
  const { box, thread } = own;
  const key = `${box.id}:${thread}`;
  if (sending.has(key)) return no(409, MAIL_MESSAGES.sending);
  if (limited(q.userId)) return no(429, MAIL_MESSAGES.tooMany);
  sending.add(key);
  try {
    const mails = await readThread(box, thread, mailDeps(db, box, o).run);
    const open = openThread(mails);
    const target = replyTarget(mails);
    if (!target) return no(400, MAIL_MESSAGES.noReply);
    if (open.last !== q.last) return no(409, MAIL_MESSAGES.newer);
    try {
      // One try only: after a timeout the email may have gone out, and a second try would send it twice.
      await runTool({ toolkit: box.toolkit, account: box.composio_account, user: mailboxUser(box.workspace_id, box.user_id) }, SEND_ACTION[box.toolkit], argsFor(box.toolkit, thread, target, text), { tries: 1 });
    } catch (e) {
      if (needsReconnect(e)) throw e;
      o.log(`Sending a reply from mailbox ${box.id} failed: ${e instanceof Error ? e.message : String(e)}`);
      return no(502, e instanceof AppSetupError ? MAIL_MESSAGES.notSent : MAIL_MESSAGES.unsure);
    }
    // It went out, so a problem from here on never says it didn't. The next read swaps the label.
    const now = new Date().toISOString();
    const saved = await Promise.all([
      db.from("mail_threads").update({ draft: null, draft_state: "none", updated_at: now }).eq("mailbox_id", box.id).eq("external_id", thread),
      db.from("mailboxes").update({ next_sync_at: now }).eq("id", box.id),
    ]);
    for (const r of saved) if (r.error) o.log(`A sent reply in mailbox ${box.id} wasn't noted: ${r.error.message}`);
    return { status: 200, body: { ok: true, to: target.to, draftThere: open.draftThere } };
  } catch (e) {
    if (needsReconnect(e)) return signedOut(db, box);
    throw e;
  } finally {
    sending.delete(key);
  }
}
