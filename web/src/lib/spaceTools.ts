// find_spaces: the team reads a client's Space (src/lib/spaces.ts) before it answers about that client: who they are,
// notes, to-dos, the emails people shared, meetings and leads. It only reads, so it needs no approval. Pure: the
// database comes in as deps (src/lib/teamTools.ts wires the real one).
import type { ToolDef } from "./agentLoop.ts";
import type { Lead } from "./leads.ts";
import type { Meeting } from "./meetingNotes.ts";
import { sortTodos, spaceTimeline, type Space, type SpaceItem } from "./spaces.ts";
import type { AgentKey } from "./team.ts";
import type { ToolSource } from "./toolRegistry.ts";

export type SpaceToolDeps = {
  /** The workspace's Spaces, newest first. */
  list: (workspaceId: string) => Promise<Space[]>;
  open: (workspaceId: string, spaceId: string) => Promise<{ items: SpaceItem[]; meetings: Meeting[]; leads: Lead[] }>;
};

/** Who works with clients: Alexander, Midas, Irene and Cleo. */
export const SPACE_READERS: readonly AgentKey[] = ["chief", "sales", "support", "forms"];
const LISTED = 50;
const TIMELINE = 20;
const ENTRY_CHARS = 600;
const DAY_CHARS = 10;
const day = (iso: string) => iso.slice(0, DAY_CHARS);

/** One Space in full, as the team reads it. */
export function spaceText(s: Space, d: { items: SpaceItem[]; meetings: Meeting[]; leads: Lead[] }): string {
  const todos = sortTodos(d.items).map((t) => `- [${t.done ? "done" : "open"}] ${t.title}${t.who ? ` (${t.who})` : ""}`);
  const line = spaceTimeline(d.items, d.meetings)
    .slice(0, TIMELINE)
    .map((e) => {
      if (e.kind === "meeting") return `- ${day(e.at)} meeting "${e.meeting.title}" (id ${e.meeting.id}): ${e.meeting.summary.slice(0, ENTRY_CHARS)}`;
      if (e.kind === "email") return `- ${day(e.at)} email "${e.item.title}"${e.item.who ? ` with ${e.item.who}` : ""}: ${e.item.body.slice(0, ENTRY_CHARS)}`;
      return `- ${day(e.at)} note: ${e.item.body.slice(0, ENTRY_CHARS)}`;
    });
  return [
    `Space: ${s.name}`,
    s.about ? `About: ${s.about}` : null,
    [s.domain, ...s.emails].filter(Boolean).length ? `Reached at: ${[s.domain, ...s.emails].filter(Boolean).join(", ")}` : null,
    d.leads.length ? `Leads: ${d.leads.map((l) => `${l.name} (${l.stage}${l.value === null ? "" : `, $${l.value}`})`).join(", ")}` : null,
    todos.length ? `To-dos:\n${todos.join("\n")}` : "To-dos: none",
    line.length ? `Newest first:\n${line.join("\n")}` : "No notes, emails or meetings yet.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function spaceTools(deps: SpaceToolDeps): ToolDef[] {
  const find: ToolDef = {
    definition: {
      name: "find_spaces",
      description:
        "Read a client's Space, the team's shared page about them: who they are, notes, to-dos, emails people shared, meetings and leads. Use it before you answer or write anything about a client. Search by the client's name, website or email, or leave the query out to list every Space.",
      input_schema: { type: "object", properties: { query: { type: "string", description: "The client's name, website or email address. Leave out to list every Space." } } },
    },
    label: "Reading client Spaces",
    async run(input, ctx) {
      const q = typeof input.query === "string" ? input.query.trim().toLowerCase().slice(0, 120) : "";
      const all = await deps.list(ctx.workspace.id);
      if (!all.length) return { content: "There are no Spaces yet. People add one for each client on the Spaces page." };
      const domain = q.includes("@") ? q.split("@")[1] : q;
      const hits = q ? all.filter((s) => s.name.toLowerCase().includes(q) || s.emails.some((e) => e.includes(q)) || (s.domain !== null && s.domain === domain)) : all;
      if (!hits.length) return { content: `No Space matches "${q}". Spaces: ${all.slice(0, LISTED).map((s) => s.name).join(", ")}` };
      if (hits.length > 1) return { content: `Spaces: ${hits.slice(0, LISTED).map((s) => s.name).join(", ")}. Search one by its full name to read it.` };
      return { content: spaceText(hits[0], await deps.open(ctx.workspace.id, hits[0].id)) };
    },
  };
  return [find];
}

export function spaceToolSource(deps: SpaceToolDeps): ToolSource {
  const tools = spaceTools(deps);
  // Only once the workspace has a Space, so nobody hears about a page they don't have.
  return async (ctx) => ({ tools: SPACE_READERS.includes(ctx.agent) && (await deps.list(ctx.workspace.id)).length ? tools : [], missing: [] });
}
