// Signing an AI app in to Morning Telos with OAuth, against a fake database: register, the consent page's approve,
// the code swapped for tokens with PKCE, renewing and reusing a refresh token, revoking, and Settings, Connected apps.
// Nothing reaches Supabase. Run with: node --conditions=react-server --test tests/server/*.test.ts (part of npm test).

import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { register } from "node:module";
import { beforeEach, test } from "node:test";
import { fakeDb } from "./fakeDb.ts";
import { auth } from "./stubs/serverAuth.ts";

register("./tsResolve.mjs", import.meta.url);

const reg = await import("../../src/app/api/oauth/register/route.ts");
const client = await import("../../src/app/api/oauth/client/route.ts");
const approve = await import("../../src/app/api/oauth/approve/route.ts");
const tokenRoute = await import("../../src/app/api/oauth/token/route.ts");
const revoke = await import("../../src/app/api/oauth/revoke/route.ts");
const connections = await import("../../src/app/api/oauth/connections/route.ts");
const asMeta = await import("../../src/app/.well-known/oauth-authorization-server/[[...path]]/route.ts");
const prMeta = await import("../../src/app/.well-known/oauth-protected-resource/[[...path]]/route.ts");
const card = await import("../../src/app/api/mcp/server-card/route.ts");
const { sha256, REUSE_GRACE } = await import("../../src/lib/oauth.ts");

const WS = "11111111-2222-4333-8444-555555555555";
const OTHER = "11111111-2222-4333-8444-666666666666";
const APP = "https://app.test";
const CB = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER_CHARS = 50;
const verifier = "v".repeat(VERIFIER_CHARS);
const challenge = createHash("sha256").update(verifier).digest("base64url");
const OK = 200;
const NOT_MODIFIED = 304;
const CREATED = 201;
const BAD_REQUEST = 400;
const UNAUTHORIZED = 401;
const FORBIDDEN = 403;
const NOT_FOUND = 404;
const HOUR_SECONDS = 3600;
const TEN_MINUTES = 600_000;
const SECOND = 1000;

let db: ReturnType<typeof fakeDb>;
let ipN = 0;

beforeEach(() => {
  db = fakeDb({ oauth_clients: ["id"], oauth_codes: ["hash"] }, { autoId: ["oauth_tokens"] });
  db.tables.workspace_members = [
    { workspace_id: WS, user_id: "editor1", role: "editor", email: "ed@ana.test" },
    { workspace_id: WS, user_id: "viewer1", role: "viewer", email: "vi@ana.test" },
    { workspace_id: OTHER, user_id: "owner2", role: "owner", email: "o2@other.test" },
  ];
  db.tables.oauth_clients = [];
  db.tables.oauth_codes = [];
  db.tables.oauth_tokens = [];
  auth.db = db;
  auth.roles = new Map([
    [`editor1:${WS}`, "editor"],
    [`viewer1:${WS}`, "viewer"],
    [`owner2:${OTHER}`, "owner"],
  ]);
});

async function registerApp(name = "Claude", uris = [CB]) {
  ipN += 1;
  const res = await reg.POST(new Request(`${APP}/api/oauth/register`, { method: "POST", headers: { "x-forwarded-for": `10.1.0.${ipN}` }, body: JSON.stringify({ client_name: name, redirect_uris: uris }) }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const consent = (user: string, body: Record<string, unknown>) =>
  approve.POST(new Request(`${APP}/api/oauth/approve`, { method: "POST", headers: { Authorization: `Bearer ${user}` }, body: JSON.stringify(body) }));

const form = (path: string, fields: Record<string, string>) => new Request(`${APP}${path}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });

async function swap(fields: Record<string, string>) {
  const res = await tokenRoute.POST(form("/api/oauth/token", fields));
  return { status: res.status, body: (await res.json()) as Record<string, string | number> };
}

/** register, approve as `user` in `ws`, and the one-time code. */
async function codeFor(user = "editor1", ws = WS) {
  const { body } = await registerApp();
  const id = String(body.client_id);
  const res = await consent(user, { workspaceId: ws, client_id: id, redirect_uri: CB, code_challenge: challenge, code_challenge_method: "S256", state: "st-1" });
  assert.equal(res.status, OK);
  const back = new URL(((await res.json()) as { redirect: string }).redirect);
  return { id, code: back.searchParams.get("code") ?? "", back };
}

async function connected(user = "editor1", ws = WS) {
  const { id, code } = await codeFor(user, ws);
  const t = await swap({ grant_type: "authorization_code", code, client_id: id, redirect_uri: CB, code_verifier: verifier });
  assert.equal(t.status, OK);
  // The database makes a uuid for each connection.
  db.tables.oauth_tokens.at(-1)!.id = randomUUID();
  return { id, access: String(t.body.access_token), refresh: String(t.body.refresh_token) };
}

test("register: an app gets a public client id; bad return addresses are refused", async () => {
  const r = await registerApp("Claude");
  assert.equal(r.status, CREATED);
  assert.ok(String(r.body.client_id).startsWith("mtc_"));
  assert.equal(r.body.token_endpoint_auth_method, "none");
  assert.deepEqual(db.tables.oauth_clients.map((c) => [c.name, c.redirect_uris]), [["Claude", [CB]]]);
  const bad = await registerApp("Evil", ["http://evil.test/cb"]);
  assert.equal(bad.status, BAD_REQUEST);
  assert.equal(bad.body.error, "invalid_redirect_uri");
  assert.equal(db.tables.oauth_clients.length, 1);
});

test("the consent page reads the app's name only with a return address it registered", async () => {
  const { body } = await registerApp("ChatGPT");
  const get = (id: string, uri: string) => client.GET(new Request(`${APP}/api/oauth/client?${new URLSearchParams({ client_id: id, redirect_uri: uri })}`));
  const ok = await get(String(body.client_id), CB);
  assert.equal(ok.status, OK);
  assert.deepEqual(await ok.json(), { name: "ChatGPT", host: "claude.ai" });
  assert.equal((await get(String(body.client_id), "https://evil.test/cb")).status, BAD_REQUEST);
  assert.equal((await get("mtc_nope", CB)).status, NOT_FOUND);
});

test("approve: a member gets a code for their own workspace only; Cancel sends access_denied", async () => {
  const { id, code, back } = await codeFor("viewer1");
  assert.equal(back.origin + back.pathname, CB);
  assert.equal(back.searchParams.get("state"), "st-1");
  assert.equal(back.searchParams.get("iss"), APP);
  assert.ok(code.length > 0);
  assert.deepEqual(db.tables.oauth_codes.map((c) => [c.hash, c.workspace_id, c.user_id, c.client_id]), [[sha256(code), WS, "viewer1", id]]);

  const wrong = await consent("owner2", { workspaceId: WS, client_id: id, redirect_uri: CB, code_challenge: challenge, code_challenge_method: "S256" });
  assert.equal(wrong.status, FORBIDDEN, "not a member of that workspace");
  const noPkce = await consent("editor1", { workspaceId: WS, client_id: id, redirect_uri: CB, code_challenge: challenge, code_challenge_method: "plain" });
  assert.equal(noPkce.status, BAD_REQUEST);
  const otherUri = await consent("editor1", { workspaceId: WS, client_id: id, redirect_uri: "https://claude.ai/other", code_challenge: challenge, code_challenge_method: "S256" });
  assert.equal(otherUri.status, BAD_REQUEST, "a return address the app didn't register");
  assert.equal(db.tables.oauth_codes.length, 1);

  const deny = await consent("editor1", { workspaceId: WS, client_id: id, redirect_uri: CB, code_challenge: challenge, code_challenge_method: "S256", deny: true, state: "s2" });
  const denied = new URL(((await deny.json()) as { redirect: string }).redirect);
  assert.equal(denied.searchParams.get("error"), "access_denied");
  assert.equal(denied.searchParams.get("code"), null);
  assert.equal(db.tables.oauth_codes.length, 1);
});

test("token: the code works once, with the right verifier, app and return address; only hashes are saved", async () => {
  const { id, code } = await codeFor();
  const base = { grant_type: "authorization_code", code, client_id: id, redirect_uri: CB, code_verifier: verifier };
  const badVerifier = await swap({ ...base, code_verifier: "w".repeat(VERIFIER_CHARS) });
  assert.equal(badVerifier.body.error, "invalid_grant");
  // A failed swap still used the code up, so a guessed verifier can't be tried again.
  assert.equal((await swap(base)).body.error, "invalid_grant");
  assert.equal(db.tables.oauth_tokens.length, 0);

  const second = await codeFor();
  assert.equal((await swap({ ...base, code: second.code, client_id: id })).body.error, "invalid_grant", "issued to a different app");
  const third = await codeFor();
  const t = await swap({ ...base, code: third.code, client_id: third.id });
  assert.equal(t.status, OK);
  assert.equal(t.body.token_type, "Bearer");
  assert.equal(t.body.expires_in, HOUR_SECONDS);
  const row = db.tables.oauth_tokens[0];
  assert.deepEqual([row.workspace_id, row.user_id, row.client_id, row.client_name], [WS, "editor1", third.id, "Claude"]);
  assert.equal(row.access_hash, sha256(String(t.body.access_token)));
  assert.equal(row.refresh_hash, sha256(String(t.body.refresh_token)));
  assert.ok(!JSON.stringify(db.tables).includes(String(t.body.access_token)), "the token itself is never stored");
  assert.equal((await swap({ ...base, code: third.code, client_id: third.id })).body.error, "invalid_grant", "used once");
});

test("token: an expired code, or a person who left the workspace, gets nothing", async () => {
  const late = await codeFor();
  db.tables.oauth_codes[0].expires_at = new Date(Date.now() - TEN_MINUTES).toISOString();
  assert.equal((await swap({ grant_type: "authorization_code", code: late.code, client_id: late.id, redirect_uri: CB, code_verifier: verifier })).body.error, "invalid_grant");
  const gone = await codeFor("viewer1");
  db.tables.workspace_members = db.tables.workspace_members.filter((m) => m.user_id !== "viewer1");
  assert.equal((await swap({ grant_type: "authorization_code", code: gone.code, client_id: gone.id, redirect_uri: CB, code_verifier: verifier })).body.error, "invalid_grant");
  assert.equal(db.tables.oauth_tokens.length, 0);
  assert.equal((await swap({ grant_type: "password" })).body.error, "unsupported_grant_type");
});

test("refresh: renewing replaces both tokens; an old refresh token used later ends the connection", async () => {
  const c = await connected();
  const renew = (refresh: string, id = c.id) => swap({ grant_type: "refresh_token", refresh_token: refresh, client_id: id });
  assert.equal((await renew(c.refresh, "mtc_other")).body.error, "invalid_grant", "another app's refresh token");
  assert.equal((await swap({ grant_type: "refresh_token", refresh_token: c.refresh })).body.error, "invalid_request", "client_id is required");
  const next = await renew(c.refresh);
  assert.equal(next.status, OK);
  const row = db.tables.oauth_tokens[0];
  assert.equal(row.access_hash, sha256(String(next.body.access_token)));
  assert.equal(row.prev_refresh_hash, sha256(c.refresh));
  // Within a few seconds the old one is an app retrying: refused, but the connection stays.
  assert.equal((await renew(c.refresh)).body.error, "invalid_grant");
  assert.equal(row.revoked_at ?? null, null);
  // Later, the old one is a copy: the connection ends, and the new tokens stop working too.
  row.refreshed_at = new Date(Date.now() - REUSE_GRACE - SECOND).toISOString();
  assert.equal((await renew(c.refresh)).body.error, "invalid_grant");
  assert.ok(row.revoked_at);
  assert.equal((await renew(String(next.body.refresh_token))).body.error, "invalid_grant");
});

/** The next `n` calls to a table answer with a database error. */
function blip(table: string, n = 1) {
  const from = db.from;
  db.from = ((name: string) => {
    const q = from(name);
    if (name === table && n > 0) {
      n -= 1;
      q.then = (ok, bad) => Promise.resolve({ data: null, error: { message: "fetch failed" } }).then(ok, bad);
    }
    return q;
  }) as typeof from;
}

test("token: a database hiccup is a temporary error, and the same code or refresh token still works after it", async () => {
  for (const table of ["oauth_codes", "workspace_members", "oauth_clients", "oauth_tokens"]) {
    const { id, code } = await codeFor();
    const grant = { grant_type: "authorization_code", code, client_id: id, redirect_uri: CB, code_verifier: verifier };
    blip(table);
    const r = await swap(grant);
    assert.deepEqual([r.status, r.body.error], [503, "server_error"], table);
    assert.equal((await swap(grant)).status, OK, `${table}: the app's next try`);
    assert.equal((await swap(grant)).body.error, "invalid_grant", "and only once");
  }
  db.tables.oauth_tokens = [];
  const c = await connected();
  const renew = { grant_type: "refresh_token", refresh_token: c.refresh, client_id: c.id };
  blip("oauth_tokens");
  const r = await swap(renew);
  assert.deepEqual([r.status, r.body.error], [503, "server_error"]);
  assert.equal((await swap(renew)).status, OK);
});

test("refresh: a copied token that can't be checked or ended yet is a temporary error, and ends the connection next time", async () => {
  const c = await connected();
  const renew = { grant_type: "refresh_token", refresh_token: c.refresh, client_id: c.id };
  assert.equal((await swap(renew)).status, OK);
  const row = db.tables.oauth_tokens[0];
  row.refreshed_at = new Date(Date.now() - REUSE_GRACE - SECOND).toISOString();
  blip("oauth_tokens", 1);
  assert.equal((await swap(renew)).status, 503);
  db.failNext.set("oauth_tokens", "connection reset");
  assert.equal((await swap(renew)).status, 503);
  assert.equal(row.revoked_at ?? null, null);
  assert.equal((await swap(renew)).body.error, "invalid_grant");
  assert.ok(row.revoked_at);
});

test("register: counts the address the proxy saw, whatever address the caller sends", async () => {
  const from = (sent: string) => reg.POST(new Request(`${APP}/api/oauth/register`, { method: "POST", headers: { "x-forwarded-for": `${sent}, 203.0.113.9` }, body: JSON.stringify({ client_name: "App", redirect_uris: [CB] }) }));
  const answers: number[] = [];
  for (let i = 0; i < 21; i++) answers.push((await from(`10.9.9.${i}`)).status);
  assert.deepEqual([answers[19], answers[20]], [CREATED, 429]);
});

test("refresh: a connection unused for 30 days has to connect again", async () => {
  const c = await connected();
  db.tables.oauth_tokens[0].refresh_expires_at = new Date(Date.now() - SECOND).toISOString();
  assert.equal((await swap({ grant_type: "refresh_token", refresh_token: c.refresh, client_id: c.id })).body.error, "invalid_grant");
});

test("revoke (RFC 7009): the app ends its own connection with either token; unknown tokens still get 200", async () => {
  const a = await connected();
  const res = await revoke.POST(form("/api/oauth/revoke", { token: a.access }));
  assert.equal(res.status, OK);
  assert.ok(db.tables.oauth_tokens[0].revoked_at);
  const b = await connected();
  await revoke.POST(form("/api/oauth/revoke", { token: b.refresh }));
  assert.ok(db.tables.oauth_tokens[1].revoked_at);
  assert.equal((await revoke.POST(form("/api/oauth/revoke", { token: "mta_nope" }))).status, OK);
  assert.equal((await swap({ grant_type: "refresh_token", refresh_token: b.refresh, client_id: b.id })).body.error, "invalid_grant");
});

test("Settings, Connected apps: each person lists and removes only their own, in this workspace", async () => {
  await connected("editor1");
  await connected("viewer1");
  await connected("owner2", OTHER);
  const call = (user: string | null, body: Record<string, unknown>) =>
    connections.POST(new Request(`${APP}/api/oauth/connections`, { method: "POST", headers: user ? { Authorization: `Bearer ${user}` } : {}, body: JSON.stringify(body) }));
  const list = async (user: string) => ((await (await call(user, { workspaceId: WS, action: "list" })).json()) as { apps: { id: string; name: string }[] }).apps;
  const mine = await list("editor1");
  assert.deepEqual(mine.map((a) => a.name), ["Claude"]);
  assert.equal(mine[0].id, db.tables.oauth_tokens.find((t) => t.user_id === "editor1")!.id);
  assert.equal((await list("viewer1")).length, 1);
  assert.equal((await call("owner2", { workspaceId: WS, action: "list" })).status, FORBIDDEN, "another workspace's owner");
  assert.equal((await call(null, { workspaceId: WS })).status, UNAUTHORIZED);

  const theirs = db.tables.oauth_tokens.find((t) => t.user_id === "viewer1")!;
  assert.equal((await call("editor1", { workspaceId: WS, action: "revoke", id: theirs.id })).status, NOT_FOUND, "not someone else's");
  assert.equal(theirs.revoked_at ?? null, null);
  const other = db.tables.oauth_tokens.find((t) => t.user_id === "owner2")!;
  assert.equal((await call("editor1", { workspaceId: WS, action: "revoke", id: other.id })).status, NOT_FOUND, "not another workspace's");
  assert.equal((await call("editor1", { workspaceId: WS, action: "revoke", id: mine[0].id })).status, OK);
  assert.deepEqual(await list("editor1"), []);
});

test("discovery routes: OAuth details, the protected resource and the Server Card", async () => {
  const as = (await (await asMeta.GET(new Request(`${APP}/.well-known/oauth-authorization-server`))).json()) as Record<string, string>;
  assert.equal(as.authorization_endpoint, `${APP}/connect`);
  const pr = (await (await prMeta.GET(new Request(`${APP}/.well-known/oauth-protected-resource/api/mcp`))).json()) as Record<string, unknown>;
  assert.equal(pr.resource, `${APP}/api/mcp`);
  const res = card.GET(new Request(`${APP}/api/mcp/server-card`));
  const body = (await res.json()) as { remotes: { url: string }[] };
  assert.equal(body.remotes[0].url, `${APP}/api/mcp`);
  const again = card.GET(new Request(`${APP}/api/mcp/server-card`, { headers: { "if-none-match": res.headers.get("etag") ?? "" } }));
  assert.equal(again.status, NOT_MODIFIED);
});
