// Composio holds the sign-in for the customer's own apps (Gmail, Outlook, HubSpot and the rest): the customer
// connects on Composio's hosted page, Composio keeps and refreshes the tokens, and every call goes through Composio
// with the workspace's connected account. Morning Telos keeps only the connected account's id
// (supabase/016_app_connections.sql).
// Copied from Omniscient's src/lib/composio/composio.ts and trimmed: no personal apps, and the proxy only sends JSON
// (it is used for one call at connect, to read the account's label).
//
// Not "server-only": the tests load it in plain Node. Nothing in this file reaches the browser (it reads
// process.env), and no secret of a connected account ever comes back from Composio.

/** The auth schemes Composio names (GET /api/v3.1/toolkits/<slug>). */
export type Scheme = "OAUTH2" | "OAUTH1" | "API_KEY" | "BASIC" | "BEARER_TOKEN";
/**
 * One toolkit on Composio. `managed`: Composio has its own app for it (no developer app for us to register), from
 * the toolkit's page on composio.dev (is_composio_managed). A toolkit without a managed app needs our own auth config,
 * set up once in Composio (our OAuth app, or an API key config for an app that only takes a key), with its id in
 * COMPOSIO_AUTH_CONFIG_<TOOLKIT>.
 */
export type ComposioTool = { toolkit: string; scheme: Scheme; managed: boolean };

type Env = Record<string, string | undefined>;
const env = (name: string, e: Env = process.env) => e[name]?.trim() ?? "";

export const composioKey = (e: Env = process.env) => env("COMPOSIO_API_KEY", e);
/** Apps work on this server: it has a Composio key. Without it, Settings says so and agents get no app tools. */
export const composioOn = (e: Env = process.env) => !!composioKey(e);
export const composioBase = (e: Env = process.env) => env("COMPOSIO_BASE_URL", e).replace(/\/+$/, "") || "https://backend.composio.dev";
/** An auth config set by hand (our own app for a toolkit), by toolkit. */
export const authConfigEnv = (toolkit: string, e: Env = process.env) => env(`COMPOSIO_AUTH_CONFIG_${toolkit.toUpperCase()}`, e);

/**
 * Whether a toolkit connects now: the server has a key, and Composio has its own app for the toolkit or we set our
 * own auth config (our OAuth app, or an API key config).
 */
export function connectable(t: ComposioTool | undefined, e: Env = process.env): boolean {
  if (!t || !composioKey(e)) return false;
  // Composio's own app, an API key the owner gives on Composio's page, or our own app set by hand.
  return t.managed || t.scheme === "API_KEY" || !!authConfigEnv(t.toolkit, e);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The workspace's own Composio user. Every connection is made for it and every call names it, and the server checks
 * an account belongs to it before saving or using one, so a workspace only ever reaches its own connections.
 */
export function composioUser(workspaceId: string): string {
  if (!UUID.test(workspaceId)) throw new Error("Not a workspace id.");
  return `mt_${workspaceId.toLowerCase()}`;
}

/** One person's own Composio user in a workspace, for their private inbox. The team's tools never use it. */
export function mailboxUser(workspaceId: string, userId: string): string {
  if (!UUID.test(userId)) throw new Error("Not a user id.");
  return `${composioUser(workspaceId)}_${userId.toLowerCase()}`;
}

/** The headers every call to Composio carries. */
export function composioHeaders(e: Env = process.env): Record<string, string> {
  return { "x-api-key": composioKey(e), "content-type": "application/json", accept: "application/json" };
}

/** Composio's own refusal (not the tool's answer), as its error body says it. */
export type ComposioFailure = { status: number; message: string; slug: string };

export function failureOf(status: number, body: unknown): ComposioFailure {
  const e = ((body as { error?: unknown } | null)?.error ?? body) as Record<string, unknown> | null;
  const message = typeof e?.message === "string" ? e.message : typeof body === "string" ? body.slice(0, 300) : `Composio answered ${status}.`;
  return { status, message: message.slice(0, 300), slug: typeof e?.slug === "string" ? e.slug : "" };
}

const SIGN_IN_GONE = [
  // Composio about the account itself: "Connected account is expired", "No active connected account found".
  /connected[ _-]?account.{0,80}(expired|revoked|inactive|not[ _-]?(active|found)|disabled|deleted|removed|failed)/i,
  /(expired|revoked|inactive|disabled|deleted|\bno( active)?) connected[ _-]?account/i,
  // The app about the sign-in: "Token has been expired or revoked", "The OAuth token used to make this call expired".
  /invalid[ _-]?grant|\binvalid_token\b|bad_refresh_token|account_inactive|invalid_session_id|expired_authentication|invalid authentication credentials/i,
  /(access|refresh|oauth( ?2(\.0)?)?|auth|authentication|authorization|bearer) ?token\b.{0,60}(expired|revoked|invalid|inactive)/i,
  /(expired|revoked|invalid) (access|refresh|oauth( ?2(\.0)?)?|auth|authentication|authorization|bearer) ?token/i,
  // A bare token, unless it's one for the next page of a list, an upload and the like.
  /(?<!(page|sync|next|cursor|upload|device|reset|invite|csrf)[ _-]?)token[ _](has |was |is )?(been )?(expired|revoked|inactive)/i,
  // Being told to sign in again: "Please reconnect your account", "Reauthentication required".
  /\bre-?(auth\b|authenticat|authoriz)|\breconnect (your|the|this) /i,
  /(connection|credentials?|authorization|grant) (has |have |was |is |are )?(been )?(expired|revoked|inactive|no longer valid)/i,
];
/**
 * A connection Composio can't use any more: the person revoked it, it expired, or it was removed. Says so about the
 * sign-in only, so "This coupon has expired" and "Event was deleted" stay that action's own answer.
 */
export const signInGone = (words: string) => SIGN_IN_GONE.some((r) => r.test(words));

export type Net = { fetcher?: typeof fetch; env?: Env };

/** One call to Composio's own endpoints. Throws with a short line; `status` says what Composio answered. */
export async function composioCall<T>(path: string, init: RequestInit & Net = {}): Promise<T> {
  const { fetcher = fetch, env: e, ...rest } = init;
  if (!composioKey(e)) throw Object.assign(new Error("Apps aren't set up on the server yet."), { status: 0 });
  const res = await fetcher(`${composioBase(e)}${path}`, { ...rest, headers: composioHeaders(e), signal: rest.signal ?? AbortSignal.timeout(15_000) });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const f = failureOf(res.status, body);
    throw Object.assign(new Error(res.status === 401 ? "Composio turned down the server's key." : `Composio: ${f.message}`), { status: res.status, slug: f.slug });
  }
  return body as T;
}

/**
 * One GET to the app's own API through Composio's proxy execute (POST /api/v3.1/tools/execute/proxy), signed with the
 * connected account. Returns the app's JSON answer, or throws. Used at connect to read the account's label.
 */
export async function proxyGet<T>(account: string, user: string, url: string, o: Net = {}): Promise<T> {
  const a = await composioCall<{ data?: unknown; status?: number }>("/api/v3.1/tools/execute/proxy", {
    ...o,
    method: "POST",
    body: JSON.stringify({ connected_account_id: account, user_id: user, endpoint: url, method: "GET" }),
  });
  const status = Number(a?.status) || 200;
  if (status >= 400) throw Object.assign(new Error(`It answered ${status}.`), { status });
  return (typeof a?.data === "string" ? JSON.parse(a.data) : a?.data) as T;
}
