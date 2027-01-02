// list_integrations: which of the business's apps are connected, which need a new sign-in, which aren't connected and
// which the server can't connect yet. Telos checks it before suggesting apps to connect (a connect_apps card), and when
// a job needs an app. It only reads, so it needs no approval. Pure: the database comes in as deps (src/lib/teamTools.ts
// wires the real one).

import type { ToolDef } from "./agentLoop.ts";
import { ALL_APPS, isToolkit } from "./composio/catalog.ts";
import { findApps, integrationLines, moreToConnect, type IntegrationState, type Use } from "./integrations.ts";
import type { ToolSource } from "./toolRegistry.ts";

export const LIST_INTEGRATIONS = "list_integrations";

export type IntegrationToolDeps = {
  /** The server has a Composio key. */
  on: boolean;
  /** This server can connect the Composio app now (composio.ts connectable). */
  connectable: (toolkit: string) => boolean;
  /** The workspace's app connections. */
  connections: (workspaceId: string) => Promise<{ workspace_id: string; toolkit: string; status: "active" | "reconnect" }[]>;
  /** How many social accounts are connected. */
  social: (workspaceId: string) => Promise<number>;
};

/** What Telos may do in an app: read and change any it can connect. */
export const accessOf = (app: string): Use => (app === "social" || isToolkit(app) ? "read and change" : "none");

/** The workspace's integrations as the tool reads them. Another workspace's rows never count. */
export async function integrationState(workspaceId: string, deps: IntegrationToolDeps): Promise<IntegrationState> {
  const [rows, social] = await Promise.all([deps.connections(workspaceId), deps.social(workspaceId)]);
  const connections = rows.filter((r) => r.workspace_id === workspaceId).map((r) => ({ toolkit: r.toolkit, status: r.status }));
  const connectable = deps.on ? ALL_APPS.map((a) => a.toolkit).filter((t) => deps.connectable(t)) : [];
  return { on: deps.on, connectable, connections, social };
}

export function integrationTools(deps: IntegrationToolDeps): ToolDef[] {
  const tool: ToolDef = {
    definition: {
      name: LIST_INTEGRATIONS,
      description:
        "List the business's apps: which are connected, which need the owner to sign in again, which aren't connected, and which can't be connected yet. Each app says what you can do in it (read, read and change, or none). Check it before you ask the owner to connect an app. There are over 2,000 more apps in beta that this list leaves out: give the app's name to look one up before you say it can't be connected. In a beta app every change waits for approval.",
      input_schema: {
        type: "object",
        properties: { name: { type: "string", description: "Optional. An app's name, to look up that app alone." }, only: { type: "string", enum: ["connected", "not_connected", "all"], description: "Optional. Only the connected apps, only the ones not connected yet, or all (default)." } },
      },
    },
    label: "Checking your apps",
    async run(input, ctx) {
      const s = await integrationState(ctx.workspace.id, deps);
      const name = typeof input.name === "string" ? input.name.trim().slice(0, 60) : "";
      if (name) {
        const found = findApps(s, name, accessOf);
        return { content: found.length ? JSON.stringify(found) : `No app called ${name} can be connected.` };
      }
      const lines = integrationLines(s, (app) => accessOf(app));
      const only = input.only === "connected" || input.only === "not_connected" ? input.only : "all";
      const picked = lines.filter((l) => only === "all" || (only === "connected") === (l.status === "connected"));
      const yours = lines.filter((l) => l.status === "connected" && l.you_can !== "none").map((l) => l.name);
      const head = yours.length ? `You can read from: ${yours.join(", ")}.` : "No app you can use is connected yet.";
      const more = only === "connected" ? [] : moreToConnect(s);
      return { content: `${head}\n${JSON.stringify(picked)}${more.length ? `\nAlso ready to connect in one click: ${more.join(", ")}.` : ""}` };
    },
  };
  return [tool];
}

/** The tool for every teammate who can take work. */
export function integrationToolSource(deps: IntegrationToolDeps): ToolSource {
  const tools = integrationTools(deps);
  return async () => ({ tools, missing: [] });
}
