// The Automations tab's routes (POST /api/automations and GET /api/automations/oauth) with a fake database and a fake
// Activepieces behind globalThis.fetch. Any other address fails the test, so nothing reaches a real server.
// Run with: node --conditions=react-server --test tests/server/*.test.ts (part of npm test).

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { register } from "node:module";
import { beforeEach, test } from "node:test";
import { fakeDb } from "./fakeDb.ts";
import { auth } from "./stubs/serverAuth.ts";

register("./tsResolve.mjs", import.meta.url);

const AP_HOST = "ap.test";
const KEY_BYTES = 32;
const ID_DIGITS = 10;
const HTTP_OK = 200;
const HTTP_EMPTY = 204;
const HTTP_REDIRECT = 302;
const HTTP_BAD = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_MISSING = 404;
const HTTP_CONFLICT = 409;
const HTTP_OFF = 503;
const HTTP = { ok: HTTP_OK, empty: HTTP_EMPTY, redirect: HTTP_REDIRECT, bad: HTTP_BAD, unauthorized: HTTP_UNAUTHORIZED, forbidden: HTTP_FORBIDDEN, missing: HTTP_MISSING, conflict: HTTP_CONFLICT, off: HTTP_OFF } as const;

// Fake settings, only for this test process.
process.env.ACTIVEPIECES_URL = `http://${AP_HOST}`;
process.env.ACTIVEPIECES_ADMIN_EMAIL = "admin@automations.internal";
process.env.ACTIVEPIECES_ADMIN_PASSWORD = "admin-password-long";
process.env.ACTIVEPIECES_OAUTH_APPS = "";
process.env.SEALING_KEYS = `t1:${randomBytes(KEY_BYTES).toString("base64")}`;
process.env.SEALING_KEY_CURRENT = "";
delete process.env.APP_URL;

const route = await import("../../src/app/api/automations/route.ts");
const oauth = await import("../../src/app/api/automations/oauth/route.ts");
const { CONNECT_MESSAGES } = await import("../../src/lib/automations/connect.ts");
const { AUTOMATION_MESSAGES } = await import("../../src/lib/automations/tenant.ts");

const WS = "11111111-2222-4333-8444-555555555555";
const OTHER = "11111111-2222-4333-8444-666666666666";

type User = { id: string; email: string; password: string; projectId: string };
type Flow = { id: string; projectId: string; status: string; name: string; steps?: string[] };
const ap = { users: [] as User[], tokens: new Map<string, User>(), flows: new Map<string, Flow>(), connections: [] as Record<string, unknown>[], calls: [] as string[], runs: new Map<string, Record<string, unknown>>(), bodies: [] as Record<string, unknown>[], failAt: "" };
let n = 0;
const newId = (p: string) => `${p}${String(++n).padStart(ID_DIGITS, "0")}`;
const OPENAI = { name: "@activepieces/piece-openai", displayName: "OpenAI", version: "0.1.0", auth: { type: "SECRET_TEXT", displayName: "API key", required: true }, triggers: {}, actions: {} };
const flowJson = (f: Flow) => ({ id: f.id, projectId: f.projectId, status: f.status, publishedVersionId: "ver0000000001", version: { id: `ver-${f.id}`, displayName: f.name, state: "LOCKED", trigger: { name: "trigger", settings: {}, nextAction: chain(f.steps ?? []) } } });
/** The steps the way Activepieces nests them, one inside the other. */
const chain = (steps: string[]): object | undefined => (steps.length ? { name: steps[0], displayName: steps[0], type: "PIECE", settings: { pieceName: "@activepieces/piece-notes", actionName: "add_note" }, nextAction: chain(steps.slice(1)) } : undefined);

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (url.hostname !== AP_HOST) throw new Error(`test tried to reach ${url.hostname}`);
  const method = init?.method ?? "GET";
  const path = url.pathname.slice("/api".length);
  ap.calls.push(`${method} ${path}`);
  const json = init?.body ? JSON.parse(String(init.body)) : {};
  const j = (status: number, body: unknown) => new Response(body === null ? null : JSON.stringify(body), { status });
  const signedIn = (u: User) => {
    const token = newId("tok");
    ap.tokens.set(token, u);
    return { id: u.id, projectId: u.projectId, platformRole: ap.users[0] === u ? "ADMIN" : "MEMBER", token };
  };
  if (path === "/v1/authentication/sign-up") {
    if (ap.users.some((u) => u.email === json.email)) return j(HTTP.conflict, { code: "EXISTING_USER" });
    const u = { id: newId("usr"), email: json.email, password: json.password, projectId: newId("prj") };
    ap.users.push(u);
    return j(HTTP.ok, signedIn(u));
  }
  if (path === "/v1/authentication/sign-in") {
    const u = ap.users.find((x) => x.email === json.email && x.password === json.password);
    return u ? j(HTTP.ok, signedIn(u)) : j(HTTP.unauthorized, { code: "INVALID_CREDENTIALS" });
  }
  if (path === `/v1/pieces/${OPENAI.name}`) return j(HTTP.ok, OPENAI);
  if (path.startsWith("/v1/pieces/")) return j(HTTP.missing, { code: "ENTITY_NOT_FOUND" });
  const me = ap.tokens.get(new Headers(init?.headers).get("authorization")?.slice("Bearer ".length) ?? "");
  if (!me) return j(HTTP.unauthorized, { code: "UNAUTHORIZED" });
  const deny = () => j(HTTP.forbidden, { code: "AUTHORIZATION", params: { message: "No role found for the user" } });
  if (path === "/v1/app-connections" && method === "POST") {
    if (json.projectId !== me.projectId) return deny();
    const c = { ...json, id: newId("con"), status: "ACTIVE" };
    ap.connections.push(c);
    return j(HTTP.ok, c);
  }
  if (path === "/v1/app-connections") return j(HTTP.ok, { data: ap.connections.filter((c) => c.projectId === me.projectId) });
  if (path === "/v1/flows") return url.searchParams.get("projectId") === me.projectId ? j(HTTP.ok, { data: [...ap.flows.values()].filter((f) => f.projectId === me.projectId).map(flowJson) }) : deny();
  if (path === "/v1/flow-runs") return j(HTTP.ok, { data: [...ap.runs.values()].filter((r) => r.projectId === me.projectId && r.flowId === (url.searchParams.get("flowId") ?? r.flowId)) });
  if (path === "/v1/sample-data/test-step") {
    if (json.projectId !== me.projectId) return deny();
    const failed = json.stepName === ap.failAt;
    const run = { id: newId("run"), projectId: me.projectId, flowId: String(json.flowVersionId).slice("ver-".length), status: failed ? "FAILED" : "SUCCEEDED", environment: "TESTING", steps: { [json.stepName]: failed ? { status: "FAILED", errorMessage: "No such sheet" } : { status: "SUCCEEDED", output: { ok: true } } } };
    ap.runs.set(run.id, run);
    return j(HTTP.ok, run);
  }
  if (path.startsWith("/v1/flow-runs/")) {
    const run = ap.runs.get(path.slice("/v1/flow-runs/".length));
    return run && run.projectId === me.projectId ? j(HTTP.ok, run) : j(HTTP.missing, { code: "ENTITY_NOT_FOUND" });
  }
  const f = ap.flows.get(path.slice("/v1/flows/".length));
  if (!f) return j(HTTP.missing, { code: "ENTITY_NOT_FOUND" });
  if (f.projectId !== me.projectId) return deny();
  if (method === "DELETE") {
    ap.flows.delete(f.id);
    return j(HTTP.empty, null);
  }
  if (method === "POST") ap.bodies.push(json);
  if (method === "POST" && json.type === "CHANGE_STATUS") f.status = json.request.status;
  return j(HTTP.ok, flowJson(f));
}) as typeof fetch;

let db: ReturnType<typeof fakeDb>;
beforeEach(() => {
  db = fakeDb({});
  auth.db = db;
  auth.roles = new Map([
    [`owner1:${WS}`, "owner"],
    [`editor1:${WS}`, "editor"],
    [`viewer1:${WS}`, "viewer"],
    [`owner2:${OTHER}`, "owner"],
  ]);
  ap.calls = [];
  ap.runs = new Map();
  ap.bodies = [];
  ap.failAt = "";
});

const post = (user: string | null, body: Record<string, unknown>) =>
  route.POST(new Request("https://app.test/api/automations", { method: "POST", headers: { "Content-Type": "application/json", ...(user ? { Authorization: `Bearer ${user}` } : {}) }, body: JSON.stringify(body) }));
const signUps = () => ap.calls.filter((c) => c === "POST /v1/authentication/sign-up").length;

test("who can do what: members see the tab, owners and admins connect apps, editors switch automations on and off", async () => {
  assert.equal((await post(null, { workspaceId: WS, action: "overview" })).status, HTTP.unauthorized);
  assert.equal((await post("owner2", { workspaceId: WS, action: "overview" })).status, HTTP.forbidden, "another workspace's owner");
  for (const action of ["nope", "toString", ""]) assert.equal((await post("viewer1", { workspaceId: WS, action })).status, HTTP.missing, action);
  const viewer = await post("viewer1", { workspaceId: WS, action: "connect", app: "openai", answers: { secret_text: "sk-1" } });
  assert.equal(viewer.status, HTTP.forbidden);
  assert.deepEqual(await viewer.json(), { error: "Only owners and admins can connect apps." });
  assert.equal((await post("editor1", { workspaceId: WS, action: "form", app: "openai" })).status, HTTP.forbidden);
  assert.equal((await post("viewer1", { workspaceId: WS, action: "turn_on", flowId: "flw0000000001" })).status, HTTP.forbidden);
});

test("overview before any automation sets nothing up; connecting an app makes the workspace's own user and saves the login there", async () => {
  const empty = await post("viewer1", { workspaceId: WS, action: "overview" });
  assert.deepEqual(await empty.json(), { on: true, flows: [], logins: [] });
  assert.equal(signUps(), 0, "looking never makes a user");
  assert.equal((db.tables.automation_accounts ?? []).length, 0);
  const form = await (await post("owner1", { workspaceId: WS, action: "form", app: "openai" })).json();
  assert.equal(form.form.kind, "fields");
  assert.deepEqual(await (await post("owner1", { workspaceId: WS, action: "connect", app: "openai", answers: {} })).json(), { error: "Fill in API key." });
  const res = await post("owner1", { workspaceId: WS, action: "connect", app: "openai", answers: { secret_text: "sk-1" } });
  assert.equal(res.status, HTTP.ok);
  const row = db.tables.automation_accounts[0] as { workspace_id: string; sealed_login: string; ap_project_id: string };
  assert.equal(row.workspace_id, WS);
  assert.ok(row.sealed_login.startsWith("v2.t1."), "the login is sealed");
  assert.ok(!row.sealed_login.includes("automations.internal"));
  assert.equal(ap.connections.length, 1);
  assert.equal(ap.connections[0].projectId, row.ap_project_id, "saved in the workspace's own project");
  const logins = (await (await post("viewer1", { workspaceId: WS, action: "overview" })).json()).logins;
  assert.deepEqual(logins.map((l: { app: string }) => l.app), ["openai"]);
  // The other workspace sees none of it.
  auth.roles.set(`owner2:${OTHER}`, "owner");
  assert.deepEqual(await (await post("owner2", { workspaceId: OTHER, action: "overview" })).json(), { on: true, flows: [], logins: [] });
  // Blocked apps and unknown apps can't be connected.
  assert.equal((await post("owner1", { workspaceId: WS, action: "form", app: "http" })).status, HTTP.missing);
  assert.equal((await post("owner1", { workspaceId: WS, action: "oauth", app: "openai" })).status, HTTP.bad, "no client id for it");
});

test("switching an automation on or off works only on the workspace's own; another workspace's flow id is refused", async () => {
  await post("owner1", { workspaceId: WS, action: "connect", app: "openai", answers: { secret_text: "sk-1" } });
  auth.roles.set(`owner2:${OTHER}`, "owner");
  await post("owner2", { workspaceId: OTHER, action: "connect", app: "openai", answers: { secret_text: "sk-2" } });
  const rows = db.tables.automation_accounts as { workspace_id: string; ap_project_id: string }[];
  const project = (ws: string) => rows.find((r) => r.workspace_id === ws)!.ap_project_id;
  const mine: Flow = { id: newId("flw"), projectId: project(WS), status: "DISABLED", name: "Mine" };
  const theirs: Flow = { id: newId("flw"), projectId: project(OTHER), status: "ENABLED", name: "Theirs" };
  [mine, theirs].forEach((f) => ap.flows.set(f.id, f));
  const on = await post("editor1", { workspaceId: WS, action: "turn_on", flowId: mine.id });
  assert.deepEqual(await on.json(), { flow: { id: mine.id, on: true } });
  const off = await post("editor1", { workspaceId: WS, action: "turn_off", flowId: theirs.id });
  assert.equal(off.status, HTTP.bad);
  assert.equal(theirs.status, "ENABLED", "the other workspace's automation didn't change");
  const flows = (await (await post("viewer1", { workspaceId: WS, action: "overview" })).json()).flows;
  assert.deepEqual(flows.map((f: { name: string }) => f.name), ["Mine"]);
});

/** One automation in each workspace, each with two steps. */
async function twoFlows() {
  await post("owner1", { workspaceId: WS, action: "connect", app: "openai", answers: { secret_text: "sk-1" } });
  await post("owner2", { workspaceId: OTHER, action: "connect", app: "openai", answers: { secret_text: "sk-2" } });
  const rows = db.tables.automation_accounts as { workspace_id: string; ap_project_id: string }[];
  const add = (ws: string, name: string): Flow => {
    const f = { id: newId("flw"), projectId: rows.find((r) => r.workspace_id === ws)!.ap_project_id, status: "DISABLED", name, steps: ["step_1", "step_2"] };
    ap.flows.set(f.id, f);
    return f;
  };
  const flows = { mine: add(WS, "Mine"), theirs: add(OTHER, "Theirs") };
  ap.calls = [];
  return flows;
}
const tested = () => ap.calls.filter((c) => c === "POST /v1/sample-data/test-step").length;

test("flow: any member reads one automation with its steps and its runs; strangers don't", async () => {
  const { mine } = await twoFlows();
  await post("editor1", { workspaceId: WS, action: "test", flowId: mine.id });
  const res = await post("viewer1", { workspaceId: WS, action: "flow", flowId: mine.id });
  assert.equal(res.status, HTTP.ok);
  const body = await res.json();
  assert.deepEqual([body.flow.id, body.flow.name, body.flow.on, body.flow.steps.map((s: { name: string }) => s.name)], [mine.id, "Mine", false, ["step_1", "step_2"]]);
  assert.deepEqual(body.runs.map((r: { flowId: string; test: boolean }) => [r.flowId, r.test]), [[mine.id, true], [mine.id, true]]);
  assert.equal((await post("owner2", { workspaceId: WS, action: "flow", flowId: mine.id })).status, HTTP.forbidden);
  assert.equal((await post(null, { workspaceId: WS, action: "flow", flowId: mine.id })).status, HTTP.unauthorized);
});

test("test: an editor's own click runs each step once, with the sample, and saves no approval", async () => {
  const { mine } = await twoFlows();
  const res = await post("editor1", { workspaceId: WS, action: "test", flowId: mine.id, sample: { body: { email: "ana@example.com" } } });
  assert.equal(res.status, HTTP.ok);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.deepEqual(body.steps.map((s: { step: string; status: string }) => [s.step, s.status]), [["step_1", "SUCCEEDED"], ["step_2", "SUCCEEDED"]]);
  assert.equal(tested(), 2);
  assert.deepEqual(ap.bodies, [{ type: "SAVE_SAMPLE_DATA", request: { stepName: "trigger", payload: { body: { email: "ana@example.com" } }, type: "OUTPUT" } }]);
  assert.equal((db.tables.approvals ?? []).length, 0);
  assert.equal(mine.status, "DISABLED", "testing never turns it on");
});

test("test: stops at the first step that fails, with its reason", async () => {
  const { mine } = await twoFlows();
  ap.failAt = "step_1";
  const body = await (await post("editor1", { workspaceId: WS, action: "test", flowId: mine.id })).json();
  assert.deepEqual(body, { ok: false, steps: [{ step: "step_1", status: "FAILED", output: "No such sheet" }] });
  assert.equal(tested(), 1);
  // An automation with no steps tested nothing, so it didn't pass.
  mine.steps = [];
  assert.deepEqual(await (await post("editor1", { workspaceId: WS, action: "test", flowId: mine.id })).json(), { ok: false, steps: [] });
});

test("delete: an editor's own click removes the automation", async () => {
  const { mine, theirs } = await twoFlows();
  const res = await post("editor1", { workspaceId: WS, action: "delete", flowId: mine.id });
  assert.deepEqual([res.status, await res.json()], [HTTP.ok, { ok: true }]);
  assert.ok(!ap.flows.has(mine.id));
  assert.ok(ap.flows.has(theirs.id));
});

test("test and delete: viewers, strangers and signed-out people are refused before anything is called", async () => {
  const { mine } = await twoFlows();
  for (const action of ["test", "delete"]) {
    assert.equal((await post("viewer1", { workspaceId: WS, action, flowId: mine.id })).status, HTTP.forbidden, action);
    assert.equal((await post("owner2", { workspaceId: WS, action, flowId: mine.id })).status, HTTP.forbidden, action);
    assert.equal((await post(null, { workspaceId: WS, action, flowId: mine.id })).status, HTTP.unauthorized, action);
  }
  assert.deepEqual(ap.calls, []);
  assert.ok(ap.flows.has(mine.id));
});

test("flow, test and delete refuse another workspace's automation, and a made-up id", async () => {
  const { theirs } = await twoFlows();
  for (const action of ["flow", "test", "delete"]) {
    for (const flowId of [theirs.id, "../flows", undefined]) {
      const res = await post("owner1", { workspaceId: WS, action, flowId });
      assert.equal(res.status, HTTP.bad, `${action} ${flowId}`);
      assert.ok(!JSON.stringify(await res.json()).includes("Theirs"), action);
    }
  }
  assert.equal(tested(), 0);
  assert.ok(ap.flows.has(theirs.id));
});

test("off: the tab says so and nothing is called", async () => {
  const url = process.env.ACTIVEPIECES_URL;
  delete process.env.ACTIVEPIECES_URL;
  try {
    assert.deepEqual(await (await post("viewer1", { workspaceId: WS, action: "overview" })).json(), { on: false, flows: [], logins: [] });
    const res = await post("owner1", { workspaceId: WS, action: "form", app: "openai" });
    assert.equal(res.status, HTTP.off);
    assert.deepEqual(await res.json(), { error: AUTOMATION_MESSAGES.off });
    assert.deepEqual(ap.calls, []);
  } finally {
    process.env.ACTIVEPIECES_URL = url;
  }
});

test("oauth return: a missing or changed note goes back to the tab with one plain line, and nothing is saved", async () => {
  const before = ap.connections.length;
  const back = async (q: string) => {
    const res = await oauth.GET(new Request(`https://app.test/api/automations/oauth?${q}`));
    assert.equal(res.status, HTTP.redirect);
    return new URL(res.headers.get("location")!);
  };
  const a = await back("code=abc");
  assert.equal(a.pathname, "/automations");
  assert.equal(a.searchParams.get("connect"), "error");
  assert.equal(a.searchParams.get("reason"), CONNECT_MESSAGES.expired);
  assert.equal((await back("code=abc&state=bm90LWEtbm90ZQ")).searchParams.get("reason"), CONNECT_MESSAGES.expired);
  assert.equal(ap.connections.length, before);
});
