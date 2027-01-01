// Messaging the team on Telegram, step by step (src/lib/telegram.ts says what it is). Shaped like texting
// (src/lib/smsInbound.ts):
//   handleTelegramInbound  POST /api/telegram/inbound. Telegram calls it for every message to our bot. Checks the
//                          secret header, handles /start <code>, /stop and /help, finds the member by their linked
//                          chat, and queues one telegram_in job. Short replies ride back in the webhook's answer
//                          (Telegram sends them for us), so it answers in milliseconds.
//   processTelegram        the worker's telegram_in job. Runs the team's turn in the member's Telegram chat in the app
//                          and sends the answer back.
//   runTelegramAlerts      the worker's telegram_alerts job, every 5 minutes (src/lib/alerts.ts), for members whose
//                          alerts go by Telegram.
// A message from a chat nobody linked gets one short note pointing to Settings, and never reaches a workspace.
// Pure: the database, Telegram and the turn come in as deps. The server's are in src/lib/telegramServer.ts.
import type { ChatEvent } from "./agentLoop.ts";
import { answerOnce, waitTurn, type Marks, type WaitDeps } from "./answerOnce.ts";
import { runAlerts, type AlertCounts, type AlertPatch, type AlertRow, type Role } from "./alerts.ts";
import { channelTurn } from "./channelTurn.ts";
import type { JobResult } from "./jobs.ts";
import { BOT, commandOf, telegramAnswer, TELEGRAM_IN_PER_HOUR, TELEGRAM_THREAD_TITLE } from "./telegram.ts";
import { isBlockedError, linkCodeHash, secretMatches, splitMessage, TelegramError, type TelegramConfig } from "./telegramApi.ts";
import { AGENTS } from "./team.ts";

const OK = 200;
const BAD_REQUEST = 400;
const FORBIDDEN = 403;
const TOO_MANY = 429;
const SERVER_ERROR = 500;
const NOT_READY = 503;
const HOUR = 3_600_000;
const ERROR_CHARS = 300;

/** A plain answer (later: the team's turn, which the route runs after Telegram has its 200), or a Bot API call for Telegram to make for us (https://core.telegram.org/bots/api#making-requests-when-getting-updates). */
export type InboundResult = { status: number; body: string; later?: () => Promise<void> } | { status: number; json: { method: "sendMessage"; chat_id: number; text: string } };
const ANSWERED: InboundResult = { status: OK, body: "" };
const say = (chatId: number, text: string): InboundResult => ({ status: OK, json: { method: "sendMessage", chat_id: chatId, text } });

export type LinkResult = { status: "ok"; workspace_id: string } | { status: "missing" | "expired" | "not_member" };

export type InboundDeps = {
  /** TELEGRAM_*. Null means Telegram is off and the route answers 503. */
  config: TelegramConfig | null;
  /** The member and workspace a chat is linked to, or null. */
  chatOf: (chatId: number) => Promise<{ user_id: string; workspace_id: string } | null>;
  /** The member's role in the workspace, or null when they aren't in it. */
  role: (workspaceId: string, userId: string) => Promise<Role | null>;
  /** telegram_seen(): true the first time this update comes. */
  seen: (updateId: number) => Promise<boolean>;
  /** queue_telegram(): true when this call queued the job, false when it was already queued. */
  queue: (updateId: number, workspaceId: string, userId: string, chatId: number, body: string) => Promise<boolean>;
  /** Runs the queued job right away (src/lib/jobsServer.ts runNow). */
  run: (updateId: number, workspaceId: string) => Promise<void>;
  /** telegram_link() with the code's hash. */
  link: (codeHash: string, chatId: number, username: string | null) => Promise<LinkResult>;
  /** Unlinks the chat. True when one was linked. */
  unlink: (chatId: number) => Promise<boolean>;
  workspaceName: (workspaceId: string) => Promise<string | null>;
};

/** The parts of Telegram's Update this uses. */
type Update = {
  update_id?: unknown;
  message?: { text?: unknown; chat?: { id?: unknown; type?: unknown }; from?: { username?: unknown } };
};

// A Telegram username. Matches "ana_b", rejects "ana b" and "".
// https://regex101.com/?regex=%5E%5BA-Za-z0-9_%5D%7B1%2C32%7D%24&testString=ana_b
const USERNAME = /^[A-Za-z0-9_]{1,32}$/;
const usernameOf = (v: unknown) => (typeof v === "string" && USERNAME.test(v) ? v : null);

/**
 * POST /api/telegram/inbound, with the raw body and the X-Telegram-Bot-Api-Secret-Token header. Anything but a bad
 * secret answers 200, so Telegram doesn't send it again. Groups, channels and edits are ignored.
 */
export async function handleTelegramInbound(req: { body: string; secret: string | null }, d: InboundDeps): Promise<InboundResult> {
  if (!d.config) return { status: NOT_READY, body: "Telegram is not set up yet." };
  if (!secretMatches(req.secret, d.config.secret)) return { status: FORBIDDEN, body: "Bad or missing secret." };
  let update: Update;
  try {
    update = JSON.parse(req.body) as Update;
  } catch {
    return ANSWERED;
  }
  const updateId = update?.update_id;
  const msg = update?.message;
  const chatId = msg?.chat?.id;
  if (typeof updateId !== "number" || !Number.isSafeInteger(updateId) || updateId < 0) return ANSWERED;
  if (!msg || msg.chat?.type !== "private" || typeof chatId !== "number" || !Number.isSafeInteger(chatId)) return ANSWERED;
  const text = typeof msg.text === "string" ? msg.text.trim() : null;
  // Each note below goes once, even when Telegram sends the update twice.
  const once = async (note: string) => ((await d.seen(updateId)) ? say(chatId, note) : ANSWERED);

  const cmd = commandOf(text);
  if (cmd?.kind === "help") return once(BOT.help);
  if (cmd?.kind === "stop") {
    // First the unlink, so an error on the way leaves the update unseen and Telegram's next try still disconnects.
    const had = await d.unlink(chatId);
    return once(had ? BOT.stopped : BOT.notLinked);
  }
  if (cmd?.kind === "start") {
    if (!cmd.code) return once((await d.chatOf(chatId)) ? BOT.help : BOT.connectFirst);
    const linked = await d.link(linkCodeHash(cmd.code), chatId, usernameOf(msg.from?.username));
    if (linked.status === "not_member") return once(BOT.notMember);
    // A used code from a chat that is connected: Telegram's second try after the first one linked it.
    const now = linked.status === "ok" ? linked : linked.status === "missing" ? await d.chatOf(chatId) : null;
    if (!now) return once(BOT.badLink);
    return once(BOT.welcome((await d.workspaceName(now.workspace_id)) ?? "your workspace"));
  }

  const who = await d.chatOf(chatId);
  if (!who) return once(BOT.notLinked);
  const role = await d.role(who.workspace_id, who.user_id);
  if (!role || role === "viewer") return once(BOT.notMember);
  if (text === null) return once(BOT.nonText);
  if (!text) return ANSWERED;
  const queued = await d.queue(updateId, who.workspace_id, who.user_id, chatId, text);
  return queued ? { status: OK, body: "", later: () => d.run(updateId, who.workspace_id) } : ANSWERED;
}

// ─────────────── the job ───────────────

export type ChatRow = { user_id: string; workspace_id: string; chat_id: number; thread_id: string | null; thread_at: string | null };

export type JobDeps = WaitDeps & {
  appUrl: string;
  now: () => number;
  chatOfUser: (userId: string) => Promise<ChatRow | null>;
  /** The member's role and sign-in email in the workspace, or null when they aren't in it. */
  member: (workspaceId: string, userId: string) => Promise<{ role: Role; email: string | null } | null>;
  /** How many messages this member sent since a time, this one included. */
  inboundSince: (userId: string, since: string) => Promise<number>;
  startThread: (workspaceId: string, t: { id: string; title: string; createdBy: string }) => Promise<void>;
  setThread: (userId: string, threadId: string, at: string) => Promise<void>;
  saveMessage: (workspaceId: string, threadId: string, content: string, meta: Record<string, unknown>) => Promise<void>;
  /** Runs the team's turn. Every change waits for approval, exactly like a text. */
  runTurn: (workspaceId: string, threadId: string, text: string, emit: (e: ChatEvent) => void) => Promise<void>;
  /** sendMessage, in parts of 4096 characters. */
  send: (chatId: number, text: string) => Promise<void>;
  /** How far this message's answer got: the parts of it still to send. */
  marks: Marks<string[]>;
  /** Unlinks a member whose chat blocked the bot. */
  unlinkUser: (userId: string) => Promise<void>;
  newId: () => string;
  log: (message: string) => void;
};

/** A number from a job's payload, which may hold it as a string (bigint). NaN for anything else. */
function num(v: unknown): number {
  if (typeof v === "number") return v;
  return typeof v === "string" ? Number(v) : NaN;
}

/** The worker's telegram_in job. One answer for each message, in the order they came (src/lib/answerOnce.ts). */
export async function processTelegram(job: { id: number; workspace_id: string | null; payload: Record<string, unknown> }, d: JobDeps): Promise<JobResult> {
  const ws = job.workspace_id;
  const userId = typeof job.payload.user_id === "string" ? job.payload.user_id : "";
  const updateId = num(job.payload.update_id);
  const chatId = num(job.payload.chat_id);
  const body = typeof job.payload.body === "string" ? job.payload.body.trim() : "";
  if (!ws || !userId || !Number.isSafeInteger(updateId) || !Number.isSafeInteger(chatId)) return { status: "failed", error: "A telegram_in job needs a workspace, a member, an update and a chat." };
  if (!body) return { status: "done" };
  const mine = async () => {
    const row = await d.chatOfUser(userId);
    return row && row.workspace_id === ws && Number(row.chat_id) === chatId ? row : null;
  };
  let row = await mine();
  // The member disconnected, linked another chat, or pointed messages at another workspace since this came in.
  if (!row) return { status: "done" };
  const who = await d.member(ws, userId);
  if (!who || who.role === "viewer") return { status: "done" };
  const progress = await d.marks.read();
  if (progress.answered) return { status: "done" };
  const sendOrUnlink = async (text: string) => {
    try {
      await d.send(chatId, text);
    } catch (e) {
      if (!isBlockedError(e)) throw e;
      await d.unlinkUser(userId);
    }
  };
  if (!progress.started) {
    if ((await d.inboundSince(userId, new Date(d.now() - HOUR).toISOString())) > TELEGRAM_IN_PER_HOUR) {
      await sendOrUnlink(BOT.tooMany).catch((e) => d.log(`Telegram note failed: ${String((e as Error)?.message ?? e).slice(0, ERROR_CHARS)}`));
      return { status: "done" };
    }
    await waitTurn(job.id, d);
    // Read again: the message before may have started the chat, or the person disconnected since.
    row = await mine();
    if (!row) return { status: "done" };
  }

  const { thread_id, thread_at } = row;
  return answerOnce<string[]>({
    what: `Telegram update ${updateId}`,
    marks: d.marks,
    turn: async () => {
      const turn = await channelTurn(
        { workspaceId: ws, userId, body, meta: { user: who.email ?? userId, telegram: true }, thread: { id: thread_id, at: thread_at }, fallbackTitle: TELEGRAM_THREAD_TITLE, now: d.now() },
        { ...d, setThread: (threadId, at) => d.setThread(userId, threadId, at) },
      );
      if (!turn.answer) return null;
      return splitMessage(telegramAnswer({ name: AGENTS[turn.answer.agent].god, text: turn.answer.text, approvals: turn.approvals, approvalsUrl: `${d.appUrl}/approvals` }));
    },
    failed: [BOT.failed],
    // Each part that went is taken off, so a retry goes on with the rest.
    send: async (parts) => {
      for (let i = 0; i < parts.length; i++) {
        await sendOrUnlink(parts[i]);
        if (i + 1 < parts.length) await d.marks.keep(parts.slice(i + 1));
      }
    },
    // Telegram said no only when it gave an error. Anything else, and the message may have gone.
    maybeSent: (e) => !(e instanceof TelegramError && e.status >= BAD_REQUEST),
  });
}

// ─────────────── alerts ───────────────

/** A linked chat with its alert switches. approvals_texted_at holds telegram_chats.approvals_sent_at. */
export type AlertChat = AlertRow & { chat_id: number };

export type AlertDeps = {
  appUrl: string;
  now: () => number;
  /** Linked chats whose alerts go by Telegram, with at least one alert on. */
  chats: () => Promise<AlertChat[]>;
  role: (workspaceId: string, userId: string) => Promise<Role | null>;
  pending: (workspaceId: string, since: string) => Promise<{ total: number; fresh: number }>;
  notesSince: (workspaceId: string, since: string) => Promise<{ title: string; todos: number; created_at: string }[]>;
  dayCounts: (workspaceId: string, since: string) => Promise<{ done: number; notes: number }>;
  /** telegram_claim_approvals_alert(). */
  claimApprovals: (userId: string) => Promise<boolean>;
  mark: (userId: string, patch: AlertPatch, was: AlertPatch) => Promise<boolean>;
  send: (chatId: number, text: string) => Promise<void>;
  unlinkUser: (userId: string) => Promise<void>;
  log: (message: string) => void;
};

/** The worker's telegram_alerts job. A chat that blocked the bot is unlinked and gets nothing more. */
export async function runTelegramAlerts(d: AlertDeps): Promise<AlertCounts> {
  return runAlerts<AlertChat>({
    ...d,
    rows: d.chats,
    blocked: async () => false,
    send: async (c, body) => {
      try {
        await d.send(Number(c.chat_id), body);
        return true;
      } catch (e) {
        if (!isBlockedError(e)) throw e;
        await d.unlinkUser(c.user_id);
        return false;
      }
    },
    tryLater: (e) => e instanceof TelegramError && (e.status === TOO_MANY || e.status >= SERVER_ERROR),
    label: "Telegram alerts",
  });
}
