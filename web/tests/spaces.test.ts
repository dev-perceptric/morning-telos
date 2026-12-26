// Spaces: the form, which client an email belongs to, the timeline, and find_spaces (src/lib/spaces.ts, spaceTools.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolContext } from "../src/lib/agentLoop.ts";
import type { Meeting } from "../src/lib/meetingNotes.ts";
import { parseRoute, routePath } from "../src/lib/routes.ts";
import { cleanSpace, domainFrom, newTodos, sortTodos, spaceFor, spaceTimeline, type Space, type SpaceItem } from "../src/lib/spaces.ts";
import { SPACE_READERS, spaceTools, spaceToolSource } from "../src/lib/spaceTools.ts";

const space = (o: Partial<Space> = {}): Space => ({ id: "s1", workspace_id: "w", name: "Acme", about: "Orders cakes monthly.", domain: "acme.com", emails: [], created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", ...o });
const item = (o: Partial<SpaceItem> = {}): SpaceItem => ({ id: "i1", space_id: "s1", kind: "note", title: "", body: "Likes lemon.", who: null, done: false, at: "2026-12-10T00:00:00Z", created_by: null, ...o });
const meeting = { id: "m1", workspace_id: "w", title: "Pricing call", started_at: "2026-12-12T00:00:00Z", created_at: "2026-12-12T01:00:00Z", summary: "They want 40 cakes.", todos: [{ text: "Send prices", who: "Ana", due: null }], attendees: [] } as unknown as Meeting;
const form = (o: Partial<Parameters<typeof cleanSpace>[0]> = {}) => cleanSpace({ name: "Acme", about: "", website: "", emails: "", ...o });

test("domainFrom reads what people type for a website", () => {
  assert.equal(domainFrom("https://www.Acme.com/about"), "acme.com");
  assert.equal(domainFrom(" acme.co.uk "), "acme.co.uk");
  assert.equal(domainFrom("acme"), null);
  assert.equal(domainFrom("not a site"), null);
});

test("cleanSpace: a name is needed, emails are tidied, and a free email service is never a client's website", () => {
  assert.deepEqual(form({ website: "acme.com", emails: "Bo@Gmail.com, bo@gmail.com\nal@acme.com" }), { ok: true, value: { name: "Acme", about: "", domain: "acme.com", emails: ["bo@gmail.com", "al@acme.com"] } });
  for (const [o, why] of [
    [{ name: " " }, /name/],
    [{ website: "acme" }, /website/],
    [{ website: "gmail.com" }, /Lots of people use gmail\.com/],
    [{ emails: "bo at acme" }, /isn't an email address/],
  ] as const) {
    const r = form(o);
    assert.ok(!r.ok && why.test(r.error), JSON.stringify(o));
  }
});

test("spaceFor: the exact address wins over the domain, and strangers match nothing", () => {
  const spaces = [space(), space({ id: "s2", domain: null, emails: ["bo@acme.com"] })];
  assert.equal(spaceFor(spaces, "Bo@acme.com")!.id, "s2");
  assert.equal(spaceFor(spaces, "al@acme.com")!.id, "s1");
  assert.equal(spaceFor(spaces, "al@notacme.com"), null);
  assert.equal(spaceFor(spaces, ""), null);
});

test("the timeline mixes notes, emails and meetings, newest first; to-dos have their own list", () => {
  const items = [item(), item({ id: "t1", kind: "todo", title: "Call", done: true }), item({ id: "t2", kind: "todo", title: "Bill" }), item({ id: "e1", kind: "email", title: "Order", at: "2026-12-20T00:00:00Z" })];
  assert.deepEqual(spaceTimeline(items, [meeting]).map((e) => e.key), ["e1", "m1", "i1"]);
  assert.deepEqual(sortTodos(items).map((t) => t.id), ["t2", "t1"]);
  assert.deepEqual(newTodos(meeting, items), [{ title: "Send prices", who: "Ana" }]);
  assert.deepEqual(newTodos(meeting, [item({ kind: "todo", title: "send prices" })]), []);
});

test("find_spaces: one match is read in full, several are listed, and only client-facing teammates get it, once there is a Space", async () => {
  const opened: [string, string][] = [];
  const deps = {
    list: async () => [space(), space({ id: "s2", name: "Acme North", domain: null, emails: ["bo@gmail.com"] })],
    open: async (ws: string, id: string) => (opened.push([ws, id]), { items: [item(), item({ id: "t", kind: "todo", title: "Bill" })], meetings: [meeting], leads: [] }),
  };
  const ctx = { workspace: { id: "w" } } as unknown as ToolContext;
  const ask = async (query?: string) => String((await spaceTools(deps)[0].run(query ? { query } : {}, ctx)).content);
  const text = await ask("al@acme.com");
  for (const has of ["Space: Acme", "Orders cakes monthly.", "[open] Bill", "Pricing call", "Likes lemon."]) assert.ok(text.includes(has), has);
  assert.deepEqual(opened, [["w", "s1"]]);
  assert.match(await ask("acme"), /Spaces: Acme, Acme North/);
  assert.match(await ask("zebra"), /No Space matches "zebra"/);
  const source = spaceToolSource(deps);
  for (const agent of ["chief", "email", "seo"] as const) assert.equal((await source({ ...ctx, agent } as never)).tools.length, SPACE_READERS.includes(agent) ? 1 : 0, agent);
  assert.equal((await spaceToolSource({ ...deps, list: async () => [] })({ ...ctx, agent: "chief" } as never)).tools.length, 0);
});

test("each Space has its own address", () => {
  const id = "11111111-2222-4333-8444-555555555555";
  assert.deepEqual(parseRoute(`/spaces/${id.toUpperCase()}`), { page: "spaces", id });
  assert.equal(routePath({ page: "spaces", id }), `/spaces/${id}`);
  assert.deepEqual(parseRoute("/spaces"), { page: "spaces", id: null });
  assert.deepEqual(parseRoute("/spaces/nope"), { page: "home" });
});
