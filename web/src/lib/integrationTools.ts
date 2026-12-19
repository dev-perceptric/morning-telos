// list_integrations: every teammate can see which of the business's apps are connected, which need a new sign-in,
// which aren't connected and which the server can't connect yet, and what they themselves may do in each one. Alexander
// checks it before he suggests apps to connect (a connect_apps card), and the others check it when a job needs an app.
// It only reads, so it needs no approval. Pure: the database comes in as deps (src/lib/teamTools.ts wires the real one).

import type { ToolDef } from "./agentLoop.ts";
import { access } from "./composio/appAction.ts";
import { APPS, directFor, isDirect, isToolkit } from "./composio/catalog.ts";
import { integrationLines, type IntegrationState, type Use } from "./integrations.ts";
import { AGENTS, workingAgents, type AgentKey } from "./team.ts";
import type { ToolSource } from "./toolRegistry.ts";

export const LIST_INTEGRATIONS = "list_integrations";

export type IntegrationToolDeps = {
  /** The server has a Composio key. */
  on: boolean;
  /** This server can connect the Composio app now (composio.ts connectable). */
  connectable: (toolkit: string) => boolean;
  /** The workspace's app connections. */
  connections: (workspaceId: string) => Promise<{ workspace_id: string; toolkit: string; status: "active" | "reconnect" }[]>;
  /** The self-hosted WordPress site's state, or null when there is none. */
  wordpress: (workspaceId: string) => Promise<"active" | "reconnect" | null>;
  /** How many social accounts are connected. */
  social: (workspaceId: string) => Promise<number>;
};

/** The products Leo posts through. Alexander reads them; only Leo changes them. */
const SOCIAL_WRITER: AgentKey = "social";

/** What a teammate may do in an app: Alexander reads every one, the rest use their own. */
export function accessOf(agent: AgentKey, app: string): Use {
  const a = AGENTS[agent];
  if (!a || a.soon) return "none";
  const readOnly = a.readOnly === true;
  if (app === "social") {
    if (agent === SOCIAL_WRITER) return "read and change";
    return a.apps.includes("*") ? "read" : "none";
  }
  if (isDirect(app)) return directFor(agent, false).includes(app) ? "read and change" : "none";
  if (!isToolkit(app)) return "none";
  const got = access(agent);
  if (!got.toolkits.includes(app)) return "none";
  return got.reads || readOnly ? "read" : "read and change";
}

/** The workspace's integrations as the tool reads them. Another workspace's rows never count. */
export async function integrationState(workspaceId: string, deps: IntegrationToolDeps): Promise<IntegrationState> {
  const [rows, wordpress, social] = await Promise.all([deps.connections(workspaceId), deps.wordpress(workspaceId), deps.social(workspaceId)]);
  const connections = rows.filter((r) => r.workspace_id === workspaceId).map((r) => ({ toolkit: r.toolkit, status: r.status }));
  const connectable = deps.on ? APPS.map((a) => a.toolkit).filter((t) => deps.connectable(t)) : [];
  return { on: deps.on, connectable, connections, wordpress, social };
}

export function integrationTools(deps: IntegrationToolDeps): ToolDef[] {
  const tool: ToolDef = {
    definition: {
      name: LIST_INTEGRATIONS,
      description:
        "List the business's apps: which are connected, which need the owner to sign in again, which aren't connected, and which can't be connected yet. Each app says who on the team uses it and what you can do in it (read, read and change, or none). Check it before you ask the owner to connect an app.",
      input_schema: {
        type: "object",
        properties: { only: { type: "string", enum: ["connected", "not_connected", "all"], description: "Optional. Only the connected apps, only the ones not connected yet, or all (default)." } },
      },
    },
    label: "Checking your apps",
    async run(input, ctx) {
      const s = await integrationState(ctx.workspace.id, deps);
      const lines = integrationLines(s, (app) => accessOf(ctx.agent, app));
      const only = input.only === "connected" || input.only === "not_connected" ? input.only : "all";
      const picked = lines.filter((l) => only === "all" || (only === "connected") === (l.status === "connected"));
      const yours = lines.filter((l) => l.status === "connected" && l.you_can !== "none").map((l) => l.name);
      const head = yours.length ? `You can read from: ${yours.join(", ")}.` : "No app you can use is connected yet.";
      return { content: `${head}\n${JSON.stringify(picked)}` };
    },
  };
  return [tool];
}

/** The tool for every teammate who can take work. */
export function integrationToolSource(deps: IntegrationToolDeps): ToolSource {
  const tools = integrationTools(deps);
  return async (ctx) => ({ tools: workingAgents().includes(ctx.agent) ? tools : [], missing: [] });
}
