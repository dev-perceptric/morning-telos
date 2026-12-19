import "server-only";
import { randomUUID } from "node:crypto";
import { runTurn, type ChatEvent, type TeamStore } from "../agentLoop.ts";
import { brainTools, teamContext } from "../brainServer.ts";
import { channelTurn } from "../channelTurn.ts";
import { rateLimiter } from "../chat.ts";
import { teamClient } from "../claude.ts";
import { claudeRouter } from "../router.ts";
import { startRoutineThread, type RoutineRow } from "../routinesServer.ts";
import { AGENTS, parseMentions, type AgentKey } from "../team.ts";
import { capTrust } from "../teamEmail.ts";
import { loadWorkspace, teamStore } from "../teamStore.ts";
import { teamTools } from "../teamTools.ts";
import type { McpCtx } from "./auth.ts";
import { ToolError } from "./protocol.ts";

// One turn of the team for an AI app, the same way a Telegram message runs one (src/lib/telegramServer.ts): the
// person's words go into a chat in the app, the team answers there with the app's own tools, and the last answer comes
// back. Like a text or a Telegram message, every change waits in Approvals for the owner's OK, even on autopilot: the
// words came from another AI app, not from someone at the keyboard in Morning Telos.

/** Turns an AI app may start in one workspace in an hour, the same as chats in the app (POST /api/chat). */
const TURNS_PER_HOUR = 60;
const HOUR = 3_600_000;
const limited = rateLimiter(TURNS_PER_HOUR, HOUR);

export type TurnAnswer = { threadId: string; agent: AgentKey | null; text: string; approvals: number };

const log = (message: string) => console.error(message);

/** Runs the team on a chat that already holds the person's message, and collects the last answer. */
async function answer(ctx: McpCtx, threadId: string, text: string, forced: AgentKey, emit: (e: ChatEvent) => void) {
  const workspace = await loadWorkspace(ctx.db, ctx.ws);
  if (!workspace) throw new ToolError("This workspace is gone.");
  const client = teamClient();
  const base = teamStore(ctx.db, ctx.ws);
  const store: TeamStore = { ...base, prefs: async () => capTrust(await base.prefs()) };
  await runTurn(
    { workspace, threadId, text, forced },
    {
      client,
      router: client ? claudeRouter(client as Parameters<typeof claudeRouter>[0]) : null,
      store,
      emit,
      log,
      tools: teamTools(ctx.db, { log, extra: [brainTools(ctx.db, ctx.ws)] }),
      context: teamContext(ctx.db, { text, log }),
    },
  );
}

function checkLimit(ctx: McpCtx) {
  if (limited(ctx.ws)) throw new ToolError("That's a lot of messages this hour. Try again soon.");
}

/** The message as the person would type it in the app: tagged with the teammate's name when it isn't already. */
export function taggedMessage(agent: AgentKey, message: string): string {
  return parseMentions(message).includes(agent) ? message : `@${AGENTS[agent].god} ${message}`;
}

/** Sends `message` to one teammate in this connection's chat (a new chat after 6 quiet hours) and waits for the answer. */
export async function askTeammate(ctx: McpCtx, agent: AgentKey, message: string): Promise<TurnAnswer> {
  checkLimit(ctx);
  const body = taggedMessage(agent, message);
  const out = await channelTurn(
    { workspaceId: ctx.ws, userId: ctx.userId, body, meta: { user: ctx.email ?? ctx.userId, mcp: ctx.clientName }, thread: ctx.thread, fallbackTitle: `From ${ctx.clientName}`, now: Date.now() },
    {
      startThread: async (w, t) => {
        const { error } = await ctx.db.from("threads").insert({ id: t.id, workspace_id: w, title: t.title, created_by: t.createdBy });
        if (error) throw new Error(`Chat wasn't started: ${error.message}`);
      },
      setThread: async (threadId, at) => {
        const { error } = await ctx.db.from("oauth_tokens").update({ thread_id: threadId, thread_at: at }).eq("id", ctx.tokenId).eq("workspace_id", ctx.ws);
        if (error) throw new Error(`Chat wasn't saved: ${error.message}`);
      },
      saveMessage: async (w, threadId, content, meta) => {
        const { error } = await ctx.db.from("messages").insert({ thread_id: threadId, workspace_id: w, role: "user", agent: null, content, meta });
        if (error) throw new Error(`Message wasn't saved: ${error.message}`);
      },
      runTurn: (_w, threadId, text, emit) => answer(ctx, threadId, text, agent, emit),
      newId: () => randomUUID(),
    },
  );
  return { threadId: out.threadId, agent: out.answer?.agent ?? null, text: out.answer?.text ?? "", approvals: out.approvals };
}

/** Runs a routine now, like Run now on the Routines page: a new chat with its instruction, answered by its teammate. */
export async function runRoutineNow(ctx: McpCtx, r: RoutineRow): Promise<TurnAnswer> {
  checkLimit(ctx);
  const threadId = await startRoutineThread(ctx.db, r, { userId: ctx.userId, email: ctx.email ?? ctx.userId, now: true });
  const last: { agent: AgentKey | null; text: string } = { agent: null, text: "" };
  const approvals = new Set<number>();
  await answer(ctx, threadId, r.instruction, r.agent, (e) => {
    if (e.type === "message" && e.text.trim()) Object.assign(last, { agent: e.agent, text: e.text });
    if (e.type === "approval") approvals.add(e.id);
  });
  return { threadId, ...last, approvals: approvals.size };
}
