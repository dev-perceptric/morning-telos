// Telos's schedule tools: save_schedule adds or changes a job Telos does by itself on set days and times (the routines
// table, supabase/014_routines_skills_memory.sql), and list_schedules reads them. A saved schedule is always off, also
// one that was on before the change, so nothing new runs until a person turns it on, on its screen or the Automations
// tab. That is why saving needs no approval. Pure: the database comes in as deps (src/lib/teamTools.ts).
import type { ToolDef } from "./agentLoop.ts";
import { readCard } from "./cards.ts";
import { cleanRoutine, DAYS, daysText, MAX_ROUTINES, timeText, type Routine, type RoutineInput } from "./routines.ts";
import type { ToolSource } from "./toolRegistry.ts";

export type Schedule = Pick<Routine, "id" | "title" | "instruction" | "days" | "at_time" | "enabled" | "last_run_at" | "last_note">;
export type ScheduleDeps = {
  /** The workspace's schedules, oldest first. */
  list: (workspaceId: string) => Promise<Schedule[]>;
  insert: (workspaceId: string, r: RoutineInput & { enabled: false }) => Promise<{ id: string }>;
  update: (workspaceId: string, id: string, r: RoutineInput & { enabled: false }) => Promise<void>;
};

const DAY_NAMES = DAYS.map((d) => d.toLowerCase());
const days = (v: unknown) => (Array.isArray(v) ? v : []).map((d) => DAY_NAMES.indexOf(String(d).toLowerCase().slice(0, 3)));
const face = (s: Schedule) => ({ schedule_id: s.id, title: s.title, when: `${daysText(s.days)} at ${timeText(s.at_time)}`, on: s.enabled, last_run: s.last_run_at, last_note: s.last_note });

export function scheduleTools(deps: ScheduleDeps): ToolDef[] {
  const save: ToolDef = {
    definition: {
      name: "save_schedule",
      description: `Make a job you do by yourself on set days at one time of day, like "Every Friday at 4 PM, write the weekly report". With schedule_id it changes that schedule. It is saved off, and its screen opens so the owner can try it and turn it on. Times are in the business's own time zone. At most ${MAX_ROUTINES} schedules.`,
      input_schema: {
        type: "object",
        properties: {
          schedule_id: { type: "string", description: "The schedule's id from list_schedules, to change it." },
          title: { type: "string", description: "A short name, like Weekly report." },
          instruction: { type: "string", description: "What to do each time, complete enough to follow with nobody watching." },
          days: { type: "array", items: { type: "string", enum: DAY_NAMES }, description: "The days it runs." },
          time: { type: "string", description: "The time on a 24 hour clock, like 08:00 or 16:30." },
        },
        required: ["title", "instruction", "days", "time"],
      },
    },
    label: "Saving a schedule",
    async run(input, ctx) {
      const c = cleanRoutine({ title: input.title, instruction: input.instruction, days: days(input.days), at_time: input.time });
      if (!c.ok) return { content: c.error, isError: true };
      const ws = ctx.workspace.id;
      const all = await deps.list(ws);
      const id = typeof input.schedule_id === "string" ? input.schedule_id.trim() : "";
      const found = id ? all.find((s) => s.id === id) : undefined;
      if (id && !found) return { content: "That schedule wasn't found. Check list_schedules for its id.", isError: true };
      if (!found && all.length >= MAX_ROUTINES) return { content: `The business has ${MAX_ROUTINES} schedules, the most it can have. Ask which one to delete on the Automations tab.`, isError: true };
      const row = { ...c.value, enabled: false as const };
      const saved = found ? (await deps.update(ws, found.id, row), found.id) : (await deps.insert(ws, row)).id;
      const card = readCard({ kind: "automation", ref: "schedule", item: saved, title: c.value.title }, ctx.agent);
      const was = found?.enabled ? " It was on, and the change turned it off until the owner turns it on again. Tell them." : "";
      return { content: `Saved "${c.value.title}" (${saved}), ${daysText(c.value.days)} at ${timeText(c.value.at_time)}. It is off, and its screen is open for the owner.${was}`, ...(card.ok ? { cards: [card.card] } : {}) };
    },
  };
  const list: ToolDef = {
    definition: {
      name: "list_schedules",
      description: "The jobs you do on a schedule: each one's id, title, when it runs, whether it is on and how its last run went.",
      input_schema: { type: "object", properties: {} },
    },
    label: "Reading your schedules",
    async run(_input, ctx) {
      const all = await deps.list(ctx.workspace.id);
      return { content: all.length ? JSON.stringify(all.map(face)) : "No schedules yet." };
    },
  };
  return [save, list];
}

export function scheduleToolSource(deps: ScheduleDeps): ToolSource {
  const tools = scheduleTools(deps);
  return async () => ({ tools, missing: [] });
}
