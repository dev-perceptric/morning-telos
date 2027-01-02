// The customer's own apps through Composio (src/lib/composio): the catalog, the workspace's own Composio user, the
// sealed connect note, connecting and checking an account, sorting actions, and the app tools with approvals.
// A fake Composio (tests/fakeComposio.ts): nothing reaches the real Composio or Anthropic.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { TeamWorkspace, ToolContext, ToolDef, Trust } from "../src/lib/agentLoop.ts";
import type { Approval, NewApproval } from "../src/lib/approvals.ts";
import { AppSetupError, forgetTools, kindOf, runTool, toolsOf, unsure, verbOf } from "../src/lib/composio/actions.ts";
import { access, ACTION_TOOL, appToolSource, isAppApproval, missingApp, notConnected, runApproval, SEARCH_TOOL, toolkitOf, type AppToolDeps } from "../src/lib/composio/appAction.ts";
import {
  ALL_APPS,
  appArgs,
  appName,
  APPS,
  ASANA_ACTIONS,
  changeTitle,
  FACEBOOK_ACTIONS,
  GOOGLEADS_ACTIONS,
  GOOGLEDRIVE_ACTIONS,
  GOOGLESHEETS_ACTIONS,
  groupOf,
  GROUPS,
  isAppId,
  isExtra,
  LINEAR_ACTIONS,
  METAADS_ACTIONS,
  NOTION_ACTIONS,
  publishes,
  QUICKBOOKS_ACTIONS,
  TOOLKITS,
  TRELLO_ACTIONS,
} from "../src/lib/composio/catalog.ts";
import { composioOn, composioUser, connectable, signInGone } from "../src/lib/composio/composio.ts";
import { accountLabel, activeAccount, authConfigFor, connectLink, dropAccount, forgetConfigs, readState, signState, STATE_TTL_MS } from "../src/lib/composio/connect.ts";
import { BETA } from "../src/lib/composio/beta.ts";
import { MORE as ONE_CLICK } from "../src/lib/composio/more.ts";
import { closeApps, markReconnect, type ConnRow } from "../src/lib/composio/store.ts";
import type { ActivityRow } from "../src/lib/productTools.ts";
import type { Keyring } from "../src/lib/sealing.ts";
import { LEAD, ORDER, type AgentKey } from "../src/lib/team.ts";
import { BASE, fakeComposio, KEY } from "./fakeComposio.ts";
import { fakeDb } from "./server/fakeDb.ts";

const ENV = { COMPOSIO_API_KEY: KEY, COMPOSIO_BASE_URL: BASE };
/** The notes, files, projects, bookkeeping and ads apps (047_more_apps.sql), in the catalog's order. */
const MORE_APPS = ["notion", "googledrive", "googlesheets", "asana", "trello", "linear", "quickbooks", "metaads", "googleads", "facebook"] as const;
const WS_ID = "11111111-2222-4333-8444-555555555555";
const OTHER_ID = "11111111-2222-4333-8444-666666666666";
const WS: TeamWorkspace = { id: WS_ID, name: "Ana's Bakery", website: "anasbakery.com", plan: "trial", status: "trialing", trial_ends_at: new Date(Date.now() + 864e6).toISOString(), period_start: new Date().toISOString() };
const ring = (): Keyring => ({ current: "t1", keys: new Map([["t1", randomBytes(32)]]) });
const noWait = async () => {};

// ─────────────── the catalog ───────────────

test("catalog: the twenty-two apps Telos needs, with their Composio slugs, and the SQL check allows each one", () => {
  assert.deepEqual(
    APPS.map((a) => a.toolkit),
    ["gmail", "outlook", "googlecalendar", "calendly", "googlemeet", "zoom", "hubspot", "pipedrive", "salesforce", "slack", "zendesk", "help_scout", ...MORE_APPS],
  );
  for (const a of APPS) {
    assert.ok(a.name && a.blurb && a.forAgents.length, a.toolkit);
    assert.doesNotMatch(a.blurb, /[–—]/);
    for (const k of a.forAgents) assert.ok(ORDER.includes(k), `${a.toolkit}: ${k}`);
  }
  // Composio has no app of its own for these, so they need our own app.
  // Google Meet's managed app only sees meetings it made itself, so reading the owner's transcripts needs our own.
  assert.deepEqual(APPS.filter((a) => !a.managed).map((a) => a.toolkit), ["googlemeet", "help_scout"]);
  assert.deepEqual(APPS.filter((a) => a.scheme !== "OAUTH2").map((a) => [a.toolkit, a.scheme]), [["trello", "OAUTH1"]]);
  // The website builders were removed with website building (055_remove_site_builder.sql). No app is in a website group.
  assert.equal(GROUPS.some((g) => (g.id as string) === "website"), false);
  // The database checks an app id's shape (073), and that fits every app, for a connection and for a waiting change.
  const sql = readFileSync(new URL("../supabase/073_all_apps.sql", import.meta.url), "utf8");
  for (const column of ["toolkit", "product"]) {
    const shape = new RegExp(sql.match(new RegExp(`${column} ~ '([^']+)'`))![1]);
    for (const t of Object.keys(TOOLKITS)) assert.match(t, shape);
  }
  assert.equal(isAppId("wordpress"), false);
  assert.equal(isAppId("gmail"), true);
  assert.equal(appName("wordpress"), "wordpress", "a removed app keeps its id as its name");
});

test("catalog: each app's own auth config can be set in .env.example (and so in web-compose.yml)", () => {
  const example = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
  for (const k of ["COMPOSIO_API_KEY", "COMPOSIO_BASE_URL", ...APPS.map((a) => `COMPOSIO_AUTH_CONFIG_${a.toolkit.toUpperCase()}`)]) assert.match(example, new RegExp(`^${k}=$`, "m"), k);
});

test("access: Telos may use every app in the catalog and change things in it, whoever's old key it runs under", () => {
  assert.deepEqual(access(), { toolkits: ALL_APPS.map((a) => a.toolkit), reads: false });
  for (const t of access().toolkits) assert.ok(TOOLKITS[t], t);
  // Each app says which kinds of work it is for, so a list can be shown by job.
  const forWork = (k: AgentKey) => APPS.filter((a) => a.forAgents.includes(k)).map((a) => a.toolkit).sort();
  assert.deepEqual(forWork("email"), ["gmail", "outlook"]);
  assert.deepEqual(forWork("forms"), ["asana", "calendly", "gmail", "googlecalendar", "googlemeet", "linear", "outlook", "trello", "zoom"]);
  assert.deepEqual(forWork("sales"), ["calendly", "gmail", "googlecalendar", "googlesheets", "hubspot", "outlook", "pipedrive", "quickbooks", "salesforce"]);
  assert.deepEqual(forWork("support"), ["gmail", "googledrive", "help_scout", "notion", "outlook", "slack", "zendesk"]);
  assert.deepEqual(forWork("social"), ["facebook", "googleads", "metaads"]);
});

test("connectable: needs the server key; Help Scout also needs our own auth config", () => {
  assert.equal(composioOn({}), false);
  assert.equal(connectable(TOOLKITS.gmail, {}), false);
  assert.equal(connectable(TOOLKITS.gmail, ENV), true);
  // Composio has its own Pipedrive app now.
  assert.equal(connectable(TOOLKITS.pipedrive, ENV), true);
  assert.equal(connectable(TOOLKITS.help_scout, ENV), false);
  assert.equal(connectable(TOOLKITS.help_scout, { ...ENV, COMPOSIO_AUTH_CONFIG_HELP_SCOUT: " ac_hs " }), true);
  assert.equal(connectable(undefined, ENV), false);
  // An app that takes the owner's own API key: the app makes that auth config itself.
  const keyApp = { ...TOOLKITS.gmail, toolkit: "keyapp", scheme: "API_KEY" as const, managed: false };
  assert.equal(connectable(keyApp, ENV), true);
  assert.equal(connectable(keyApp, {}), false);
});

test("composioUser: one Composio user per workspace, never shared, and only for a workspace id", () => {
  assert.equal(composioUser(WS_ID), `mt_${WS_ID}`);
  assert.equal(composioUser(WS_ID.toUpperCase()), `mt_${WS_ID}`);
  assert.notEqual(composioUser(WS_ID), composioUser(OTHER_ID));
  for (const bad of ["", "mt_x", `${WS_ID},${OTHER_ID}`, "../x"]) assert.throws(() => composioUser(bad), /Not a workspace id/);
});

// ─────────────── the sealed connect note ───────────────

test("connect state: opens only on the server that sealed it, unchanged, within 30 minutes, for a known app", () => {
  const r = ring();
  const now = Date.parse("2026-11-18T12:00:00Z");
  const s = signState(r, { ws: WS_ID, user: "u1", toolkit: "gmail" }, now);
  assert.deepEqual(readState(r, s, now + 60_000), { ws: WS_ID, user: "u1", toolkit: "gmail", exp: now + STATE_TTL_MS });
  assert.equal(readState(r, s, now + STATE_TTL_MS + 1), null);
  assert.equal(readState(ring(), s, now), null);
  assert.equal(readState(r, `${s.slice(0, -4)}AAAA`, now), null);
  assert.equal(readState(r, "", now), null);
  assert.equal(readState(r, signState(r, { ws: WS_ID, user: "u1", toolkit: "linkedin" }, now), now), null);
});

// ─────────────── connecting ───────────────

test("authConfigFor: an auth config set by hand, else Composio's managed one, else a new managed or API key one; never for an app that needs our OAuth app", async () => {
  forgetConfigs();
  const c = fakeComposio({ configs: [{ id: "ac_hub", toolkit: "hubspot", is_composio_managed: true }] });
  const net = { fetcher: c.fetch, env: ENV };
  assert.equal(await authConfigFor(TOOLKITS.hubspot, net), "ac_hub");
  assert.equal(await authConfigFor(TOOLKITS.gmail, { ...net, env: { ...ENV, COMPOSIO_AUTH_CONFIG_GMAIL: "ac_ours" } }), "ac_ours");
  const made = await authConfigFor(TOOLKITS.gmail, net);
  assert.match(made, /^ac_/);
  assert.deepEqual(c.calls.find((x) => x.method === "POST")!.body, { toolkit: { slug: "gmail" }, auth_config: { type: "use_composio_managed_auth" } });
  await assert.rejects(authConfigFor(TOOLKITS.help_scout, net), /COMPOSIO_AUTH_CONFIG_HELP_SCOUT/);
  // An API key app: a new API key auth config of our own, with no credentials of ours in it.
  const key = await authConfigFor({ ...TOOLKITS.gmail, toolkit: "keyapp", scheme: "API_KEY", managed: false }, net);
  assert.match(key, /^ac_/);
  assert.deepEqual(c.calls.filter((x) => x.method === "POST").at(-1)!.body, {
    toolkit: { slug: "keyapp" },
    auth_config: { type: "use_custom_auth", authScheme: "API_KEY", credentials: {} },
  });
  forgetConfigs();
});

test("connectLink: the hosted page for the workspace's own Composio user, coming back to our callback", async () => {
  forgetConfigs();
  const c = fakeComposio();
  const out = await connectLink("gmail", composioUser(WS_ID), "https://app.test/api/apps/composio?state=x", { fetcher: c.fetch, env: ENV });
  assert.match(out.url, /^https:\/\/connect\.composio\.test\/link\//);
  const link = c.calls.find((x) => x.path === "/api/v3.1/connected_accounts/link")!;
  assert.equal(link.body!.user_id, `mt_${WS_ID}`);
  assert.equal(link.body!.callback_url, "https://app.test/api/apps/composio?state=x");
  await assert.rejects(connectLink("linkedin", "u", "x", { fetcher: c.fetch, env: ENV }), /can't be connected/);
  await assert.rejects(connectLink("gmail", "u", "x", { fetcher: c.fetch, env: {} }), /aren't set up/);
  forgetConfigs();
});

test("activeAccount: only this workspace's account for this app, once ACTIVE; waits while it finishes", async () => {
  const c = fakeComposio();
  const net = { fetcher: c.fetch, env: ENV, sleep: noWait };
  const mine = composioUser(WS_ID);
  const theirs = composioUser(OTHER_ID);
  const ok = c.addAccount(mine, "gmail");
  assert.equal((await activeAccount("gmail", mine, ok, net)).id, ok);
  // Another workspace's account named in the address is refused, even though it's real and ACTIVE.
  const other = c.addAccount(theirs, "gmail");
  await assert.rejects(activeAccount("gmail", mine, other, net), /isn't this workspace's/);
  // The right workspace, the wrong app.
  const hub = c.addAccount(mine, "hubspot");
  await assert.rejects(activeAccount("gmail", mine, hub, net), /isn't this workspace's/);
  // Still finishing: asked again until it's ACTIVE.
  const slow = c.addAccount(mine, "gmail", "INITIATED");
  let waits = 0;
  const done = activeAccount("gmail", mine, slow, { ...net, sleep: async () => void (++waits === 2 && c.finish(slow)) });
  assert.equal((await done).id, slow);
  assert.equal(waits, 2);
  const failed = c.addAccount(mine, "gmail", "FAILED");
  await assert.rejects(activeAccount("gmail", mine, failed, net), /finish connecting/);
  await assert.rejects(activeAccount("gmail", mine, "bad id!", net), /Could not connect/);
});

test("accountLabel reads the connected email through Composio's proxy; an app that won't say gives null", async () => {
  const c = fakeComposio();
  const user = composioUser(WS_ID);
  const id = c.addAccount(user, "gmail");
  assert.equal(await accountLabel("gmail", id, user, { fetcher: c.fetch, env: ENV }), "ana@anasbakery.com");
  assert.equal(await accountLabel("gmail", id, composioUser(OTHER_ID), { fetcher: c.fetch, env: ENV }), null);
  assert.equal(await accountLabel("zendesk", id, user, { fetcher: c.fetch, env: ENV }), null);
  assert.equal(await accountLabel("outlook", c.addAccount(user, "outlook"), user, { fetcher: c.fetch, env: ENV }), null);
});

test("dropAccount removes the account at Composio and never throws", async () => {
  const c = fakeComposio();
  const id = c.addAccount(composioUser(WS_ID), "gmail");
  assert.equal(await dropAccount(id, { fetcher: c.fetch, env: ENV }), true);
  assert.equal(c.accounts.length, 0);
  assert.equal(await dropAccount(id, { fetcher: c.fetch, env: ENV }), true, "already gone");
  c.failNext.push({ path: /connected_accounts/, status: 503 });
  assert.equal(await dropAccount(id, { fetcher: c.fetch, env: ENV }), false);
  assert.equal(await dropAccount(id, { fetcher: c.fetch, env: {} }), false);
  assert.equal(await dropAccount("../x", { fetcher: c.fetch, env: ENV }), false);
});

// ─────────────── sorting and running actions ───────────────

test("kindOf: reads run, changes wait, deleting and keys never run, from the name, Composio's hints and the verb list", () => {
  const k = (slug: string, tags: string[] = [], toolkit = "gmail") => kindOf(toolkit, { slug, name: slug, description: "", tags }).kind;
  assert.equal(verbOf("gmail", "GMAIL_FETCH_EMAILS"), "FETCH");
  assert.equal(verbOf("hubspot", "HUBSPOT_BATCH_UPDATE_DEALS"), "UPDATE");
  assert.equal(verbOf("googlecalendar", "GOOGLECALENDAR_FIND_FREE_SLOTS"), "FIND");
  for (const s of ["GMAIL_FETCH_EMAILS", "GMAIL_GET_PROFILE", "GMAIL_LIST_THREADS", "GMAIL_SEARCH_PEOPLE"]) assert.equal(k(s), "read", s);
  assert.equal(k("HELP_SCOUT_LIST_CONVERSATIONS", [], "help_scout"), "read");
  assert.equal(k("GOOGLECALENDAR_FIND_FREE_SLOTS", [], "googlecalendar"), "read");
  // Composio's read-only hint counts, unless the name says it changes something.
  assert.equal(k("GMAIL_THREAD_SUMMARY", ["readOnlyHint"]), "read");
  assert.equal(k("GMAIL_SEND_SUMMARY", ["readOnlyHint"]), "write");
  for (const s of ["GMAIL_SEND_EMAIL", "GMAIL_REPLY_TO_THREAD", "GMAIL_CREATE_EMAIL_DRAFT", "GMAIL_ADD_LABEL_TO_EMAIL", "GMAIL_MARK_READ"]) assert.equal(k(s), "write", s);
  assert.equal(k("HUBSPOT_UPDATE_DEAL", [], "hubspot"), "write");
  assert.equal(k("ZENDESK_REPLY_TICKET", [], "zendesk"), "write");
  for (const s of ["GMAIL_DELETE_MESSAGE", "GMAIL_MOVE_TO_TRASH", "GMAIL_ARCHIVE_THREAD"]) assert.equal(k(s), "blocked", s);
  assert.equal(k("GMAIL_PATCH_THING", ["destructiveHint"]), "blocked");
  assert.equal(k("GMAIL_GET_API_KEY"), "blocked");
  assert.equal(k("GMAIL_CREATE_WEBHOOK"), "blocked");
  assert.equal(k("HUBSPOT_LIST_CONTACTS"), "blocked", "another app's action");
  assert.equal(k("LINKEDIN_GET_PROFILE", [], "linkedin"), "blocked");
});

test("runTool: runs on the connection's account and Composio user; hiccups are tried again; a gone account says connect again", async () => {
  forgetTools();
  const c = fakeComposio();
  const user = composioUser(WS_ID);
  const id = c.addAccount(user, "gmail");
  const net = { fetcher: c.fetch, env: ENV, sleep: noWait };
  assert.deepEqual(await runTool({ toolkit: "gmail", account: id, user }, "GMAIL_FETCH_EMAILS", { query: "is:unread" }, net), { ran: "GMAIL_FETCH_EMAILS", args: { query: "is:unread" } });
  assert.deepEqual(c.ran.at(-1), { slug: "GMAIL_FETCH_EMAILS", account: id, user, args: { query: "is:unread" } });
  c.failNext.push({ path: /execute/, status: 503 }, { path: /execute/, status: 429 });
  assert.ok(await runTool({ toolkit: "gmail", account: id, user }, "GMAIL_FETCH_EMAILS", {}, net));
  // Another workspace's user can't run on this account.
  await assert.rejects(runTool({ toolkit: "gmail", account: id, user: composioUser(OTHER_ID) }, "GMAIL_FETCH_EMAILS", {}, net), (e) => e instanceof AppSetupError && /Connect Gmail again in Settings, Apps\./.test(e.message));
  c.finish(id, "EXPIRED");
  await assert.rejects(runTool({ toolkit: "gmail", account: id, user }, "GMAIL_FETCH_EMAILS", {}, net), /Connect Gmail again in Settings, Apps\./);
  await assert.rejects(runTool({ toolkit: "gmail", account: id, user }, "GMAIL_FETCH_EMAILS", {}, { ...net, env: {} }), /aren't set up/);
  const tools = await toolsOf("gmail", net);
  assert.deepEqual(
    tools.map((t) => [t.slug, t.kind]),
    [["GMAIL_FETCH_EMAILS", "read"], ["GMAIL_GET_PROFILE", "read"], ["GMAIL_SEND_EMAIL", "write"], ["GMAIL_CREATE_EMAIL_DRAFT", "write"], ["GMAIL_DELETE_MESSAGE", "blocked"], ["GMAIL_MOVE_TO_TRASH", "blocked"], ["GMAIL_REPLY_TO_THREAD", "write"]],
  );
  forgetTools();
});

// ─────────────── the app tools ───────────────

function setup(o: { on?: boolean; rows?: Partial<ConnRow>[]; access?: { toolkits: string[]; reads: boolean } } = {}) {
  forgetTools();
  const c = fakeComposio();
  const user = composioUser(WS_ID);
  const gmail = c.addAccount(user, "gmail");
  const hub = c.addAccount(user, "hubspot");
  const theirs = c.addAccount(composioUser(OTHER_ID), "gmail");
  const base: ConnRow[] = [
    { id: "r1", workspace_id: WS_ID, toolkit: "gmail", composio_account: gmail, status: "active", account_label: "ana@anasbakery.com", connected_by: "u1", created_at: "2026-11-18" },
    { id: "r2", workspace_id: WS_ID, toolkit: "hubspot", composio_account: hub, status: "active", account_label: null, connected_by: "u1", created_at: "2026-11-18" },
    { id: "r3", workspace_id: OTHER_ID, toolkit: "slack", composio_account: theirs, status: "active", account_label: null, connected_by: "u9", created_at: "2026-11-18" },
  ];
  const rows = (o.rows as ConnRow[] | undefined) ?? base;
  const approvals: (NewApproval & { id: number })[] = [];
  const activity: ActivityRow[] = [];
  const reconnects: string[] = [];
  const deps: AppToolDeps = {
    on: o.on ?? true,
    // Like the server's query, the rows come back for one workspace (a stray row is dropped by the source too).
    connections: async (ws) => rows.filter((r) => r.workspace_id === ws || r.id === "r3"),
    saveApproval: async (a) => {
      approvals.push({ ...a, id: approvals.length + 1 });
      return { id: approvals.length };
    },
    activity: async (r) => void activity.push(r),
    markReconnect: async (ws, toolkit) => void reconnects.push(`${ws}:${toolkit}`),
    net: { fetcher: c.fetch, env: ENV, sleep: noWait },
    ...(o.access ? { access: () => o.access! } : {}),
  };
  return { c, rows, approvals, activity, reconnects, deps, source: appToolSource(deps), gmail, hub };
}

/** Only reads, as the source still supports. */
const READER = { toolkits: APPS.map((a) => a.toolkit), reads: true };
const ctx = (trust: Trust = 0): ToolContext => ({ workspace: WS, agent: LEAD, threadId: "t-1", trust, emit: () => {} });
const tool = (tools: ToolDef[], name: string) => tools.find((t) => t.definition.name === name)!;
const run = async (tools: ToolDef[], name: string, input: Record<string, unknown>, c: ToolContext) => tool(tools, name).run(input, c);

test("app tools: Telos gets the two tools for the apps this workspace connected, with the changes it may ask for", async () => {
  const s = setup();
  const set = await s.source(ctx());
  assert.deepEqual(set.tools.map((t) => t.definition.name), [SEARCH_TOOL, ACTION_TOOL]);
  assert.equal(tool(set.tools, ACTION_TOOL).write, true);
  const schema = tool(set.tools, ACTION_TOOL).definition.input_schema as { properties: { app: { enum: string[] } } };
  assert.deepEqual(schema.properties.app.enum, ["gmail", "hubspot"], "another workspace's Slack is never offered");
  assert.doesNotMatch(tool(set.tools, ACTION_TOOL).definition.description!, /You can only read/);
  const apps = JSON.parse((await run(set.tools, SEARCH_TOOL, {}, ctx())).content);
  assert.deepEqual(apps.apps, [{ app: "gmail", name: "Gmail" }, { app: "hubspot", name: "HubSpot" }]);
  const list = JSON.parse((await run(set.tools, SEARCH_TOOL, { app: "Gmail" }, ctx())).content);
  assert.deepEqual(list.actions.map((a: { action: string }) => a.action).sort(), ["GMAIL_CREATE_EMAIL_DRAFT", "GMAIL_FETCH_EMAILS", "GMAIL_GET_PROFILE", "GMAIL_REPLY_TO_THREAD", "GMAIL_SEND_EMAIL"], "nothing blocked");
  const one = JSON.parse((await run(set.tools, SEARCH_TOOL, { app: "gmail", action: "gmail_fetch_emails" }, ctx())).content);
  assert.deepEqual(one.inputs, { query: { type: "string", about: "A Gmail search." } });
  assert.equal((await run(set.tools, SEARCH_TOOL, { app: "slack" }, ctx())).isError, true);
  // Read-only access lists no changes.
  const r = setup({ access: READER });
  const rs = await r.source(ctx());
  assert.equal(tool(rs.tools, ACTION_TOOL).write, false);
  assert.match(tool(rs.tools, ACTION_TOOL).definition.description!, /You can only read/);
  const reads = JSON.parse((await run(rs.tools, SEARCH_TOOL, { app: "gmail" }, ctx())).content);
  assert.deepEqual(reads.actions.map((a: { action: string }) => a.action), ["GMAIL_FETCH_EMAILS", "GMAIL_GET_PROFILE"]);
  assert.equal((await run(rs.tools, SEARCH_TOOL, { app: "gmail", action: "GMAIL_SEND_EMAIL" }, ctx())).isError, true);
});

test("app tools: a read runs at once on the workspace's own account; a change is refused for a reader; nothing is saved", async () => {
  const s = setup({ access: READER });
  const set = await s.source(ctx());
  const r = await run(set.tools, ACTION_TOOL, { app: "gmail", action: "GMAIL_FETCH_EMAILS", arguments: { query: "from:bob" } }, ctx());
  assert.equal(r.isError, undefined);
  assert.deepEqual(JSON.parse(r.content), { app: "Gmail", action: "GMAIL_FETCH_EMAILS", data: { ran: "GMAIL_FETCH_EMAILS", args: { query: "from:bob" } } });
  assert.deepEqual(s.c.ran, [{ slug: "GMAIL_FETCH_EMAILS", account: s.gmail, user: `mt_${WS_ID}`, args: { query: "from:bob" } }]);
  const w = await run(set.tools, ACTION_TOOL, { app: "gmail", action: "GMAIL_SEND_EMAIL", arguments: { recipient_email: "a@b.c", body: "Hi" } }, ctx());
  assert.deepEqual(w, { content: "You can only read from this app.", isError: true });
  assert.equal((await run(set.tools, ACTION_TOOL, { app: "gmail", action: "GMAIL_DELETE_MESSAGE" }, ctx())).content, "Deleting and cancelling stay in the app itself.");
  assert.equal((await run(set.tools, ACTION_TOOL, { app: "slack", action: "SLACK_LIST_CHANNELS" }, ctx())).isError, true);
  assert.equal((await run(set.tools, ACTION_TOOL, { app: "gmail", action: "GMAIL_NOPE" }, ctx())).isError, true);
  // A registry is for one workspace.
  assert.deepEqual(await run(set.tools, ACTION_TOOL, { app: "gmail", action: "GMAIL_FETCH_EMAILS" }, { ...ctx(), workspace: { ...WS, id: OTHER_ID } }), { content: "That tool isn't available.", isError: true });
  assert.equal(s.c.ran.length, 1);
  assert.equal(s.approvals.length, 0);
});

test("app tools: nothing for apps not connected or not allowed; a lost sign-in and a missing kind of app are said", async () => {
  const CONNECT = [
    "Email (connect Gmail or Outlook in Settings, Apps)",
    "Calendar and booking (connect Google Calendar or Calendly in Settings, Apps)",
    "CRM (connect HubSpot, Pipedrive or Salesforce in Settings, Apps)",
    "Team chat (connect Slack in Settings, Apps)",
    "Customer support (connect Zendesk or Help Scout in Settings, Apps)",
  ];
  // Gmail and HubSpot are connected here; another workspace's Slack doesn't count.
  const some = await setup().source(ctx());
  assert.deepEqual(some.missing, [CONNECT[1], CONNECT[3], CONNECT[4]]);
  const none = await setup({ rows: [] }).source(ctx());
  assert.deepEqual(none, { tools: [], missing: CONNECT });
  for (const m of CONNECT) assert.doesNotMatch(m, /[\u2013\u2014]/);
  // An app that needs signing in again is said in the prompt, not offered, and no other mail app is asked for.
  const gone = setup({ rows: [{ id: "r1", workspace_id: WS_ID, toolkit: "gmail", composio_account: "ca_x", status: "reconnect", account_label: null }] });
  assert.deepEqual(await gone.source(ctx()), { tools: [], missing: [missingApp("gmail"), ...CONNECT.slice(1)] });
  assert.equal(missingApp("gmail"), "Gmail (it needs to be connected again in Settings, Apps)");
  // Allowed only HubSpot: Gmail isn't offered even though it's connected.
  const hubOnly = setup({ access: { toolkits: ["hubspot"], reads: false } });
  const set = await hubOnly.source(ctx());
  assert.deepEqual((tool(set.tools, ACTION_TOOL).definition.input_schema as { properties: { app: { enum: string[] } } }).properties.app.enum, ["hubspot"]);
  // Apps not set up on the server: one line, so the work still gets done in chat.
  const off = await setup({ on: false }).source(ctx());
  assert.deepEqual(off.tools, []);
  assert.equal(off.missing.length, 1);
  assert.match(off.missing[0], /^Gmail, Outlook, .*\(connecting apps isn't ready yet, so do the work here in chat\)$/);
  assert.deepEqual(notConnected([], [], true), []);
});

test("app tools: a send and a CRM change wait for approval, a read runs at once, deleting never runs, even on autopilot", async () => {
  const s = setup();
  const send = { recipient_email: "bob@x.com", subject: "Hi", body: "Hello Bob" };
  const set = await s.source(ctx());
  assert.ok((await run(set.tools, ACTION_TOOL, { app: "gmail", action: "GMAIL_SEND_EMAIL", arguments: send }, ctx())).approval);
  assert.equal((await run(set.tools, ACTION_TOOL, { app: "gmail", action: "GMAIL_FETCH_EMAILS" }, ctx())).isError, undefined);
  assert.equal((await run(set.tools, ACTION_TOOL, { app: "gmail", action: "GMAIL_DELETE_MESSAGE" }, ctx(2))).isError, true);
  assert.ok((await run(set.tools, ACTION_TOOL, { app: "hubspot", action: "HUBSPOT_UPDATE_DEAL", arguments: { id: "9" } }, ctx())).approval);
  assert.deepEqual(s.approvals.map((a) => [a.agent, a.product, a.tool]), [["chief", "gmail", "GMAIL_SEND_EMAIL"], ["chief", "hubspot", "HUBSPOT_UPDATE_DEAL"]]);
  // Only the read ran.
  assert.deepEqual(s.c.ran.map((x) => x.slug), ["GMAIL_FETCH_EMAILS"]);
  // The approved send runs, also one an old teammate saved before.
  assert.equal((await runApproval({ workspace_id: WS_ID, agent: "sales", product: "gmail", tool: "GMAIL_SEND_EMAIL", input: send }, s.deps)).ok, true);
});

test("app tools: a change waits for approval below autopilot, with the app as the product; on autopilot it runs and is logged", async () => {
  const s = setup({ access: { toolkits: ["gmail", "hubspot"], reads: false } });
  const set = await s.source(ctx());
  assert.equal(tool(set.tools, ACTION_TOOL).write, true);
  const missing = await run(set.tools, ACTION_TOOL, { app: "gmail", action: "GMAIL_SEND_EMAIL", arguments: { recipient_email: "bob@x.com" } }, ctx());
  assert.deepEqual(missing, { content: "Missing body. app_search_actions with this action lists the inputs.", isError: true });
  const args = { recipient_email: "bob@x.com", subject: "Your quote", body: "Hi Bob" };
  const r = await run(set.tools, ACTION_TOOL, { app: "gmail", action: "GMAIL_SEND_EMAIL", arguments: args }, ctx(1));
  assert.deepEqual(r.approval, { id: 1, title: "Send email (Gmail)" });
  assert.match(r.content, /Saved for the owner's approval as #1\. It has not run yet\./);
  assert.deepEqual(s.approvals, [{ id: 1, workspace_id: WS_ID, thread_id: "t-1", agent: "chief", product: "gmail", tool: "GMAIL_SEND_EMAIL", input: args, title: "Send email (Gmail)", why: "This changes something in your Gmail account." }]);
  assert.equal(s.c.ran.length, 0, "nothing was sent");
  assert.deepEqual(s.activity.map((a) => a.text), ['prepared "Send email (Gmail)" for your approval']);
  const auto = await run(set.tools, ACTION_TOOL, { app: "hubspot", action: "HUBSPOT_UPDATE_DEAL", arguments: { id: "9" } }, ctx(2));
  assert.equal(auto.approval, undefined);
  assert.deepEqual(s.c.ran, [{ slug: "HUBSPOT_UPDATE_DEAL", account: s.hub, user: `mt_${WS_ID}`, args: { id: "9" } }]);
  assert.equal(s.activity.at(-1)!.text, 'ran "Update deal (HubSpot)" on autopilot');
  assert.equal(s.approvals.length, 1);
});

test("app tools: a change that gets no answer is tried once and says to check first; a read is tried three times", async () => {
  const s = setup();
  const set = await s.source(ctx(2));
  const slow = (n: number) => s.c.failNext.push(...Array.from({ length: n }, () => ({ path: /execute/, status: 504 })));
  const ranTimes = () => s.c.calls.filter((c) => c.path.includes("/execute/")).length;
  const send = { recipient_email: "bob@x.com", subject: "Hi", body: "Hi Bob" };
  const CHECK = "We didn't hear back from Gmail. It may have gone through. Check Gmail before trying again.";

  slow(1);
  const auto = await run(set.tools, ACTION_TOOL, { app: "gmail", action: "GMAIL_SEND_EMAIL", arguments: send }, ctx(2));
  assert.deepEqual([auto, ranTimes()], [{ content: CHECK, isError: true }, 1]);
  slow(1);
  assert.deepEqual(await runApproval({ workspace_id: WS_ID, agent: LEAD, product: "gmail", tool: "GMAIL_SEND_EMAIL", input: send }, s.deps), { ok: false, text: CHECK });
  assert.equal(ranTimes(), 2);
  // Too busy means it never ran.
  s.c.failNext.push({ path: /execute/, status: 429 });
  assert.match((await runApproval({ workspace_id: WS_ID, agent: LEAD, product: "gmail", tool: "GMAIL_SEND_EMAIL", input: send }, s.deps)).text, /^We couldn't reach this app right now/);
  assert.equal(ranTimes(), 3);
  slow(3);
  const read = await run(set.tools, ACTION_TOOL, { app: "gmail", action: "GMAIL_FETCH_EMAILS" }, ctx(2));
  assert.deepEqual([read, ranTimes()], [{ content: "Gmail didn't answer. Try again in a moment.", isError: true }, 6]);
  assert.equal(s.c.ran.length, 0);
});

test("unsure: a call that was cut off or never answered may have gone through; a refusal or a busy app didn't", () => {
  const at = (status: number) => Object.assign(new Error(`Composio: ${status}`), { status });
  for (const e of [at(504), at(500), at(408), new Error("The operation was aborted due to timeout"), new TypeError("terminated"), new TypeError("fetch failed")]) assert.equal(unsure(e), true, e.message);
  for (const e of [at(429), at(400), new AppSetupError("Invalid address"), Object.assign(new Error("Rate limit exceeded"), { status: 503 })]) assert.equal(unsure(e), false, e.message);
});

test("app tools: a read on an account Composio says is gone marks it to connect again", async () => {
  const s = setup();
  s.c.finish(s.gmail, "EXPIRED");
  const set = await s.source(ctx());
  const r = await run(set.tools, ACTION_TOOL, { app: "gmail", action: "GMAIL_FETCH_EMAILS" }, ctx());
  assert.deepEqual(r, { content: "Connect Gmail again in Settings, Apps.", isError: true });
  assert.deepEqual(s.reconnects, [`${WS_ID}:gmail`]);
});

test("signInGone: only a lost sign-in asks to connect again; an ordinary error is that action's own answer", async () => {
  for (const s of [
    "Connected account is expired",
    "ActionExecute_ConnectedAccountExpired",
    "Connected account ca_1 for toolkit gmail is not in an ACTIVE state: EXPIRED",
    "No active connected account found for user mt_1",
    "Token has been expired or revoked.",
    '{"error":{"code":401,"message":"Token has been revoked"}}',
    '{"error":"invalid_grant","error_description":"Bad Request"}',
    "The OAuth token used to make this call expired 5 minutes ago.",
    "Request had invalid authentication credentials. Expected OAuth 2 access token",
    "Access token has expired or is not yet valid.",
    "AADSTS700082: The refresh token has expired due to inactivity.",
    "token_revoked",
    "account_inactive",
    "INVALID_SESSION_ID: Session expired or invalid",
    "Please reconnect your account",
    "Reauthentication required",
  ])
    assert.equal(signInGone(s), true, s);
  const ordinary = [
    "This coupon has expired",
    "This Checkout Session has expired",
    '{"error":{"code":410,"message":"Resource has been deleted"}}',
    "Google Calendar API has not been used in project 1 before or it is disabled.",
    "Property value INACTIVE was not one of the allowed options",
    "Invalid token supplied for pageToken",
    "The page token has expired",
    "Sync token is expired, a full sync is required",
    "Invalid state transition from open to draft",
    "The contact is not active",
    "This invoice was deleted",
    "The file's share link was revoked",
  ];
  for (const s of ordinary) assert.equal(signInGone(s), false, s);
  // The same through a run: the app's own words come back, whichever way Composio passes them on.
  const conn = { account: "ca_1", user: "mt_1", toolkit: "googlecalendar" };
  const answer = (body: unknown, status: number) => ({ env: ENV, sleep: noWait, fetcher: (async () => Response.json(body, { status })) as typeof fetch });
  for (const s of ordinary) {
    await assert.rejects(runTool(conn, "GOOGLECALENDAR_EVENTS_LIST", {}, answer({ successful: false, error: s }, 200)), (e: Error) => e.message === s.slice(0, 200), s);
  }
  await assert.rejects(runTool(conn, "GOOGLECALENDAR_EVENTS_LIST", {}, answer({ error: { message: "Resource has been deleted" } }, 410)), { message: "Resource has been deleted" });
});

test("markReconnect: marks the account that failed, and never one connected since", async () => {
  const db = fakeDb();
  db.tables.app_connections = [{ id: "1", workspace_id: WS_ID, toolkit: "gmail", composio_account: "ca_new", status: "active" }];
  await markReconnect(db as never, WS_ID, "gmail", "gone", "ca_old");
  assert.equal(db.tables.app_connections[0].status, "active");
  await markReconnect(db as never, WS_ID, "gmail", "gone", "ca_new");
  assert.equal(db.tables.app_connections[0].status, "reconnect");
});

test("toolkitOf: the app by its slug or name", () => {
  assert.equal(toolkitOf("gmail"), "gmail");
  assert.equal(toolkitOf("Google Calendar"), "googlecalendar");
  assert.equal(toolkitOf("helpscout"), "help_scout");
  assert.equal(toolkitOf("Help Scout"), "help_scout");
  assert.equal(toolkitOf("linkedin"), null);
  assert.equal(toolkitOf(""), null);
});

// ─────────────── running an approved change ───────────────

const approved = (o: Partial<Approval> = {}) => ({ workspace_id: WS_ID, agent: "sales" as AgentKey, product: "gmail", tool: "GMAIL_SEND_EMAIL", input: { recipient_email: "bob@x.com", body: "Edited" }, ...o });

test("runApproval runs the (edited) change on the workspace's own account", async () => {
  const s = setup({ access: { toolkits: ["gmail"], reads: false } });
  assert.equal(isAppApproval({ product: "gmail" }), true);
  assert.equal(isAppApproval({ product: "capybaroar" }), false);
  const out = await runApproval(approved(), s.deps);
  assert.equal(out.ok, true);
  assert.deepEqual(s.c.ran, [{ slug: "GMAIL_SEND_EMAIL", account: s.gmail, user: `mt_${WS_ID}`, args: { recipient_email: "bob@x.com", body: "Edited" } }]);
});

test("runApproval checks again: a disconnected app, a lost sign-in, access that only reads, no key, an action now blocked", async () => {
  const s = setup({ access: { toolkits: ["gmail"], reads: false } });
  const disconnected = setup({ rows: [], access: { toolkits: ["gmail"], reads: false } });
  assert.deepEqual(await runApproval(approved(), disconnected.deps), { ok: false, text: "Gmail isn't connected any more. Connect it in Settings, Apps, then ask again." });
  const lost = setup({ rows: [{ id: "r1", workspace_id: WS_ID, toolkit: "gmail", composio_account: "ca_1", status: "reconnect", account_label: null }], access: { toolkits: ["gmail"], reads: false } });
  assert.deepEqual(await runApproval(approved(), lost.deps), { ok: false, text: "Connect Gmail again in Settings, Apps, then ask again." });
  // Only another workspace has Gmail: never used for this one.
  const theirs = setup({ rows: [{ id: "r9", workspace_id: OTHER_ID, toolkit: "gmail", composio_account: "ca_9", status: "active", account_label: null }], access: { toolkits: ["gmail"], reads: false } });
  assert.equal((await runApproval(approved(), theirs.deps)).ok, false);
  assert.deepEqual(await runApproval(approved(), setup({ access: READER }).deps), { ok: false, text: "Telos can't make this change any more." });
  assert.deepEqual(await runApproval(approved(), setup({ access: { toolkits: ["hubspot"], reads: false } }).deps), { ok: false, text: "Telos can't make this change any more." }, "an app no longer allowed");
  assert.deepEqual(await runApproval(approved(), { ...s.deps, on: false }), { ok: false, text: "Apps aren't set up on the server yet." });
  assert.deepEqual(await runApproval(approved({ tool: "GMAIL_DELETE_MESSAGE" }), s.deps), { ok: false, text: "This change isn't allowed." });
  assert.deepEqual(await runApproval(approved({ tool: "GMAIL_FETCH_EMAILS" }), s.deps), { ok: false, text: "This change isn't allowed." });
  assert.deepEqual(await runApproval(approved({ tool: "GMAIL_GONE" }), s.deps), { ok: false, text: "This action isn't available any more." });
  assert.deepEqual(await runApproval(approved({ product: "linkedin" }), s.deps), { ok: false, text: "This kind of change isn't supported." });
  s.c.finish(s.gmail, "EXPIRED");
  assert.deepEqual(await runApproval(approved(), s.deps), { ok: false, text: "Connect Gmail again in Settings, Apps." });
  assert.deepEqual(s.reconnects, [`${WS_ID}:gmail`]);
  assert.equal(s.c.ran.length, 0);
});

// ─────────────── closing a workspace ───────────────

test("closeApps removes every account of the workspace at Composio and here, and never another workspace's", async () => {
  const c = fakeComposio();
  const db = fakeDb();
  const a = c.addAccount(composioUser(WS_ID), "gmail");
  const b = c.addAccount(composioUser(WS_ID), "slack");
  const keep = c.addAccount(composioUser(OTHER_ID), "gmail");
  db.tables.app_connections = [
    { id: "1", workspace_id: WS_ID, toolkit: "gmail", composio_account: a, status: "active", created_at: "1" },
    { id: "2", workspace_id: WS_ID, toolkit: "slack", composio_account: b, status: "reconnect", created_at: "2" },
    { id: "3", workspace_id: OTHER_ID, toolkit: "gmail", composio_account: keep, status: "active", created_at: "3" },
  ];
  const logs: string[] = [];
  assert.equal(await closeApps(db as never, WS_ID, { fetcher: c.fetch, env: ENV, log: (m) => logs.push(m) }), 2);
  assert.deepEqual(c.deleted, [a, b]);
  assert.deepEqual(db.tables.app_connections.map((r) => r.id), ["3"]);
  // Composio down: the rows still go, and it's logged.
  db.tables.app_connections.push({ id: "4", workspace_id: WS_ID, toolkit: "gmail", composio_account: "ca_404", status: "active", created_at: "4" });
  assert.equal(await closeApps(db as never, WS_ID, { fetcher: c.fetch, env: {}, log: (m) => logs.push(m) }), 0);
  assert.deepEqual(db.tables.app_connections.map((r) => r.id), ["3"]);
  assert.match(logs.join("\n"), /wasn't removed at close/);
  assert.deepEqual(db.tables.jobs, [{ kind: "mailbox_drop", payload: { account: "ca_404" } }], "the worker tries it again");
  assert.equal(await closeApps(db as never, WS_ID, { fetcher: c.fetch, env: ENV }), 0);
});

// ─────────────── app tools with a fake Composio ───────────────

type FixtureTool = { slug: string; name: string; tags: string[]; input_parameters: Record<string, unknown> };

test("publishes: true only when the inputs put something live", () => {
  assert.equal(publishes({ published: true }), true);
  assert.equal(publishes({ published_at: "2026-12-01T09:00:00Z" }), true);
  assert.equal(publishes({ published: false }), false);
  assert.equal(publishes({ published_at: " " }), false);
  assert.deepEqual(appArgs("gmail", "GMAIL_SEND_EMAIL", { body: "x" }), { body: "x" });
});

function appSetup(o: { rows?: string[]; tools?: Record<string, FixtureTool[]> } = {}) {
  forgetTools();
  const c = fakeComposio({ tools: o.tools ?? { gmail: [] } });
  const user = composioUser(WS_ID);
  const accounts: Record<string, string> = {};
  const rows: ConnRow[] = (o.rows ?? []).map((toolkit, i) => {
    accounts[toolkit] = c.addAccount(user, toolkit);
    return { id: `b${i}`, workspace_id: WS_ID, toolkit, composio_account: accounts[toolkit], status: "active", account_label: null, connected_by: "u1", created_at: "2026-11-18" };
  });
  const approvals: (NewApproval & { id: number })[] = [];
  const activity: ActivityRow[] = [];
  const deps: AppToolDeps = {
    on: true,
    connections: async (ws) => rows.filter((r) => r.workspace_id === ws),
    saveApproval: async (a) => {
      approvals.push({ ...a, id: approvals.length + 1 });
      return { id: approvals.length };
    },
    activity: async (r) => void activity.push(r),
    markReconnect: async () => {},
    net: { fetcher: c.fetch, env: ENV, sleep: noWait },
  };
  return { c, deps, approvals, activity, accounts, source: appToolSource(deps) };
}

// ─────────────── notes and files, projects, bookkeeping and ads (047_more_apps.sql) ───────────────

const MORE = JSON.parse(readFileSync(new URL("./fixtures/composio-more-apps.json", import.meta.url), "utf8")) as Record<(typeof MORE_APPS)[number], FixtureTool[]>;
const MORE_LISTS = {
  notion: NOTION_ACTIONS,
  googledrive: GOOGLEDRIVE_ACTIONS,
  googlesheets: GOOGLESHEETS_ACTIONS,
  asana: ASANA_ACTIONS,
  trello: TRELLO_ACTIONS,
  linear: LINEAR_ACTIONS,
  quickbooks: QUICKBOOKS_ACTIONS,
  metaads: METAADS_ACTIONS,
  googleads: GOOGLEADS_ACTIONS,
  facebook: FACEBOOK_ACTIONS,
} as const;
const MS_PER_SECOND = 1000;
const writesOf = (l: Readonly<Record<string, { kind: string }>>) => Object.keys(l).filter((k) => l[k].kind === "write");

/** Every app has far more actions on Composio than the few it lists. */
const MIN_REAL_ACTIONS = 40;
/** A short list per app: a handful of reads and a few changes. */
const MIN_LIST = 5;
const MAX_LIST = 13;
/** An approval card's title fits on one line. */
const MAX_TITLE = 60;
const NEVER_WORDS = ["DELETE", "REMOVE", "ARCHIVE", "TRASH", "CLEAR", "SEND", "REFUND"];

/** Checks one app's list against Composio's real actions for it. */
function checkList(toolkit: (typeof MORE_APPS)[number]) {
  const list = MORE_LISTS[toolkit];
  assert.equal(TOOLKITS[toolkit].actions, list, toolkit);
  assert.ok(TOOLKITS[toolkit].managed, `${toolkit}: Composio has its own app`);
  // The fixture is Composio's real list without deprecated actions, so a listed action is live there.
  const real = new Set(MORE[toolkit].map((t) => t.slug));
  assert.ok(real.size > MIN_REAL_ACTIONS, `${toolkit} has ${real.size} actions`);
  Object.keys(list).forEach((slug) => assert.ok(real.has(slug), `${slug} is one of Composio's live ${toolkit} actions`));
  // A short list: mostly reads, a few changes.
  const n = Object.keys(list).length;
  assert.ok(n >= MIN_LIST && n <= MAX_LIST, `${toolkit} lists ${n}`);
  const changes = writesOf(list).length;
  assert.ok(changes < n - changes, `${toolkit}: mostly reads`);
  // Every one of Composio's actions sorted: the listed ones as listed, every other one blocked.
  MORE[toolkit].forEach((t) => assert.equal(kindOf(toolkit, { ...t, description: "" }).kind, list[t.slug]?.kind ?? "blocked", t.slug));
  Object.entries(list).forEach(([slug, a]) => {
    NEVER_WORDS.forEach((word) => assert.ok(!slug.includes(word), slug));
    if (a.kind !== "write") return;
    assert.ok(a.title.length <= MAX_TITLE && !a.title.includes("_") && !a.title.includes("—") && !a.title.includes("–"), slug);
    assert.equal(a.title[0], a.title[0].toUpperCase(), slug);
    assert.equal(changeTitle(toolkit, slug, "x"), a.title);
  });
}

test("more apps: each lists a few real Composio actions, not deprecated; every other one is blocked; nothing deletes; changes have plain titles", () => {
  assert.deepEqual(Object.keys(MORE_LISTS), [...MORE_APPS]);
  MORE_APPS.forEach(checkList);
  assert.deepEqual(writesOf(QUICKBOOKS_ACTIONS), ["QUICKBOOKS_CREATE_CUSTOMER", "QUICKBOOKS_CREATE_ESTIMATE", "QUICKBOOKS_CREATE_INVOICE"]);
  assert.deepEqual(writesOf(METAADS_ACTIONS), ["METAADS_SET_AD_OBJECT_STATUS", "METAADS_UPDATE_CAMPAIGN"]);
  assert.deepEqual(writesOf(GOOGLEADS_ACTIONS), ["GOOGLEADS_MUTATE_CAMPAIGNS", "GOOGLEADS_MUTATE_CAMPAIGN_BUDGETS"]);
  assert.deepEqual(writesOf(FACEBOOK_ACTIONS), ["FACEBOOK_CREATE_POST"]);
  // Sending from QuickBooks, Facebook messages, deleting tasks and campaigns, and GraphQL by hand stay blocked.
  const blocked: [string, string][] = [
    ["quickbooks", "QUICKBOOKS_SEND_INVOICE"],
    ["quickbooks", "QUICKBOOKS_CREATE_PAYMENT"],
    ["quickbooks", "QUICKBOOKS_CREATE_REFUND_RECEIPT"],
    ["facebook", "FACEBOOK_SEND_MESSAGE"],
    ["facebook", "FACEBOOK_DELETE_POST"],
    ["facebook", "FACEBOOK_PUBLISH_SCHEDULED_POST"],
    ["metaads", "METAADS_DELETE_CAMPAIGN"],
    ["metaads", "METAADS_CREATE_CAMPAIGN"],
    ["googleads", "GOOGLEADS_BATCH_MUTATE"],
    ["linear", "LINEAR_DELETE_LINEAR_ISSUE"],
    ["linear", "LINEAR_RUN_QUERY_OR_MUTATION"],
    ["asana", "ASANA_DELETE_TASK"],
    ["trello", "TRELLO_UPDATE_CARDS_CLOSED_BY_ID_CARD"],
    ["notion", "NOTION_ARCHIVE_NOTION_PAGE"],
    ["googledrive", "GOOGLEDRIVE_CREATE_PERMISSION"],
    ["googlesheets", "GOOGLESHEETS_CLEAR_VALUES"],
  ];
  blocked.forEach(([toolkit, slug]) => assert.equal(kindOf(toolkit, { slug, name: slug, description: "", tags: [] }).kind, "blocked", slug));
});

test("more apps: in their own groups on the Apps page; Telos uses them when connected and never nags to connect them", () => {
  assert.deepEqual(
    GROUPS.map((g) => g.id),
    ["mail", "calendar", "meetings", "crm", "chat", "support", "files", "projects", "books", "sell", "marketing", "ads", "data", "code", "design", "forms", "people", "ai", "other"],
  );
  assert.deepEqual(GROUPS.filter((g) => g.extra).map((g) => g.label), ["Meeting notes", "Notes and files", "Projects and tasks", "Bookkeeping", "Payments and stores", "Marketing", "Ads and Facebook", "Reports and data", "Engineering", "Design and content", "Forms and booking", "Hiring and time", "AI tools", "More apps"]);
  assert.deepEqual(MORE_APPS.map((t) => groupOf(t)), ["files", "files", "files", "projects", "projects", "projects", "books", "ads", "ads", "ads"]);
  MORE_APPS.forEach((t) => assert.equal(isExtra(t), true, t));
  ["gmail", "hubspot", "zendesk"].forEach((t) => assert.equal(isExtra(t), false, t));
  // With nothing connected, the prompt asks for email, calendar and CRM, not Sheets or QuickBooks.
  assert.deepEqual(notConnected(["gmail", "outlook", "googlecalendar", "calendly", "hubspot", "pipedrive", "salesforce", "googlesheets", "quickbooks"], [], true), [
    "Email (connect Gmail or Outlook in Settings, Apps)",
    "Calendar and booking (connect Google Calendar or Calendly in Settings, Apps)",
    "CRM (connect HubSpot, Pipedrive or Salesforce in Settings, Apps)",
  ]);
  assert.deepEqual(notConnected([...MORE_APPS], [], true), [], "posting needs no ad app");
  assert.deepEqual(notConnected([...MORE_APPS], [], false), []);
  assert.deepEqual(notConnected(["gmail", "notion"], [], false), ["Gmail (connecting apps isn't ready yet, so do the work here in chat)"]);
});

// ─────────────── the one-click apps of more.ts ───────────────

test("one-click apps: over a hundred, each once, with its own words, and connected like Gmail is", () => {
  assert.ok(ONE_CLICK.length > 95, String(ONE_CLICK.length));
  assert.equal(new Set(ALL_APPS.map((a) => a.toolkit)).size, ALL_APPS.length);
  assert.equal(new Set(ALL_APPS.map((a) => a.name)).size, ALL_APPS.length);
  for (const a of ONE_CLICK) {
    assert.ok(a.name && a.blurb.endsWith("."), a.toolkit);
    assert.doesNotMatch(a.blurb, /[–—]/, a.toolkit);
    assert.ok(GROUPS.some((g) => g.id === a.group), a.toolkit);
    assert.equal(connectable(TOOLKITS[a.toolkit], ENV), true, a.toolkit);
    assert.equal(toolkitOf(a.name), a.toolkit);
  }
  // Social accounts posts to these, so they aren't offered twice.
  for (const t of ["linkedin", "instagram", "tiktok"]) assert.equal(TOOLKITS[t], undefined, t);
});

test("one-click apps: a read is one Composio marks read-only; a change waits; money, sharing and access are blocked", () => {
  const kind = (toolkit: string, slug: string, tags: string[] = []) => kindOf(toolkit, { slug, name: slug, description: "", tags }).kind;
  const read = ["readOnlyHint"];
  assert.equal(kind("attio", "ATTIO_LIST_RECORDS", read), "read");
  assert.equal(kind("attio", "ATTIO_LIST_RECORDS"), "write", "unmarked, so it waits for the owner");
  assert.equal(kind("googlebigquery", "GOOGLEBIGQUERY_QUERY"), "write", "a query can change data");
  assert.equal(kind("jira", "JIRA_CREATE_ISSUE"), "write");
  assert.equal(kind("mailchimp", "MAILCHIMP_ADD_MEMBER_TO_LIST"), "write", "a mailing list's members are fine");
  assert.equal(kind("stripe", "STRIPE_CREATE_INVOICE"), "write");
  assert.equal(kind("stripe", "STRIPE_CREATE_PAYMENT_LINK"), "write");
  assert.equal(kind("share_point", "SHARE_POINT_CREATE_LIST_ITEM"), "write", "the app's own name doesn't count");
  const blocked: [string, string][] = [
    ["stripe", "STRIPE_CREATE_REFUND"],
    ["stripe", "STRIPE_CREATE_PAYMENT_INTENT"],
    ["square", "SQUARE_CREATE_PAYMENT"],
    ["one_drive", "ONE_DRIVE_CREATE_ITEM_PERMISSION"],
    ["dropbox", "DROPBOX_SHARE_FOLDER"],
    ["github", "GITHUB_ADD_A_REPOSITORY_COLLABORATOR"],
    ["github", "GITHUB_MERGE_A_PULL_REQUEST"],
    ["github", "GITHUB_CREATE_A_DEPLOY_KEY"],
    ["github", "GITHUB_TRANSFER_A_REPOSITORY"],
    ["gitlab", "GITLAB_ADD_GROUP_MEMBER"],
    ["microsoft_teams", "MICROSOFT_TEAMS_ADD_TEAM_MEMBER"],
    ["jira", "JIRA_DELETE_ISSUE"],
  ];
  blocked.forEach(([toolkit, slug]) => assert.equal(kind(toolkit, slug), "blocked", slug));
  // The apps in catalog.ts keep their own rules.
  assert.equal(kind("hubspot", "HUBSPOT_LIST_CONTACTS"), "read");
});

test("one-click apps: one connected covers its kind, and none is ever asked for", () => {
  const all = access().toolkits;
  assert.ok(notConnected(all, [], true).every((l) => ONE_CLICK.every((a) => !l.includes(a.name))));
  assert.ok(notConnected(all, [], true).some((l) => l.startsWith("Team chat (connect Slack ")));
  assert.ok(!notConnected(all, ["microsoft_teams"], true).some((l) => l.startsWith("Team chat")));
});

// ─────────────── the rest of Composio, in beta (beta.ts) ───────────────

/** Beta apps of each way to sign in. */
const BETA_KEY = "agile_crm";
const betaKind = (toolkit: string, action: string, tags: string[] = []) => kindOf(toolkit, { slug: `${toolkit.toUpperCase()}_${action}`, name: action, description: "", tags }).kind;

test("beta apps: over two thousand, each once and whole, marked beta; the ones that need an app of ours can't be connected yet", () => {
  assert.ok(BETA.length > 2000, String(BETA.length));
  for (const a of BETA) {
    const t = TOOLKITS[a.toolkit];
    assert.ok(t.beta && t.more && t.name && t.blurb && t.scheme, a.toolkit);
    assert.ok(GROUPS.some((g) => g.id === a.group), a.toolkit);
    assert.equal(connectable(t, ENV), a.managed || a.scheme !== "OAUTH2", a.toolkit);
    assert.equal(connectable(t, { ...ENV, [`COMPOSIO_AUTH_CONFIG_${a.toolkit.toUpperCase()}`]: "ac_1" }), true, a.toolkit);
  }
  for (const a of [...APPS, ...ONE_CLICK]) assert.equal(TOOLKITS[a.toolkit].beta, undefined, a.toolkit);
});

test("beta apps: money, raw queries and code are blocked on top of the one-click rules", () => {
  assert.equal(betaKind(BETA_KEY, "LIST_DEALS", ["readOnlyHint"]), "read");
  assert.equal(betaKind(BETA_KEY, "LIST_DEALS"), "write", "unmarked, so it waits for the owner");
  assert.equal(betaKind(BETA_KEY, "CREATE_DEAL"), "write");
  const blocked = ["DELETE_DEAL", "BUY_STOCK", "PLACE_ORDER", "WITHDRAW_FUNDS", "SEND_TRANSACTION", "EXECUTE_SQL", "RUN_SQL_QUERY", "RUN_CODE", "EXECUTE_A_QUERY", "GET_API_KEY", "ADD_TEAM_MEMBER"];
  blocked.forEach((a) => assert.equal(betaKind(BETA_KEY, a), "blocked", a));
});

test("beta apps: a change waits for the owner even on autopilot; a tried app's change runs", async () => {
  const t = (slug: string) => ({ slug, name: "Create deal", description: "", input_parameters: { type: "object", properties: {} }, tags: [] });
  const s = appSetup({ rows: [BETA_KEY, "attio"], tools: { [BETA_KEY]: [t("AGILE_CRM_CREATE_DEAL")], attio: [t("ATTIO_CREATE_DEAL")] } });
  const c = { ...ctx(), trust: 2 as Trust };
  const { tools } = await s.source(c);
  const run = (app: string, action: string) => tool(tools, ACTION_TOOL).run({ app, action, arguments: {} }, c);
  assert.ok((await run(BETA_KEY, "AGILE_CRM_CREATE_DEAL")).approval);
  assert.equal(s.approvals.length, 1);
  assert.equal((await run("attio", "ATTIO_CREATE_DEAL")).approval, undefined);
  assert.equal(s.approvals.length, 1);
});

test("beta apps: each way to sign in makes the right auth config on Composio", async () => {
  const made: Record<string, unknown>[] = [];
  const fetcher = (async (_url: string, init: RequestInit) => {
    if (init.method !== "POST") return Response.json({ items: [] });
    made.push((JSON.parse(String(init.body)) as { auth_config: Record<string, unknown> }).auth_config);
    return Response.json({ auth_config: { id: `ac_${made.length}` } });
  }) as typeof fetch;
  const first = (scheme: string) => TOOLKITS[BETA.find((a) => a.scheme === scheme)!.toolkit];
  forgetConfigs();
  for (const s of ["DCR_OAUTH", "API_KEY", "BASIC", "BEARER_TOKEN"]) await authConfigFor(first(s), { fetcher, env: ENV });
  assert.deepEqual(made, [{ type: "use_composio_managed_auth" }, ...["API_KEY", "BASIC", "BEARER_TOKEN"].map((authScheme) => ({ type: "use_custom_auth", authScheme, credentials: {} }))]);
  await assert.rejects(authConfigFor(TOOLKITS[BETA.find((a) => a.scheme === "OAUTH2" && !a.managed)!.toolkit], { fetcher, env: ENV }), /COMPOSIO_AUTH_CONFIG_/);
  forgetConfigs();
});

test("appArgs: a Meta change can only pause or restart, a Google Ads batch can only update, a Facebook post never goes live at once", () => {
  assert.deepEqual(appArgs("metaads", "METAADS_SET_AD_OBJECT_STATUS", { object_id: "1", status: "PAUSED" }), { object_id: "1", status: "PAUSED" });
  assert.deepEqual(appArgs("metaads", "METAADS_SET_AD_OBJECT_STATUS", { object_id: "1", status: "DELETED" }), { object_id: "1" });
  const budget = { campaign_id: "1", daily_budget: "40" };
  assert.deepEqual(appArgs("metaads", "METAADS_UPDATE_CAMPAIGN", { ...budget, status: "ARCHIVED" }), budget);
  const ops = [
    { operation_type: "update", update: { resource_name: "customers/1/campaigns/2", status: "paused" }, update_mask: "status" },
    { operation_type: "remove", remove: "customers/1/campaigns/3" },
    { operation_type: "create", create: { name: "New" } },
    { operation_type: "update", update: { resource_name: "customers/1/campaigns/4" }, remove: "customers/1/campaigns/4" },
    "junk",
  ];
  assert.deepEqual(appArgs("googleads", "GOOGLEADS_MUTATE_CAMPAIGNS", { customer_id: "1", operations: ops }), {
    customer_id: "1",
    operations: [
      { operation_type: "update", update: { resource_name: "customers/1/campaigns/2", status: "paused" }, update_mask: "status" },
      { operation_type: "update", update: { resource_name: "customers/1/campaigns/4" } },
    ],
  });
  assert.deepEqual(appArgs("googleads", "GOOGLEADS_MUTATE_CAMPAIGN_BUDGETS", { operations: "x" }), { operations: [] });
  // A Facebook post is a draft, or scheduled for the time the owner approved.
  assert.deepEqual(appArgs("facebook", "FACEBOOK_CREATE_POST", { page_id: "1", message: "Hi", published: true }), { page_id: "1", message: "Hi", published: false });
  const later = { page_id: "1", message: "Hi", scheduled_publish_time: Date.parse("2027-01-04T09:00:00Z") / MS_PER_SECOND };
  assert.deepEqual(appArgs("facebook", "FACEBOOK_CREATE_POST", later), { ...later, published: false });
  // Reads and other changes keep their inputs.
  const q = { query: "SELECT campaign.name FROM campaign" };
  assert.equal(appArgs("googleads", "GOOGLEADS_SEARCH_GAQL", q), q);
  const task = { data: { name: "Call Bob" } };
  assert.equal(appArgs("asana", "ASANA_CREATE_A_TASK", task), task);
});

test("more apps: an ad change and an invoice wait for the owner and run as checked", async () => {
  const s = appSetup({ rows: [...MORE_APPS], tools: { ...MORE, gmail: [] } });
  const telos = await s.source(ctx());
  const enumOf = (tools: ToolDef[]) => (tool(tools, ACTION_TOOL).definition.input_schema as { properties: { app: { enum: string[] } } }).properties.app.enum;
  assert.deepEqual(enumOf(telos.tools), [...MORE_APPS]);
  const listed = JSON.parse((await run(telos.tools, SEARCH_TOOL, { app: "Meta Ads" }, ctx())).content);
  assert.deepEqual(listed.actions.map((a: { action: string }) => a.action).sort(), Object.keys(METAADS_ACTIONS).sort());
  // A read runs at once.
  assert.equal((await run(telos.tools, ACTION_TOOL, { app: "metaads", action: "METAADS_GET_INSIGHTS", arguments: { object_id: "act_1" } }, ctx())).isError, undefined);
  assert.deepEqual(s.c.ran.map((x) => x.slug), ["METAADS_GET_INSIGHTS"]);
  // Asked to delete a campaign: the status is dropped from the change saved for approval, so nothing is deleted.
  const del = await run(telos.tools, ACTION_TOOL, { app: "metaads", action: "METAADS_SET_AD_OBJECT_STATUS", arguments: { object_id: "9", status: "DELETED" } }, ctx());
  assert.ok(del.approval);
  assert.deepEqual([s.approvals[0].title, s.approvals[0].input], ["Pause or restart a Meta ad or campaign", { object_id: "9" }]);
  // An approval edited to delete still can't.
  assert.equal((await runApproval({ workspace_id: WS_ID, agent: "social", product: "metaads", tool: "METAADS_SET_AD_OBJECT_STATUS", input: { object_id: "9", status: "DELETED" } }, s.deps)).ok, true);
  assert.deepEqual(s.c.ran.at(-1)!.args, { object_id: "9" });
  // An invoice: it waits, under a plain title.
  const inv = await run(telos.tools, ACTION_TOOL, { app: "quickbooks", action: "QUICKBOOKS_CREATE_INVOICE", arguments: { customer_id: "5", lines: [{ amount: "120.00" }] } }, ctx());
  assert.ok(inv.approval);
  assert.equal(s.approvals.at(-1)!.title, "Make an invoice in QuickBooks");
  assert.equal(inv.cards, undefined, "no words for its lines: no preview card");
  // A quote with its lines shows as a quote preview tied to its approval.
  const quote = await run(telos.tools, ACTION_TOOL, { app: "quickbooks", action: "QUICKBOOKS_CREATE_ESTIMATE", arguments: { customer_id: "5", lines: [{ Amount: 900, Description: "New roof", DetailType: "SalesItemLineDetail", SalesItemLineDetail: { Qty: 1, UnitPrice: 900 } }] } }, ctx());
  const qc = quote.cards?.[0];
  assert.equal(qc?.kind, "quote_preview");
  if (qc?.kind === "quote_preview") assert.deepEqual([qc.approval_id, qc.customer, qc.total], [quote.approval!.id, "Your customer", 900]);
  assert.match(quote.content, /quote preview is on screen/);
  // A report reads at once.
  assert.equal((await run(telos.tools, ACTION_TOOL, { app: "quickbooks", action: "QUICKBOOKS_GET_PROFIT_AND_LOSS_REPORT", arguments: {} }, ctx())).isError, undefined);
});

test("one-click apps: running a Google Analytics report is a read; a run that isn't marked read-only waits for approval", () => {
  const run = (toolkit: string, slug: string, tags: string[]) => kindOf(toolkit, { slug, name: slug, description: "", tags }).kind;
  assert.equal(run("google_analytics", "GOOGLE_ANALYTICS_RUN_REPORT", ["readOnlyHint"]), "read");
  assert.equal(run("google_analytics", "GOOGLE_ANALYTICS_BATCH_RUN_REPORTS", ["readOnlyHint"]), "read");
  assert.equal(run("google_analytics", "GOOGLE_ANALYTICS_RUN_REPORT", []), "write");
  assert.equal(run("google_analytics", "GOOGLE_ANALYTICS_CREATE_REPORT_TASK", ["createHint"]), "write");
});
