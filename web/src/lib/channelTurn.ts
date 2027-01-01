// One turn of the team for a message that came from outside the app (a text, or a Telegram message): find or start
// the member's chat, save their words, run the team's turn, and hand back the last answer and how many changes wait
// for approval. Shared by src/lib/smsInbound.ts and src/lib/telegramInbound.ts. Pure: the database and the turn come in
// as deps.
import type { ChatEvent } from "./agentLoop.ts";
import { cutText } from "./cutText.ts";
import type { AgentKey } from "./team.ts";

/** A message within 6 hours of the last one goes on in the same chat; after that it starts a new one. */
export const THREAD_GAP_MS = 21_600_000;
const TITLE_CHARS = 60;

/** A chat's title from the first message: its first line, cut to 60 characters, or `fallback` when it's empty. */
export function threadTitle(body: string, fallback: string): string {
  const t = body.split("\n")[0].trim();
  if (!t) return fallback;
  return t.length > TITLE_CHARS ? `${cutText(t, TITLE_CHARS - 1).trim()}…` : t;
}

export type TurnDeps = {
  /** Makes the chat (threads). */
  startThread: (workspaceId: string, t: { id: string; title: string; createdBy: string }) => Promise<void>;
  /** Saves the chat this member's messages go to now. */
  setThread: (threadId: string, at: string) => Promise<void>;
  saveMessage: (workspaceId: string, threadId: string, content: string, meta: Record<string, unknown>) => Promise<void>;
  /** Runs the team's turn on this chat. Every change waits for approval, since the message came from outside the app. */
  runTurn: (workspaceId: string, threadId: string, text: string, emit: (e: ChatEvent) => void) => Promise<void>;
  newId: () => string;
};

export type TurnInput = {
  workspaceId: string;
  userId: string;
  body: string;
  /** Stored with the message, like { user, sms: true } or { user, telegram: true }. */
  meta: Record<string, unknown>;
  /** The chat the last message went to, and when. */
  thread: { id: string | null; at: string | null };
  /** The new chat's title when the message has no first line. */
  fallbackTitle: string;
  now: number;
};

export type TurnOutput = { threadId: string; answer: { agent: AgentKey; text: string } | null; approvals: number };

/** Saves the message in the right chat and runs the team's turn on it. */
export async function channelTurn(i: TurnInput, d: TurnDeps): Promise<TurnOutput> {
  // Messages close together are one conversation, in one chat. A long gap starts a new chat.
  const recent = i.thread.id && i.thread.at && i.now - Date.parse(i.thread.at) < THREAD_GAP_MS ? i.thread.id : null;
  const threadId = recent ?? d.newId();
  if (!recent) await d.startThread(i.workspaceId, { id: threadId, title: threadTitle(i.body, i.fallbackTitle), createdBy: i.userId });
  await d.saveMessage(i.workspaceId, threadId, i.body, i.meta);
  await d.setThread(threadId, new Date(i.now).toISOString());

  let last: { agent: AgentKey; text: string } | null = null;
  const approvals = new Set<number>();
  await d.runTurn(i.workspaceId, threadId, i.body, (ev) => {
    if (ev.type === "message" && ev.text.trim()) last = { agent: ev.agent, text: ev.text };
    if (ev.type === "approval") approvals.add(ev.id);
  });
  return { threadId, answer: last as { agent: AgentKey; text: string } | null, approvals: approvals.size };
}
