// The MCP server's pure parts: OAuth checks (PKCE, return addresses, registration, the consent link), the server's
// discovery documents, the consent page's words and the JSON-RPC helpers. Copied from Omniscient's tests/mcp.test.ts.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { serverCard } from "../src/lib/mcp/discovery.ts";
import { errorResult, fail, INVALID_REQUEST, ok, textResult } from "../src/lib/mcp/protocol.ts";
import { CONNECT_WORDS, connectCan, connectQuery, readConnect } from "../src/lib/mcpConnect.ts";
import { authServerMetadata, challengeOk, newAccess, newClientId, newRefresh, pkceOk, PREFIX, readAuthorize, readRegistration, redirectOk, registerAllowed, resourceMetadata, returnHost, sha256 } from "../src/lib/oauth.ts";

const VERIFIER_MIN = 43;
const verifier = `${"a".repeat(VERIFIER_MIN)}-._~`;
const challenge = createHash("sha256").update(verifier).digest("base64url");
const LONG_NAME = 200;
const MAX_NAME = 80;
const PER_HOUR = 20;
const HOUR = 3_600_000;
const SECRET_CHARS = 43;
const CLIENT_CHARS = 24;
const HASH_CHARS = 64;
const CARD_MAX = 100;
const EDITOR_LINES = 4;
const DASHES = ["\u2013", "\u2014"];

test("PKCE: only the verifier that made the challenge passes, and only S256 is taken", () => {
  assert.equal(pkceOk(verifier, challenge), true);
  assert.equal(pkceOk("b".repeat(VERIFIER_MIN), challenge), false);
  assert.equal(pkceOk("short", createHash("sha256").update("short").digest("base64url")), false, "too short");
  assert.equal(challengeOk("S256", challenge), true);
  assert.equal(challengeOk("plain", challenge), false);
  assert.equal(challengeOk("S256", "x"), false);
});

test("return addresses: https, a local port or an app's own scheme; never javascript, data or a fragment", () => {
  ["https://claude.ai/api/mcp/auth_callback", "http://localhost:6274/cb", "http://127.0.0.1:33418", "cursor://anysphere.cursor-mcp/oauth/callback"].forEach((u) => assert.equal(redirectOk(u), true, u));
  ["http://evil.com/cb", "javascript:alert(1)", "data:text/html,hi", "https://claude.ai/cb#x", "not a url", "file:///etc/passwd"].forEach((u) => assert.equal(redirectOk(u), false, u));
  assert.equal(returnHost("https://claude.ai/api/mcp/auth_callback"), "claude.ai");
  assert.equal(returnHost("cursor://anysphere.cursor-mcp/x"), "anysphere.cursor-mcp");
});

test("registration takes a name on one line and good return addresses only", () => {
  assert.deepEqual(readRegistration({ client_name: "  Claude \n for  Work ", redirect_uris: ["https://claude.ai/cb"] }), { ok: true, name: "Claude for Work", uris: ["https://claude.ai/cb"] });
  assert.deepEqual(readRegistration({ redirect_uris: ["https://a.test/cb"] }), { ok: true, name: "An AI app", uris: ["https://a.test/cb"] });
  const long = readRegistration({ client_name: "x".repeat(LONG_NAME), redirect_uris: ["https://a.test/cb"] });
  assert.equal(long.ok && long.name.length, MAX_NAME);
  assert.equal(readRegistration({ client_name: "Bad", redirect_uris: ["http://evil.com"] }).ok, false);
  assert.equal(readRegistration({ client_name: "None" }).ok, false);
  assert.equal(readRegistration({ redirect_uris: ["https://a.test/1", "javascript:x"] }).ok, false, "one bad address refuses all");
});

test("one address may register 20 apps an hour", () => {
  const ip = `10.0.0.${Date.now()}`;
  const t = 1_000_000;
  const results = Array.from({ length: PER_HOUR + 1 }, () => registerAllowed(ip, t));
  assert.equal(results.filter(Boolean).length, PER_HOUR);
  assert.equal(registerAllowed(ip, t + HOUR + 1), true, "a new hour starts over");
});

test("the consent link must ask for a code with PKCE S256 and a good return address", () => {
  const good = { response_type: "code", client_id: "mtc_x", redirect_uri: "https://claude.ai/cb", code_challenge: challenge, code_challenge_method: "S256", state: "s1" };
  assert.deepEqual(readAuthorize(good), { ok: true, value: { clientId: "mtc_x", redirectUri: "https://claude.ai/cb", challenge, state: "s1" } });
  assert.equal(readAuthorize({ ...good, response_type: "token" }).ok, false);
  assert.equal(readAuthorize({ ...good, redirect_uri: "http://evil.com" }).ok, false);
  const plain = readAuthorize({ ...good, code_challenge_method: "plain" });
  assert.ok(!plain.ok && plain.error.includes("PKCE"));
  const noState = readAuthorize({ ...good, state: undefined });
  assert.equal(noState.ok && noState.value.state, null);
  const q = `?${new URLSearchParams(good)}`;
  assert.equal(connectQuery("/connect", q), q);
  assert.equal(connectQuery("/connect/", q), q);
  assert.equal(connectQuery("/connect", "?app=x"), null, "not an AI app's link");
  assert.equal(connectQuery("/settings", q), null);
  assert.equal(readConnect(q).ok, true);
});

test("the consent page says what the app can do by the person's role, in plain words", () => {
  assert.equal(connectCan("viewer").length, 1);
  assert.equal(connectCan("editor").length, EDITOR_LINES);
  assert.deepEqual(connectCan("owner"), connectCan("editor"));
  const words = [...connectCan("owner"), ...Object.values(CONNECT_WORDS).map((w) => (typeof w === "function" ? w("Claude", "Ana's Bakery") : w))];
  words.forEach((w) => assert.ok(!DASHES.some((d) => w.includes(d)), w));
  assert.equal(CONNECT_WORDS.acts("Claude", "Ana's Bakery"), "Claude will act as you in Ana's Bakery. It can:");
});

test("tokens look like Morning Telos tokens and are stored only as hashes", () => {
  const [client, access, refresh] = [newClientId(), newAccess(), newRefresh()];
  assert.ok(client.startsWith(PREFIX.client) && client.length === PREFIX.client.length + CLIENT_CHARS);
  assert.ok(access.startsWith(PREFIX.access) && access.length === PREFIX.access.length + SECRET_CHARS);
  assert.ok(refresh.startsWith(PREFIX.refresh) && refresh.length === PREFIX.refresh.length + SECRET_CHARS);
  assert.notEqual(newAccess(), access);
  assert.equal(sha256("x").length, HASH_CHARS);
});

test("discovery: the OAuth server, the protected resource and the Server Card all point at this app", () => {
  const o = "https://chat.morningtelos.com";
  const as = authServerMetadata(o);
  assert.equal(as.issuer, o);
  assert.equal(as.authorization_endpoint, `${o}/connect`);
  assert.equal(as.token_endpoint, `${o}/api/oauth/token`);
  assert.equal(as.registration_endpoint, `${o}/api/oauth/register`);
  assert.equal(as.revocation_endpoint, `${o}/api/oauth/revoke`);
  assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
  assert.deepEqual(resourceMetadata(o).authorization_servers, [o]);
  assert.equal(resourceMetadata(o).resource, `${o}/api/mcp`);
  const card = serverCard();
  assert.equal(card.remotes[0].url, `${o}/api/mcp`);
  assert.ok(card.description.length <= CARD_MAX);
});

test("JSON-RPC helpers", () => {
  assert.deepEqual(ok(1, { a: 1 }), { jsonrpc: "2.0", id: 1, result: { a: 1 } });
  assert.deepEqual(fail(undefined, INVALID_REQUEST, "x"), { jsonrpc: "2.0", id: null, error: { code: INVALID_REQUEST, message: "x" } });
  assert.deepEqual(errorResult("no"), { content: [{ type: "text", text: "no" }], isError: true });
  assert.equal(textResult({ a: 1 }, "Hi").content[0].text, 'Hi\n\n{"a":1}');
});
