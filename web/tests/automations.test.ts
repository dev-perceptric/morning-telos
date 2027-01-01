// Telos's automations (src/lib/automations): one Activepieces user per workspace, the tools, the
// approvals and the login screen. A fake Activepieces stands in for the real one: it keeps users, projects and flows,
// and refuses a user's call to another user's project the way Activepieces 0.95.0 does (403 AUTHORIZATION).
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import type { TeamWorkspace, ToolContext, Trust } from "../src/lib/agentLoop.ts";
import type { NewApproval } from "../src/lib/approvals.ts";
import { checkSpec, missingFields } from "../src/lib/automations/build.ts";
import { apSettings } from "../src/lib/automations/client.ts";
import { loginForm, loginValue, oauthClients, readState, signState } from "../src/lib/automations/connect.ts";
import { isApId, pieceName, resetAppCacheForTests } from "../src/lib/automations/flows.ts";
import { loginAad, resetAdminForTests, sessionFor, tokenCache, type AccountRow, type TenantDeps } from "../src/lib/automations/tenant.ts";
import { AUTOMATION_PRODUCT, AUTOMATION_TOOLS, automationToolSource, AUTOMATIONS_MISSING, runAutomationApproval, type AutomationToolDeps } from "../src/lib/automations/tools.ts";
import { openWith, sealWith, type Keyring } from "../src/lib/sealing.ts";
import { AUTOMATION_RULES, JOBS, ORDER } from "../src/lib/team.ts";

const BASE = "http://ap.test";
const WS_A = "aaaaaaaa-1111-4111-8111-111111111111";
const WS_B = "bbbbbbbb-2222-4222-8222-222222222222";
const ADMIN = { email: "admin@automations.internal", password: "admin-password-long" };
const HTTP_OK = 200;
const HTTP_EMPTY = 204;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_MISSING = 404;
const HTTP_CONFLICT = 409;
const HTTP = { ok: HTTP_OK, empty: HTTP_EMPTY, unauthorized: HTTP_UNAUTHORIZED, forbidden: HTTP_FORBIDDEN, missing: HTTP_MISSING, conflict: HTTP_CONFLICT } as const;
const ID_DIGITS = 10;
const KEY_BYTES = 32;
const AUTOPILOT: Trust = 2;
const STATE_TTL_MS = 900_000;
const STATE_NOW = 1_000_000;
const A_SECOND_MS = 1000;
const TOO_MANY_STEPS = 11;
const POLL_MAX_MS = 5;

/** Passes when the text holds the part. Plain words instead of patterns. */
const has = (text: string, part: string, why?: string) => assert.ok(text.includes(part), why ?? `"${text}" should include "${part}"`);
/** Passes when the promise fails with a message holding the part. */
const failsWith = (p: Promise<unknown>, part: string) => assert.rejects(p, (e: Error) => e.message.includes(part));
/** Runs async checks one after another. */
const inOrder = <T,>(items: readonly T[], fn: (item: T) => Promise<void>) => items.reduce<Promise<void>>(async (prev, item) => {
  await prev;
  await fn(item);
}, Promise.resolve());

type User = { id: string; email: string; password: string; projectId: string; role: "ADMIN" | "MEMBER" };
type Flow = { id: string; projectId: string; status: "ENABLED" | "DISABLED"; name: string; published: boolean; trigger?: Record<string, unknown> };
type Seen = { method: string; path: string; token: string | null; json: unknown };

const PIECES = [
  { name: "@activepieces/piece-webhook", displayName: "Webhook", version: "0.1.0", triggers: { catch_webhook: { name: "catch_webhook", displayName: "Catch webhook", props: {} } }, actions: {} },
  { name: "@activepieces/piece-notes", displayName: "Notes", version: "0.1.0", triggers: {}, actions: { add_note: { name: "add_note", displayName: "Add note", props: { text: { type: "SHORT_TEXT", required: true } } } } },
];

/** A small Activepieces: sign-up, sign-in, flows, flow operations, runs and logins. */
function fakeAp() {
  const users: User[] = [];
  const tokens = new Map<string, User>();
  const flows = new Map<string, Flow>();
  const seen: Seen[] = [];
  let n = 0;
  const id = (p: string) => `${p}${String(++n).padStart(ID_DIGITS, "0")}`;
  const reply = (status: number, body: unknown) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const deny = () => reply(HTTP.forbidden, { code: "AUTHORIZATION", params: { message: "No role found for the user" } });
  const signedIn = (u: User) => {
    const token = id("tok");
    tokens.set(token, u);
    return { id: u.id, projectId: u.projectId, platformRole: u.role, token };
  };
  const flowJson = (f: Flow) => ({ id: f.id, projectId: f.projectId, status: f.status, publishedVersionId: f.published ? "ver0000000001" : null, version: { displayName: f.name, state: f.published ? "LOCKED" : "DRAFT", trigger: f.trigger ?? { name: "trigger", settings: {} } } });
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const path = url.pathname.slice("/api".length);
    const auth = new Headers(init?.headers).get("authorization");
    const token = auth ? auth.replace("Bearer ", "") : null;
    const json = init?.body ? JSON.parse(String(init.body)) : undefined;
    const method = init?.method ?? "GET";
    seen.push({ method, path, token, json });
    if (path === "/v1/authentication/sign-up") {
      if (users.some((u) => u.email === json.email)) return reply(HTTP.conflict, { code: "EXISTING_USER", params: { message: "exists" } });
      const u: User = { id: id("usr"), email: json.email, password: json.password, projectId: id("prj"), role: users.length ? "MEMBER" : "ADMIN" };
      users.push(u);
      return reply(HTTP.ok, signedIn(u));
    }
    if (path === "/v1/authentication/sign-in") {
      const u = users.find((x) => x.email === json.email && x.password === json.password);
      return u ? reply(HTTP.ok, signedIn(u)) : reply(HTTP.unauthorized, { code: "INVALID_CREDENTIALS", params: { message: "bad login" } });
    }
    // Two apps that need no login, for building.
    const piece = PIECES.find((x) => path === `/v1/pieces/${x.name}`);
    if (piece) return reply(HTTP.ok, piece);
    const me = token ? tokens.get(token) : undefined;
    if (!me) return reply(HTTP.unauthorized, { code: "UNAUTHORIZED", params: { message: "sign in" } });
    if (path === "/v1/flows" && method === "GET") {
      if (url.searchParams.get("projectId") !== me.projectId) return deny();
      return reply(HTTP.ok, { data: [...flows.values()].filter((f) => f.projectId === me.projectId).map(flowJson) });
    }
    if (path === "/v1/flows" && method === "POST") {
      if (json.projectId !== me.projectId) return deny();
      return reply(HTTP.ok, flowJson(addFlow(me.projectId, { name: json.displayName })));
    }
    if (path === "/v1/flow-runs") {
      if (url.searchParams.get("projectId") !== me.projectId) return deny();
      return reply(HTTP.ok, { data: [] });
    }
    if (path === "/v1/app-connections") return reply(HTTP.ok, { data: [] });
    // One flow: "/v1/flows/flw0000000001", not "/v1/flows/a/b".
    // https://regex101.com/?flavor=javascript&regex=%5E%5C%2Fv1%5C%2Fflows%5C%2F(%5B%5Cw-%5D%2B)%24&testString=%2Fv1%2Fflows%2Fflw0000000001%0A%2Fv1%2Fflows%2Fa%2Fb
    const m = path.match(/^\/v1\/flows\/([\w-]+)$/);
    const f = m ? flows.get(m[1]) : undefined;
    if (m && !f) return reply(HTTP.missing, { code: "ENTITY_NOT_FOUND", params: { message: "not found" } });
    if (f && f.projectId !== me.projectId) return deny();
    if (f && method === "GET") return reply(HTTP.ok, flowJson(f));
    if (f && method === "DELETE") {
      flows.delete(f.id);
      return reply(HTTP.empty, null);
    }
    if (f && method === "POST") {
      if (json.type === "LOCK_AND_PUBLISH") Object.assign(f, { published: true, status: "ENABLED" });
      if (json.type === "CHANGE_NAME") f.name = json.request.displayName;
      if (json.type === "UPDATE_TRIGGER") f.trigger = json.request;
      if (json.type === "ADD_ACTION") f.trigger = { ...f.trigger, nextAction: json.request.action };
      if (json.type === "CHANGE_STATUS") f.status = json.request.status;
      return reply(HTTP.ok, flowJson(f));
    }
    return reply(HTTP.missing, { code: "NOT_FOUND", params: { message: path } });
  };
  const addFlow = (projectId: string, o: Partial<Flow> = {}) => {
    const f: Flow = { id: id("flw"), projectId, status: "DISABLED", name: "New lead to CRM", published: false, ...o };
    flows.set(f.id, f);
    return f;
  };
  return { fetch: fetch as typeof globalThis.fetch, users, flows, seen, addFlow, tokens };
}

const ring = (): Keyring => ({ current: "t1", keys: new Map([["t1", randomBytes(KEY_BYTES)]]) });

/** Tenancy deps over an in-memory table, like store.ts over automation_accounts. */
function tenancy(ap: ReturnType<typeof fakeAp>, o: { admin?: typeof ADMIN | null } = {}) {
  resetAdminForTests();
  const rows = new Map<string, AccountRow>();
  const keys = ring();
  const deps: TenantDeps = {
    base: BASE,
    admin: o.admin === undefined ? ADMIN : o.admin,
    load: async (ws) => rows.get(ws) ?? null,
    save: async (row) => {
      if (!rows.has(row.workspace_id)) rows.set(row.workspace_id, row);
      return rows.get(row.workspace_id)!;
    },
    seal: (plain, aad) => sealWith(keys, plain, aad),
    open: (sealed, aad) => openWith(keys, sealed, aad),
    random: (bytes) => randomBytes(bytes).toString("base64url"),
    net: { fetch: ap.fetch },
    tokens: tokenCache(),
  };
  return { deps, rows, keys };
}

const tokenOf = (ap: ReturnType<typeof fakeAp>, ws: string) => {
  const u = ap.users.find((x) => x.email.startsWith(`ws-${ws}-`))!;
  return new Set([...ap.tokens].filter(([, x]) => x.id === u.id).map(([t]) => t));
};

// ─────────────── tenancy ───────────────

test("our admin takes the first seat; each workspace gets its own member user and project, sealed to that workspace", async () => {
  const ap = fakeAp();
  const { deps, rows } = tenancy(ap);
  const a = (await sessionFor(WS_A, deps, { create: true }))!;
  const b = (await sessionFor(WS_B, deps, { create: true }))!;
  assert.equal(ap.users[0].email, ADMIN.email);
  assert.equal(ap.users[0].role, "ADMIN");
  assert.deepEqual(ap.users.slice(1).map((u) => u.role), ["MEMBER", "MEMBER"]);
  assert.notEqual(a.projectId, b.projectId);
  assert.equal(rows.get(WS_A)!.ap_project_id, a.projectId);
  // The saved login is sealed, never plain, and only opens for its own workspace.
  const sealed = rows.get(WS_A)!.sealed_login;
  assert.ok(sealed.startsWith("v2.t1."));
  assert.ok(!sealed.includes("automations.internal") && !sealed.includes("password"));
  assert.throws(() => deps.open(sealed, loginAad(WS_B)));
  const email: string = JSON.parse(deps.open(sealed, loginAad(WS_A))).email;
  assert.ok(email.startsWith(`ws-${WS_A}-`) && email.endsWith("@automations.internal"), email);
  // Without create, a workspace with no user yet gets nothing.
  assert.equal(await sessionFor("cccccccc-3333-4333-8333-333333333333", deps, { create: false }), null);
});

test("a workspace's calls only ever carry its own user's token, never another workspace's or the admin's", async () => {
  const ap = fakeAp();
  const { deps } = tenancy(ap);
  const a = (await sessionFor(WS_A, deps, { create: true }))!;
  const b = (await sessionFor(WS_B, deps, { create: true }))!;
  ap.seen.length = 0;
  await a.call({ method: "GET", path: "/v1/flows", query: { projectId: a.projectId } });
  await b.call({ method: "GET", path: "/v1/flows", query: { projectId: b.projectId } });
  await a.call({ method: "GET", path: "/v1/flows", query: { projectId: a.projectId } });
  const [ta, tb] = [tokenOf(ap, WS_A), tokenOf(ap, WS_B)];
  const admin = new Set([...ap.tokens].filter(([, u]) => u.role === "ADMIN").map(([t]) => t));
  assert.ok(ta.has(ap.seen[0].token!) && ta.has(ap.seen[2].token!));
  assert.ok(tb.has(ap.seen[1].token!));
  ap.seen.forEach((s) => assert.ok(!admin.has(s.token ?? ""), "the admin token never makes a customer call"));
  // Workspace A's own session can't reach B's project: Activepieces says no.
  await failsWith(a.call({ method: "GET", path: "/v1/flows", query: { projectId: b.projectId } }), "No role found");
});

test("a login copied to another workspace's row doesn't open, and a login for the wrong user is refused", async () => {
  const ap = fakeAp();
  const { deps, rows } = tenancy(ap);
  await sessionFor(WS_A, deps, { create: true });
  await sessionFor(WS_B, deps, { create: true });
  // B's row with A's sealed login: the AAD is A's, so it won't open for B.
  rows.set(WS_B, { ...rows.get(WS_B)!, sealed_login: rows.get(WS_A)!.sealed_login });
  deps.tokens!.clear();
  const b = (await sessionFor(WS_B, deps, { create: false }))!;
  await assert.rejects(b.call({ method: "GET", path: "/v1/flows", query: { projectId: b.projectId } }));
  // A row saying another user's project: signing in returns a different project, so nothing is called.
  rows.set(WS_A, { ...rows.get(WS_A)!, ap_project_id: "prj9999999999" });
  deps.tokens!.clear();
  const a = (await sessionFor(WS_A, deps, { create: false }))!;
  await failsWith(a.call({ method: "GET", path: "/v1/flows", query: {} }), "doesn't match this workspace");
  // A row that belongs to another workspace is never used.
  const wrong = { ...deps, load: async () => ({ ...rows.get(WS_A)!, workspace_id: WS_B }) };
  await failsWith(sessionFor(WS_A, wrong, { create: false }), "another workspace");
});

test("no customer is set up without our admin, or when someone else already holds the admin seat", async () => {
  const none = tenancy(fakeAp(), { admin: null });
  await failsWith(sessionFor(WS_A, none.deps, { create: true }), "aren't ready yet");
  assert.equal(none.rows.size, 0);
  // Someone signed up first, so our admin's sign-up comes back as a plain member.
  const ap = fakeAp();
  await ap.fetch(`${BASE}/api/v1/authentication/sign-up`, { method: "POST", body: JSON.stringify({ email: "first@x.test", password: "whatever-pass" }) });
  const taken = tenancy(ap);
  await failsWith(sessionFor(WS_A, taken.deps, { create: true }), "already the Activepieces admin");
  assert.equal(taken.rows.size, 0);
});

test("an expired token signs in again once, as the same workspace", async () => {
  const ap = fakeAp();
  const { deps } = tenancy(ap);
  const a = (await sessionFor(WS_A, deps, { create: true }))!;
  ap.tokens.clear();
  ap.seen.length = 0;
  await a.call({ method: "GET", path: "/v1/flows", query: { projectId: a.projectId } });
  assert.deepEqual(ap.seen.map((s) => s.path), ["/v1/flows", "/v1/authentication/sign-in", "/v1/flows"]);
  assert.ok(tokenOf(ap, WS_A).has(ap.seen[2].token!));
});

// ─────────────── tools and approvals ───────────────

const workspace = (id: string): TeamWorkspace => ({ id, name: "Ana's Bakery", website: null, plan: "trial", status: "trialing", trial_ends_at: null, period_start: null });
const ctxFor = (ws: string, trust: Trust = 0): ToolContext => ({ workspace: workspace(ws), agent: "chief", threadId: "thread-1", trust, emit: () => {} });

function toolsFor(ap: ReturnType<typeof fakeAp>) {
  const t = tenancy(ap);
  const approvals: NewApproval[] = [];
  const deps: AutomationToolDeps = {
    on: true,
    base: BASE,
    session: (ws, create) => sessionFor(ws, t.deps, { create }),
    saveApproval: async (a) => {
      approvals.push(a);
      return { id: approvals.length };
    },
    activity: async () => {},
    wait: { sleep: async () => {}, pollMs: 1, maxMs: POLL_MAX_MS },
    net: { fetch: ap.fetch },
  };
  const run = async (ws: string, name: string, input: Record<string, unknown>, trust: Trust = 0) => {
    const ctx = ctxFor(ws, trust);
    const { tools } = await automationToolSource(deps)(ctx);
    const tool = tools.find((x) => x.definition.name === name)!;
    return tool.run(input, ctx);
  };
  return { deps, approvals, run, t };
}

test("Telos gets the nine automation tools; off means a missing line instead", async () => {
  const ap = fakeAp();
  const { deps } = toolsFor(ap);
  const names = (await automationToolSource(deps)(ctxFor(WS_A))).tools.map((x) => x.definition.name);
  assert.deepEqual(names.sort(), ["build_flow", "connect_app", "delete_flow", "flow_runs", "list_apps", "list_flows", "test_flow", "turn_off_flow", "turn_on_flow"]);
  assert.deepEqual(Object.keys(AUTOMATION_TOOLS).sort(), names);
  assert.deepEqual(await automationToolSource({ ...deps, on: false })(ctxFor(WS_A)), { tools: [], missing: [AUTOMATIONS_MISSING] });
});

test("turning on, off, testing and deleting wait for the owner's approval; nothing changes until then", async () => {
  const ap = fakeAp();
  const { deps, approvals, run } = toolsFor(ap);
  const s = (await deps.session(WS_A, true))!;
  const f = ap.addFlow(s.projectId);
  await inOrder(
    [
      ["turn_on_flow", "Turn on the automation"],
      ["turn_off_flow", "Turn off the automation"],
      ["test_flow", "Test the automation"],
      ["delete_flow", "Delete the automation"],
    ] as const,
    async ([tool, title]) => {
      const out = await run(WS_A, tool, { flow_id: f.id });
      assert.ok(out.approval, tool);
      assert.equal(out.approval!.title, `${title} "New lead to CRM"`);
    },
  );
  assert.deepEqual(approvals.map((a) => [a.product, a.tool, a.agent, a.workspace_id]), [
    [AUTOMATION_PRODUCT, "turn_on_flow", "chief", WS_A],
    [AUTOMATION_PRODUCT, "turn_off_flow", "chief", WS_A],
    [AUTOMATION_PRODUCT, "test_flow", "chief", WS_A],
    [AUTOMATION_PRODUCT, "delete_flow", "chief", WS_A],
  ]);
  // Still off, still there.
  assert.equal(ap.flows.get(f.id)!.status, "DISABLED");
  assert.ok(ap.flows.has(f.id));
  assert.equal(ap.seen.filter((x) => x.method === "POST" && x.path === `/v1/flows/${f.id}`).length, 0);
  assert.equal(ap.seen.filter((x) => x.method === "DELETE").length, 0);
});

test("on autopilot the change runs at once; an approved change runs after it is checked again", async () => {
  const ap = fakeAp();
  const { deps, run } = toolsFor(ap);
  const s = (await deps.session(WS_A, true))!;
  const f = ap.addFlow(s.projectId);
  const on = await run(WS_A, "turn_on_flow", { flow_id: f.id }, AUTOPILOT);
  assert.equal(on.approval, undefined);
  assert.equal(on.content, '"New lead to CRM" is on.');
  assert.equal(ap.flows.get(f.id)!.status, "ENABLED");
  const ok = await runAutomationApproval({ workspace_id: WS_A, agent: "web", product: AUTOMATION_PRODUCT, tool: "turn_off_flow", input: { flow_id: f.id } }, deps);
  assert.deepEqual(ok, { ok: true, text: '"New lead to CRM" is off.' });
  // An approval saved under any old teammate's key runs. Only automations' own approvals, only the changes that need one, only a real flow id.
  const not = { ok: false, text: "This change isn't allowed." };
  await inOrder(ORDER, async (agent) => assert.equal((await runAutomationApproval({ workspace_id: WS_A, agent, product: AUTOMATION_PRODUCT, tool: "turn_off_flow", input: { flow_id: f.id } }, deps)).ok, true, agent));
  assert.deepEqual(await runAutomationApproval({ workspace_id: WS_A, agent: "web", product: "arrowsterr", tool: "turn_on_flow", input: { flow_id: f.id } }, deps), not);
  assert.deepEqual(await runAutomationApproval({ workspace_id: WS_A, agent: "web", product: AUTOMATION_PRODUCT, tool: "list_flows", input: {} }, deps), not);
  assert.equal((await runAutomationApproval({ workspace_id: WS_A, agent: "web", product: AUTOMATION_PRODUCT, tool: "delete_flow", input: { flow_id: "../x" } }, deps)).ok, false);
});

test("an approval counts only for the version the owner saw: rebuilt since then, nothing runs", async () => {
  const ap = fakeAp();
  const { deps, approvals, run } = toolsFor(ap);
  await run(WS_A, "build_flow", PLAN);
  const [f] = [...ap.flows.values()];
  const approve = (a: NewApproval) => runAutomationApproval(a, deps);
  await run(WS_A, "turn_on_flow", { flow_id: f.id });
  await run(WS_A, "test_flow", { flow_id: f.id });
  const changed = PLAN.steps.map((x) => ({ ...x, input: { text: "Something else" } }));
  await run(WS_A, "build_flow", { ...PLAN, steps: changed, flow_id: f.id });
  await inOrder(approvals, async (a) => {
    const out = await approve(a);
    assert.equal(out.ok, false, a.tool);
    has(out.text, "changed after you were asked");
  });
  assert.equal(f.status, "DISABLED");
  assert.equal(ap.seen.filter((x) => x.path === "/v1/sample-data/test-step").length, 0);
  // Asked again, it runs. A test's own notes on a step don't count as a change.
  await run(WS_A, "turn_on_flow", { flow_id: f.id });
  f.trigger = { ...f.trigger, valid: true, settings: { ...(f.trigger!.settings as object), sampleData: { lastTestDate: "2027-01-01" } } };
  assert.equal((await approve(approvals[2])).ok, true);
  assert.equal(f.status, "ENABLED");
  // One saved before approvals kept this still runs.
  assert.equal((await approve({ ...approvals[0], seen: null })).ok, true);
});

test("another workspace's flow id is refused everywhere: tools, approvals and autopilot", async () => {
  const ap = fakeAp();
  const { deps, approvals, run } = toolsFor(ap);
  await deps.session(WS_A, true);
  const sb = (await deps.session(WS_B, true))!;
  const theirs = ap.addFlow(sb.projectId, { status: "ENABLED" });
  const tries = ["turn_on_flow", "turn_off_flow", "delete_flow", "test_flow"].flatMap((tool) => ([0, AUTOPILOT] as Trust[]).map((trust) => [tool, trust] as const));
  await inOrder(tries, async ([tool, trust]) => {
    const out = await run(WS_A, tool, { flow_id: theirs.id }, trust);
    assert.equal(out.isError, true, `${tool} at trust ${trust}`);
    assert.equal(out.approval, undefined);
  });
  assert.equal((await run(WS_A, "build_flow", { title: "x", flow_id: theirs.id, trigger: { app: "webhook", trigger: "catch_webhook" }, steps: [{ app: "gmail", action: "send_email" }] })).isError, true);
  assert.equal(approvals.length, 0, "nothing saved for approval");
  // An approval saved in A that names B's flow (say, edited in the database) still can't touch it.
  const r = await runAutomationApproval({ workspace_id: WS_A, agent: "web", product: AUTOMATION_PRODUCT, tool: "delete_flow", input: { flow_id: theirs.id } }, deps);
  assert.equal(r.ok, false);
  assert.ok(ap.flows.has(theirs.id));
  assert.equal(ap.flows.get(theirs.id)!.status, "ENABLED");
  // A tool made for one workspace never runs for another.
  const { tools } = await automationToolSource(deps)(ctxFor(WS_A));
  const list = tools.find((x) => x.definition.name === "list_flows")!;
  assert.deepEqual(await list.run({}, ctxFor(WS_B)), { content: "That tool isn't available.", isError: true });
  // list_flows shows only this workspace's own.
  ap.addFlow((await deps.session(WS_A, false))!.projectId, { name: "Mine" });
  const listed = JSON.parse(JSON.parse((await run(WS_A, "list_flows", {})).content).data);
  assert.deepEqual(listed.map((f: { name: string }) => f.name), ["Mine"]);
});

// ─────────────── building ───────────────

test("checkSpec: a title, a trigger and 1 to 10 steps; apps that reach any address or database and custom API calls are refused", () => {
  const step = { app: "gmail", action: "send_email", connection: "gmail-1", input: { to: ["a@b.c"] } };
  const ok = checkSpec({ title: "Lead to email", trigger: { app: "webhook", trigger: "catch_webhook" }, steps: [step] });
  assert.ok(ok.ok);
  assert.equal(ok.ok && ok.value.trigger.app, "@activepieces/piece-webhook");
  assert.equal(ok.ok && ok.value.steps[0].label, "send email");
  const no = (input: Record<string, unknown>, part: string) => {
    const r = checkSpec(input);
    assert.ok(!r.ok && r.error.includes(part), JSON.stringify(input));
  };
  no({ trigger: { app: "webhook", trigger: "x" }, steps: [step] }, "title");
  no({ title: "t", trigger: { app: "webhook", trigger: "x" }, steps: [] }, "1 to 10 steps");
  no({ title: "t", trigger: { app: "webhook", trigger: "x" }, steps: Array(TOO_MANY_STEPS).fill(step) }, "1 to 10 steps");
  ["http", "postgres", "ssh", "smtp", "../http", "HTTP"].forEach((app) => no({ title: "t", trigger: { app: "webhook", trigger: "x" }, steps: [{ ...step, app }] }, "pick an app"));
  no({ title: "t", trigger: { app: "webhook", trigger: "x" }, steps: [{ ...step, action: "custom_api_call" }] }, "can't be used");
  assert.equal(pieceName("@activepieces/piece-gmail"), "@activepieces/piece-gmail");
  assert.equal(pieceName("mcp"), null);
  assert.equal(isApId("kG3DjOwt6X3G6h4O0cmTx"), true);
  assert.equal(isApId("../flows"), false);
  assert.deepEqual(missingFields({ to: { required: true }, cc: { required: false }, note: { required: true, type: "MARKDOWN" }, auth: { required: true } }, {}), ["to"]);
});

const PLAN = { title: "New lead to my notes", trigger: { app: "webhook", trigger: "catch_webhook", input: {} }, steps: [{ app: "notes", action: "add_note", input: { text: "{{trigger['output'].body.email}}" }, label: "Write it down" }] };

test("build_flow saves a draft that is off, with no approval, and its card opens that automation's screen", async () => {
  const ap = fakeAp();
  const { deps, approvals, run } = toolsFor(ap);
  const out = await run(WS_A, "build_flow", PLAN);
  assert.equal(out.isError, undefined, out.content);
  const [f] = [...ap.flows.values()];
  assert.deepEqual([ap.flows.size, f.status, f.published, f.projectId], [1, "DISABLED", false, (await deps.session(WS_A, false))!.projectId]);
  assert.partialDeepStrictEqual(out.cards, [{ kind: "automation", ref: "flow", item: f.id, title: "New lead to my notes" }]);
  has(out.content, "It is off.");
  assert.equal(approvals.length, 0);
  assert.ok(!ap.seen.some((x) => ["LOCK_AND_PUBLISH", "CHANGE_STATUS"].includes((x.json as { type?: string } | undefined)?.type ?? "")), "building never turns anything on");
  // A change to a draft keeps the same automation and opens the same screen.
  const again = await run(WS_A, "build_flow", { ...PLAN, title: "Lead to notes", flow_id: f.id });
  assert.partialDeepStrictEqual(again.cards, [{ kind: "automation", ref: "flow", item: f.id, title: "Lead to notes" }]);
  assert.equal(ap.flows.size, 1);
});

test("build_flow: a field left out or an unknown app saves nothing and shows no card; one that is on waits for the owner", async () => {
  const ap = fakeAp();
  const { approvals, run } = toolsFor(ap);
  const missing = await run(WS_A, "build_flow", { ...PLAN, steps: [{ app: "notes", action: "add_note", input: {} }] });
  assert.deepEqual([missing.isError, missing.cards], [true, undefined]);
  has(missing.content, "fill in text");
  const unknown = await run(WS_A, "build_flow", { ...PLAN, steps: [{ app: "nothing-here", action: "x", input: {} }] });
  assert.deepEqual([unknown.isError, unknown.cards], [true, undefined]);
  assert.equal(ap.flows.size, 0);
  await run(WS_A, "build_flow", PLAN);
  const [f] = [...ap.flows.values()];
  Object.assign(f, { status: "ENABLED", published: true });
  const live = await run(WS_A, "build_flow", { ...PLAN, title: "Changed", flow_id: f.id });
  assert.equal(live.approval?.title, 'Change the live automation "New lead to my notes"');
  assert.deepEqual([approvals.length, live.cards, f.name], [1, undefined, "New lead to my notes"]);
});

// ─────────────── logins ───────────────

test("the login form: a key field, a username and password, OAuth only with our client id, and the value Activepieces wants", () => {
  const key = loginForm({ name: "@activepieces/piece-openai", displayName: "OpenAI", auth: { type: "SECRET_TEXT", displayName: "API key", required: true } }, {});
  assert.equal(key.kind, "fields");
  assert.deepEqual(loginValue(key, { secret_text: " sk-1 " }), { ok: true, value: { type: "SECRET_TEXT", secret_text: "sk-1" } });
  assert.deepEqual(loginValue(key, {}), { ok: false, error: "Fill in API key." });
  const basic = loginForm({ name: "@activepieces/piece-x", auth: { type: "BASIC_AUTH", username: { displayName: "User" }, password: { displayName: "Pass" } } }, {});
  assert.deepEqual(loginValue(basic, { username: "u", password: "p" }), { ok: true, value: { type: "BASIC_AUTH", username: "u", password: "p" } });
  const gmail = { name: "@activepieces/piece-gmail", displayName: "Gmail", auth: { type: "OAUTH2" } };
  assert.equal(loginForm(gmail, {}).kind, "unsupported");
  const clients = oauthClients('{"gmail":{"clientId":"id","clientSecret":"secret"},"bad":{"clientId":""}}');
  assert.deepEqual(Object.keys(clients), ["gmail"]);
  assert.equal(loginForm(gmail, clients).kind, "oauth");
  assert.deepEqual(oauthClients("not json"), {});
  assert.equal(loginForm({ name: "@activepieces/piece-schedule" }, {}).kind, "none");
});

test("the OAuth note is sealed, names its workspace and expires", () => {
  const keys = ring();
  const now = STATE_NOW;
  const raw = signState(keys, { ws: WS_A, user: "u1", app: "gmail", cv: "verifier" }, now);
  assert.deepEqual(readState(keys, raw, now + A_SECOND_MS), { ws: WS_A, user: "u1", app: "gmail", cv: "verifier", exp: now + STATE_TTL_MS });
  assert.equal(readState(keys, raw, now + STATE_TTL_MS + 1), null);
  assert.equal(readState(ring(), raw, now), null, "another key can't open it");
  assert.equal(readState(keys, [...raw].reverse().join(""), now), null, "a changed note is refused");
});

test("settings: automations are off without a plain ACTIVEPIECES_URL; the admin needs a real password", () => {
  assert.equal(apSettings({}), null);
  assert.equal(apSettings({ ACTIVEPIECES_URL: "http://ap/api" }), null);
  assert.deepEqual(apSettings({ ACTIVEPIECES_URL: "http://activepieces:80/", ACTIVEPIECES_ADMIN_EMAIL: "a@b.c", ACTIVEPIECES_ADMIN_PASSWORD: "short" }), { url: "http://activepieces:80", admin: null });
  assert.deepEqual(apSettings({ ACTIVEPIECES_URL: "http://activepieces:80", ACTIVEPIECES_ADMIN_EMAIL: "a@b.c", ACTIVEPIECES_ADMIN_PASSWORD: "long-enough" }), { url: "http://activepieces:80", admin: { email: "a@b.c", password: "long-enough" } });
});

test("Telos's prompt keeps the approval rules, in plain words", () => {
  AUTOMATION_RULES.forEach((r) => assert.ok(JOBS.web.rules.includes(r), r));
  AUTOMATION_RULES.forEach((r) => assert.ok(!r.includes("\u2013") && !r.includes("\u2014"), r));
  has(AUTOMATION_RULES.join(" "), "Never turn on, change a live automation, turn off or delete one without the owner's approval");
  resetAppCacheForTests();
});
