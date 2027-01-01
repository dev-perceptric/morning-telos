// Sends Telos's scheduled campaigns from the business's own Gmail or Outlook, a few at a time. The worker calls
// sendDue every minute (src/app/api/worker/route.ts). Each run sends at most PER_RUN emails per campaign and keeps
// each inbox under its daily limit (campaigns.ts DAILY_LIMIT), so a big list goes out over a day or more. Every email
// ends with the footer (mailing address and unsubscribe link). campaign_sends keeps who got it: each person is marked
// before their email goes, so no one gets it twice, even if a run stops halfway or two runs overlap.
// Pure: the database and Composio come in as deps (campaignSendServer.ts).
import { batchSize, emailFor, footer, type Campaign } from "./campaigns.ts";

export type DueCampaign = Pick<Campaign, "id" | "subject" | "body" | "list" | "status" | "from_app"> & { workspace_id: string };
export type NextContact = { id: string; email: string; name: string; token: string };
type App = "gmail" | "outlook";

export type SendDeps = {
  /** Campaigns scheduled or sending whose time has come, taking turns between workspaces. */
  due: () => Promise<DueCampaign[]>;
  /** Notes that these had their turn. */
  checked: (ids: string[]) => Promise<void>;
  /** The workspace's connected inbox, Gmail first, or null. */
  inbox: (ws: string) => Promise<App | null>;
  /** The business's name and mailing address for the footer, or null without an address. */
  sender: (ws: string) => Promise<{ business: string; address: string } | null>;
  /** Campaign emails this workspace sent in the last 24 hours. */
  sentToday: (ws: string, sinceIso: string) => Promise<number>;
  /** Moves a scheduled campaign to sending, unless the person stopped it first. */
  start: (id: string, app: App) => Promise<void>;
  next: (campaignId: string, n: number) => Promise<NextContact[]>;
  /** Marks one person before their email goes. False when another run has them, they left, or the campaign was stopped. */
  claim: (campaignId: string, contactId: string) => Promise<boolean>;
  /**
   * Sends one email. Throws with a plain reason when it can't. `stop` on the error means the inbox can't send at all,
   * and `unsure` means it may have gone out.
   */
  send: (ws: string, app: App, to: string, subject: string, body: string) => Promise<void>;
  /** Saves how it went, for the person and in the campaign's count. */
  settle: (campaignId: string, contactId: string, status: "sent" | "failed", error: string | null) => Promise<void>;
  /** Takes the mark off a person whose email never went, so a later run sends it. */
  release: (campaignId: string, contactId: string) => Promise<void>;
  /** Everyone on the list had their turn. False when the person stopped it first. */
  finish: (id: string) => Promise<boolean>;
  unsubscribeUrl: (token: string) => string;
  log: (message: string) => void;
  now?: () => number;
};

/** Campaigns that may send in one run, and how long a run may take, so the worker's other jobs aren't kept waiting. */
export const CAMPAIGNS_PER_RUN = 20;
const RUN_MS = 45_000;

/** True when the inbox itself can't send (sign-in gone, limit reached), so the rest of this run is skipped. */
export const stops = (e: unknown) => Boolean((e as { stop?: boolean })?.stop);
const isUnsure = (e: unknown) => Boolean((e as { unsure?: boolean })?.unsure);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

export async function sendDue(d: SendDeps): Promise<{ sent: number; failed: number; finished: number }> {
  const clock = d.now ?? Date.now;
  const began = clock();
  const since = new Date(began - 86_400_000).toISOString();
  const today = new Map<string, number>();
  const blocked = new Set<string>();
  const out = { sent: 0, failed: 0, finished: 0 };

  async function one(c: DueCampaign): Promise<number> {
    const ws = c.workspace_id;
    if (blocked.has(ws)) return 0;
    const app = c.from_app ?? (await d.inbox(ws));
    const who = await d.sender(ws);
    // No inbox or no address yet: it waits, and goes out once they're set.
    if (!app || !who) return 0;
    if (!today.has(ws)) today.set(ws, await d.sentToday(ws, since));
    const n = batchSize(app, today.get(ws)!);
    if (!n) return 0;
    if (c.status === "scheduled") await d.start(c.id, app);
    const list = await d.next(c.id, n);
    let tried = 0;
    for (const contact of list) {
      if (!(await d.claim(c.id, contact.id))) continue;
      const email = emailFor(contact, c, footer(who.business, who.address, d.unsubscribeUrl(contact.token)));
      try {
        await d.send(ws, app, contact.email, email.subject, email.body);
      } catch (e) {
        if (stops(e) || isUnsure(e)) {
          blocked.add(ws);
          d.log(`Campaign ${c.id}: ${stops(e) ? "the inbox can't send right now" : "one email may or may not have gone out"}: ${errText(e)}`);
          // An unsure one keeps its mark, so it's never sent again, and a person checks it.
          if (stops(e)) await d.release(c.id, contact.id);
          return stops(e) ? tried : tried + 1;
        }
        await d.settle(c.id, contact.id, "failed", errText(e));
        out.failed++;
        tried++;
        continue;
      }
      today.set(ws, today.get(ws)! + 1);
      out.sent++;
      tried++;
      await d.settle(c.id, contact.id, "sent", null);
    }
    if (list.length < n && (await d.finish(c.id))) out.finished++;
    return tried;
  }

  const seen: string[] = [];
  let active = 0;
  for (const c of await d.due()) {
    if (active >= CAMPAIGNS_PER_RUN || clock() - began > RUN_MS) break;
    seen.push(c.id);
    // One campaign's problem never holds up the others.
    try {
      if (await one(c)) active++;
    } catch (e) {
      d.log(`Campaign ${c.id} stopped for this run: ${errText(e)}`);
    }
  }
  if (seen.length) await d.checked(seen);
  return out;
}
