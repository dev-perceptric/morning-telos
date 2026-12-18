// find_meetings: the team reads the business's meeting notes (src/lib/meetingNotes.ts), so Alexander can share the
// summary and to-dos, Cleo can follow up, and Midas can see what a lead said on a call. It only reads, so it needs no
// approval. Pure: the database comes in as deps (src/lib/teamTools.ts wires the real one).
import type { ToolDef } from "./agentLoop.ts";
import { SOURCE_WORD, type Meeting } from "./meetingNotes.ts";
import type { AgentKey } from "./team.ts";
import type { ToolSource } from "./toolRegistry.ts";

export type MeetingToolDeps = {
  /** The workspace's meetings, newest first: matching the text (title, summary or a guest's name or email) when given. */
  find: (workspaceId: string, q: { text?: string; limit: number }) => Promise<Meeting[]>;
};

/** Who reads meeting notes: Alexander shares them, Cleo follows up, Midas keeps leads moving. */
export const MEETING_READERS: readonly AgentKey[] = ["chief", "forms", "sales"];
const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 20;
const MAX_QUERY = 120;
const DAY_CHARS = 10;

/** One meeting as the team reads it. */
export function meetingText(m: Meeting): string {
  const when = (m.started_at ?? m.created_at).slice(0, DAY_CHARS);
  const guests = m.attendees.map((a) => (a.email ? `${a.name} <${a.email}>` : a.name)).join(", ");
  const todos = m.todos.map((t) => `- ${t.text}${t.who ? ` (${t.who})` : ""}${t.due ? ` by ${t.due}` : ""}`).join("\n");
  const follow = m.follow_up ? `Follow-up email: "${m.follow_up.subject}"${m.follow_up_approval ? `, waiting for approval ${m.follow_up_approval}` : ", not sent"}` : null;
  return [
    `${m.title} | ${when} | ${SOURCE_WORD[m.source]} | id ${m.id}`,
    guests ? `On the call: ${guests}` : null,
    `Summary: ${m.summary}`,
    todos ? `To-dos:\n${todos}` : "To-dos: none",
    follow,
  ]
    .filter(Boolean)
    .join("\n");
}

export function meetingTools(deps: MeetingToolDeps): ToolDef[] {
  const find: ToolDef = {
    definition: {
      name: "find_meetings",
      description:
        "Read the business's meeting notes: each call's summary, to-dos with who does them, the people on the call and the follow-up email. Search by meeting name, a guest's name or email, or leave the query out for the newest.",
      input_schema: {
        type: "object",
        properties: {
          query: { type: "string", description: "A meeting name, a guest's name or email, or a topic. Leave out for the newest meetings." },
          limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT },
        },
      },
    },
    label: "Reading meeting notes",
    async run(input, ctx) {
      const text = typeof input.query === "string" ? input.query.trim().slice(0, MAX_QUERY) : "";
      const limit = Math.max(1, Math.min(Math.floor(Number(input.limit)) || DEFAULT_LIMIT, MAX_LIMIT));
      const list = await deps.find(ctx.workspace.id, { text: text || undefined, limit });
      if (!list.length) return { content: text ? `No meeting notes match "${text}".` : "No meeting notes yet. The owner adds them on the Meetings page, or connects Google Meet or Zoom in Settings, Apps." };
      return { content: list.map(meetingText).join("\n\n") };
    },
  };
  return [find];
}

export function meetingToolSource(deps: MeetingToolDeps): ToolSource {
  const tools = meetingTools(deps);
  return async (ctx) => ({ tools: MEETING_READERS.includes(ctx.agent) ? tools : [], missing: [] });
}
