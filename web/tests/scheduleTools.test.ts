// Telos's schedule tools (src/lib/scheduleTools.ts) over an in-memory table: what is saved, that it is always off, and
// that only the chat's own workspace is read or changed.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolContext } from "../src/lib/agentLoop.ts";
import { MAX_ROUTINES } from "../src/lib/routines.ts";
import { scheduleToolSource, scheduleTools, type Schedule, type ScheduleDeps } from "../src/lib/scheduleTools.ts";

const WS = "11111111-2222-4333-8444-555555555555";
const OTHER = "99999999-2222-4333-8444-555555555555";
const MINE = "aaaaaaaa-0000-4000-8000-000000000001";
const THEIRS = "bbbbbbbb-0000-4000-8000-000000000001";
const NEW_ID = "cccccccc-0000-4000-8000-000000000001";
const REPORT = { title: "Weekly report", instruction: "Write the weekly report.", days: ["fri"], time: "16:00" };

const row = (id: string, o: Partial<Schedule> = {}): Schedule => ({ id, title: "Plan the week", instruction: "Plan it.", days: [1], at_time: "08:00", enabled: false, last_run_at: null, last_note: null, ...o });

function setup(mine: Schedule[] = [row(MINE)]) {
  const tables: Record<string, Schedule[]> = { [WS]: mine, [OTHER]: [row(THEIRS, { title: "Secret" })] };
  const writes: unknown[][] = [];
  const deps: ScheduleDeps = {
    list: async (ws) => tables[ws] ?? [],
    insert: async (ws, r) => (writes.push(["insert", ws, r]), { id: NEW_ID }),
    update: async (ws, id, r) => void writes.push(["update", ws, id, r]),
  };
  const [save, list] = scheduleTools(deps);
  const ctx = { workspace: { id: WS }, agent: "chief", threadId: "t", trust: 0, emit: () => {} } as unknown as ToolContext;
  return { writes, deps, ctx, save: (input: Record<string, unknown>, c = ctx) => save.run(input, c), list: () => list.run({}, ctx) };
}

test("save_schedule: a new one is saved off under Telos in the chat's workspace, and its card opens its screen", async () => {
  const s = setup();
  const r = await s.save({ ...REPORT, days: ["fri", "Mon", "fri"] });
  assert.equal(r.isError, undefined);
  assert.deepEqual(s.writes, [["insert", WS, { agent: "chief", title: "Weekly report", instruction: "Write the weekly report.", days: [1, 5], at_time: "16:00", enabled: false }]]);
  assert.partialDeepStrictEqual(r.cards, [{ kind: "automation", ref: "schedule", item: NEW_ID, title: "Weekly report" }]);
  assert.equal(r.content, `Saved "Weekly report" (${NEW_ID}), Mon, Fri at 4:00 PM. It is off, and its screen is open for the owner.`);
});

test("save_schedule: autopilot or asking for it on never saves one that is on", async () => {
  const s = setup();
  await s.save({ ...REPORT, enabled: true, on: true }, { ...s.ctx, trust: 2 });
  assert.equal((s.writes[0][2] as { enabled: boolean }).enabled, false);
});

test("save_schedule: with an id it changes that schedule, not a copy; one that was on goes off, and Telos is told to say so", async () => {
  const off = setup();
  const a = await off.save({ ...REPORT, schedule_id: ` ${MINE} ` });
  assert.deepEqual(off.writes.map((w) => w.slice(0, 3)), [["update", WS, MINE]]);
  assert.partialDeepStrictEqual(a.cards, [{ kind: "automation", ref: "schedule", item: MINE, title: "Weekly report" }]);
  assert.ok(!a.content.includes("It was on"));

  const on = setup([row(MINE, { enabled: true })]);
  const b = await on.save({ ...REPORT, schedule_id: MINE });
  assert.equal((on.writes[0][3] as { enabled: boolean }).enabled, false);
  assert.match(b.content, /It was on, and the change turned it off until the owner turns it on again\. Tell them\.$/);
});

test("save_schedule: another workspace's id, or a made-up one, is refused and nothing is saved", async () => {
  const s = setup();
  for (const schedule_id of [THEIRS, "nope"]) {
    const r = await s.save({ ...REPORT, schedule_id });
    assert.deepEqual(r, { content: "That schedule wasn't found. Check list_schedules for its id.", isError: true });
  }
  assert.deepEqual(s.writes, []);
});

test("save_schedule: at the limit a new one is refused, and a change to an old one still works", async () => {
  const full = setup([row(MINE), ...Array.from({ length: MAX_ROUTINES - 1 }, (_, i) => row(`dddddddd-0000-4000-8000-${String(i).padStart(12, "0")}`))]);
  const r = await full.save(REPORT);
  assert.equal(r.isError, true);
  assert.match(r.content, new RegExp(`${MAX_ROUTINES} schedules, the most it can have`));
  assert.equal(r.cards, undefined);
  assert.deepEqual(full.writes, []);
  assert.equal((await full.save({ ...REPORT, schedule_id: MINE })).isError, undefined);
});

test("save_schedule: bad input is a short reason, with nothing saved and no card", async () => {
  const s = setup();
  const cases: [Record<string, unknown>, string][] = [
    [{ title: " " }, "Give the schedule a name."],
    [{ instruction: "" }, "Say what Telos should do."],
    [{ days: [] }, "Pick at least one day."],
    [{ days: ["someday"] }, "Pick at least one day."],
    [{ days: "fri" }, "Pick at least one day."],
    [{ time: "4 PM" }, "Pick a time."],
    [{ time: undefined }, "Pick a time."],
  ];
  for (const [bad, error] of cases) assert.deepEqual(await s.save({ ...REPORT, ...bad }), { content: error, isError: true }, JSON.stringify(bad));
  assert.deepEqual(s.writes, []);
});

test("list_schedules: this workspace's own, each with when it runs, whether it is on and how the last run went", async () => {
  const s = setup([row(MINE, { enabled: true, days: [1, 2, 3, 4, 5], last_run_at: "2026-12-01T08:00:00Z", last_note: "Skipped." })]);
  const r = await s.list();
  assert.deepEqual(JSON.parse(r.content), [{ schedule_id: MINE, title: "Plan the week", when: "Weekdays at 8:00 AM", on: true, last_run: "2026-12-01T08:00:00Z", last_note: "Skipped." }]);
  assert.equal((await setup([]).list()).content, "No schedules yet.");
});

test("the source gives Telos both tools", async () => {
  const s = setup();
  const { tools, missing } = await scheduleToolSource(s.deps)(s.ctx);
  assert.deepEqual([tools.map((t) => t.definition.name), missing], [["save_schedule", "list_schedules"], []]);
});
