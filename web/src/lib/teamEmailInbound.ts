// The email door's two steps (src/lib/teamEmail.ts says what it is):
//   handleInbound      POST /api/email/inbound. Resend calls it for every email to the receiving domain. Checks the
//                      signature, finds the workspace by the address and the sender by the From line, and queues one
//                      team_email job. It answers in milliseconds, so Resend never times out.
//                      A meeting summary sent by a notetaker app (Otter, Fireflies, Fathom: src/lib/notetaker.ts) is
//                      queued too, whoever the workspace's members are, because the app sends it, not a person.
//   processTeamEmail   the worker's team_email job. Reads the whole email, checks it really came from that sender,
//                      finds or starts its chat, saves the person's words, runs the team's turn and emails the answer.
// Anything that isn't for a workspace, or isn't from someone it accepts, gets no reply. Only a count per day and
// reason is kept (team_email_drops), never the address or the text.
// Pure: the database, Resend and the turn come in as deps. The server's are in src/lib/teamEmailServer.ts.
import type { ChatEvent } from "./agentLoop.ts";
import { answerOnce, type Marks } from "./answerOnce.ts";
import { wordsFor, type StoredFile } from "./attachments.ts";
import type { Email } from "./emailKit.ts";
import type { ReceivedEmail } from "./email.ts";
import { emailText, trimEmail } from "./emailText.ts";
import type { JobResult } from "./jobs.ts";
import { MeetingError, type NotesInput, type NotesResult } from "./meetingNotes.ts";
import { notetakerEmail, notetakerOf, notetakerTitle, VENDOR_NAME } from "./notetaker.ts";
import type { Line } from "./transcript.ts";
import { verifyWebhook } from "./standardWebhooks.ts";
import type { AgentKey } from "./team.ts";
import {
  addressOf,
  authPassed,
  cleanSubject,
  EMAILS_PER_HOUR,
  emailThreadTitle,
  findTeamAddresses,
  isAutomatic,
  isForward,
  newThreadToken,
  pickThread,
  replyIds,
  routingText,
  senderVerdict,
  TEAM_EMAIL_FAILED,
  teamAddress,
  type DropReason,
  type SenderRow,
  type StoredEmail,
} from "./teamEmail.ts";
import { replyFrom, replyHeaders, teamReplyEmail, type ReplyApproval } from "./teamEmailReply.ts";

export type Result = { status: number; body: Record<string, unknown> };

export type InboundDeps = {
  /** TEAM_EMAIL_DOMAIN. Null means the door is off and the route answers 404. */
  domain: string | null;
  /** RESEND_INBOUND_SECRET, the webhook's signing secret (whsec_...). */
  secret: string | undefined;
  now?: number;
  /** The workspace with this address. */
  findAddress: (slug: string) => Promise<{ workspace_id: string; enabled: boolean } | null>;
  /** team_email_sender(): a member with their role, an extra sender, or null. */
  sender: (workspaceId: string, email: string) => Promise<SenderRow | null>;
  /** queue_team_email(): true when this call queued the job, false when it was already queued. */
  queue: (emailId: string, workspaceId: string) => Promise<boolean>;
  /** count_team_email_drop(). Never throws to the caller. */
  drop: (reason: DropReason) => Promise<void>;
};

type Payload = { type?: unknown; data?: { email_id?: unknown; from?: unknown; to?: unknown; cc?: unknown; received_for?: unknown; subject?: unknown } };
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const ok = (body: Record<string, unknown> = {}): Result => ({ status: 200, body: { ok: true, ...body } });

/** Most of our addresses one email is queued for. */
const MAX_TEAMS = 5;

/** POST /api/email/inbound. A drop still answers 200, so Resend doesn't send it again. */
export async function handleInbound(req: { headers: Headers; body: string }, d: InboundDeps): Promise<Result> {
  if (!d.domain) return { status: 404, body: { error: "Not found." } };
  if (!verifyWebhook(req.headers, req.body, d.secret, d.now)) return { status: 401, body: { error: "Bad or missing signature." } };
  let p: Payload;
  try {
    p = JSON.parse(req.body) as Payload;
  } catch {
    return { status: 400, body: { error: "Bad body." } };
  }
  if (p?.type !== "email.received") return ok({ ignored: true });
  const data = p.data ?? {};
  const emailId = typeof data.email_id === "string" && /^[A-Za-z0-9-]{1,100}$/.test(data.email_id) ? data.email_id : null;
  if (!emailId) return { status: 400, body: { error: "Bad body." } };
  const dropped = async (reason: DropReason) => {
    await d.drop(reason).catch(() => {});
    return ok({ dropped: true });
  };

  const from = addressOf(data.from);
  // A notetaker's summary comes from the app, not a member. The job checks the app really sent it.
  const notetaker = Boolean(from && notetakerOf(from, typeof data.subject === "string" ? data.subject : null));
  /** Queues the email for the team at one address, or says why not. */
  const queueFor = async (slug: string): Promise<DropReason | boolean> => {
    const where = await d.findAddress(slug);
    if (!where) return "unknown_address";
    if (!where.enabled) return "off";
    if (!from) return "unknown_sender";
    // Our own answers coming back (a forwarding rule, an auto reply) would start a loop.
    if (from.endsWith(`@${d.domain}`)) return "loop";
    if (!notetaker) {
      const v = senderVerdict(await d.sender(where.workspace_id, from));
      if (!v.ok) return v.reason;
    }
    return d.queue(emailId, where.workspace_id);
  };
  // An email to two teams is a job for each, and each one answers.
  const slugs = [...new Set(findTeamAddresses([list(data.to), list(data.cc), list(data.received_for)], d.domain).map((a) => a.slug))].slice(0, MAX_TEAMS);
  if (!slugs.length) return dropped("unknown_address");
  const queued: boolean[] = [];
  for (const slug of slugs) {
    const out = await queueFor(slug);
    if (typeof out === "boolean") queued.push(out);
    else await d.drop(out).catch(() => {});
  }
  return queued.length ? ok({ queued: queued.some(Boolean) }) : ok({ dropped: true });
}

// ─────────────── the job ───────────────

export type JobDeps = {
  domain: string;
  appUrl: string;
  now: () => number;
  getEmail: (id: string) => Promise<ReceivedEmail>;
  /** The workspace's address. */
  address: (workspaceId: string) => Promise<{ slug: string; enabled: boolean } | null>;
  sender: (workspaceId: string, email: string) => Promise<SenderRow | null>;
  /** How many emails this workspace received since a time. */
  inboundSince: (workspaceId: string, since: string) => Promise<number>;
  drop: (reason: DropReason) => Promise<void>;
  /** An email chat of this workspace by its token. */
  threadByToken: (workspaceId: string, token: string) => Promise<{ thread_id: string; token: string } | null>;
  /** The chats of this workspace that these Message-IDs belong to, by id. */
  threadsByMessageIds: (workspaceId: string, ids: string[]) => Promise<Record<string, string>>;
  /** The token of an email chat. */
  tokenOf: (workspaceId: string, threadId: string) => Promise<string | null>;
  /** Makes the chat (threads) and its email row (team_email_threads). */
  startThread: (workspaceId: string, t: { id: string; title: string; subject: string; token: string; createdBy: string | null }) => Promise<void>;
  /** Saves a Message-ID for the chat, with the received email that brought it. False when this workspace already has it. */
  recordMessage: (workspaceId: string, threadId: string, messageId: string, direction: "in" | "out", emailId?: string) => Promise<boolean>;
  /** The chat a Message-ID is in, and the received email that brought it. */
  recorded: (workspaceId: string, messageId: string) => Promise<{ thread_id: string; email_id: string | null } | null>;
  /** How far this email's answer got. */
  marks: Marks<EmailReply>;
  /** The chat's Message-IDs, oldest first. */
  references: (workspaceId: string, threadId: string) => Promise<string[]>;
  saveMessage: (workspaceId: string, threadId: string, content: string, meta: Record<string, unknown>) => Promise<void>;
  /**
   * Keeps the email's images and PDFs as chat files (pickAttachments, src/lib/attachmentsServer.ts saveFile), so the
   * team reads them like files attached in the app. Returns the saved files and the names of the ones left out.
   */
  saveAttachments: (workspaceId: string, emailId: string) => Promise<{ files: StoredFile[]; skipped: string[] }>;
  /** Runs the team's turn on this chat. Every change waits for approval (capTrust). */
  runTurn: (workspaceId: string, threadId: string, text: string, emit: (e: ChatEvent) => void) => Promise<void>;
  /** Saves an Approve link for this member and returns its address (src/lib/approveLink.ts). */
  approveLink: (workspaceId: string, approvalId: number, userId: string) => Promise<string>;
  send: (to: string, mail: Email, o: { from: string; replyTo: string; headers: Record<string, string>; idempotencyKey: string }) => Promise<void>;
  newId: () => string;
  log: (message: string) => void;
  /** Writes meeting notes from a notetaker's summary (src/lib/meetingNotes.ts writeMeetingNotes). */
  meetingNotes: (input: NotesInput) => Promise<NotesResult>;
};

/** A finished answer, kept until it's sent. messageId: the Message-ID it goes out with. */
export type EmailReply = { agent: AgentKey; text: string; approvals: { id: number; title: string }[]; messageId: string };

const HOUR = 3_600_000;
const MAX_MESSAGE_ID = 300;
const ERROR_CHARS = 300;

/** A notetaker summary as lines the notes AI reads: one per paragraph. */
export const summaryLines = (text: string): Line[] =>
  text
    .split("\n\n")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => ({ speaker: "", text: p }));

/**
 * A notetaker's meeting summary becomes notes on the Meetings page instead of a chat. One the app sent itself must pass
 * DMARC, so the From line is proven. One a person forwarded must come from someone the address accepts.
 */
async function notetakerJob(
  ws: string,
  e: ReceivedEmail,
  from: string,
  emailId: string,
  d: JobDeps,
  drop: (reason: DropReason) => Promise<JobResult>,
): Promise<JobResult | null> {
  const forward = isForward(e.subject);
  const raw = emailText(e);
  const nt = notetakerEmail({ from, subject: e.subject, text: raw, forward });
  if (!nt) return null;
  let by: string | null = null;
  if (nt.direct) {
    if (e.authentication?.dmarc !== "pass") return drop("unverified");
  } else {
    const v = senderVerdict(await d.sender(ws, from));
    if (!v.ok) return drop(v.reason);
    by = v.sender.kind === "member" ? v.sender.userId : null;
  }
  if ((await d.inboundSince(ws, new Date(d.now() - HOUR).toISOString())) >= EMAILS_PER_HOUR) return drop("too_many");
  const lines = summaryLines(trimEmail(raw, { forward }));
  if (!lines.length) return drop("empty");
  const id = (e.message_id ?? "").trim() || emailId;
  try {
    const out = await d.meetingNotes({
      workspaceId: ws,
      source: "notetaker",
      lines,
      externalId: `notetaker:${id}`.slice(0, MAX_MESSAGE_ID),
      title: notetakerTitle(nt.subject),
      summaryFrom: VENDOR_NAME[nt.vendor],
      by,
    });
    d.log(`Team email ${emailId}: ${VENDOR_NAME[nt.vendor]} notes saved as meeting ${out.id}.`);
    return { status: "done" };
  } catch (err) {
    // Already saved, or the plan has no notes left this month: nothing to try again.
    if (err instanceof MeetingError) {
      d.log(`Team email ${emailId}: no meeting notes: ${err.message}`);
      return { status: "done" };
    }
    return { status: "retry", error: `Meeting notes from team email ${emailId}: ${String((err as Error)?.message ?? err).slice(0, ERROR_CHARS)}` };
  }
}

/** The worker's team_email job. One answer for each email: a hiccup goes on from where it stopped (src/lib/answerOnce.ts). */
export async function processTeamEmail(job: { workspace_id: string | null; payload: Record<string, unknown> }, d: JobDeps): Promise<JobResult> {
  const ws = job.workspace_id;
  const emailId = typeof job.payload.email_id === "string" ? job.payload.email_id : "";
  if (!ws || !emailId) return { status: "failed", error: "A team_email job needs a workspace and an email id." };
  const drop = async (reason: DropReason): Promise<JobResult> => {
    await d.drop(reason).catch(() => {});
    return { status: "done" };
  };

  const progress = await d.marks.read();
  if (progress.answered) return { status: "done" };
  const e = await d.getEmail(emailId);
  const addr = await d.address(ws);
  if (!addr || !addr.enabled) return drop("off");
  const from = addressOf(e.from);
  if (!from) return drop("unknown_sender");
  // The From line can be faked. Only an email the receiving server proved came from that address is answered.
  if (!authPassed(e.authentication)) return drop("unverified");
  // Notetaker mail is automatic, so it's picked out before the loop check below would drop it.
  if (!from.endsWith(`@${d.domain}`)) {
    const notes = await notetakerJob(ws, e, from, emailId, d, drop);
    if (notes) return notes;
  }
  if (from.endsWith(`@${d.domain}`) || isAutomatic(from, e.headers)) return drop("loop");
  const v = senderVerdict(await d.sender(ws, from));
  if (!v.ok) return drop(v.reason);

  const messageId = /^<[^<>\s]{1,298}>$/.test(e.message_id ?? "") ? e.message_id! : `<${emailId}@inbound.${d.domain}>`;
  const before = await d.recorded(ws, messageId);
  // A second copy of an email this team already has (sent to two of our addresses).
  if (before && before.email_id !== emailId) return { status: "done" };
  if (!before && (await d.inboundSince(ws, new Date(d.now() - HOUR).toISOString())) >= EMAILS_PER_HOUR) return drop("too_many");

  const words = trimEmail(emailText(e), { forward: isForward(e.subject) });
  const subject = cleanSubject(e.subject);
  const content = words || subject;
  if (!content && !e.attachments.length) return drop("empty");

  // Which chat: the token in the address it was sent to, else the In-Reply-To and References headers.
  // A job that runs again goes on in the chat it picked the first time.
  let byToken: { thread_id: string; token: string } | null = null;
  if (!before) for (const a of findTeamAddresses([e.to, e.cc, e.received_for], d.domain)) byToken ??= a.token ? await d.threadByToken(ws, a.token) : null;
  const ids = replyIds(e.headers);
  let threadId = before?.thread_id ?? pickThread({ tokenThread: byToken?.thread_id ?? null, ids, byId: await d.threadsByMessageIds(ws, ids) });
  let token = byToken?.token ?? (threadId ? await d.tokenOf(ws, threadId) : null);
  const userId = v.sender.kind === "member" ? v.sender.userId : null;
  if (!threadId || !token) {
    // A new email, or (rarely) a chat with no email row: a new chat titled from the subject.
    threadId = d.newId();
    token = newThreadToken();
    await d.startThread(ws, { id: threadId, title: emailThreadTitle(e.subject), subject, token, createdBy: userId });
  }

  if (!before && !(await d.recordMessage(ws, threadId, messageId, "in", emailId))) return { status: "done" };
  const chat = { id: threadId, token };

  const turn = async (): Promise<EmailReply | null> => {
    // Images and PDFs become chat files the team reads; anything else is only named.
    let saved: { files: StoredFile[]; skipped: string[] } = { files: [], skipped: e.attachments.map((a) => a.filename) };
    if (e.attachments.length) {
      try {
        saved = await d.saveAttachments(ws, emailId);
      } catch (err) {
        d.log(`Team email ${emailId}: attachments weren't saved: ${String((err as Error)?.message ?? err).slice(0, 200)}`);
      }
    }
    const meta: StoredEmail = { from, to: teamAddress(addr.slug, d.domain), subject, attachments: saved.skipped.slice(0, 20) };
    await d.saveMessage(ws, chat.id, content, { user: from, email: meta, ...(saved.files.length ? { files: saved.files } : {}) });

    // The turn: smart routing picks who answers, a tag in the subject or first line picks them by name.
    let last: { agent: AgentKey; text: string } | null = null;
    const approvals: EmailReply["approvals"] = [];
    await d.runTurn(ws, chat.id, routingText(e.subject, content || wordsFor("", saved.files)), (ev) => {
      if (ev.type === "message" && ev.text.trim()) last = { agent: ev.agent, text: ev.text };
      if (ev.type === "approval" && !approvals.some((a) => a.id === ev.id)) approvals.push({ id: ev.id, title: ev.title });
    });
    const answer = last as { agent: AgentKey; text: string } | null;
    return answer && { ...answer, approvals, messageId: outId };
  };

  const outId = `<${d.newId()}@${d.domain}>`;
  const send = async (r: EmailReply) => {
    const links: ReplyApproval[] = [];
    for (const a of r.approvals) {
      let approveUrl: string | null = null;
      if (v.sender.kind === "member" && v.sender.canApprove) {
        try {
          approveUrl = await d.approveLink(ws, a.id, v.sender.userId);
        } catch (err) {
          d.log(`Team email ${emailId}: no Approve link for approval ${a.id}: ${String((err as Error)?.message ?? err).slice(0, 200)}`);
        }
      }
      links.push({ id: a.id, title: a.title, approveUrl, openUrl: `${d.appUrl}/approvals/${a.id}` });
    }
    const earlier = (await d.references(ws, chat.id)).filter((id) => id !== messageId && id !== r.messageId);
    const mail = teamReplyEmail({ agent: r.agent, text: r.text, subject: e.subject, approvals: links, threadUrl: `${d.appUrl}/chat/${chat.id}`, address: teamAddress(addr.slug, d.domain) });
    await d.send(from, mail, {
      from: replyFrom(r.agent, addr.slug, d.domain),
      replyTo: teamAddress(addr.slug, d.domain, chat.token),
      headers: { ...replyHeaders(messageId, earlier), "Message-ID": r.messageId },
      idempotencyKey: `team-email-${emailId}-${ws}`,
    });
    await d.recordMessage(ws, chat.id, r.messageId, "out").catch(() => false);
  };

  return answerOnce<EmailReply>({
    what: `Team email ${emailId} in workspace ${ws}`,
    marks: d.marks,
    turn,
    failed: { agent: "chief", text: TEAM_EMAIL_FAILED, approvals: [], messageId: outId },
    send,
    // Resend keeps the idempotency key, so the same answer sent again arrives once.
    maybeSent: null,
  });
}
