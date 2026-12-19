import type { McpCtx } from "./auth.ts";
import { BAD_PARAMS, fail, ok, type RpcReply, type RpcRequest } from "./protocol.ts";
import { toolsFor } from "./tools.ts";

// MCP prompts, like Omniscient's src/lib/mcp/prompts.ts: ready-made asks a person picks in their AI app. Omniscient's
// come from its skills; these are a few fixed ones for the jobs people do most. A prompt shows only when every tool it
// uses is open to the person's role, so an AI app is never handed steps it can't follow.

type Prompt = { name: string; title: string; description: string; tools: string[]; text: (request: string) => string };

const RULES = "Changes the team prepares wait in Approvals. Show the person each one's details, and call approve only after they say yes to that one.";
const REQUEST_MAX = 4000;
const extra = (request: string) => (request ? `\n\nAlso: ${request.slice(0, REQUEST_MAX)}` : "");

export const PROMPTS: Prompt[] = [
  {
    name: "plan-my-week",
    title: "Plan my week with Alexander",
    description: "Alexander looks at what waits for you, your meetings and your leads, and plans the week with you.",
    tools: ["get_morning_summary", "list_approvals", "ask_employee"],
    text: (r) => `Help me plan my week with Morning Telos. First call get_morning_summary and list_approvals and tell me what waits for me. Then call ask_employee with employee "Alexander" and ask him to plan my week from my meetings, leads and goals. Show me his plan in short lines. ${RULES}${extra(r)}`,
  },
  {
    name: "follow-up-last-call",
    title: "Follow up on my last call",
    description: "Reads your last meeting's notes and has Cleo write the follow-up email for your OK.",
    tools: ["find_meetings", "ask_employee", "list_approvals"],
    text: (r) => `Follow up on my last call. Call find_meetings with no query and read the newest meeting's summary and to-dos. Show them to me. Then call ask_employee with employee "Cleo" and ask her to write the follow-up email to the people on that call. The email waits in Approvals: call list_approvals and show it to me. Never send it without my yes. ${RULES}${extra(r)}`,
  },
  {
    name: "review-approvals",
    title: "Go through my approvals",
    description: "Shows each change that waits for your OK, one at a time, and approves or skips it as you say.",
    tools: ["list_approvals", "approve", "skip"],
    text: (r) => `Go through what waits for my OK in Morning Telos. Call list_approvals. For each one, show me who made it, what it does and its details, then ask me: approve, skip or leave it. Call approve or skip only for the ones I answer. ${RULES}${extra(r)}`,
  },
  {
    name: "find-new-leads",
    title: "Find new leads with Midas",
    description: "Midas checks your leads list and finds new people who fit your business.",
    tools: ["find_leads", "ask_employee"],
    text: (r) => `Help me find new customers. Call find_leads with stage "open" and tell me where my open leads stand. Then call ask_employee with employee "Midas" and ask him to find new leads that fit my business and save the good ones. ${RULES}${extra(r)}`,
  },
];

/** The prompts this person's role can follow. */
export function promptsFor(ctx: Pick<McpCtx, "role">): Prompt[] {
  const have = new Set(toolsFor(ctx).map((t) => t.name));
  return PROMPTS.filter((p) => p.tools.every((t) => have.has(t)));
}

/** prompts/* and resources/*: one reply for each. Morning Telos has no resources yet, so those lists are empty. */
export function handleExtras(ctx: Pick<McpCtx, "role">, m: RpcRequest): RpcReply {
  const p = (m.params ?? {}) as Record<string, unknown>;
  if (m.method === "prompts/list") {
    return ok(m.id, { prompts: promptsFor(ctx).map(({ name, title, description }) => ({ name, title, description, arguments: [{ name: "request", description: "Anything else to add, like a name or a day.", required: false }] })) });
  }
  if (m.method === "prompts/get") {
    const hit = promptsFor(ctx).find((x) => x.name === p.name);
    if (!hit) return fail(m.id, BAD_PARAMS, `Unknown prompt: ${String(p.name)}`);
    const args = (p.arguments ?? {}) as Record<string, unknown>;
    const request = typeof args.request === "string" ? args.request.trim() : "";
    return ok(m.id, { description: hit.description, messages: [{ role: "user", content: { type: "text", text: hit.text(request) } }] });
  }
  if (m.method === "resources/list") return ok(m.id, { resources: [] });
  if (m.method === "resources/templates/list") return ok(m.id, { resourceTemplates: [] });
  return fail(m.id, BAD_PARAMS, `Resource not found: ${String(p.uri)}`);
}
