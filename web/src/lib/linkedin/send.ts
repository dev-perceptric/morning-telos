// One approved LinkedIn invite or message, run by the worker (step 3 of LinkedIn outreach; supabase/045_linkedin_send.sql),
// ported from Omniscient's src/lib/automation/linkedinStep.ts. Morning Telos has no workflow engine: each send is one
// row in linkedin_sends that the owner approved (or Midas queued on autopilot), and this runs it when it is due.
// Everything outside comes in (SendCtx), so it is tested without LinkedIn (tests/server/linkedinSend.test.ts), and the
// database holds the rules that keep it safe: one try under the account's lock with its caps and gap
// (linkedin_send_begin), usage counted only once LinkedIn took a send (linkedin_send_end), and a stop always wins.
//   * Dry run: unless LINKEDIN_LIVE and the workspace's switch are both on, the send ends 'skipped' with what it would
//     have sent. Nothing goes to LinkedIn.
//   * Sender: the account that reached this lead first while it is still connected; else the approver's own when it is
//     live; else the least busy live account; else the approver's own, waiting for it to be connected again.
//   * Weekday work hours in the account's time zone, a few minutes after the window opens.
//   * Invite: one profile read; already connected counts as accepted and nothing is sent. Message: needs a connection
//     (checked again daily, up to 7 days), and the live chat is read first: a reply from the lead, or a message the
//     owner typed by hand, since the send was approved stops it.
//   * A clear refusal fails or tries again later; a 429 or 3 refusals in a day pause invites (brake.ts). A send
//     LinkedIn may have taken (LinkedInUnconfirmed, or any other error after it left) is 'unknown' and never sent again.

import { invitePause, REFUSALS_TO_PAUSE } from "./brake.ts";
import { LinkedInError } from "./errors.ts";
import { inWindow, nextInWindow, workHours } from "./hours.ts";
import { limitsOf, warmCap } from "./limits.ts";

export type AccountState = "live" | "reconnect" | "paused" | "restricted" | "off";

/** A connected LinkedIn account as linkedin_send_load (045) hands it over. */
export type LiAccount = {
  id: string;
  user_id: string | null;
  name: string | null;
  status: AccountState;
  limits: unknown;
  warm_from: string | null;
  invites_paused_until: string | null;
  invite_pause_step: number;
  timezone: string | null;
  /** No send from this account before this time (the gap between sends). */
  next_send_at?: string | null;
  invites_today: number;
  messages_today: number;
};

export type SendKind = "invite" | "message";

/** What linkedin_send_load knows about one claimed send. */
export type SendLoad = {
  send: { id: string; workspace_id: string; lead_id: string; kind: SendKind; body: string; attempts: number; created_at: string };
  lead: { name: string; linkedin: string | null; member_id: string | null };
  /** The workspace's own switch (workspaces.linkedin_live). */
  live: boolean;
  /** The approver's account (else the workspace owner's), if it isn't off. */
  mine: LiAccount | null;
  /** The account that reached this lead first. */
  sticky: LiAccount | null;
  /** Every live account in the workspace with a session. */
  team: LiAccount[];
  /** Ids of LinkedIn messages Midas already sent this lead, and the invite notes he used. */
  ours: string[];
  notes: string[];
};

export type HistoryCheck = { conversationUrn: string | null; manual: boolean; inbound: number };
/** One opened account's LinkedIn calls (client.ts). Errors are LinkedInError or LinkedInUnconfirmed. */
export type LinkedInSender = {
  profile: (identifier: string) => Promise<{ memberId: string; connected: boolean | null }>;
  invite: (memberId: string, note?: string) => Promise<{ invitationId: string | null }>;
  message: (input: { text: string; conversationUrn?: string; memberId: string }) => Promise<{ id: string; conversationUrn: string }>;
  /** The chat since `since` (ms): whether the owner typed by hand, and how many messages the lead sent. */
  history: (input: { memberId: string; ours: Set<string>; notes: string[]; since: number }) => Promise<HistoryCheck>;
};
export type SendDeps = {
  /** Whether it really sends: LINKEDIN_LIVE and the workspace's switch both on (live.ts). */
  live: (workspaceLive: boolean) => boolean;
  /** The account ready to call LinkedIn, or null when this server can't use it (no session or IP). */
  open: (accountId: string) => Promise<LinkedInSender | null>;
  /** Tells the owner and admins about an account (linkedin_notice, and an email). */
  notify: (accountId: string, text: string) => Promise<void>;
};

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
export type Outcome = "sent" | "done" | "dry" | "waiting" | "ended" | "lost";

export type SendCtx = { rpc: Rpc; deps: SendDeps; now: () => number; rand: () => number; claim: string; load: SendLoad };

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const HOUR_MS = MINUTES_PER_HOUR * MINUTE_MS;
const DAY_MS = HOURS_PER_DAY * HOUR_MS;
const CONNECT_WAIT_DAYS = 7;
const GAP_BASE_MINUTES = 5;
const GAP_EXTRA_MINUTES = 3;
const WINDOW_SPREAD_MINUTES = 10;
const YMD = 10;
const YMD_HM = 16;
/** Tries before a send gives up on an account that stays disconnected (hourly, three days). */
export const MAX_RECONNECT_TRIES = 72;
const MAX_SEND_TRIES = 6;
/** A message to someone not connected yet: checked again daily, up to a week. */
export const CONNECT_RECHECK_MS = DAY_MS;
export const CONNECT_WAIT_MS = CONNECT_WAIT_DAYS * DAY_MS;
const GAP_BASE_MS = GAP_BASE_MINUTES * MINUTE_MS;
const GAP_EXTRA_MS = GAP_EXTRA_MINUTES * MINUTE_MS;
/** The gap between two sends from one account: 5 minutes plus 0 to 3 more. */
export const linkedinGapMs = (rand: () => number) => Math.round(GAP_BASE_MS + GAP_EXTRA_MS * Math.min(1, Math.max(0, rand())));
const WINDOW_SPREAD_MS = WINDOW_SPREAD_MINUTES * MINUTE_MS;
const LATER_SPREAD_MS = 30_000;
const LATER_MIN_MS = 30_000;
const RETRY_BASE_MINUTES = 2;
const RETRY_MAX_MINUTES = 120;
const RETRY_GROWTH = 2;
/** The wait before try `attempt` + 1: 2, 4, 8 ... minutes, at most 2 hours. */
export const retryMs = (attempt: number) => Math.min(RETRY_MAX_MINUTES, RETRY_BASE_MINUTES * RETRY_GROWTH ** Math.max(0, attempt)) * MINUTE_MS;
export const LINKEDIN_UNKNOWN_REASON = "Not sure it went on LinkedIn, so it wasn't sent again";
export const NO_PROFILE = "This lead has no LinkedIn profile";
const ERROR_CHARS = 160;

/** What a dry run records. */
export const dryRunWhy = (kind: SendKind, name: string) => (kind === "invite" ? `Dry run: would send invite to ${name}` : `Dry run: would send message to ${name}`);

const busy = (a: LiAccount) => a.invites_today + a.messages_today;

/**
 * Which account a send goes from: the lead's first sender while it is still connected; else the approver's own when
 * live; else the live account with the fewest sends today; else the approver's own (it waits). Null when there is none.
 */
export function pickSender(li: Pick<SendLoad, "sticky" | "mine" | "team">): LiAccount | null {
  if (li.sticky && li.sticky.status !== "off") return li.sticky;
  if (li.mine?.status === "live") return li.mine;
  const live = li.team.filter((a) => a.status === "live").sort((a, b) => busy(a) - busy(b) || a.id.localeCompare(b.id));
  if (live[0]) return live[0];
  return li.mine && li.mine.status !== "off" ? li.mine : null;
}

const ACCOUNT_WAIT: Record<AccountState, (name: string) => string> = {
  live: () => "",
  reconnect: (n) => `Connect LinkedIn again for ${n}`,
  restricted: (n) => `LinkedIn restricted ${n}`,
  paused: (n) => `LinkedIn is paused for ${n}`,
  off: () => "Connect LinkedIn in Settings to send",
};

/** "Dana" from "Dana Demo", for {{first_name}}. */
export function fillName(text: string, name: string): string {
  const full = name.trim();
  const first = full.split(" ")[0] ?? "";
  return text.split("{{first_name}}").join(first || "there").split("{{name}}").join(full || "there");
}

/** Runs one claimed send. */
export async function runSend(c: SendCtx): Promise<Outcome> {
  const { send, lead } = c.load;
  const invite = send.kind === "invite";
  const now = c.now();
  const call = async <T,>(fn: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await c.rpc(fn, args);
    if (error) throw new Error(`${fn}: ${error.message}`);
    return data as T;
  };
  const base = { p_send: send.id, p_claim: c.claim };
  const park = async (at: number, reason: string | null, tries = send.attempts): Promise<Outcome> =>
    (await call<boolean>("linkedin_send_park", { ...base, p_wake: new Date(at).toISOString(), p_reason: reason, p_attempts: tries })) ? "waiting" : "lost";
  type End = { account?: string | null; member?: string | null; messageId?: string | null; inviteId?: string | null; conversation?: string | null; accepted?: boolean; dry?: boolean };
  const end = async (status: string, reason: string | null, o: End = {}): Promise<boolean> =>
    call<boolean>("linkedin_send_end", {
      ...base,
      p_status: status,
      p_reason: reason ? reason.slice(0, ERROR_CHARS) : null,
      p_account: o.account ?? null,
      p_member: o.member ?? null,
      p_message_id: o.messageId ?? null,
      p_invite_id: o.inviteId ?? null,
      p_conversation: o.conversation ?? null,
      p_accepted: o.accepted === true,
      p_dry: o.dry === true,
    });
  const finish = async (status: "failed" | "stopped" | "skipped" | "unknown", reason: string, o: End = {}): Promise<Outcome> => ((await end(status, reason, o)) ? "ended" : "lost");
  const retry = async (why: string): Promise<Outcome> => {
    const reason = `LinkedIn: ${why}`.slice(0, ERROR_CHARS);
    if (send.attempts + 1 >= MAX_SEND_TRIES) return finish("failed", reason);
    return park(now + retryMs(send.attempts), reason, send.attempts + 1);
  };
  const waitAccount = async (reason: string): Promise<Outcome> => {
    if (send.attempts + 1 >= MAX_RECONNECT_TRIES) return finish("failed", reason);
    return park(now + HOUR_MS, reason, send.attempts + 1);
  };

  const name = lead.name.trim() || "this lead";
  const text = fillName(send.body, lead.name).trim();
  if (!invite && !text) return finish("failed", "The message is empty");

  // Dry run: recorded with what it would send, and nothing goes to LinkedIn.
  if (!c.deps.live(c.load.live)) return (await end("skipped", dryRunWhy(send.kind, name), { dry: true })) ? "dry" : "lost";
  const ident = lead.member_id ?? lead.linkedin;
  if (!ident) return finish("skipped", NO_PROFILE);

  const acc = pickSender(c.load);
  const who = acc?.name || "your team";
  if (!acc || acc.status !== "live") return waitAccount(ACCOUNT_WAIT[acc?.status ?? "off"](who));

  // Weekday work hours in the account's time zone, a little after the window opens.
  const win = workHours(acc.timezone);
  const spread = () => Math.round(c.rand() * WINDOW_SPREAD_MS);
  if (!inWindow(now, win)) return park(nextInWindow(now, win) + spread(), null);
  if (invite && acc.invites_paused_until && Date.parse(acc.invites_paused_until) > now) return park(Date.parse(acc.invites_paused_until) + spread(), `LinkedIn invites paused for ${who}`);
  const tomorrow = () => nextInWindow(Date.parse(`${new Date(now + DAY_MS).toISOString().slice(0, YMD)}T00:00:00Z`), win) + spread();

  // Cheap checks first, so a send that can't go yet doesn't read LinkedIn (linkedin_send_begin checks again).
  const limits = limitsOf(acc.limits);
  const cap = invite ? warmCap(limits.invites_day, acc.warm_from, now) : limits.messages_day;
  if ((invite ? acc.invites_today : acc.messages_today) >= cap) return park(tomorrow(), `Today's LinkedIn ${invite ? "invites" : "messages"} for ${who} are used up`);
  const gapUntil = Date.parse(acc.next_send_at ?? "");
  if (gapUntil > now) return park(gapUntil + Math.round(c.rand() * LATER_SPREAD_MS), null);

  const client = await c.deps.open(acc.id);
  if (!client) return waitAccount(`LinkedIn can't send for ${who} from this server yet`);

  const notConnected = async (): Promise<Outcome> => {
    if (now - Date.parse(send.created_at) >= CONNECT_WAIT_MS) return finish("failed", "Not connected on LinkedIn after 7 days");
    return park(now + CONNECT_RECHECK_MS, "Waiting to be connected on LinkedIn");
  };

  /** The invite brake: pauses the account's invites (kept as it is while a pause runs). */
  const brake = async (): Promise<number> => {
    const p = invitePause({ until: acc.invites_paused_until, step: acc.invite_pause_step }, now, acc.timezone ?? "UTC");
    if (p.started) await call("linkedin_invite_pause", { p_account: acc.id, p_until: new Date(p.until).toISOString(), p_step: p.step });
    if (p.notify) await c.deps.notify(acc.id, `LinkedIn invites from ${who} are paused until ${new Date(p.until).toISOString().slice(0, YMD_HM).replace("T", " ")} UTC because LinkedIn kept refusing them.`);
    return p.until;
  };
  /** A clear "no" about the words: nothing was sent, and the owner fixes them. */
  const wordsRefused = () => finish("failed", invite ? "LinkedIn refused the invite. Check the note" : "LinkedIn refused the message. Check its words");
  const notFound = () => finish("failed", "LinkedIn couldn't find this person");
  const ON_REFUSAL: Partial<Record<LinkedInError["kind"], (why: string) => Promise<Outcome>>> = {
    reconnect: async () => {
      await c.rpc("linkedin_account_mark", { p_account: acc.id, p_status: "reconnect", p_reason: "LinkedIn signed this account out" });
      return waitAccount(ACCOUNT_WAIT.reconnect(who));
    },
    // Every send from it stops (linkedin_send_begin refuses a restricted account), and the owner hears once.
    restricted: async () => {
      await c.rpc("linkedin_account_mark", { p_account: acc.id, p_status: "restricted", p_reason: "LinkedIn asked for a security check" });
      await c.deps.notify(acc.id, `LinkedIn restricted ${who}. Midas sends nothing from it until it is connected again in Settings, LinkedIn.`);
      return waitAccount(ACCOUNT_WAIT.restricted(who));
    },
    rate_limited: async (why) => {
      if (!invite) return retry(why);
      const until = await brake();
      return park(until + spread(), `LinkedIn invites paused for ${who}`);
    },
    cannot_resend: async () => {
      const n = Number(await call<number>("linkedin_invite_refused", { p_account: acc.id, p_lead: send.lead_id })) || 0;
      if (n >= REFUSALS_TO_PAUSE) await brake();
      if (send.attempts + 1 >= MAX_SEND_TRIES) return finish("failed", "LinkedIn wouldn't take the invite");
      return park(now + retryMs(send.attempts), "LinkedIn wouldn't take the invite yet", send.attempts + 1);
    },
    invalid_recipient: notFound,
    not_found: notFound,
    not_connected: () => (invite ? finish("failed", "Not connected on LinkedIn") : notConnected()),
    too_long: wordsRefused,
    bad_request: wordsRefused,
  };
  const refused = (e: LinkedInError): Promise<Outcome> => (ON_REFUSAL[e.kind] ?? retry)(e.kind.split("_").join(" "));
  const readFailed = (e: unknown): Promise<Outcome> => (e instanceof LinkedInError ? refused(e) : retry(e instanceof Error ? e.message : String(e)));

  // Who they are on LinkedIn, and whether the account is connected to them (one profile read).
  let memberId: string;
  let connected: boolean | null;
  try {
    const p = await client.profile(ident);
    memberId = p.memberId;
    connected = p.connected;
  } catch (e) {
    return readFailed(e);
  }
  if (invite && connected === true) return (await end("done", "Already connected on LinkedIn", { account: acc.id, member: memberId, accepted: true })) ? "done" : "lost";
  if (!invite && connected === false) return notConnected();

  // Before a message: the live chat since it was approved. A reply or the owner typing by hand stops it.
  let conversation: string | null = null;
  if (!invite) {
    try {
      const h = await client.history({ memberId, ours: new Set(c.load.ours), notes: c.load.notes, since: Date.parse(send.created_at) });
      if (h.manual) return finish("stopped", "You wrote to them on LinkedIn yourself", { member: memberId });
      if (h.inbound) return finish("stopped", "They replied on LinkedIn", { member: memberId });
      conversation = h.conversationUrn;
    } catch (e) {
      return readFailed(e);
    }
  }

  const begin = await call<{ state: string; at?: string }>("linkedin_send_begin", { ...base, p_account: acc.id, p_cap: cap, p_week_cap: invite ? limits.invites_week : 0, p_gap_ms: linkedinGapMs(c.rand) });
  const ON_BEGIN: Record<string, () => Promise<Outcome> | Outcome> = {
    lost: () => "lost",
    stopped: () => "lost",
    account: () => waitAccount(ACCOUNT_WAIT.reconnect(who)),
    paused: () => park(Math.max(now + LATER_MIN_MS, Date.parse(begin.at ?? "") || now + HOUR_MS), `LinkedIn invites paused for ${who}`),
    cap: () => park(tomorrow(), `Today's LinkedIn ${invite ? "invites" : "messages"} for ${who} are used up`),
    week: () => park(tomorrow(), `This week's LinkedIn invites for ${who} are used up`),
    later: () => park(Math.max(now + LATER_MIN_MS, Date.parse(begin.at ?? "") || now + MINUTE_MS) + Math.round(c.rand() * LATER_SPREAD_MS), null),
  };
  if (begin.state !== "go") {
    const on = ON_BEGIN[begin.state];
    if (!on) throw new Error(`linkedin_send_begin: ${begin.state}`);
    return on();
  }

  try {
    if (invite) {
      const r = await client.invite(memberId, text || undefined);
      return (await end("sent", null, { account: acc.id, member: memberId, inviteId: r.invitationId })) ? "sent" : "lost";
    }
    const r = await client.message({ text, memberId, ...(conversation ? { conversationUrn: conversation } : {}) });
    return (await end("sent", null, { account: acc.id, member: memberId, messageId: r.id, conversation: r.conversationUrn })) ? "sent" : "lost";
  } catch (e) {
    if (e instanceof LinkedInError) {
      await call("linkedin_send_abort", base);
      return refused(e);
    }
    // LinkedIn may have taken it (a timeout, a 5xx after the write left, no id back): never sent again.
    return finish("unknown", LINKEDIN_UNKNOWN_REASON, { account: acc.id, member: memberId });
  }
}
