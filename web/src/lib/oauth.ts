import { createHash, randomBytes } from "node:crypto";
import { redirectOk } from "./oauthCheck.ts";

export { challengeOk, readAuthorize, redirectOk, returnHost, type AuthorizeRequest } from "./oauthCheck.ts";

// OAuth 2.1 for MCP apps (Claude, ChatGPT, Cursor): public clients, PKCE with S256, dynamic client registration.
// Copied from Omniscient's src/lib/oauth.ts, without its scopes: a Morning Telos token can do what its person's role
// can, and every tool checks that role again on each call (src/lib/mcp/tools.ts). Pure, so it can be tested.

export const SCOPE = "mcp";
const HOUR = 3_600_000;
const DAY = 86_400_000;
const REFRESH_DAYS = 30;
/** A one-time code lasts 10 minutes. */
export const CODE_TTL = 600_000;
/** An access token lasts an hour; the app renews it with its refresh token. */
export const ACCESS_TTL = HOUR;
/** A refresh token lasts 30 days from its last use, so a connection nobody uses for a month ends. */
export const REFRESH_TTL = REFRESH_DAYS * DAY;
/** Two renewals this close together are an app retrying, not a copied token. */
export const REUSE_GRACE = 30_000;

/** What each token starts with, so a leaked one is easy to spot. */
export const PREFIX = { client: "mtc_", access: "mta_", refresh: "mtr_" } as const;
const CLIENT_ID_BYTES = 18;
const SECRET_BYTES = 32;

/** Registrations per address per hour, so nobody can fill the client table. In memory, per server. */
const REGISTER_PER_HOUR = 20;
const MAX_TRACKED = 10_000;
const registered = new Map<string, { at: number; n: number }>();
export function registerAllowed(ip: string, now = Date.now()) {
  const h = registered.get(ip);
  if (!h || now - h.at > HOUR) {
    registered.set(ip, { at: now, n: 1 });
    if (registered.size > MAX_TRACKED) [...registered].filter(([, v]) => now - v.at > HOUR).forEach(([k]) => registered.delete(k));
    return true;
  }
  h.n += 1;
  return h.n <= REGISTER_PER_HOUR;
}

export const token = (bytes = SECRET_BYTES) => randomBytes(bytes).toString("base64url");
export const newClientId = () => `${PREFIX.client}${token(CLIENT_ID_BYTES)}`;
export const newAccess = () => `${PREFIX.access}${token()}`;
export const newRefresh = () => `${PREFIX.refresh}${token()}`;
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const b64sha = (s: string) => createHash("sha256").update(s).digest("base64url");

// A PKCE verifier (RFC 7636): 43 to 128 of letters, digits and - . _ ~. Accepts "a".repeat(43), refuses "short" and "a b".
// https://regex101.com/?regex=%5E%5BA-Za-z0-9._~-%5D%7B43%2C128%7D%24&flags=&testString=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa%0Ashort
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
/** True when the verifier matches the challenge the app sent at the start. */
export const pkceOk = (verifier: string, challenge: string) => VERIFIER.test(verifier) && b64sha(verifier) === challenge;
const MAX_NAME = 80;
// Runs of spaces, tabs and line breaks, to keep a name on one line. Matches "   " and "\t" in "Claude   for\tWork".
// https://regex101.com/?regex=%5Cs%2B&flags=g&testString=Claude%20%20%20for%09Work
const SPACES = /\s+/g;
const MAX_URIS = 10;
const MAX_URI = 2000;

/** A registration's name and return addresses, cleaned, or why it can't be taken. */
export function readRegistration(body: Record<string, unknown>): { ok: true; name: string; uris: string[] } | { ok: false; error: string } {
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u): u is string => typeof u === "string" && u.length <= MAX_URI).slice(0, MAX_URIS) : [];
  if (!uris.length || !uris.every(redirectOk)) return { ok: false, error: "Send redirect_uris: https addresses, a localhost port, or an app scheme." };
  const raw = typeof body.client_name === "string" ? body.client_name.replace(SPACES, " ").trim() : "";
  return { ok: true, name: raw ? raw.slice(0, MAX_NAME) : "An AI app", uris };
}

export const OAUTH_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, MCP-Protocol-Version",
};

/** An OAuth error reply. */
const BAD_REQUEST = 400;
export const oauthError = (error: string, description: string, status = BAD_REQUEST) => Response.json({ error, error_description: description }, { status, headers: { ...OAUTH_CORS, "Cache-Control": "no-store" } });

/** The OAuth server's details (RFC 8414), at /.well-known/oauth-authorization-server. The consent page is /connect. */
export function authServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/connect`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    revocation_endpoint: `${origin}/api/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [SCOPE],
    service_documentation: "https://morningtelos.com",
  };
}

/** What /.well-known/oauth-protected-resource says about /api/mcp (RFC 9728). */
export function resourceMetadata(origin: string) {
  return { resource: `${origin}/api/mcp`, authorization_servers: [origin], scopes_supported: [SCOPE], bearer_methods_supported: ["header"], resource_name: "Morning Telos", resource_documentation: "https://morningtelos.com" };
}

