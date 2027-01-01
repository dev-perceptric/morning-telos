// The database and Composio behind Telos's campaigns (src/lib/campaignSend.ts, src/lib/emailWork.ts). Server only.
import type { SupabaseClient } from "@supabase/supabase-js";
import * as Sentry from "@sentry/nextjs";
import { cleanAddress } from "./campaigns.ts";
import type { DueCampaign, NextContact, SendDeps } from "./campaignSend.ts";
import { AppSetupError, needsReconnect, runTool, unsure, unsureText } from "./composio/actions.ts";
import { composioOn, composioUser } from "./composio/composio.ts";
import { connectionsOf, markReconnect } from "./composio/store.ts";
import { appUrl } from "./emailKit.ts";

export function log(message: string) {
  console.error(message);
  Sentry.captureMessage(message, { level: "warning", tags: { area: "campaigns" } });
}

const must = <T,>(r: { data: T | null; error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};

type App = "gmail" | "outlook";

/** The workspace's connected inbox, Gmail first. */
export async function inboxOf(db: SupabaseClient, ws: string): Promise<App | null> {
  const rows = (await connectionsOf(db, ws)).filter((c) => c.status === "active");
  return rows.some((c) => c.toolkit === "gmail") ? "gmail" : rows.some((c) => c.toolkit === "outlook") ? "outlook" : null;
}

/** The business's name and Telos's mailing address (agent_prefs.settings.mail_address), or null without an address. */
export async function senderOf(db: SupabaseClient, ws: string): Promise<{ business: string; address: string } | null> {
  const [w, p] = await Promise.all([
    db.from("workspaces").select("name").eq("id", ws).maybeSingle(),
    db.from("agent_prefs").select("settings").eq("workspace_id", ws).eq("agent", "email").maybeSingle(),
  ]);
  const address = cleanAddress((p.data as { settings?: Record<string, unknown> } | null)?.settings?.mail_address);
  const business = (w.data as { name?: string } | null)?.name ?? "";
  return address && business ? { business, address } : null;
}

/** The inbox's own sending limit, in Gmail's, Outlook's or Composio's words. */
const LIMIT = /\b(limit|quota)s?\b|too ?many|(rate|message) ?limit/i;
/** What runTool says when Composio turns down the server's key: nothing can go out, and it isn't the contact's fault. */
const SERVER_OFF = /^Apps aren't working/;

/**
 * Sends one plain email from the workspace's own inbox. Tried once, so nobody gets it twice. An error with `stop` means
 * the inbox can't send at all, and one with `unsure` means the email may have gone out.
 */
export async function sendOne(db: SupabaseClient, ws: string, app: App, to: string, subject: string, body: string): Promise<void> {
  if (!composioOn()) throw Object.assign(new Error("Apps aren't set up on the server yet."), { stop: true });
  const row = (await connectionsOf(db, ws)).find((c) => c.toolkit === app && c.status === "active");
  if (!row) throw Object.assign(new Error(`Connect ${app === "gmail" ? "Gmail" : "Outlook"} in Settings, Apps.`), { stop: true });
  const conn = { toolkit: app, account: row.composio_account, user: composioUser(ws) };
  const args = app === "gmail" ? { recipient_email: to, subject, body, is_html: false } : { to, subject, body, is_html: false };
  try {
    await runTool(conn, app === "gmail" ? "GMAIL_SEND_EMAIL" : "OUTLOOK_SEND_EMAIL", args, { tries: 1 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (needsReconnect(e)) {
      await markReconnect(db, ws, app, msg, conn.account).catch(() => {});
      throw Object.assign(new Error(msg), { stop: true });
    }
    if (unsure(e)) throw Object.assign(new Error(unsureText(app)), { unsure: true });
    if ((e as { status?: number }).status === 429 || LIMIT.test(msg) || SERVER_OFF.test(msg)) throw Object.assign(new Error(msg), { stop: true });
    // A refusal is about this one email, like a bad address. Anything else gave no clear answer.
    throw e instanceof AppSetupError ? e : Object.assign(new Error(unsureText(app)), { unsure: true });
  }
}

/** Campaigns one run looks at. More than it sends, so the ones that are waiting for something don't use up the turns. */
const LOOK_AT = 100;

export function sendDeps(db: SupabaseClient): SendDeps {
  return {
    due: async () => must(await db.rpc("due_campaigns", { p_n: LOOK_AT })) as DueCampaign[],
    checked: async (ids) => {
      must(await db.from("campaigns").update({ checked_at: new Date().toISOString() }).in("id", ids));
    },
    inbox: (ws) => inboxOf(db, ws),
    sender: (ws) => senderOf(db, ws),
    sentToday: async (ws, since) => {
      const { count, error } = await db.from("campaign_sends").select("contact_id", { count: "exact", head: true }).eq("workspace_id", ws).in("status", ["sending", "sent"]).gte("at", since);
      if (error) throw new Error(error.message);
      return count ?? 0;
    },
    start: async (id, app) => {
      must(await db.from("campaigns").update({ status: "sending", from_app: app, updated_at: new Date().toISOString() }).eq("id", id).eq("status", "scheduled"));
    },
    next: async (id, n) => must(await db.rpc("next_campaign_contacts", { p_campaign: id, p_n: n })) as NextContact[],
    claim: async (campaign, contact) => must(await db.rpc("claim_campaign_send", { p_campaign: campaign, p_contact: contact })) === true,
    send: (ws, app, to, subject, body) => sendOne(db, ws, app, to, subject, body),
    settle: async (campaign, contact, status, error) => {
      must(await db.rpc("settle_campaign_send", { p_campaign: campaign, p_contact: contact, p_status: status, p_error: error }));
    },
    release: async (campaign, contact) => {
      must(await db.from("campaign_sends").delete().eq("campaign_id", campaign).eq("contact_id", contact).eq("status", "sending"));
    },
    finish: async (id) => {
      const rows = must(await db.from("campaigns").update({ status: "sent", updated_at: new Date().toISOString() }).eq("id", id).eq("status", "sending").select("id"));
      return (rows as unknown[]).length > 0;
    },
    unsubscribeUrl: (token) => `${appUrl()}/api/unsubscribe?t=${token}`,
    log,
  };
}
