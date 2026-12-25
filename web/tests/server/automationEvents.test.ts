// POST /api/automations/step and /api/automations/event with a fake database, a fake Activepieces and a fake Composio
// behind globalThis.fetch. Any other address fails the test, so nothing reaches a real server.
// Run with: node --conditions=react-server --test tests/server/*.test.ts (part of npm test).

import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { register } from "node:module";
import { test } from "node:test";
import { fakeDb } from "./fakeDb.ts";
import { auth } from "./stubs/serverAuth.ts";

register("./tsResolve.mjs", import.meta.url);

const KEY_BYTES = 32;
const HTTP_OK = 200;
const HTTP_BAD = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_OFF = 503;
const A_SECOND = 1000;
const A_DAY = 86_400_000;
const WS = "11111111-2222-4333-8444-555555555555";
const FLOW = "flw0000000001";
const SECRET = "whsec_test";

// Fake settings, only for this test process.
Object.assign(process.env, {
  ACTIVEPIECES_URL: "http://ap.test",
  ACTIVEPIECES_ADMIN_EMAIL: "admin@automations.internal",
  ACTIVEPIECES_ADMIN_PASSWORD: "admin-password-long",
  SEALING_KEYS: `t1:${randomBytes(KEY_BYTES).toString("base64")}`,
  SEALING_KEY_CURRENT: "",
  COMPOSIO_API_KEY: "test_key",
  COMPOSIO_BASE_URL: "https://composio.test",
  APP_URL: "https://app.test/",
  AUTOMATIONS_STEP_URL: "http://web-new:3000",
});

const step = await import("../../src/app/api/automations/step/route.ts");
const event = await import("../../src/app/api/automations/event/route.ts");
const { appLink, restartAutomations } = await import("../../src/lib/automations/server.ts");
const { STEP_HEADER } = await import("../../src/lib/automations/apps.ts");
const { EVENT_HEADER, startValue } = await import("../../src/lib/automations/flows.ts");
const { loginAad } = await import("../../src/lib/automations/tenant.ts");
const { seal } = await import("../../src/lib/sealing.ts");

const headerValue = startValue("s3cret", { app: "gmail", action: "GMAIL_NEW_GMAIL_MESSAGE", config: {} });
const trigger = { name: "trigger", settings: { pieceName: "@activepieces/piece-webhook", input: { authFields: { headerName: EVENT_HEADER, headerValue } } } };
const calls: string[] = [];
const started: unknown[] = [];

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  const path = `${init?.method ?? "GET"} ${url.pathname}`;
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  const j = (v: unknown) => new Response(JSON.stringify(v), { status: HTTP_OK });
  calls.push(path);
  if (url.hostname === "ap.test") {
    if (path.includes("/authentication/")) return j({ id: "usr0000000001", projectId: "prj0000000001", platformRole: "MEMBER", token: "tok" });
    if (path.includes("/webhooks/")) started.push([new Headers(init?.headers).get(EVENT_HEADER), body]);
    return j({ id: FLOW, projectId: "prj0000000001", status: "ENABLED", publishedVersionId: "v1", version: { id: "v1", state: "LOCKED", trigger } });
  }
  if (url.hostname !== "composio.test") throw new Error(`test tried to reach ${url.hostname}`);
  if (path.includes("webhook_subscriptions")) return j({ items: [{ id: "wh", webhook_url: "https://app.test/api/automations/event", version: "V3", enabled_events: ["composio.trigger.message"], secret: SECRET }] });
  if (path.endsWith("/v3.1/tools")) return j({ items: [{ slug: "GMAIL_CREATE_EMAIL_DRAFT", name: "Draft", description: "Draft" }] });
  if (path.endsWith("/upsert")) return j({ trigger_id: "ti_2" });
  return j({ successful: true, data: { id: "draft_1" } });
}) as typeof fetch;

function world(plan: Record<string, unknown> = { plan: "trial", status: "trialing", trial_ends_at: new Date(Date.now() + A_DAY).toISOString() }) {
  calls.length = 0;
  started.length = 0;
  const db = fakeDb({ automation_events: ["flow_id", "event_id"] });
  Object.assign(db.tables, {
    workspaces: [{ id: WS, ...plan }],
    app_connections: [{ id: "c1", workspace_id: WS, toolkit: "gmail", composio_account: "ca_1", status: "active" }],
    automation_accounts: [{ workspace_id: WS, sealed_login: seal(JSON.stringify({ email: "ws@automations.internal", password: "pw" }), loginAad(WS)), ap_user_id: "usr0000000001", ap_project_id: "prj0000000001" }],
    automation_triggers: [{ flow_id: FLOW, workspace_id: WS, toolkit: "gmail", trigger_id: "ti_1" }],
    automation_events: [],
  });
  auth.db = db;
  return db;
}
const post = (body: string, headers: Record<string, string>) => new Request("https://app.test/x", { method: "POST", headers, body });
const signed = (id: string, body: string) => {
  const at = String(Math.floor(Date.now() / A_SECOND));
  return { "webhook-id": id, "webhook-timestamp": at, "webhook-signature": `v1,${createHmac("sha256", SECRET).update(`${id}.${at}.${body}`).digest("base64")}` };
};
const EVENT = JSON.stringify({ type: "composio.trigger.message", metadata: { trigger_id: "ti_1", user_id: `mt_${WS}` }, data: { sender: "maria@example.com" } });

test("appLink: steps come back on the private address, events on the public one, and nothing without APP_URL", () => {
  const link = appLink(world() as never)!;
  assert.equal(link.stepUrl, "http://web-new:3000/api/automations/step");
  assert.equal(link.eventUrl, "https://app.test/api/automations/event");
  const url = process.env.APP_URL;
  process.env.APP_URL = "";
  assert.equal(appLink(world() as never), undefined);
  process.env.APP_URL = url;
});

test("step: a sealed pass runs its action; no pass, a changed pass or an ended plan doesn't", async () => {
  const pass = appLink(world() as never)!.seal({ ws: WS, flow: FLOW, toolkit: "gmail", slug: "GMAIL_CREATE_EMAIL_DRAFT" });
  const run = (p: string, body = "{}") => step.POST(post(body, { [STEP_HEADER]: p }));
  const ok = await run(pass);
  assert.equal(ok.status, HTTP_OK);
  assert.deepEqual(await ok.json(), { id: "draft_1" });
  assert.equal((await run(`${pass.slice(0, -4)}AAAA`)).status, HTTP_UNAUTHORIZED);
  assert.equal((await run("")).status, HTTP_UNAUTHORIZED);
  assert.equal((await run(pass, "{oops")).status, HTTP_BAD);
  // Something else sealed with the same key isn't a pass.
  assert.equal((await run(seal(JSON.stringify({ ws: WS, flow: FLOW, toolkit: "gmail", slug: "X" }), "other"))).status, HTTP_UNAUTHORIZED);
  world({ plan: "trial", status: "trialing", trial_ends_at: new Date(Date.now() - A_DAY).toISOString() });
  assert.notEqual((await run(pass)).status, HTTP_OK);
  assert.ok(!calls.some((c) => c.includes("/tools/execute/")));
});

test("event: a signed event starts the automation once; an unsigned one doesn't", async () => {
  const db = world();
  assert.equal((await event.POST(post(EVENT, signed("msg_1", EVENT)))).status, HTTP_OK);
  assert.equal((await event.POST(post(EVENT, signed("msg_1", EVENT)))).status, HTTP_OK);
  assert.deepEqual(started, [[headerValue, { sender: "maria@example.com" }]]);
  assert.equal(db.tables.automation_events.length, 1);
  assert.equal((await event.POST(post(EVENT, {}))).status, HTTP_UNAUTHORIZED);
  assert.equal(started.length, 1);
});

test("event: off when this server has no Composio key", async () => {
  world();
  process.env.COMPOSIO_API_KEY = "";
  assert.equal((await event.POST(post(EVENT, signed("msg_2", EVENT)))).status, HTTP_OFF);
  process.env.COMPOSIO_API_KEY = "test_key";
});

test("connecting an app again moves its automations to the new connection, and a failure never throws", async () => {
  const db = world();
  await restartAutomations(db as never, WS, "gmail");
  assert.equal(db.tables.automation_triggers[0].trigger_id, "ti_2");
  const logs: string[] = [];
  world().tables.app_connections.length = 0;
  await restartAutomations(auth.db as never, WS, "gmail", (m) => logs.push(m));
  assert.equal(logs.length, 1);
});
