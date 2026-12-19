// Logging in to an app for automations, from the Automations tab (POST /api/automations). The login is saved only in
// the workspace's own Activepieces project, never in our database.
//   loginForm       what the screen asks for, from the app's own login (an API key, a user and password, a few
//                   fields, or "Sign in with ..." for apps that use OAuth)
//   loginValue      the person's answers as Activepieces' login value, checked against the form
//   startOAuth      the link to the app's own sign-in page, with a sealed note (state) of the workspace, person and app.
//                   OAuth uses our own client id for that app (ACTIVEPIECES_OAUTH_APPS). Apps without one can't sign in yet.
//   finishOAuth     back from the app: check the note and the person (still an owner or admin), then Activepieces trades
//                   the code for a token and saves the login in the workspace's project.
// Pure: the session, keys and network come in as deps. Not "server-only".

import { openWith, sealWith, type Keyring } from "../sealing.ts";
import { atLeast, isRole } from "../workspace.ts";
import { arr, obj, str } from "./client.ts";
import { authOf, pieceName, saveConnection, shortName, type ConnectionInfo } from "./flows.ts";
import type { Session } from "./tenant.ts";

type J = Record<string, unknown>;

export type OAuthClient = { clientId: string; clientSecret: string };
/** ACTIVEPIECES_OAUTH_APPS: {"gmail": {"clientId": "...", "clientSecret": "..."}}. Bad JSON means none. */
export function oauthClients(raw: string | undefined): Record<string, OAuthClient> {
  try {
    const all = obj(JSON.parse(raw?.trim() || "{}"));
    return Object.fromEntries(
      Object.entries(all)
        .map(([k, v]) => [shortName(k), { clientId: str(obj(v).clientId).trim(), clientSecret: str(obj(v).clientSecret).trim() }] as const)
        .filter(([, v]) => v.clientId && v.clientSecret),
    );
  } catch {
    return {};
  }
}

export type Field = { key: string; label: string; secret: boolean; required: boolean; help: string; choices: string[] };
export type LoginForm = { app: string; name: string; logo: string; kind: "fields" | "oauth" | "none" | "unsupported"; type: string; help: string; fields: Field[]; oauthReady: boolean };

/** Activepieces' field types we show as a text box. */
const TEXT_TYPES = new Set(["SHORT_TEXT", "LONG_TEXT", "SECRET_TEXT", "NUMBER", "STATIC_DROPDOWN", "CHECKBOX"]);
const MAX_HELP = 600;
const field = (key: string, p: J): Field => ({ key, label: str(p.displayName) || key, secret: str(p.type) === "SECRET_TEXT", required: p.required !== false, help: str(p.description).slice(0, MAX_HELP), choices: arr(obj(p.options).options).map((o) => str(obj(o).value)).filter(Boolean) });

/** The login the screen shows for an app: OAuth when we have a client id for it, else the first kind we can show. */
export function loginForm(piece: J, clients: Record<string, OAuthClient>): LoginForm {
  const app = shortName(str(piece.name));
  const base = { app, name: str(piece.displayName), logo: str(piece.logoUrl), oauthReady: Boolean(clients[app]) };
  const auths = authOf(piece);
  if (!auths.length) return { ...base, kind: "none", type: "NO_AUTH", help: "", fields: [] };
  const oauth = auths.find((a) => str(a.type) === "OAUTH2");
  if (oauth && clients[app]) return { ...base, kind: "oauth", type: "OAUTH2", help: str(oauth.description).slice(0, MAX_HELP), fields: [] };
  const a = auths.find((x) => ["SECRET_TEXT", "BASIC_AUTH", "CUSTOM_AUTH"].includes(str(x.type)));
  if (!a) return { ...base, kind: "unsupported", type: str(oauth?.type ?? auths[0].type), help: "", fields: [] };
  const help = str(a.description).slice(0, MAX_HELP);
  if (str(a.type) === "SECRET_TEXT") return { ...base, kind: "fields", type: "SECRET_TEXT", help, fields: [{ key: "secret_text", label: str(a.displayName) || "API key", secret: true, required: true, help: "", choices: [] }] };
  if (str(a.type) === "BASIC_AUTH") return { ...base, kind: "fields", type: "BASIC_AUTH", help, fields: [field("username", { ...obj(a.username), type: "SHORT_TEXT" }), field("password", { ...obj(a.password), type: "SECRET_TEXT" })] };
  const props = Object.entries(obj(a.props)).map(([k, p]) => [k, obj(p)] as const);
  if (props.some(([, p]) => p.required === true && !TEXT_TYPES.has(str(p.type)))) return { ...base, kind: "unsupported", type: "CUSTOM_AUTH", help, fields: [] };
  return { ...base, kind: "fields", type: "CUSTOM_AUTH", help, fields: props.filter(([, p]) => TEXT_TYPES.has(str(p.type))).map(([k, p]) => field(k, p)) };
}

const MAX_VALUE = 4000;
/** The person's answers as Activepieces' login value, or a line saying what is missing. */
export function loginValue(form: LoginForm, answers: J): { ok: true; value: J } | { ok: false; error: string } {
  if (form.kind === "none") return { ok: true, value: { type: "NO_AUTH" } };
  if (form.kind !== "fields") return { ok: false, error: "This app can't be connected with a form." };
  const vals = Object.fromEntries(form.fields.map((f) => [f.key, typeof answers[f.key] === "string" ? (answers[f.key] as string).trim().slice(0, MAX_VALUE) : ""]));
  const missing = form.fields.find((f) => f.required && !vals[f.key]);
  if (missing) return { ok: false, error: `Fill in ${missing.label}.` };
  const bad = form.fields.find((f) => f.choices.length && vals[f.key] && !f.choices.includes(vals[f.key]));
  if (bad) return { ok: false, error: `Pick one of the choices for ${bad.label}.` };
  if (form.type === "SECRET_TEXT") return { ok: true, value: { type: "SECRET_TEXT", secret_text: vals.secret_text } };
  if (form.type === "BASIC_AUTH") return { ok: true, value: { type: "BASIC_AUTH", username: vals.username, password: vals.password } };
  return { ok: true, value: { type: "CUSTOM_AUTH", props: Object.fromEntries(Object.entries(vals).filter(([, v]) => v !== "")) } };
}

// ─────────────── OAuth ───────────────

const STATE_AAD = "automations-oauth";
/**
 * Trailing slashes on the app's address. Matches the "/" in "https://chat.example/", nothing in "https://chat.example".
 * https://regex101.com/?flavor=javascript&regex=%5C%2F%2B%24&testString=https%3A%2F%2Fchat.example%2F%0Ahttps%3A%2F%2Fchat.example
 */
const TRAILING_SLASHES = /\/+$/;
const callbackUrl = (origin: string) => `${origin.replace(TRAILING_SLASHES, "")}${OAUTH_CALLBACK}`;
export const OAUTH_STATE_TTL_MS = 900_000;
export const OAUTH_CALLBACK = "/api/automations/oauth";
type State = { ws: string; user: string; app: string; cv: string; exp: number };

export function signState(ring: Keyring, s: Omit<State, "exp">, now = Date.now()): string {
  return Buffer.from(sealWith(ring, JSON.stringify({ ...s, exp: now + OAUTH_STATE_TTL_MS }), STATE_AAD), "utf8").toString("base64url");
}
export function readState(ring: Keyring, raw: string, now = Date.now()): State | null {
  try {
    const s = obj(JSON.parse(openWith(ring, Buffer.from(raw, "base64url").toString("utf8"), STATE_AAD)));
    if (!str(s.ws) || !str(s.user) || !str(s.app) || typeof s.exp !== "number" || s.exp < now) return null;
    return { ws: str(s.ws), user: str(s.user), app: str(s.app), cv: str(s.cv), exp: s.exp };
  } catch {
    return null;
  }
}

/** The app's own sign-in page, coming back to OAUTH_CALLBACK with our sealed note. */
export async function startOAuth(o: { s: Session; piece: J; client: OAuthClient; origin: string; ring: Keyring; user: string; now?: number }): Promise<string> {
  const redirectUrl = callbackUrl(o.origin);
  const out = obj(await o.s.call({ method: "POST", path: "/v1/app-connections/oauth2/authorization-url", json: { pieceName: str(o.piece.name), pieceVersion: str(o.piece.version), projectId: o.s.projectId, clientId: o.client.clientId, redirectUrl } }));
  const url = new URL(str(out.authorizationUrl));
  if (url.protocol !== "https:") throw new Error("The app's sign-in page isn't https.");
  url.searchParams.set("state", signState(o.ring, { ws: o.s.workspaceId, user: o.user, app: shortName(str(o.piece.name)), cv: str(out.codeVerifier) }, o.now));
  return url.toString();
}

export type FinishDeps = {
  ring: Keyring;
  roleOf: (ws: string, user: string) => Promise<string | null>;
  session: (ws: string) => Promise<Session | null>;
  piece: (app: string) => Promise<J | null>;
  clients: Record<string, OAuthClient>;
  origin: string;
  now?: number;
};

export const CONNECT_MESSAGES = {
  expired: "That sign-in took too long or was already used. Try again.",
  denied: "The app said no, so nothing was connected.",
  adminsOnly: "Only owners and admins can connect apps.",
  notReady: "That app can't be connected yet.",
} as const;

/** Back from the app. Saves the login in the workspace's own project when every check passes. */
export async function finishOAuth(q: URLSearchParams, deps: FinishDeps): Promise<{ ok: true; ws: string; login: ConnectionInfo } | { ok: false; error: string; ws?: string }> {
  const state = readState(deps.ring, q.get("state") ?? "", deps.now);
  if (!state) return { ok: false, error: CONNECT_MESSAGES.expired };
  const code = q.get("code") ?? "";
  if (!code || q.get("error")) return { ok: false, error: CONNECT_MESSAGES.denied, ws: state.ws };
  const role = await deps.roleOf(state.ws, state.user);
  if (!isRole(role) || !atLeast(role, "admin")) return { ok: false, error: CONNECT_MESSAGES.adminsOnly, ws: state.ws };
  const client = deps.clients[state.app];
  const piece = pieceName(state.app) ? await deps.piece(state.app) : null;
  const auth = piece ? authOf(piece).find((a) => str(a.type) === "OAUTH2") : undefined;
  if (!client || !piece || !auth) return { ok: false, error: CONNECT_MESSAGES.notReady, ws: state.ws };
  const s = await deps.session(state.ws);
  if (!s || s.workspaceId !== state.ws) return { ok: false, error: CONNECT_MESSAGES.notReady, ws: state.ws };
  const value = {
    type: "OAUTH2",
    client_id: client.clientId,
    client_secret: client.clientSecret,
    code,
    scope: arr(auth.scope).map(str).join(" "),
    redirect_url: callbackUrl(deps.origin),
    props: {},
    ...(state.cv ? { code_challenge: state.cv } : {}),
    ...(str(auth.authorizationMethod) ? { authorization_method: str(auth.authorizationMethod) } : {}),
  };
  const login = await saveConnection(s, { app: state.app, displayName: str(piece.displayName), type: "OAUTH2", value });
  return { ok: true, ws: state.ws, login };
}
