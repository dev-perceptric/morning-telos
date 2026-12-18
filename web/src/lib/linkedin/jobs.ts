import "server-only";
// The worker's LinkedIn sending jobs beside the inbox sync (supabase/045_linkedin_send.sql), ported from Omniscient's
// src/lib/linkedin/jobs.ts and stepDeps.ts. The worker calls linkedinWork on every tick (about once a minute):
//   * linkedinSends: the approved invites and messages that are due (linkedin_send_claim), each run by send.ts.
//   * linkedinAccepts: each live account in a workspace with LinkedIn on, every 2 hours (12 when none of its invites
//     waits for an answer), reads its newest connections and marks the invites that were accepted.
//   * linkedinWithdraw: once a day per account, counts its pending invites (Settings warns past 200) and, when sending
//     is really on, withdraws Midas's invites older than the workspace's setting (28 days unless changed), at most 10
//     a run and 50 a day.
//   * linkedinCanary: once a day, when LINKEDIN_CANARY_ACCOUNT names an internal account, one /me read and one inbox
//     page, so our staff hear LinkedIn changed something before customers see failures.
// Owners hear about an account (restricted, invites paused) through linkedin_notice: a line on Home and an email.

import type { SupabaseClient } from "@supabase/supabase-js";
import { sendBuilt, type ResendDeps } from "../email.ts";
import { linkedinCanaryEmail, linkedinNoticeEmail } from "../emails.ts";
import { appUrl } from "../emailKit.ts";
import { staffEmails } from "../staff.ts";
import { openAccount, type ClaimedAccount } from "./account.ts";
import { allSentInvites, findConversationWith, getProfile, isInviteNote, listConversations, listRecentConnections, messagesSince, sendInvite, sendMessage, withdrawInvite } from "./client.ts";
import { LinkedInError } from "./errors.ts";
import { linkedinLiveEnv, sendsForReal } from "./live.ts";
import { messageText } from "./mappers.ts";
import { runSend, type LinkedInSender, type Outcome, type SendDeps, type SendLoad } from "./send.ts";
import { getMe, sessionOf, type Account, type Fetcher } from "./transport.ts";

/** Sends run per worker tick; each is paced on LinkedIn, so a few at a time. */
export const SENDS_PER_TICK = 4;
/** Accounts swept per worker tick. */
const ACCOUNTS_PER_TICK = 2;
/** Connection pages read per sweep, newest first. */
const CONNECTION_PAGES = 4;
/** Withdrawals per run and per day, per account. */
export const WITHDRAW_PER_RUN = 10;
export const WITHDRAW_PER_DAY = 50;

type Rpc = { data: unknown; error: { message: string } | null };
export type JobOptions = { env?: NodeJS.ProcessEnv; fetcher?: Fetcher; now?: () => number; rand?: () => number; resend?: ResendDeps; log?: (message: string) => void };

function errorName(e: unknown): string {
  if (e instanceof LinkedInError) return e.kind;
  return e instanceof Error ? e.name : "error";
}
/** Runs one item after another (each paced on LinkedIn), adding up what each returns. */
const inTurn = <T,>(items: T[], fn: (item: T) => Promise<number>) => items.reduce<Promise<number>>(async (prior, item) => (await prior) + (await fn(item)), Promise.resolve(0));
const list = <T,>(r: Rpc): T[] => (Array.isArray(r.data) ? (r.data as T[]) : []);
const ids = (r: Rpc): string[] => list<unknown>(r).map((x) => (typeof x === "string" ? x : String(Object.values(x as Record<string, unknown>)[0] ?? "")));

/** An account's sealed session and IP, opened for the server, or null when it has none (linkedin_open, 045). */
export async function openForSending(db: SupabaseClient, accountId: string, o: JobOptions = {}): Promise<Account | null> {
  const { data, error } = await db.rpc("linkedin_open", { p_account: accountId });
  if (error) throw new Error(`linkedin_open: ${error.message}`);
  const row = (Array.isArray(data) ? data[0] : data) as ClaimedAccount | null | undefined;
  return row ? openAccount(db, row, { env: o.env, fetcher: o.fetcher }) : null;
}

/** The chat with one member since `since`: a message the owner typed by hand, and how many the lead sent. */
export async function chatSince(acc: Account, input: { memberId: string; ours: Set<string>; notes: string[]; since: number }) {
  const conversationUrn = await findConversationWith(acc, input.memberId);
  if (!conversationUrn) return { conversationUrn: null, manual: false, inbound: 0 };
  const history = (await messagesSince(acc, conversationUrn, input.since)).filter((m) => !m.event && !m.deleted && Boolean(messageText(m)));
  const manual = history.some((m) => m.fromSelf && !input.ours.has(m.id) && !isInviteNote(m.text, input.notes));
  return { conversationUrn, manual, inbound: history.filter((m) => !m.fromSelf).length };
}

/** One account's LinkedIn calls for send.ts. */
export function senderOf(acc: Account): LinkedInSender {
  return {
    profile: async (identifier) => {
      const p = await getProfile(acc, identifier);
      return { memberId: p.memberId, connected: p.distance ? p.distance === "DISTANCE_1" : null };
    },
    invite: (memberId, note) => sendInvite(acc, memberId, note),
    message: (input) => sendMessage(acc, input),
    history: (input) => chatSince(acc, input),
  };
}

/** Tells the account's owner and the workspace's owners and admins: a line on Home, and an email when it is new. */
async function notice(db: SupabaseClient, accountId: string, text: string, o: JobOptions) {
  const r = await db.rpc("linkedin_notice", { p_account: accountId, p_text: text });
  if (r.error) throw new Error(`linkedin_notice: ${r.error.message}`);
  const to = list<unknown>(r).map((x) => (typeof x === "string" ? x : String(Object.values(x as Record<string, unknown>)[0] ?? ""))).filter(Boolean);
  if (!to.length || !o.resend?.key) return;
  const { data } = await db.from("linkedin_accounts").select("workspace_id").eq("id", accountId).maybeSingle();
  const ws = (data as { workspace_id?: string } | null)?.workspace_id;
  const { data: w } = ws ? await db.from("workspaces").select("name").eq("id", ws).maybeSingle() : { data: null };
  const workspace = String((w as { name?: string } | null)?.name ?? "");
  await Promise.all(to.map((email) => sendBuilt([email], linkedinNoticeEmail({ email, workspace, appUrl: appUrl() }, text), o.resend!).catch((e) => o.log?.(`LinkedIn notice email failed: ${errorName(e)}`))));
}

/** What send.ts needs on the server. */
export function sendDeps(db: SupabaseClient, o: JobOptions = {}): SendDeps {
  const env = o.env ?? process.env;
  return {
    live: (workspaceLive) => sendsForReal(workspaceLive, env),
    open: async (accountId) => {
      const acc = await openForSending(db, accountId, o);
      return acc ? senderOf(acc) : null;
    },
    notify: (accountId, text) => notice(db, accountId, text, o),
  };
}

export type SendCounts = Record<Outcome, number> & { failed: number };
const NO_SENDS: SendCounts = { sent: 0, done: 0, dry: 0, waiting: 0, ended: 0, lost: 0, failed: 0 };

/** One round of approved sends: claims the due ones and runs each in turn. */
export async function linkedinSends(db: SupabaseClient, o: JobOptions = {}): Promise<SendCounts> {
  const claim = await db.rpc("linkedin_send_claim", { p_limit: SENDS_PER_TICK });
  if (claim.error) {
    o.log?.(`LinkedIn send claim failed: ${claim.error.message}`);
    return NO_SENDS;
  }
  const rows = list<{ send_id: string; claim_id: string }>(claim);
  const deps = sendDeps(db, o);
  return rows.reduce<Promise<SendCounts>>(async (prior, row) => {
    const done = await prior;
    try {
      const loaded = await db.rpc("linkedin_send_load", { p_send: row.send_id, p_claim: row.claim_id });
      if (loaded.error) throw new Error(`linkedin_send_load: ${loaded.error.message}`);
      if (!loaded.data) return { ...done, lost: done.lost + 1 };
      const out = await runSend({ rpc: (fn, args) => db.rpc(fn, args), deps, now: o.now ?? Date.now, rand: o.rand ?? Math.random, claim: row.claim_id, load: loaded.data as SendLoad });
      return { ...done, [out]: done[out] + 1 };
    } catch (e) {
      // The claim runs out in 10 minutes and it is tried again; a send that was already 'sending' turns 'unknown'.
      o.log?.(`LinkedIn send ${row.send_id} failed: ${e instanceof Error ? e.message : String(e)}`);
      return { ...done, failed: done.failed + 1 };
    }
  }, Promise.resolve(NO_SENDS));
}

/** One account's accept sweep: how many invites were accepted. */
async function sweepAccount(db: SupabaseClient, accountId: string, o: JobOptions): Promise<number> {
  const waiting = new Set(ids(await db.rpc("linkedin_invites_waiting", { p_account: accountId })).filter(Boolean));
  if (!waiting.size) return 0;
  const acc = await openForSending(db, accountId, o);
  if (!acc) return 0;
  const read = async (start: number, left: number, seen: string[]): Promise<string[]> => {
    const page = await listRecentConnections(acc, start);
    const all = [...seen, ...page.items.map((c) => c.memberId).filter((m) => waiting.has(m))];
    return page.next !== null && left > 1 ? read(page.next, left - 1, all) : all;
  };
  const seen = await read(0, CONNECTION_PAGES, []);
  if (!seen.length) return 0;
  const r = await db.rpc("linkedin_accepts_record", { p_account: accountId, p_members: [...new Set(seen)] });
  if (r.error) throw new Error(r.error.message);
  return Number(r.data) || 0;
}

export async function linkedinAccepts(db: SupabaseClient, o: JobOptions = {}): Promise<number> {
  const claim = await db.rpc("linkedin_accept_claim", { p_limit: ACCOUNTS_PER_TICK });
  if (claim.error) return 0;
  return inTurn(ids(claim), async (id) => {
    try {
      return await sweepAccount(db, id, o);
    } catch (e) {
      // The next sweep reads again; a sign-out was marked by the transport's hook.
      o.log?.(`LinkedIn accept sweep failed: ${errorName(e)} ${id}`);
      return 0;
    }
  });
}

const STOPS = new Set(["reconnect", "restricted", "rate_limited"]);
type WithdrawRow = { account_id: string; withdraw_days: number; withdrawn_today: number };

async function withdrawAccount(db: SupabaseClient, row: WithdrawRow, live: boolean, o: JobOptions): Promise<number> {
  const acc = await openForSending(db, row.account_id, o);
  if (!acc) return 0;
  const sent = await allSentInvites(acc);
  if (sent.complete) await db.rpc("linkedin_pending_set", { p_account: row.account_id, p_count: sent.items.length });
  const room = Math.min(WITHDRAW_PER_RUN, WITHDRAW_PER_DAY - row.withdrawn_today);
  if (!live || room <= 0) return 0;
  const due = new Set(ids(await db.rpc("linkedin_withdraw_due", { p_account: row.account_id, p_days: row.withdraw_days })).filter(Boolean));
  const pick = sent.items.filter((i) => i.memberId && due.has(i.memberId)).slice(0, room);
  const state = { stop: false };
  return inTurn(pick, async (inv) => {
    if (state.stop) return 0;
    try {
      await withdrawInvite(acc, inv.id);
      await db.rpc("linkedin_withdrawn", { p_account: row.account_id, p_member: inv.memberId });
      return 1;
    } catch (e) {
      // One refused withdrawal doesn't stop the rest; a sign-out or a 429 stops this account for now.
      state.stop = e instanceof LinkedInError && STOPS.has(e.kind);
      o.log?.(`LinkedIn withdraw failed: ${errorName(e)} ${row.account_id}`);
      return 0;
    }
  });
}

/** The daily withdraw job. It only withdraws when the server's LINKEDIN_LIVE is on (the claim needs the workspace's). */
export async function linkedinWithdraw(db: SupabaseClient, o: JobOptions = {}): Promise<number> {
  const claim = await db.rpc("linkedin_withdraw_claim", { p_limit: ACCOUNTS_PER_TICK });
  if (claim.error) return 0;
  const live = linkedinLiveEnv(o.env ?? process.env);
  return inTurn(list<WithdrawRow>(claim), async (row) => {
    try {
      return await withdrawAccount(db, row, live, o);
    } catch (e) {
      o.log?.(`LinkedIn withdraw job failed: ${errorName(e)} ${row.account_id}`);
      return 0;
    }
  });
}

/**
 * The daily canary: true when it ran and passed, false when it failed (staff told by email and the log), null when it
 * isn't set up or isn't due today.
 */
export async function linkedinCanary(db: SupabaseClient, o: JobOptions = {}): Promise<boolean | null> {
  const env = o.env ?? process.env;
  const id = env.LINKEDIN_CANARY_ACCOUNT?.trim();
  if (!id) return null;
  const due = await db.rpc("linkedin_canary_due", { p_account: id });
  if (due.error || due.data !== true) return null;
  const why = await (async () => {
    try {
      const acc = await openForSending(db, id, o);
      if (!acc) return "its session or IP can't be opened";
      await getMe(sessionOf(acc), { env: acc.env, fetcher: acc.fetcher });
      await listConversations(acc);
      return "";
    } catch (e) {
      return errorName(e);
    }
  })();
  if (!why) return true;
  const text = `The daily LinkedIn check failed (${why}). LinkedIn may have changed something, so Midas's LinkedIn sends can fail until it's fixed.`;
  o.log?.(text);
  const to = [...staffEmails(env.STAFF_EMAILS)];
  if (o.resend?.key && to.length) await sendBuilt(to, linkedinCanaryEmail(text, appUrl()), o.resend).catch((e) => o.log?.(`Canary email failed: ${errorName(e)}`));
  return false;
}

export type WorkResult = { sends: SendCounts; accepted: number; withdrawn: number; canary: boolean | null };

/** Everything LinkedIn sending does on one worker tick, each part on its own so one failing doesn't stop the rest. */
export async function linkedinWork(db: SupabaseClient, o: JobOptions = {}): Promise<WorkResult> {
  const quiet = async <T,>(what: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      o.log?.(`LinkedIn ${what}: ${e instanceof Error ? e.message : String(e)}`);
      return fallback;
    }
  };
  const sends = await quiet("sends", () => linkedinSends(db, o), NO_SENDS);
  const accepted = await quiet("accept sweep", () => linkedinAccepts(db, o), 0);
  const withdrawn = await quiet("withdraw", () => linkedinWithdraw(db, o), 0);
  const canary = await quiet("canary", () => linkedinCanary(db, o), null);
  return { sends, accepted, withdrawn, canary };
}
