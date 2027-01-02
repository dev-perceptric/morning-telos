// The Integrations page's tiles and sections (src/lib/integrations.ts), list_integrations (src/lib/integrationTools.ts),
// the connect_apps card (src/lib/cards.ts, src/lib/cardTools.ts) and the connect rules (src/lib/team.ts).
// Fakes only: nothing reaches Composio, Supabase or Anthropic.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { TeamWorkspace, ToolContext } from "../src/lib/agentLoop.ts";
import { cardTools, CARD_RESULTS, type CardToolDeps } from "../src/lib/cardTools.ts";
import { cardsNote, CARD_KINDS, readCard, SHOW_KINDS } from "../src/lib/cards.ts";
import { APPS, isToolkit, TOOLKITS } from "../src/lib/composio/catalog.ts";
import { andList, connectedNote, filterTiles, findApps, hasConnection, integrationLines, moreToConnect, OWN_TILES, POPULAR, TILE_GROUPS, tileOf, TILES, tileSections, tileState, type IntegrationState } from "../src/lib/integrations.ts";
import { integrationState, integrationToolSource, integrationTools, LIST_INTEGRATIONS, accessOf, type IntegrationToolDeps } from "../src/lib/integrationTools.ts";
import { parseRoute, settingsPath } from "../src/lib/routes.ts";
import { CONNECT_HELP, JOBS, ORDER, type AgentKey } from "../src/lib/team.ts";

const WS: TeamWorkspace = { id: "11111111-2222-4333-8444-555555555555", name: "Ana's Bakery", website: null, plan: "trial", status: "trialing", trial_ends_at: "2027-01-01T00:00:00Z", period_start: "2026-12-01T00:00:00Z" };
const OTHER = "99999999-2222-4333-8444-555555555555";

const blank: IntegrationState = { on: true, connectable: APPS.filter((a) => a.managed).map((a) => a.toolkit), connections: [], social: 0 };
const with_ = (o: Partial<IntegrationState>): IntegrationState => ({ ...blank, ...o });

// ─────────────── tiles ───────────────

test("tiles: every catalog app and our own ways in, once each; popular apps are real ones", () => {
  const ids = TILES.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const a of APPS) assert.ok(ids.includes(a.toolkit), a.toolkit);
  for (const gone of ["wordpress", "linkedin"]) assert.ok(!ids.includes(gone), gone);
  assert.deepEqual(OWN_TILES.map((t) => t.id), ["social", "team_email", "text", "extension", "mcp"]);
  assert.equal(POPULAR.length, 11);
  for (const id of POPULAR) assert.ok(isToolkit(id), id);
  // Each own tile opens a real Settings screen.
  for (const t of OWN_TILES) assert.equal(parseRoute(t.path!).page, "settings", t.id);
  // Every tile's group is one the filter offers, and each group has a tile.
  for (const t of TILES) assert.ok(TILE_GROUPS.some((g) => g.id === t.group), t.id);
  for (const g of TILE_GROUPS) assert.ok(TILES.some((t) => t.group === g.id), g.id);
  // The kinds of work on a tile are the catalog's own list.
  assert.deepEqual(tileOf("gmail")!.agents, TOOLKITS.gmail.forAgents);
  assert.equal(tileOf("nope"), undefined);
});

test("tileState: connected, sign in again, ready, needs setup and open", () => {
  const gmail = tileOf("gmail")!;
  assert.equal(tileState(gmail, blank), "ready");
  assert.equal(tileState(gmail, with_({ connections: [{ toolkit: "gmail", status: "active" }] })), "connected");
  assert.equal(tileState(gmail, with_({ connections: [{ toolkit: "gmail", status: "reconnect" }] })), "reconnect");
  // No Composio key, or no auth config for the app: Needs setup, not a broken button.
  assert.equal(tileState(gmail, with_({ on: false })), "needs_setup");
  assert.equal(tileState(tileOf("help_scout")!, blank), "needs_setup");
  // A connection still shows, even when the server can't connect new ones.
  assert.equal(tileState(gmail, with_({ on: false, connections: [{ toolkit: "gmail", status: "active" }] })), "connected");
  assert.equal(tileState(tileOf("social")!, blank), "open");
  assert.equal(tileState(tileOf("social")!, with_({ social: 2 })), "connected");
  assert.equal(tileState(tileOf("team_email")!, with_({ social: 2 })), "open");
  assert.equal(hasConnection("reconnect"), true);
  assert.equal(hasConnection("ready"), false);
});

test("filterTiles: words match the name, the blurb or the group; the group filter narrows", () => {
  assert.deepEqual(filterTiles(TILES, "hubs", "all").map((t) => t.id), ["hubspot"]);
  assert.deepEqual(filterTiles(TILES, "  GOOGLE   calendar ", "all").map((t) => t.id), ["googlecalendar"]);
  assert.deepEqual(filterTiles(TILES, "", "mail").map((t) => t.id), ["gmail", "outlook"]);
  assert.ok(filterTiles(TILES, "booking", "all").some((t) => t.id === "calendly"), "group label counts");
  assert.deepEqual(filterTiles(TILES, "gmail", "crm"), []);
  assert.equal(filterTiles(TILES, "", "all").length, TILES.length);
});

test("tileSections: connected first, then popular in order, then the rest; nothing shows twice", () => {
  const s = with_({ connections: [{ toolkit: "gmail", status: "active" }, { toolkit: "zendesk", status: "reconnect" }], social: 1 });
  const out = tileSections(TILES, s, false);
  assert.deepEqual(out.connected.map((t) => t.id), ["gmail", "zendesk", "social"]);
  assert.deepEqual(out.popular.map((t) => t.id), POPULAR.filter((id) => id !== "gmail"));
  const all = [...out.connected, ...out.popular, ...out.rest].map((t) => t.id);
  assert.deepEqual([...all].sort(), TILES.map((t) => t.id).sort());
  // While searching, one list of results.
  const f = tileSections(filterTiles(TILES, "mail", "all"), s, true);
  assert.deepEqual(f.popular, []);
  assert.ok(f.connected.some((t) => t.id === "gmail"));
  assert.ok(f.rest.some((t) => t.id === "outlook"));
});

test("integrationLines: one line per app Telos can read from, with plain status words", () => {
  const lines = integrationLines(with_({ connections: [{ toolkit: "gmail", status: "active" }] }), (app) => (app === "gmail" ? "read" : "none"));
  assert.equal(lines.length, APPS.length + 1, "our own ways in are left out, social accounts stay");
  // The many one-click apps are in once connected, and named in short until then.
  const jira = with_({ connectable: ["gmail", "jira", "attio"], connections: [{ toolkit: "jira", status: "active" }] });
  assert.equal(integrationLines(jira, () => "read").find((l) => l.app === "jira")!.status, "connected");
  assert.deepEqual(moreToConnect(jira), ["attio"]);
  assert.deepEqual(lines.find((l) => l.app === "gmail"), { app: "gmail", name: "Gmail", group: "Email", status: "connected", you_can: "read" });
  assert.equal(lines.find((l) => l.app === "social")!.status, "not connected");
});

test("connectedNote: names the apps, and that Telos can use them now", () => {
  assert.equal(andList([]), "");
  assert.equal(andList(["A"]), "A");
  assert.equal(andList(["A", "B"]), "A and B");
  assert.equal(andList(["A", "B", "C"]), "A, B and C");
  assert.equal(connectedNote(["gmail"]), "Gmail is connected. Telos can use it now.");
  assert.equal(connectedNote(["hubspot", "slack"]), "HubSpot and Slack are connected. Telos can use them now.");
  assert.equal(connectedNote(["team_email"]), `${tileOf("team_email")!.name} is connected. Telos can use it now.`);
  assert.equal(connectedNote([]), "");
  // Plain words: no em dashes.
  for (const t of TILES) assert.ok(!t.blurb.includes("\u2014"), t.id);
});

// ─────────────── list_integrations ───────────────

test("findApps: looks up one app by name, beta ones too, the exact name first", () => {
  const s = with_({ connectable: ["agile_crm"] });
  assert.deepEqual(findApps(s, "Agile CRM", accessOf)[0], { app: "agile_crm", name: "Agile CRM", group: "CRM", status: "not connected", you_can: "read and change", beta: true });
  assert.equal(findApps(s, "slack", accessOf)[0].app, "slack");
  assert.ok(findApps(s, "a", accessOf).length <= 12, "a short answer");
  assert.deepEqual(findApps(s, " ! ", accessOf), []);
  assert.deepEqual(findApps(s, "no such app at all", accessOf), []);
  // The long list stays out of the usual answer.
  assert.deepEqual(moreToConnect(s), []);
});

test("list_integrations: with a name, it answers about that app alone", async () => {
  const run = (name: string) => integrationTools(deps({ connectable: () => true }))[0].run({ name }, ctx("chief"));
  assert.match((await run("agile crm")).content, /"app":"agile_crm".*"beta":true/);
  assert.match((await run("no such app at all")).content, /^No app called no such app at all/);
});

test("accessOf: Telos reads and changes every app it can connect, and social; nothing else", () => {
  for (const a of APPS) assert.equal(accessOf(a.toolkit), "read and change", a.toolkit);
  assert.equal(accessOf("social"), "read and change");
  for (const app of ["wordpress", "team_email", "text", "nope", ""]) assert.equal(accessOf(app), "none", app);
});

const deps = (o: Partial<IntegrationToolDeps> = {}): IntegrationToolDeps => ({
  on: true,
  connectable: (t) => TOOLKITS[t]?.managed === true,
  connections: async () => [
    { workspace_id: WS.id, toolkit: "gmail", status: "active" },
    { workspace_id: WS.id, toolkit: "hubspot", status: "reconnect" },
    { workspace_id: OTHER, toolkit: "slack", status: "active" },
  ],
  social: async () => 0,
  ...o,
});
const ctx = (agent: AgentKey): ToolContext => ({ workspace: WS, agent, threadId: "t", trust: 0, emit: () => {} });

test("list_integrations: what is connected and what Telos can do there, never another workspace's", async () => {
  const s = await integrationState(WS.id, deps());
  assert.deepEqual(s.connections, [{ toolkit: "gmail", status: "active" }, { toolkit: "hubspot", status: "reconnect" }]);
  assert.ok(s.connectable.includes("gmail") && !s.connectable.includes("help_scout"));
  assert.deepEqual((await integrationState(WS.id, deps({ on: false }))).connectable, []);

  const [tool] = integrationTools(deps());
  assert.equal(tool.definition.name, LIST_INTEGRATIONS);
  assert.ok(!tool.write, "it only reads");
  const out = await tool.run({}, ctx("chief"));
  const [head, body] = String(out.content).split("\n");
  assert.equal(head, "You can read from: Gmail.");
  const rows = JSON.parse(body) as { app: string; status: string; you_can: string }[];
  assert.equal(rows.find((r) => r.app === "gmail")!.status, "connected");
  assert.equal(rows.find((r) => r.app === "hubspot")!.status, "needs the owner to sign in again");
  assert.equal(rows.find((r) => r.app === "slack")!.status, "not connected", "another workspace's Slack doesn't count");
  assert.equal(rows.find((r) => r.app === "help_scout")!.status, "can't be connected yet (not set up on the server)");
  assert.equal(rows.find((r) => r.app === "gmail")!.you_can, "read and change");
  assert.ok(rows.some((r) => r.app === "social") && !rows.some((r) => r.app === "team_email"));

  const conn = JSON.parse(String((await tool.run({ only: "connected" }, ctx("chief"))).content).split("\n")[1]) as { app: string; you_can: string }[];
  assert.deepEqual(conn.map((r) => [r.app, r.you_can]), [["gmail", "read and change"]]);
  const notYet = JSON.parse(String((await tool.run({ only: "not_connected" }, ctx("chief"))).content).split("\n")[1]) as { app: string }[];
  assert.ok(!notYet.some((r) => r.app === "gmail"));
  const [none] = integrationTools(deps({ connections: async () => [{ workspace_id: OTHER, toolkit: "gmail", status: "active" }] }));
  assert.equal(String((await none.run({}, ctx("chief"))).content).split("\n")[0], "No app you can use is connected yet.");
});

test("list_integrations: Telos has it under every saved key", async () => {
  for (const k of ORDER) assert.deepEqual((await integrationToolSource(deps())(ctx(k))).tools.map((t) => t.definition.name), [LIST_INTEGRATIONS], k);
});

// ─────────────── the connect_apps card ───────────────

test("connect_apps: a checked card, shown with show_card", () => {
  assert.ok((CARD_KINDS as readonly string[]).includes("connect_apps"));
  assert.ok((SHOW_KINDS as readonly string[]).includes("connect_apps"));
  assert.match(CARD_RESULTS.connect_apps, /Stop here and wait/);
  const ok = readCard({ kind: "connect_apps", apps: [{ app: " Gmail ", why: "So Telos can answer leads." }, { app: "hubspot", why: "Your deals." }], text: "Two apps would help." }, "chief");
  assert.ok(ok.ok);
  if (ok.ok && ok.card.kind === "connect_apps") {
    assert.deepEqual(ok.card.apps, [{ app: "gmail", why: "So Telos can answer leads." }, { app: "hubspot", why: "Your deals." }]);
    assert.equal(ok.card.text, "Two apps would help.");
    assert.equal(cardsNote([ok.card]), "[Card: connect apps. gmail, hubspot]");
  }
  const bad = (input: Record<string, unknown>) => {
    const r = readCard({ kind: "connect_apps", ...input }, "chief");
    return r.ok ? "" : r.error;
  };
  assert.match(bad({ apps: [] }), /apps/);
  assert.match(bad({ apps: Array.from({ length: 7 }, (_, i) => ({ app: `a${i}`, why: "x" })) }), /apps/);
  assert.match(bad({ apps: [{ app: "gmail", why: "x" }, { app: "GMAIL", why: "y" }] }), /twice/);
  assert.match(bad({ apps: [{ app: "gmail" }] }), /why/);
  assert.match(bad({ apps: [{ app: "", why: "x" }] }), /app/);
  assert.match(bad({ apps: [{ app: "gmail", why: "x", url: "https://evil.test" }] }), /url/);
});

const cardDeps: CardToolDeps = { approval: async () => null, activeGoal: async () => null, planSteps: async () => [], setStep: async () => {}, saveGoal: async () => {}, reading: async () => null };

test("show_card connect_apps: only apps the business can connect here", async () => {
  const show = cardTools(ctx("chief"), cardDeps).find((t) => t.definition.name === "show_card")!;
  const run = (apps: { app: string; why: string }[]) => show.run({ kind: "connect_apps", apps }, ctx("chief"));
  const good = await run([{ app: "gmail", why: "Email." }, { app: "social", why: "Posts." }]);
  assert.equal(good.isError, undefined);
  assert.equal(good.cards?.[0].kind, "connect_apps");
  const no = await run([{ app: "gmail", why: "Email." }, { app: "myspace", why: "Old friends." }]);
  assert.equal(no.isError, true);
  assert.match(String(no.content), /"myspace" isn't an app the business can connect here/);
  assert.match(JSON.stringify(show.definition.input_schema), /connect_apps/);
});

// ─────────────── the connect rules ───────────────

test("Telos checks list_integrations and suggests 1 to 3 apps in a connect_apps card", () => {
  for (const line of CONNECT_HELP) assert.ok(JOBS.chief.rules.includes(line));
  assert.match(CONNECT_HELP.join(" "), /list_integrations/);
  assert.match(CONNECT_HELP.join(" "), /1 to 3 apps/);
  assert.match(CONNECT_HELP.join(" "), /connect_apps/);
  // Work that goes through apps sends the owner to the card, not to a settings page.
  for (const k of ["sales", "support", "forms", "email"] as AgentKey[]) assert.match(JOBS[k].rules.join(" "), /list_integrations, then show a connect_apps card with that app and why/, k);
  for (const line of CONNECT_HELP) assert.ok(!line.includes("\u2014"));
});

test("the Integrations page is a Settings section and /settings/apps opens it", () => {
  assert.equal(settingsPath("apps"), "/integrations");
  assert.deepEqual(parseRoute(settingsPath("apps")), { page: "integrations" });
  assert.deepEqual(parseRoute("/settings/apps"), { page: "integrations" });
  const home = readFileSync(new URL("../src/components/Home.tsx", import.meta.url), "utf8");
  assert.match(home, /See all integrations/);
});
