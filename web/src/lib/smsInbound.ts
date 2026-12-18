// Texting the team, step by step (src/lib/sms.ts says what it is). Copied from the email door (teamEmailInbound.ts):
//   handleSmsInbound  POST /api/sms/inbound. Telnyx calls it for every text to the Morning Telos number. Checks the
//                     signature, handles STOP, START and HELP, finds the member by their verified number, and queues
//                     one sms_in job. It answers 200 in milliseconds, well inside Telnyx's 10 seconds.
//   processSms        the worker's sms_in job. Finds or starts the member's text chat, saves their words, runs the
//                     team's turn and texts the answer back.
//   runSmsAlerts      the worker's sms_alerts job, every 5 minutes: approvals waiting, meeting notes ready and the
//                     morning summary, for members who turned them on, never from 9 pm to 8 am their time.
//   deliver           every text we send goes through it: never to a stopped number, always under the daily caps.
// A text from a number nobody verified gets no answer. Only a count per day and reason is kept (sms_drops).
// Pure: the database, Telnyx and the turn come in as deps. The server's are in src/lib/smsServer.ts.
import type { ChatEvent } from "./agentLoop.ts";
import type { JobResult } from "./jobs.ts";
import {
  APPROVAL_ALERT_GAP_MS,
  approvalsText,
  cleanPhone,
  isQuiet,
  keywordOf,
  localTime,
  morningDue,
  morningText,
  notesText,
  segmentsOf,
  SMS_DISCLOSURE,
  smsAnswer,
  splitText,
  TEXTS_IN_PER_HOUR,
  type SmsDropReason,
  TELNYX_ID,
  type TelnyxConfig,
} from "./sms.ts";
import { AGENTS, type AgentKey } from "./team.ts";
import { isStopError, verifyTelnyx } from "./telnyx.ts";

const OK = 200;
const FORBIDDEN = 403;
const NOT_FOUND = 404;
const HOUR = 3_600_000;
const DAY = 86_400_000;
/** A text within 6 hours of the last one goes on in the same chat; after that it starts a new one. */
export const THREAD_GAP_MS = 21_600_000;
const TITLE_CHARS = 60;
const ERROR_CHARS = 300;

export type InboundResult = { status: number; body: string };
const ANSWERED: InboundResult = { status: OK, body: "" };

export type Role = "owner" | "admin" | "editor" | "viewer";

export type InboundDeps = {
  /** TELNYX_*. Null means texting is off and the route answers 404. */
  config: TelnyxConfig | null;
  now: () => number;
  /** The verified number's member and the workspace their texts go to. */
  findPhone: (phone: string) => Promise<{ user_id: string; workspace_id: string } | null>;
  isStopped: (phone: string) => Promise<boolean>;
  stop: (phone: string) => Promise<void>;
  start: (phone: string) => Promise<void>;
  /** Texts HELP_TEXT back. Not awaited, so the webhook still answers fast. Never throws to the caller. */
  help: (phone: string) => Promise<void>;
  /** The member's role in the workspace, or null when they aren't in it. */
  role: (workspaceId: string, userId: string) => Promise<Role | null>;
  /** queue_sms(): true when this call queued the job, false when it was already queued. */
  queue: (id: string, workspaceId: string, userId: string, body: string) => Promise<boolean>;
  /** count_sms_drop(). Never throws to the caller. */
  drop: (reason: SmsDropReason) => Promise<void>;
};

/** The parts of Telnyx's message.received webhook this uses. */
type TelnyxEvent = {
  data?: {
    event_type?: unknown;
    payload?: { id?: unknown; text?: unknown; from?: { phone_number?: unknown }; to?: { phone_number?: unknown }[] | unknown };
  };
};

/** Sends the HELP answer without holding up the webhook. A failure is d.help's to log; it never reaches Telnyx. */
async function answerHelp(d: InboundDeps, phone: string) {
  try {
    await d.help(phone);
  } catch {
    // Nothing to do: the webhook already answered.
  }
}

const text = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * POST /api/sms/inbound, with the raw body and Telnyx's two signature headers. Anything but a bad signature answers
 * 200, so Telnyx doesn't send it again. Events other than message.received (like message.sent) are ignored.
 */
export async function handleSmsInbound(req: { body: string; signature: string | null; timestamp: string | null }, d: InboundDeps): Promise<InboundResult> {
  if (!d.config) return { status: NOT_FOUND, body: "Not found." };
  if (!verifyTelnyx(req.body, req.signature, req.timestamp, d.config.publicKey, d.now())) return { status: FORBIDDEN, body: "Bad or missing signature." };
  const dropped = async (reason: SmsDropReason) => {
    await d.drop(reason).catch(() => {});
    return ANSWERED;
  };
  let event: TelnyxEvent;
  try {
    event = JSON.parse(req.body) as TelnyxEvent;
  } catch {
    return ANSWERED;
  }
  if (event?.data?.event_type !== "message.received") return ANSWERED;
  const p = event.data.payload ?? {};
  const to = (Array.isArray(p.to) ? p.to : []) as { phone_number?: unknown }[];
  if (!to.some((t) => text(t?.phone_number) === d.config?.from)) return dropped("wrong_account");
  const from = cleanPhone(text(p.from?.phone_number));
  const id = text(p.id).toLowerCase();
  if (!from.ok || !TELNYX_ID.test(id)) return dropped("unknown_number");
  const phone = from.value;
  const body = text(p.text).trim();

  const stopped = await d.isStopped(phone);
  const word = keywordOf(body);
  // Telnyx blocks a number that replied STOP at its end too, and START or UNSTOP opens it again. We keep the same list.
  if (word === "stop") {
    await d.stop(phone);
    return ANSWERED;
  }
  if (word === "start") {
    await d.start(phone);
    return ANSWERED;
  }
  if (word === "help") {
    void answerHelp(d, phone);
    return ANSWERED;
  }
  if (stopped) return dropped("stopped");

  const who = await d.findPhone(phone);
  if (!who) return dropped("unknown_number");
  const role = await d.role(who.workspace_id, who.user_id);
  if (!role) return dropped("not_member");
  if (role === "viewer") return dropped("viewer");
  if (!body) return dropped("empty");
  await d.queue(id, who.workspace_id, who.user_id, body);
  return ANSWERED;
}

// ─────────────── sending ───────────────

/** Who a text goes to: a member with a verified number, texted for one workspace. */
export type Recipient = { workspaceId: string; userId: string; phone: string; welcomed: boolean };
export type Delivery = "sent" | "stopped" | "capped";

export type DeliverDeps = {
  isStopped: (phone: string) => Promise<boolean>;
  /** sms_take(): counts the segments if the member and the workspace stay under today's caps. */
  take: (workspaceId: string, userId: string, segments: number) => Promise<boolean>;
  /** One message through Telnyx (src/lib/telnyx.ts sendSms). */
  send: (phone: string, body: string) => Promise<void>;
  stop: (phone: string) => Promise<void>;
  /** Saves that the first text, with the rates line, went. */
  welcomed: (userId: string) => Promise<void>;
};

/**
 * Sends one text to a member. Never to a stopped number, never past the caps. The first text after a number is
 * linked carries "Msg & data rates may apply. Reply STOP to stop." A number Telnyx says replied STOP is saved as stopped.
 */
export async function deliver(d: DeliverDeps, to: Recipient, body: string): Promise<Delivery> {
  if (await d.isStopped(to.phone)) return "stopped";
  const text = to.welcomed || body.includes(SMS_DISCLOSURE) ? body : `${body}\n${SMS_DISCLOSURE}`;
  const parts = splitText(text);
  const segments = parts.reduce((n, p) => n + segmentsOf(p).segments, 0);
  if (!(await d.take(to.workspaceId, to.userId, segments))) return "capped";
  try {
    await parts.reduce<Promise<void>>(async (before, part) => {
      await before;
      await d.send(to.phone, part);
    }, Promise.resolve());
  } catch (e) {
    if (isStopError(e)) {
      await d.stop(to.phone);
      return "stopped";
    }
    throw e;
  }
  if (!to.welcomed) await d.welcomed(to.userId);
  return "sent";
}

// ─────────────── the job ───────────────

export type PhoneRow = {
  user_id: string;
  workspace_id: string;
  phone: string;
  time_zone: string;
  welcomed_at: string | null;
  thread_id: string | null;
  thread_at: string | null;
};

export type JobDeps = {
  appUrl: string;
  now: () => number;
  phoneOf: (userId: string) => Promise<PhoneRow | null>;
  isStopped: (phone: string) => Promise<boolean>;
  /** The member's role and sign-in email in the workspace, or null when they aren't in it. */
  member: (workspaceId: string, userId: string) => Promise<{ role: Role; email: string | null } | null>;
  /** How many texts this member sent since a time, this one included. */
  inboundSince: (userId: string, since: string) => Promise<number>;
  drop: (reason: SmsDropReason) => Promise<void>;
  /** Makes the chat (threads). */
  startThread: (workspaceId: string, t: { id: string; title: string; createdBy: string }) => Promise<void>;
  /** Saves the chat texts go to now. */
  setThread: (userId: string, threadId: string, at: string) => Promise<void>;
  saveMessage: (workspaceId: string, threadId: string, content: string, meta: Record<string, unknown>) => Promise<void>;
  /** Runs the team's turn on this chat. Every change waits for approval, since a text's sender can be faked. */
  runTurn: (workspaceId: string, threadId: string, text: string, emit: (e: ChatEvent) => void) => Promise<void>;
  deliver: (to: Recipient, body: string) => Promise<Delivery>;
  newId: () => string;
  log: (message: string) => void;
};

/** A chat's title from the first text: its first words, or "Text from your phone". */
export function smsThreadTitle(body: string): string {
  const t = body.split("\n")[0].trim();
  if (!t) return "Text from your phone";
  return t.length > TITLE_CHARS ? `${t.slice(0, TITLE_CHARS - 1).trim()}…` : t;
}

/** The worker's sms_in job. Once the words are saved it never runs the turn twice. */
export async function processSms(job: { workspace_id: string | null; payload: Record<string, unknown> }, d: JobDeps): Promise<JobResult> {
  const ws = job.workspace_id;
  const userId = typeof job.payload.user_id === "string" ? job.payload.user_id : "";
  // message_sid (named in 049) holds Telnyx's message id.
  const sid = typeof job.payload.message_sid === "string" ? job.payload.message_sid : "";
  const body = typeof job.payload.body === "string" ? job.payload.body.trim() : "";
  if (!ws || !userId || !sid) return { status: "failed", error: "An sms_in job needs a workspace, a member and a message id." };
  const drop = async (reason: SmsDropReason): Promise<JobResult> => {
    await d.drop(reason).catch(() => {});
    return { status: "done" };
  };
  if (!body) return drop("empty");
  const row = await d.phoneOf(userId);
  // The member removed their phone or pointed texts at another workspace since the text came in.
  if (!row || row.workspace_id !== ws) return drop("not_member");
  if (await d.isStopped(row.phone)) return drop("stopped");
  const who = await d.member(ws, userId);
  if (!who) return drop("not_member");
  if (who.role === "viewer") return drop("viewer");
  const now = d.now();
  if ((await d.inboundSince(userId, new Date(now - HOUR).toISOString())) > TEXTS_IN_PER_HOUR) return drop("too_many");

  // Texts close together are one conversation, in one chat. A long gap starts a new chat.
  const recent = row.thread_id && row.thread_at && now - Date.parse(row.thread_at) < THREAD_GAP_MS ? row.thread_id : null;
  const threadId = recent ?? d.newId();
  if (!recent) await d.startThread(ws, { id: threadId, title: smsThreadTitle(body), createdBy: userId });
  await d.saveMessage(ws, threadId, body, { user: who.email ?? userId, sms: true });
  await d.setThread(userId, threadId, new Date(now).toISOString());

  let last: { agent: AgentKey; text: string } | null = null;
  const approvals = new Set<number>();
  await d.runTurn(ws, threadId, body, (ev) => {
    if (ev.type === "message" && ev.text.trim()) last = { agent: ev.agent, text: ev.text };
    if (ev.type === "approval") approvals.add(ev.id);
  });
  const answer = last as { agent: AgentKey; text: string } | null;
  if (!answer) {
    d.log(`Text ${sid} in workspace ${ws}: the turn gave no answer to send.`);
    return { status: "done" };
  }
  const text = smsAnswer({
    name: AGENTS[answer.agent].god,
    text: answer.text,
    chatUrl: `${d.appUrl}/chat/${threadId}`,
    approvals: approvals.size,
    approvalsUrl: `${d.appUrl}/approvals`,
  });
  try {
    const out = await d.deliver({ workspaceId: ws, userId, phone: row.phone, welcomed: Boolean(row.welcomed_at) }, text);
    if (out === "capped") return drop("capped");
    if (out === "stopped") return drop("stopped");
  } catch (err) {
    // The turn ran and is in the chat. Running the job again would run it twice, so it fails here for staff to see.
    return { status: "failed", error: `The answer to text ${sid} wasn't sent: ${String((err as Error)?.message ?? err).slice(0, ERROR_CHARS)}` };
  }
  return { status: "done" };
}

// ─────────────── alerts ───────────────

export type AlertPhone = PhoneRow & {
  alert_approvals: boolean;
  alert_notes: boolean;
  alert_morning: boolean;
  approvals_seen_at: string;
  approvals_texted_at: string | null;
  notes_seen_at: string;
  morning_sent_on: string | null;
};

export type AlertPatch = { morning_sent_on?: string; approvals_seen_at?: string; notes_seen_at?: string };

export type AlertDeps = {
  appUrl: string;
  now: () => number;
  /** Linked phones with at least one alert on. */
  phones: () => Promise<AlertPhone[]>;
  isStopped: (phone: string) => Promise<boolean>;
  role: (workspaceId: string, userId: string) => Promise<Role | null>;
  /** Approvals waiting in the workspace: all of them, and those that came after `since`. */
  pending: (workspaceId: string, since: string) => Promise<{ total: number; fresh: number }>;
  /** Meetings with notes saved after `since`, oldest first. */
  notesSince: (workspaceId: string, since: string) => Promise<{ title: string; todos: number; created_at: string }[]>;
  /** What the team did (activity rows) and how many meetings got notes since a time. */
  dayCounts: (workspaceId: string, since: string) => Promise<{ done: number; notes: number }>;
  /** sms_claim_approvals_alert(): true when no approvals text went to this member in the last hour. */
  claimApprovals: (userId: string) => Promise<boolean>;
  mark: (userId: string, patch: AlertPatch) => Promise<void>;
  deliver: (to: Recipient, body: string) => Promise<Delivery>;
  log: (message: string) => void;
};

export type AlertCounts = { sent: number; held: number; skipped: number };

/** One member's alerts. Returns how many texts went, or "held" in quiet hours. */
async function alertsFor(p: AlertPhone, d: AlertDeps, now: number): Promise<number | "held" | "skipped"> {
  if (await d.isStopped(p.phone)) return "skipped";
  const role = await d.role(p.workspace_id, p.user_id);
  if (!role || role === "viewer") return "skipped";
  if (isQuiet(now, p.time_zone)) return "held";
  const to: Recipient = { workspaceId: p.workspace_id, userId: p.user_id, phone: p.phone, welcomed: Boolean(p.welcomed_at) };
  const nowIso = new Date(now).toISOString();

  // The morning summary covers approvals and notes too, so nothing else goes with it.
  if (p.alert_morning && morningDue(now, p.time_zone, p.morning_sent_on)) {
    const since = new Date(now - DAY).toISOString();
    const [counts, waiting] = await Promise.all([d.dayCounts(p.workspace_id, since), d.pending(p.workspace_id, nowIso)]);
    await d.mark(p.user_id, { morning_sent_on: localTime(now, p.time_zone).date, approvals_seen_at: nowIso, notes_seen_at: nowIso });
    const text = morningText({ ...counts, approvals: waiting.total }, d.appUrl);
    return text && (await d.deliver(to, text)) === "sent" ? 1 : 0;
  }

  let sent = 0;
  if (p.alert_approvals) {
    const texted = p.approvals_texted_at ? Date.parse(p.approvals_texted_at) : 0;
    const waiting = now - texted >= APPROVAL_ALERT_GAP_MS ? await d.pending(p.workspace_id, p.approvals_seen_at) : null;
    if (waiting?.fresh && (await d.claimApprovals(p.user_id)) && (await d.deliver(to, approvalsText(waiting.total, `${d.appUrl}/approvals`))) === "sent") sent += 1;
  }
  if (p.alert_notes) {
    const notes = await d.notesSince(p.workspace_id, p.notes_seen_at);
    const newest = notes.at(-1);
    if (newest) {
      await d.mark(p.user_id, { notes_seen_at: newest.created_at });
      if ((await d.deliver(to, notesText(notes, `${d.appUrl}/meetings`))) === "sent") sent += 1;
    }
  }
  return sent;
}

/** The worker's sms_alerts job. One member's problem is logged and never stops the others. */
export async function runSmsAlerts(d: AlertDeps): Promise<AlertCounts> {
  const now = d.now();
  const phones = await d.phones();
  return phones.reduce<Promise<AlertCounts>>(async (before, p) => {
    const c = await before;
    try {
      const out = await alertsFor(p, d, now);
      if (out === "held") return { ...c, held: c.held + 1 };
      if (out === "skipped") return { ...c, skipped: c.skipped + 1 };
      return { ...c, sent: c.sent + out };
    } catch (e) {
      d.log(`Text alerts for a member of workspace ${p.workspace_id} failed: ${String((e as Error)?.message ?? e).slice(0, ERROR_CHARS)}`);
      return { ...c, skipped: c.skipped + 1 };
    }
  }, Promise.resolve({ sent: 0, held: 0, skipped: 0 }));
}
