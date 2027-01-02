// Archon's automations on the apps connected on the Integrations page (src/lib/automations/apps.ts and appRuns.ts):
// writing the steps, turning them on and off, running a step, and passing on Composio's events. A small fake
// Activepieces and a fake Composio: nothing reaches a real server.
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { beforeEach, test } from "node:test";
import { passEvent, runStep, signedByComposio, type EventDeps, type StepDeps } from "../src/lib/automations/appRuns.ts";
import { forget, kitDetails, kitFor, resolveKitStep, restart, searchKits, STEP_HEADER, switchOff, switchOn, withPass, type AppLink, type Started, type StepPass } from "../src/lib/automations/apps.ts";
import { resolveSpec, stepOutcome } from "../src/lib/automations/build.ts";
import { connectedStep, EVENT_HEADER, flowInfo, resetAppCacheForTests, startValue } from "../src/lib/automations/flows.ts";
import type { Session } from "../src/lib/automations/tenant.ts";
import { forgetTools } from "../src/lib/composio/actions.ts";
import { eventsOf, forgetEvents, TRIGGER_EVENT } from "../src/lib/composio/events.ts";
import type { ConnRow } from "../src/lib/composio/store.ts";

const AP = "http://ap.test";
const COMPOSIO = "https://composio.test";
const WS = "aaaaaaaa-1111-4111-8111-111111111111";
const OTHER = "bbbbbbbb-2222-4222-8222-222222222222";
const FLOW = "flw0000000001";
const FLOW_2 = "flw0000000002";
const NEW_MAIL = "GMAIL_NEW_GMAIL_MESSAGE";
const DRAFT = "GMAIL_CREATE_EMAIL_DRAFT";
const SECRET = "whsec_test";
const NOW = 1_800_000_000_000;
const A_SECOND = 1000;
const TOO_OLD_S = 301;
const LONG = 5000;
const KEY_BYTES = 32;
const HTTP_OK = 200;
const HTTP_BAD = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_MISSING = 404;
const HTTP_CONFLICT = 409;
const HTTP_ERROR = 500;
const HTTP_APP = 502;

type J = Record<string, unknown>;
type Call = { method: string; path: string; body: J | null };
const json = (v: unknown, status = HTTP_OK) => new Response(JSON.stringify(v), { status });
const has = (text: unknown, part: string) => assert.ok(String(text).includes(part), `"${String(text)}" should include "${part}"`);

/** A small Composio: Gmail's triggers and actions, trigger instances and the project's webhook. */
function world() {
  const calls: Call[] = [];
  const s = {
    hooks: [] as { id: string; webhook_url: string; version: string; enabled_events: string[]; secret: string }[],
    /** Answers to use instead, by part of the path. */
    answer: new Map<string, () => Response>(),
    trigger: "ti_1",
  };
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== COMPOSIO) throw new Error(`test tried to reach ${url.origin}`);
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as J) : null;
    calls.push({ method, path: url.pathname, body });
    const special = [...s.answer].find(([part]) => `${method} ${url.pathname}`.includes(part));
    if (special) return special[1]();
    if (url.pathname.endsWith("/triggers_types"))
      return json({
        items: [
          { slug: NEW_MAIL, name: "New Gmail message", description: "A new message.", config: { required: ["query"], properties: { query: { type: "string" } } }, payload: { properties: { sender: { type: "string" } } } },
          { slug: "GMAIL_NEEDS_SETUP", name: "Needs setup", requires_webhook_endpoint_setup: true },
          { slug: "SLACK_NEW_MESSAGE", name: "Another app's" },
        ],
      });
    if (url.pathname.endsWith("/v3.1/tools"))
      return json({
        items: [
          { slug: DRAFT, name: "Create email draft", description: "Save a draft.", input_parameters: { required: ["body"], properties: { body: { type: "string" } } } },
          { slug: "GMAIL_FETCH_EMAILS", name: "Fetch emails", description: "Read the inbox.", tags: ["readOnlyHint"] },
          { slug: "GMAIL_DELETE_MESSAGE", name: "Delete message", description: "Delete.", tags: ["destructiveHint"] },
        ],
      });
    if (url.pathname.includes("/webhook_subscriptions")) {
      if (method === "GET") return json({ items: s.hooks });
      s.hooks = [{ id: "wh_1", secret: SECRET, ...(body as { webhook_url: string; version: string; enabled_events: string[] }) }];
      return json(s.hooks[0]);
    }
    if (url.pathname.endsWith("/upsert")) return json({ trigger_id: s.trigger });
    if (url.pathname.includes("/trigger_instances/manage/")) return json({ ok: true });
    if (url.pathname.includes("/tools/execute/")) return json({ successful: true, data: { id: "draft_1" } });
    return json({}, HTTP_MISSING);
  }) as typeof fetch;

  const conns: ConnRow[] = [{ id: "c1", workspace_id: WS, toolkit: "gmail", composio_account: "ca_ws", status: "active" } as ConnRow];
  const started = new Map<string, Started>();
  const net = { fetcher, env: { COMPOSIO_API_KEY: "k", COMPOSIO_BASE_URL: COMPOSIO }, sleep: async () => {} };
  const link: AppLink = {
    connections: async () => conns,
    connectable: (kit) => ["gmail", "googlesheets", "outlook"].includes(kit),
    stepUrl: "http://web.test/api/automations/step",
    eventUrl: "https://app.test/api/automations/event",
    seal: (pass) => JSON.stringify(pass),
    secret: () => "s3cret",
    started: {
      get: async (ws, id) => [started.get(id)].find((r) => r?.workspace_id === ws) ?? null,
      save: async (row) => void started.set(row.flow_id, row),
      remove: async (_ws, id) => void started.delete(id),
      count: async (id) => [...started.values()].filter((r) => r.trigger_id === id).length,
    },
    net,
  };
  return { calls, s, conns, started, link, net, did: (part: string) => calls.filter((c) => `${c.method} ${c.path}`.includes(part)) };
}

const mailTrigger = (secret = "s3cret") => ({
  type: "PIECE_TRIGGER",
  name: "trigger",
  displayName: "New lead email",
  settings: { pieceName: "@activepieces/piece-webhook", triggerName: "catch_webhook", input: { authType: "header", authFields: { headerName: EVENT_HEADER, headerValue: startValue(secret, { app: "gmail", action: NEW_MAIL, config: { query: "subject:quote" } }) } } },
});

/** One workspace's Activepieces session with its flows, and what was sent to it. */
function session(ws: string, flows: Record<string, J>) {
  const calls: { method: string; path: string; json?: unknown; query?: J }[] = [];
  const s: Session = {
    workspaceId: ws,
    projectId: `prj_${ws}`,
    call: async (req) => {
      calls.push(req as (typeof calls)[number]);
      const id = req.path.split("/").at(-1)!;
      const f = flows[id];
      if (!f) {
        const { ApError } = await import("../src/lib/automations/client.ts");
        throw new ApError(HTTP_MISSING, "ENTITY_NOT_FOUND", "not found");
      }
      const op = req.json as { type?: string; request?: { status?: string } } | undefined;
      if (op?.type) f.status = op.request?.status ?? f.status;
      const live = f.live as J | undefined;
      return { id, projectId: `prj_${ws}`, status: f.status, publishedVersionId: "ver_live", version: (req.query?.versionId && live) || f.version };
    },
  };
  return { s, calls, flows };
}
const flow = (trigger: J = mailTrigger(), status = "DISABLED"): J => ({ status, version: { id: "ver_live", state: "LOCKED", displayName: "Leads", trigger } });

const apNet = (seen: { path: string; headers: Headers; body: unknown }[] = [], status = HTTP_OK) => ({
  fetch: (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== AP) throw new Error(`test tried to reach ${url.origin}`);
    seen.push({ path: url.pathname, headers: new Headers(init?.headers), body: init?.body ? JSON.parse(String(init.body)) : null });
    return json(url.pathname.includes("/pieces/") ? { version: "0.1.2" } : {}, status);
  }) as typeof fetch,
});

beforeEach(() => {
  forgetTools();
  forgetEvents();
  resetAppCacheForTests();
});

// ─────────────── picking and describing an app ───────────────

test("kitFor: both spellings work; an app with its own login, one not set up here, and no Composio stay with Activepieces", () => {
  const { link } = world();
  assert.equal(kitFor("gmail", link, []), "gmail");
  assert.equal(kitFor("google-sheets", link, []), "googlesheets");
  assert.equal(kitFor("microsoft-outlook", link, []), "outlook");
  assert.equal(kitFor("hubspot", link, []), null);
  assert.equal(kitFor("nonsense", link, []), null);
  assert.equal(kitFor("gmail", undefined, []), null);
  assert.equal(kitFor("gmail", link, [{ app: "gmail" } as never]), null);
});

test("kitFor: Activepieces' name for a one-click app finds it; an app whose own login does more keeps it", () => {
  const link = { connectable: () => true } as unknown as AppLink;
  assert.equal(kitFor("microsoft-excel-365", link, []), "excel");
  assert.equal(kitFor("zoho-crm", link, []), "zoho");
  assert.equal(kitFor("clickup", link, []), "clickup");
  assert.equal(kitFor("intercom", link, []), null);
  // A beta app stays chat only.
  for (const app of ["shopify", "agile_crm"]) assert.equal(kitFor(app, link, []), null, app);
});

test("list_apps: connected apps come first, and another business's connection never counts", async () => {
  const w = world();
  w.conns.push({ ...w.conns[0], workspace_id: OTHER, toolkit: "googlesheets" });
  const got = await searchKits(WS, "", w.link, []);
  assert.deepEqual(got[0], { app: "gmail", name: "Gmail", connected: true });
  assert.equal(got.find((a) => a.app === "googlesheets")?.connected, false);
  assert.deepEqual((await searchKits(WS, "sheets", w.link, [])).map((a) => a.app), ["googlesheets"]);
});

test("one app: its triggers and actions, never a blocked action or a trigger that needs extra setup", async () => {
  const w = world();
  const got = await kitDetails(WS, "gmail", { part: "", query: "" }, w.link);
  assert.ok(got.ok);
  const names = (v: unknown) => (v as { name: string }[]).map((x) => x.name);
  assert.deepEqual(names(got.value.triggers), [NEW_MAIL]);
  assert.deepEqual(names(got.value.actions), [DRAFT, "GMAIL_FETCH_EMAILS"]);
  const one = await kitDetails(WS, "gmail", { part: DRAFT, query: "" }, w.link);
  assert.ok(one.ok && one.value.fields);
  const blocked = await kitDetails(WS, "gmail", { part: "GMAIL_DELETE_MESSAGE", query: "" }, w.link);
  assert.equal(blocked.ok, false);
});

test("Composio's triggers are kept, so listing twice asks once", async () => {
  const w = world();
  await eventsOf("gmail", w.net);
  await eventsOf("gmail", w.net);
  assert.equal(w.did("triggers_types").length, 1);
});

// ─────────────── writing the steps ───────────────

const at = (w: ReturnType<typeof world>) => ({ ws: WS, base: AP, net: apNet(), link: w.link });
const step = (name: string, input: J, app = "gmail") => ({ app, name, input, label: "A step", connection: "" });

test("an action becomes a call to our step route with the right version, and it reads back as the app's own action", async () => {
  const w = world();
  const got = await resolveKitStep(step(DRAFT, { body: "Hi {{trigger['output'].body.sender}}" }), "gmail", "action", "step_1", at(w));
  assert.ok(got.ok);
  const settings = got.value.settings as J;
  const input = settings.input as J;
  assert.equal(settings.pieceVersion, "0.1.2");
  assert.equal(input.url, `http://web.test/api/automations/step?app=gmail&action=${DRAFT}`);
  assert.deepEqual(input.body, { data: { body: "Hi {{trigger['output'].body.sender}}" } });
  assert.deepEqual(connectedStep(settings), { app: "gmail", action: DRAFT, config: {} });
});

test("a trigger becomes a webhook only we can start, and its settings come back whole", async () => {
  const w = world();
  const got = await resolveKitStep(step(NEW_MAIL, { query: "subject:\"giá\" ☕" }), "gmail", "trigger", "trigger", at(w));
  assert.ok(got.ok);
  const settings = got.value.settings as J;
  assert.equal((settings.input as J).authType, "header");
  assert.deepEqual(connectedStep(settings), { app: "gmail", action: NEW_MAIL, config: { query: "subject:\"giá\" ☕" } });
  // Headers only carry plain characters.
  const value = String(((settings.input as J).authFields as J).headerValue);
  assert.equal(new Headers({ [EVENT_HEADER]: value }).get(EVENT_HEADER), value);
});

test("a step is refused when the app isn't connected, needs reconnecting, is blocked, or misses a field", async () => {
  const w = world();
  const tryStep = async (s: ReturnType<typeof step>, kit = "gmail", kind: "trigger" | "action" = "action") => {
    const r = await resolveKitStep(s, kit, kind, "step_1", at(w));
    assert.equal(r.ok, false);
    return r.ok ? "" : r.error;
  };
  has(await tryStep(step("X", {}, "google-sheets"), "googlesheets"), "isn't connected yet");
  has(await tryStep(step("GMAIL_DELETE_MESSAGE", {})), "no action called");
  has(await tryStep(step(DRAFT, {})), "fill in body");
  has(await tryStep(step(NEW_MAIL, {}), "gmail", "trigger"), "fill in query");
  has(await tryStep(step(NEW_MAIL, { query: "x".repeat(LONG) }), "gmail", "trigger"), "too long");
  w.conns[0].status = "reconnect" as ConnRow["status"];
  has(await tryStep(step(DRAFT, { body: "Hi" })), "connected again");
});

test("Archon still can't write a plain web call himself", async () => {
  const w = world();
  const s = { app: "http", name: "send_request", input: { url: "http://web.test" }, label: "x", connection: "" };
  const got = await resolveSpec({ title: "t", trigger: { ...step(NEW_MAIL, { query: "a" }) }, steps: [s] } as never, AP, [], apNet(), { ws: WS, link: w.link });
  assert.equal(got.ok, false);
});

test("a pass names one action in one automation for one business, and only our own steps get one", async () => {
  const w = world();
  const got = await resolveKitStep(step(DRAFT, { body: "Hi" }), "gmail", "action", "step_1", at(w));
  assert.ok(got.ok);
  const headers = (((withPass(got.value, WS, FLOW, w.link).settings as J).input as J).headers ?? {}) as Record<string, string>;
  assert.deepEqual(JSON.parse(headers[STEP_HEADER]), { ws: WS, flow: FLOW, toolkit: "gmail", slug: DRAFT });
  const plain = { type: "PIECE", settings: { pieceName: "@activepieces/piece-openai", input: { prompt: "x" } } };
  assert.deepEqual(withPass(plain, WS, FLOW, w.link), plain);
});

test("run details never show a web call's headers", () => {
  const out = stepOutcome({ steps: { step_1: { status: "SUCCEEDED", output: { status: HTTP_OK, headers: { [EVENT_HEADER]: "s3cret" }, body: { ok: true } } } } }, "step_1");
  assert.ok(!JSON.stringify(out).includes("s3cret"));
  has(JSON.stringify(out), "ok");
});

// ─────────────── on and off ───────────────

test("turning on: Composio watches this business's own account and sends events to us", async () => {
  const w = world();
  const { s } = session(WS, { [FLOW]: flow() });
  await switchOn(s, FLOW, w.link);
  assert.deepEqual(w.did("/upsert")[0].body, { connected_account_id: "ca_ws", user_id: `mt_${WS}`, trigger_config: { query: "subject:quote" }, egress_url: "https://app.test/api/automations/event" });
  assert.deepEqual(w.started.get(FLOW), { flow_id: FLOW, workspace_id: WS, toolkit: "gmail", trigger_id: "ti_1" });
  assert.deepEqual(w.s.hooks[0].enabled_events, [TRIGGER_EVENT]);
});

test("turning on: when the app can't start it, the automation goes back off and the owner hears why", async () => {
  const w = world();
  w.s.answer.set("/upsert", () => json({ error: { message: "Bad query" } }, HTTP_BAD));
  const { s, flows } = session(WS, { [FLOW]: flow() });
  await assert.rejects(switchOn(s, FLOW, w.link), /Gmail/);
  assert.equal(flows[FLOW].status, "DISABLED");
  assert.equal(w.started.size, 0);
});

test("turning on: a project webhook that belongs to something else is never changed", async () => {
  const w = world();
  w.s.hooks = [{ id: "wh_x", webhook_url: "https://other.test/hook", version: "V1", enabled_events: [], secret: "x" }];
  const { s } = session(WS, { [FLOW]: flow() });
  await assert.rejects(switchOn(s, FLOW, w.link), /finish setting it up/);
  assert.equal(w.s.hooks[0].webhook_url, "https://other.test/hook");
  // One that already sends trigger events in our format is fine as it is.
  w.s.hooks = [{ id: "wh_x", webhook_url: "https://other.test/hook", version: "V3", enabled_events: [TRIGGER_EVENT], secret: "x" }];
  await switchOn(s, FLOW, w.link);
  assert.equal(w.did("POST /api/v3.1/webhook_subscriptions").length + w.did("PATCH").length, 0);
});

test("turning off or deleting: Composio stops watching, but not while another automation shares the trigger", async () => {
  const w = world();
  const { s } = session(WS, { [FLOW]: flow(), [FLOW_2]: flow() });
  await switchOn(s, FLOW, w.link);
  await switchOn(s, FLOW_2, w.link);
  await switchOff(s, FLOW, w.link);
  assert.equal(w.did("DELETE").length, 0);
  await forget(s, FLOW_2, w.link);
  assert.equal(w.did("DELETE /api/v3.1/trigger_instances/manage/ti_1").length, 1);
  assert.equal(w.started.size, 0);
});

test("connecting the app again: its automations are watched on the new account and the old trigger goes", async () => {
  const w = world();
  const { s } = session(WS, { [FLOW]: flow() });
  await switchOn(s, FLOW, w.link);
  w.conns[0].composio_account = "ca_new";
  w.s.trigger = "ti_2";
  await restart(s, [FLOW], w.link);
  assert.equal(w.did("/upsert")[1].body?.connected_account_id, "ca_new");
  assert.equal(w.started.get(FLOW)?.trigger_id, "ti_2");
  assert.equal(w.did("DELETE /api/v3.1/trigger_instances/manage/ti_1").length, 1);
});

test("an automation that doesn't start from a connected app turns on without asking Composio", async () => {
  const w = world();
  const { s } = session(WS, { [FLOW]: flow({ type: "PIECE_TRIGGER", name: "trigger", settings: { pieceName: "@activepieces/piece-schedule", triggerName: "every_day", input: {} } }) });
  await switchOn(s, FLOW, w.link);
  assert.deepEqual(w.calls, []);
  assert.equal(flowInfo(await s.call({ method: "GET", path: `/v1/flows/${FLOW}` }) as J).trigger?.app, "schedule");
});

// ─────────────── running a step ───────────────

const PASS: StepPass = { ws: WS, flow: FLOW, toolkit: "gmail", slug: DRAFT };
function stepWorld(o: Partial<StepDeps> = {}) {
  const w = world();
  const { s } = session(WS, { [FLOW]: flow() });
  const marked: string[] = [];
  const deps: StepDeps = {
    open: (x) => (x.startsWith("{") ? x : assert.fail("not ours")),
    session: async () => s,
    connections: async () => w.conns,
    ended: async () => false,
    markReconnect: async (_ws, kit) => void marked.push(kit),
    net: w.net,
    ...o,
  };
  return { w, deps, marked, run: (pass: unknown = PASS, args: unknown = { body: "Hi" }) => runStep(typeof pass === "string" ? pass : JSON.stringify(pass), args, deps) };
}

test("a step runs its one action on the business's own account and answers with what the app returned", async () => {
  const { w, run } = stepWorld();
  assert.deepEqual(await run(), { status: HTTP_OK, body: { id: "draft_1" } });
  const [ran] = w.did("/tools/execute/");
  has(ran.path, DRAFT);
  assert.deepEqual(ran.body, { connected_account_id: "ca_ws", user_id: `mt_${WS}`, arguments: { body: "Hi" } });
});

test("a step without a real pass, or from a deleted automation, never runs", async () => {
  const { w, run, deps } = stepWorld();
  assert.equal((await run("forged")).status, HTTP_UNAUTHORIZED);
  assert.equal((await runStep(null, {}, deps)).status, HTTP_UNAUTHORIZED);
  assert.equal((await run({ ...PASS, slug: "" })).status, HTTP_UNAUTHORIZED);
  assert.equal((await run({ ...PASS, flow: FLOW_2 })).status, HTTP_MISSING);
  // A pass for another business never uses this one's session.
  assert.equal((await run({ ...PASS, ws: OTHER })).status, HTTP_MISSING);
  assert.equal(w.did("/tools/execute/").length, 0);
});

test("a step stops when the plan has ended, the app is disconnected, or the action is blocked", async () => {
  assert.equal((await stepWorld({ ended: async () => true }).run()).status, HTTP_FORBIDDEN);
  assert.equal((await stepWorld({ connections: async () => [] }).run()).status, HTTP_CONFLICT);
  assert.equal((await stepWorld().run({ ...PASS, slug: "GMAIL_DELETE_MESSAGE" })).status, HTTP_FORBIDDEN);
});

test("a change is sent once, even when the app fails, so no email goes out twice", async () => {
  const { w, run } = stepWorld();
  w.s.answer.set("/tools/execute/", () => json({ error: { message: "down" } }, HTTP_ERROR));
  assert.equal((await run()).status, HTTP_APP);
  assert.equal(w.did("/tools/execute/").length, 1);
});

// ─────────────── passing on an event ───────────────

const sign = (id: string, body: string, o: { secret?: string; at?: number } = {}) => {
  const timestamp = String(Math.floor((o.at ?? NOW) / A_SECOND));
  return { id, timestamp, signature: `v1,${createHmac("sha256", o.secret ?? SECRET).update(`${id}.${timestamp}.${body}`).digest("base64")}` };
};
const eventBody = (user = `mt_${WS}`, type = TRIGGER_EVENT) => JSON.stringify({ id: "evt", type, metadata: { trigger_id: "ti_1", user_id: user }, data: { sender: "maria@example.com" } });

function eventWorld(o: Partial<EventDeps> = {}, f: J = flow(mailTrigger(), "ENABLED"), status = HTTP_OK) {
  const seen: { path: string; headers: Headers; body: unknown }[] = [];
  const claims = new Set<string>();
  const row: Started = { flow_id: FLOW, workspace_id: WS, toolkit: "gmail", trigger_id: "ti_1" };
  const deps: EventDeps = {
    secret: async () => SECRET,
    startedBy: async (id) => (id === "ti_1" ? [row] : []),
    claim: async (id, e) => !claims.has(`${id} ${e}`) && Boolean(claims.add(`${id} ${e}`)),
    unclaim: async (id, e) => void claims.delete(`${id} ${e}`),
    session: async () => session(WS, { [FLOW]: f }).s,
    ended: async () => false,
    base: AP,
    net: apNet(seen, status),
    now: () => NOW,
    ...o,
  };
  return { seen, claims, send: (id: string, body = eventBody(), h = sign(id, body)) => passEvent(h, body, deps) };
}

test("an event starts its automation once, with our secret, however often Composio sends it", async () => {
  const { seen, send } = eventWorld();
  assert.equal((await send("msg_1")).status, HTTP_OK);
  assert.equal((await send("msg_1")).status, HTTP_OK);
  assert.equal(seen.length, 1);
  has(seen[0].path, `/webhooks/${FLOW}`);
  assert.deepEqual(seen[0].body, { sender: "maria@example.com" });
  has(seen[0].headers.get(EVENT_HEADER), "s3cret.");
});

test("an event that isn't signed by Composio, or is old, or was changed, is refused", async () => {
  const { seen, send } = eventWorld();
  const body = eventBody();
  assert.equal((await send("m", body, sign("m", body, { secret: "guess" }))).status, HTTP_UNAUTHORIZED);
  assert.equal((await send("m", body, sign("m", body, { at: NOW - TOO_OLD_S * A_SECOND }))).status, HTTP_UNAUTHORIZED);
  assert.equal((await send("m", `${body} `, sign("m", body))).status, HTTP_UNAUTHORIZED);
  assert.equal(signedByComposio(sign("m", body, { secret: "" }), body, "", NOW), false);
  assert.equal(seen.length, 0);
});

test("a changed Composio secret is picked up on the next event", async () => {
  const { seen, send } = eventWorld({ secret: async (fresh) => (fresh ? SECRET : "old") });
  assert.equal((await send("m")).status, HTTP_OK);
  assert.equal(seen.length, 1);
});

test("nothing starts for another business's event, an automation that is off, an ended plan, or another kind of event", async () => {
  const quiet = async (e: ReturnType<typeof eventWorld>, body?: string) => {
    assert.equal((await e.send("m", body)).status, HTTP_OK);
    assert.equal(e.seen.length, 0);
  };
  await quiet(eventWorld(), eventBody(`mt_${OTHER}`));
  await quiet(eventWorld({}, flow(mailTrigger(), "DISABLED")));
  await quiet(eventWorld({ ended: async () => true }));
  await quiet(eventWorld(), eventBody(undefined, "composio.connected_account.expired"));
});

test("when Activepieces is down, Composio is asked to send the event again and it can still run", async () => {
  const { claims, send } = eventWorld({}, undefined, HTTP_ERROR);
  assert.equal((await send("m")).status, HTTP_ERROR);
  assert.equal(claims.size, 0);
});

test("a change that was never turned on doesn't stop the automation that is running", async () => {
  const f = flow(mailTrigger("new-draft"), "ENABLED");
  (f.version as J).id = "ver_draft";
  f.live = { id: "ver_live", state: "LOCKED", trigger: mailTrigger("live-one") };
  const { seen, send } = eventWorld({}, f);
  await send(randomBytes(KEY_BYTES).toString("hex"));
  has(seen[0].headers.get(EVENT_HEADER), "live-one.");
});
