// The OAuth checks the consent page (/connect) and the server share: return addresses, PKCE challenges and the
// sign-in link's query. Pure and free of node imports, so the screen can load it (src/lib/oauth.ts re-exports it).

// An S256 challenge: 43 base64url characters (a SHA-256 hash). Accepts "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", refuses "short".
// https://regex101.com/?regex=%5E%5BA-Za-z0-9_-%5D%7B43%7D%24&flags=&testString=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM%0Ashort
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

/** True when the app asked for PKCE the only way we take it: S256 and a well-formed challenge. */
export const challengeOk = (method: unknown, challenge: unknown) => method === "S256" && typeof challenge === "string" && CHALLENGE.test(challenge);

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];
const BAD_SCHEMES = ["javascript:", "data:", "file:", "vbscript:"];
// An app's own scheme, like "cursor:" or "vscode:". Accepts "cursor:", refuses "1bad:" and "a b:".
// https://regex101.com/?regex=%5E%5Ba-z%5D%5Ba-z0-9%2B.-%5D*%3A%24&flags=&testString=cursor%3A%0A1bad%3A
const APP_SCHEME = /^[a-z][a-z0-9+.-]*:$/;

/** Apps may send people back to https addresses, a local port, or their own app scheme (like cursor://). */
export function redirectOk(uri: string) {
  try {
    const u = new URL(uri);
    if (u.hash) return false;
    if (u.protocol === "https:") return true;
    if (u.protocol === "http:") return LOCAL_HOSTS.includes(u.hostname);
    return APP_SCHEME.test(u.protocol) && !BAD_SCHEMES.includes(u.protocol);
  } catch {
    return false;
  }
}

/** The host a return address goes to, for the consent page ("You'll go back to claude.ai"). */
export function returnHost(uri: string): string {
  try {
    const u = new URL(uri);
    return u.host || u.protocol.slice(0, -1);
  } catch {
    return uri;
  }
}

/** Checks the consent page's query: what the app asked for, or why the link is bad. Shared with the screen. */
export type AuthorizeRequest = { clientId: string; redirectUri: string; challenge: string; state: string | null };
const MAX_STATE = 1000;
export function readAuthorize(q: Record<string, unknown>): { ok: true; value: AuthorizeRequest } | { ok: false; error: string } {
  const bad = { ok: false as const, error: "This connection link isn't valid. Start again from the app." };
  if (q.response_type !== "code" || typeof q.client_id !== "string" || !q.client_id || typeof q.redirect_uri !== "string" || !redirectOk(q.redirect_uri)) return bad;
  if (!challengeOk(q.code_challenge_method, q.code_challenge)) return { ok: false, error: "The app must use PKCE with S256. Start again from the app." };
  const state = typeof q.state === "string" ? q.state.slice(0, MAX_STATE) : null;
  return { ok: true, value: { clientId: q.client_id, redirectUri: q.redirect_uri, challenge: q.code_challenge as string, state } };
}
