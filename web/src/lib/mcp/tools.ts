import "server-only";
import type { TeamWorkspace, ToolContext, ToolDef } from "../agentLoop.ts";
import { workspaceAlertDeps } from "../alertsServer.ts";
import { approvalId, clip, decide, STATUS_LABEL, type Approval, type Decision } from "../approvals.ts";
import { APPS, DIRECT } from "../composio/catalog.ts";
import { connectionsOf } from "../composio/store.ts";
import { leadTools } from "../leadTools.ts";
import { meetingTools } from "../meetingTools.ts";
import { daysText, timeText } from "../routines.ts";
import { loadRoutine } from "../routinesServer.ts";
import { morningText } from "../sms.ts";
import { AGENTS, agentByGod, isAgentKey, ORDER, type AgentKey } from "../team.ts";
import { decideDeps, leadDeps, meetingDeps } from "../teamTools.ts";
import { agentStatus, agentToolkits, PRODUCT_BADGE } from "../teamView.ts";
import { wordpressSite } from "../wordpress/store.ts";
import { can, NEEDS, type Action } from "../workspace.ts";
import type { McpCtx } from "./auth.ts";
import { textResult, ToolError, type Schema, type ToolResult } from "./protocol.ts";
import { askTeammate, runRoutineNow, type TurnAnswer } from "./turn.ts";

// The tools Morning Telos's MCP server offers, shaped like Omniscient's src/lib/mcp/tools.ts. Each one reuses the code
// the app runs for the same job: the chat turn, the Approvals page's decide(), Midas's find_leads, the team's
// find_meetings, the morning summary and Run now on the Routines page. Every query names the token's workspace, and
// each tool needs the same role as the same job in the app (`need`, checked on every call in server.ts).

export type Tool = {
  name: string;
  title: string;
  /** The app action whose role this tool needs (src/lib/workspace.ts NEEDS). */
  need: Action;
  description: string;
  inputSchema: Schema;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint: boolean };
  run: (ctx: McpCtx, args: Record<string, unknown>) => Promise<ToolResult>;
};

const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const MAX_MESSAGE = 8000;
const MAX_LIST = 50;
const INPUT_CHARS = 2000;
const ACTIVITY_SHOWN = 20;
const DAY = 86_400_000;
const MAX_MEETINGS = 20;
/** The trust level that means autopilot (src/lib/agentLoop.ts Trust). */
const AUTOPILOT = 2;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const log = (message: string) => console.error(message);

/** Who `name` is: a teammate's name ("Alexander", "midas") or key ("chief"). Teammates who can't take work don't count. */
export function teammateOf(name: unknown): AgentKey {
  const raw = str(name);
  const n = raw.startsWith("@") ? raw.slice(1) : raw;
  const key = isAgentKey(n.toLowerCase()) ? (n.toLowerCase() as AgentKey) : agentByGod(n);
  if (!key || AGENTS[key].soon) throw new ToolError(`Pick one of the team: ${ORDER.filter((k) => !AGENTS[k].soon).map((k) => AGENTS[k].god).join(", ")}.`);
  return key;
}

/** A ToolContext for the team's own tools, so find_leads and find_meetings run here exactly as in the chat. */
const toolCtx = (ctx: McpCtx, agent: AgentKey): ToolContext => ({ workspace: { id: ctx.ws } as TeamWorkspace, agent, threadId: "", trust: 0, emit: () => {} });

async function runTeamTool(def: ToolDef, ctx: McpCtx, agent: AgentKey, args: Record<string, unknown>): Promise<ToolResult> {
  const out = await def.run(args, toolCtx(ctx, agent));
  if (out.isError) throw new ToolError(out.content);
  return { content: [{ type: "text", text: out.content }] };
}

const chatUrl = (ctx: McpCtx, threadId: string) => `${ctx.origin}/chat/${threadId}`;

/** A turn's answer as the AI app reads it. */
function turnResult(ctx: McpCtx, a: TurnAnswer): ToolResult {
  const who = a.agent ? AGENTS[a.agent].god : null;
  const waits = a.approvals ? ` ${a.approvals === 1 ? "One change waits" : `${a.approvals} changes wait`} in Approvals for an OK. Nothing was sent or changed outside Morning Telos yet.` : "";
  const data = { answered_by: who, answer: a.text, approvals_waiting: a.approvals, chat_url: chatUrl(ctx, a.threadId) };
  return textResult(data, `${who ?? "The team"} said:\n\n${a.text || "(no answer)"}${waits ? `\n\n${waits.trim()}` : ""}`);
}

const one = async <T>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>, what: string): Promise<T> => {
  const { data, error } = await q;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data as T;
};

// ─────────────── the team ───────────────

const listTeam: Tool = {
  name: "list_team",
  title: "List the AI team",
  need: "readChats",
  description: "The 8 AI employees: each one's name, job, whether they are working or paused, and which of the business's apps they can use. Call this to pick who to ask.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: READ,
  async run(ctx) {
    const [prefs, services, conns, wp] = await Promise.all([
      one<{ agent: string; enabled: boolean; trust: number }[]>(ctx.db.from("agent_prefs").select("agent, enabled, trust").eq("workspace_id", ctx.ws), "Team wasn't read"),
      one<{ product: string; status: string }[]>(ctx.db.from("services").select("product, status").eq("workspace_id", ctx.ws), "Services weren't read"),
      connectionsOf(ctx.db, ctx.ws),
      wordpressSite(ctx.db, ctx.ws),
    ]);
    const pref = (k: AgentKey) => (prefs ?? []).find((p) => p.agent === k);
    const ready = Object.fromEntries((services ?? []).map((s) => [s.product, s.status]));
    const connected = [...conns.filter((c) => c.status === "active").map((c) => c.toolkit), ...(wp ? ["wordpress"] : [])];
    const nameOf = (t: string) => APPS.find((a) => a.toolkit === t)?.name ?? DIRECT[t]?.name ?? t;
    const team = ORDER.map((k) => {
      const a = AGENTS[k];
      const paused = pref(k)?.enabled === false;
      const apps = a.apps.includes("*") ? connected : agentToolkits(k);
      return {
        name: a.god,
        job_title: a.name,
        job: a.job,
        status: agentStatus(k, { paused, services: ready, connected }).label,
        autopilot: (pref(k)?.trust ?? 0) >= AUTOPILOT,
        built_in: a.apps.filter((p) => p !== "*").map((p) => PRODUCT_BADGE[p]?.name ?? p),
        apps: apps.map((t) => ({ name: nameOf(t), connected: connected.includes(t) })),
      };
    });
    return textResult({ team }, "Changes from an AI app always wait in Approvals, even for teammates on autopilot.");
  },
};

const askEmployee: Tool = {
  name: "ask_employee",
  title: "Ask an AI employee",
  need: "chat",
  description:
    "Send a message to one AI employee, the same as typing it in the Morning Telos chat, and get their answer. They use the business's own apps and knowledge. Anything that would send, post, book or change something outside Morning Telos waits in Approvals for the owner's OK. It can take a minute.",
  inputSchema: {
    type: "object",
    properties: {
      employee: { type: "string", description: "Who to ask: Alexander, Midas, Irene, Cleo, Cyrus, Leo, Theseus or Archon. See list_team." },
      message: { type: "string", description: "What to say to them, in the person's own words." },
    },
    required: ["employee", "message"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  async run(ctx, args) {
    const agent = teammateOf(args.employee);
    const message = str(args.message);
    if (!message) throw new ToolError("Write a message.");
    if (message.length > MAX_MESSAGE) throw new ToolError(`Keep the message under ${MAX_MESSAGE.toLocaleString("en-US")} letters.`);
    return turnResult(ctx, await askTeammate(ctx, agent, message));
  },
};

// ─────────────── approvals ───────────────

const APPROVAL_COLUMNS = "id, workspace_id, thread_id, agent, product, tool, input, title, why, status, result, created_at, decided_at";

function approvalOut(ctx: McpCtx, a: Approval) {
  return {
    id: a.id,
    from: isAgentKey(a.agent) ? AGENTS[a.agent].god : null,
    title: a.title,
    why: a.why,
    status: STATUS_LABEL[a.status] ?? a.status,
    details: clip(JSON.stringify(a.input ?? {}), INPUT_CHARS),
    result: a.result ? clip(a.result, INPUT_CHARS) : null,
    created_at: a.created_at,
    url: `${ctx.origin}/approvals/${a.id}`,
  };
}

const listApprovals: Tool = {
  name: "list_approvals",
  title: "List approvals",
  need: "readChats",
  description: "The changes the AI team prepared that wait for an OK, with their exact details. Show these to the person before you approve or skip any of them.",
  inputSchema: { type: "object", properties: { include_done: { type: "boolean", description: "Also list the last ones already approved, skipped or done." } }, additionalProperties: false },
  annotations: READ,
  async run(ctx, args) {
    const q = ctx.db.from("approvals").select(APPROVAL_COLUMNS).eq("workspace_id", ctx.ws);
    const rows = await one<Approval[]>((args.include_done === true ? q : q.eq("status", "pending")).order("id", { ascending: false }).limit(MAX_LIST), "Approvals weren't read");
    const list = (rows ?? []).filter((a) => a.workspace_id === ctx.ws).map((a) => approvalOut(ctx, a));
    return textResult({ approvals: list }, list.length ? undefined : "Nothing waits for an OK.");
  },
};

/** approve and skip: the same decide() the Approvals page runs (POST /api/approvals/:id), as the signed-in person. */
function decideTool(name: "approve" | "skip", d: Decision): Tool {
  const yes = name === "approve";
  return {
    name,
    title: yes ? "Approve a change" : "Skip a change",
    need: "approve",
    description: yes
      ? "Approve one change from list_approvals. It runs right away, as if the person clicked Approve in Morning Telos. Only call this after the person saw the details and said yes to this exact one."
      : "Skip one change from list_approvals, so it never runs. Only call this when the person says to skip it.",
    inputSchema: { type: "object", properties: { id: { type: "integer", description: "The approval's id, from list_approvals." } }, required: ["id"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: yes, idempotentHint: false, openWorldHint: yes },
    async run(ctx, args) {
      const id = approvalId(args.id);
      if (!id) throw new ToolError("That approval was not found. Call list_approvals for the ids.");
      const out = await decide(id, ctx.userId, d, decideDeps(ctx.db, ctx.ws, log));
      if (out.body.error) throw new ToolError(out.body.error);
      const said: Record<string, string> = { done: "Approved and done.", failed: "Approved, but it didn't work.", denied: "Skipped. It won't run." };
      const text = said[out.body.status ?? ""] ?? "Done.";
      return textResult({ id, status: out.body.status ?? null, result: out.body.result ?? null }, text);
    },
  };
}

// ─────────────── leads, meetings, the morning summary ───────────────

const findLeads: Tool = {
  name: "find_leads",
  title: "Find leads",
  need: "readChats",
  description: "Look up the business's leads list by name, company or email, or list the open, won or lost ones, with each lead's next step.",
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", description: "A name, company or email. Leave out to list by stage." },
      stage: { type: "string", enum: ["open", "won", "lost"] },
      limit: { type: "integer", minimum: 1, maximum: MAX_LIST },
    },
    additionalProperties: false,
  },
  annotations: READ,
  run: (ctx, args) => runTeamTool(leadTools(leadDeps(ctx.db))[1], ctx, "sales", args),
};

const findMeetings: Tool = {
  name: "find_meetings",
  title: "Find meeting notes",
  need: "readChats",
  description: "Read the business's meeting notes: each call's summary, the to-dos with who does them, who was on the call and the follow-up email. Search by meeting name, a guest, or a topic, or leave the query out for the newest.",
  inputSchema: { type: "object", properties: { query: { type: "string", description: "A meeting name, a guest's name or email, or a topic." }, limit: { type: "integer", minimum: 1, maximum: MAX_MEETINGS } }, additionalProperties: false },
  annotations: READ,
  run: (ctx, args) => runTeamTool(meetingTools(meetingDeps(ctx.db))[0], ctx, "chief", args),
};

const morningSummary: Tool = {
  name: "get_morning_summary",
  title: "Get the morning summary",
  need: "readChats",
  description: "What the team did in the last 24 hours, how many changes wait for an OK, and which meetings got new notes. The same summary members can get by text each morning.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: READ,
  async run(ctx) {
    const now = Date.now();
    const since = new Date(now - DAY).toISOString();
    const alerts = workspaceAlertDeps(ctx.db);
    const [counts, waiting, notes, activity] = await Promise.all([
      alerts.dayCounts(ctx.ws, since),
      alerts.pending(ctx.ws, new Date(now).toISOString()),
      alerts.notesSince(ctx.ws, since),
      one<{ agent: string | null; text: string; created_at: string }[]>(
        ctx.db.from("activity").select("agent, text, created_at").eq("workspace_id", ctx.ws).gte("created_at", since).order("created_at", { ascending: false }).limit(ACTIVITY_SHOWN),
        "Activity wasn't read",
      ),
    ]);
    const summary = morningText({ ...counts, approvals: waiting.total }, ctx.origin) ?? "A quiet day. The team did nothing new since yesterday, and nothing waits for an OK.";
    return textResult(
      {
        done: counts.done,
        approvals_waiting: waiting.total,
        meetings_with_new_notes: notes.map((n) => ({ title: n.title, todos: n.todos })),
        recent_work: (activity ?? []).map((a) => ({ who: isAgentKey(a.agent) ? AGENTS[a.agent].god : "The team", did: a.text, at: a.created_at })),
      },
      summary,
    );
  },
};

// ─────────────── routines ───────────────

type RoutineListRow = { id: string; workspace_id: string; agent: string; title: string; instruction: string; days: number[]; at_time: string; enabled: boolean; last_run_at: string | null; last_note: string | null };

const listRoutines: Tool = {
  name: "list_routines",
  title: "List routines",
  need: "readChats",
  description: "The jobs the team does on a schedule, like \"every Monday at 8am, Leo plans the week's posts\", with when each runs and last ran.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: READ,
  async run(ctx) {
    const rows = await one<RoutineListRow[]>(
      ctx.db.from("routines").select("id, workspace_id, agent, title, instruction, days, at_time, enabled, last_run_at, last_note").eq("workspace_id", ctx.ws).order("created_at"),
      "Routines weren't read",
    );
    const routines = (rows ?? [])
      .filter((r) => r.workspace_id === ctx.ws && isAgentKey(r.agent))
      .map((r) => ({ id: r.id, who: AGENTS[r.agent as AgentKey].god, title: r.title, does: r.instruction, when: `${daysText(r.days)} at ${timeText(r.at_time)}`, on: r.enabled, last_run_at: r.last_run_at, note: r.last_note }));
    return textResult({ routines }, routines.length ? undefined : "No routines yet. Add them on the Routines page.");
  },
};

const runRoutine: Tool = {
  name: "run_routine",
  title: "Run a routine now",
  need: "chat",
  description: "Run one routine from list_routines now, like Run now on the Routines page. Its teammate does the job in a new chat and you get the answer. Changes wait in Approvals. It can take a minute.",
  inputSchema: { type: "object", properties: { id: { type: "string", description: "The routine's id, from list_routines." } }, required: ["id"], additionalProperties: false },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  async run(ctx, args) {
    const r = await loadRoutine(ctx.db, ctx.ws, str(args.id));
    if (!r) throw new ToolError("That routine was not found. Call list_routines for the ids.");
    if (AGENTS[r.agent].soon) throw new ToolError(`${AGENTS[r.agent].god} can't take work yet.`);
    return turnResult(ctx, await runRoutineNow(ctx, r));
  },
};

export const TOOLS: Tool[] = [listTeam, askEmployee, listApprovals, decideTool("approve", { action: "approve", input: null }), decideTool("skip", { action: "deny" }), findLeads, findMeetings, morningSummary, listRoutines, runRoutine];

/** The tools this person's role may use now. */
export const toolsFor = (ctx: Pick<McpCtx, "role">): Tool[] => TOOLS.filter((t) => can(ctx.role, t.need));

/** What the person needs, in words, when their role can't use a tool. */
export const roleWord = (t: Tool) => (NEEDS[t.need] === "viewer" ? "a member" : `an ${NEEDS[t.need]} or above`);
