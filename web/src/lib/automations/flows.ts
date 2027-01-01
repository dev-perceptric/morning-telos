// What Telos and the Automations tab do in a workspace's own Activepieces project: the apps (pieces), app logins
// (app connections), automations (flows) and their runs. Every call goes through the workspace's own Session
// (tenant.ts), and every flow, run or login Activepieces hands back is checked to be in that workspace's project, on
// top of Activepieces' own check.
//
// Only app steps are built (no code steps), and apps that can reach any address or database are left out, because
// Activepieces runs every workspace's steps on the same server.
// Pure: the session and the network come in as deps. Not "server-only".

import { createHash } from "node:crypto";
import { apCall, ApError, arr, obj, str, type ApNet } from "./client.ts";
import type { Session } from "./tenant.ts";

type J = Record<string, unknown>;

// ─────────────── apps ───────────────

export const PIECE_PREFIX = "@activepieces/piece-";
/**
 * Apps Telos never uses: they can call any address, server or database, including ones on our own private network.
 * tests/automations.test.ts checks build_flow refuses them.
 */
export const BLOCKED_APPS: ReadonlySet<string> = new Set(["http", "graphql", "soap", "sftp", "ftp", "ssh", "postgres", "mysql", "microsoft-sql-server", "mongodb", "redis", "smtp", "imap", "snowflake", "clickhouse", "mcp", "subflows", "connections", "store"]);
/** Actions that send any request the step asks for. Never used. */
export const BLOCKED_ACTIONS: ReadonlySet<string> = new Set(["custom_api_call"]);

/** "gmail" for "@activepieces/piece-gmail". */
export const shortName = (piece: string) => (piece.startsWith(PIECE_PREFIX) ? piece.slice(PIECE_PREFIX.length) : piece);
/**
 * A short app name, lowercase words with dashes. Matches "google-sheets", rejects "../x" and "Gmail".
 * https://regex101.com/?flavor=javascript&regex=%5E%5Ba-z0-9%5D%2B(%3F%3A-%5Ba-z0-9%5D%2B)*%24&testString=google-sheets%0A..%2Fx
 */
const APP_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** "@activepieces/piece-gmail" for "gmail" or "@activepieces/piece-gmail"; null for anything else or a blocked app. */
export function pieceName(app: unknown): string | null {
  const a = typeof app === "string" ? shortName(app.trim().toLowerCase()) : "";
  if (!APP_NAME.test(a) || a.length > MAX_APP_NAME || BLOCKED_APPS.has(a)) return null;
  return `${PIECE_PREFIX}${a}`;
}
const MAX_APP_NAME = 80;

export type AuthKind = "OAUTH2" | "SECRET_TEXT" | "BASIC_AUTH" | "CUSTOM_AUTH" | "NO_AUTH" | "OTHER";
export type AppSummary = { app: string; name: string; description: string; auth: AuthKind[]; logo: string; categories: string[] };

const authKind = (t: string): AuthKind => (["OAUTH2", "SECRET_TEXT", "BASIC_AUTH", "CUSTOM_AUTH"].includes(t) ? (t as AuthKind) : "OTHER");
/** The ways an app's login works. A piece has none, one, or a list. */
export function authOf(piece: J): J[] {
  const a = piece.auth;
  if (a === undefined || a === null) return [];
  return (Array.isArray(a) ? a : [a]).map(obj).filter((x) => str(x.type));
}
const kinds = (piece: J): AuthKind[] => {
  const list = authOf(piece).map((a) => authKind(str(a.type)));
  return list.length ? list : ["NO_AUTH"];
};

const PIECES_TTL_MS = 3_600_000;
let pieces: { at: number; list: AppSummary[] } | null = null;
const pieceCache = new Map<string, { at: number; piece: J }>();

/** Every app Activepieces has (the same for every workspace: no customer data), kept for an hour. */
export async function allApps(base: string, net?: ApNet, now = Date.now()): Promise<AppSummary[]> {
  if (pieces && now - pieces.at < PIECES_TTL_MS) return pieces.list;
  const list = arr(await apCall(base, { method: "GET", path: "/v1/pieces" }, net))
    .map(obj)
    .filter((p) => str(p.name).startsWith(PIECE_PREFIX) && !BLOCKED_APPS.has(shortName(str(p.name))))
    .map((p) => ({ app: shortName(str(p.name)), name: str(p.displayName), description: str(p.description), auth: kinds(p), logo: str(p.logoUrl), categories: arr(p.categories).map(str) }));
  pieces = { at: now, list };
  return list;
}

/**
 * Runs of spaces between search words. Matches the "  " in "send  email", nothing in "email".
 * https://regex101.com/?flavor=javascript&regex=%5Cs%2B&testString=send%20%20email
 */
const SPACES = /\s+/;
/** How well an app matches: its name starts with the words, has them, or its description has them. */
const RANK = { start: 0, name: 1, description: 2, none: 3 } as const;

/** Apps that match the words, best first: the app's name, then its description. */
export function searchApps(list: AppSummary[], q: string, limit: number): AppSummary[] {
  const words = q.toLowerCase().split(SPACES).filter(Boolean);
  if (!words.length) return list.slice(0, limit);
  const score = (a: AppSummary) => {
    const name = `${a.app} ${a.name}`.toLowerCase();
    if (words.every((w) => name.includes(w))) return name.startsWith(words[0]) || a.name.toLowerCase().startsWith(words[0]) ? RANK.start : RANK.name;
    if (words.every((w) => `${name} ${a.description} ${a.categories.join(" ")}`.toLowerCase().includes(w))) return RANK.description;
    return RANK.none;
  };
  return list
    .map((a, i) => ({ a, i, s: score(a) }))
    .filter((x) => x.s < RANK.none)
    .sort((x, y) => x.s - y.s || x.i - y.i)
    .slice(0, limit)
    .map((x) => x.a);
}

/** One app with its triggers, actions and login, kept for an hour. Null for an unknown or blocked app. */
export async function appDetails(base: string, app: unknown, net?: ApNet, now = Date.now()): Promise<J | null> {
  const name = pieceName(app);
  if (!name) return null;
  const kept = pieceCache.get(name);
  if (kept && now - kept.at < PIECES_TTL_MS) return kept.piece;
  try {
    const piece = obj(await apCall(base, { method: "GET", path: `/v1/pieces/${name}` }, net));
    pieceCache.set(name, { at: now, piece });
    return piece;
  } catch (e) {
    if (e instanceof ApError && e.status === NOT_FOUND) return null;
    throw e;
  }
}
const NOT_FOUND = 404;

const engineCache = new Map<string, { at: number; piece: J }>();
/**
 * The http or webhook piece's name and version, for the steps we write ourselves (apps.ts). Telos can't pick http:
 * pieceName refuses it.
 */
export async function enginePiece(base: string, app: "http" | "webhook", net?: ApNet, now = Date.now()): Promise<{ pieceName: string; pieceVersion: string }> {
  const name = `${PIECE_PREFIX}${app}`;
  const kept = engineCache.get(name);
  const piece = kept && now - kept.at < PIECES_TTL_MS ? kept.piece : obj(await apCall(base, { method: "GET", path: `/v1/pieces/${name}` }, net));
  engineCache.set(name, { at: now, piece });
  return { pieceName: name, pieceVersion: str(piece.version) };
}

/** For tests: forget the kept apps. */
export const resetAppCacheForTests = () => {
  pieces = null;
  pieceCache.clear();
  engineCache.clear();
};

// ─────────────── ids ───────────────

/**
 * An Activepieces id. Matches "kG3DjOwt6X3G6h4O0cmTx", rejects "../flows" and "".
 * https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9_-%5D%7B8%2C64%7D%24&testString=kG3DjOwt6X3G6h4O0cmTx%0A..%2Fflows
 */
const AP_ID = /^[A-Za-z0-9_-]{8,64}$/;
export const isApId = (v: unknown): v is string => typeof v === "string" && AP_ID.test(v);

/** Throws unless a thing Activepieces sent back is in this workspace's own project. */
function mine<T extends J>(s: Session, thing: T, what: string): T {
  if (str(thing.projectId) !== s.projectId) throw new ApError(0, "OTHER_PROJECT", `That ${what} isn't in this workspace.`);
  return thing;
}

// ─────────────── app logins ───────────────

export type ConnectionInfo = { id: string; externalId: string; app: string; name: string; status: string };
const connectionOf = (c: J): ConnectionInfo => ({ id: str(c.id), externalId: str(c.externalId), app: shortName(str(c.pieceName)), name: str(c.displayName), status: str(c.status) });

const MAX_LIST = 100;
const BASE36 = 36;
export async function listConnections(s: Session): Promise<ConnectionInfo[]> {
  const page = obj(await s.call({ method: "GET", path: "/v1/app-connections", query: { projectId: s.projectId, limit: MAX_LIST } }));
  return arr(page.data)
    .map(obj)
    .filter((c) => str(c.projectId) === s.projectId)
    .map(connectionOf);
}

/** Saves an app login in this workspace's project. value is Activepieces' own login value for its auth type. */
export async function saveConnection(s: Session, o: { app: string; displayName: string; type: string; value: J }): Promise<ConnectionInfo> {
  const name = pieceName(o.app);
  if (!name) throw new ApError(0, "BAD_APP", "That app can't be connected.");
  const externalId = `${shortName(name)}-${Date.now().toString(BASE36)}`;
  const saved = obj(await s.call({ method: "POST", path: "/v1/app-connections", json: { externalId, displayName: o.displayName, pieceName: name, projectId: s.projectId, type: o.type, value: o.value } }));
  return connectionOf(mine(s, saved, "login"));
}

export async function removeConnection(s: Session, id: unknown): Promise<void> {
  if (!isApId(id)) throw new ApError(0, "BAD_ID", "That login wasn't found.");
  mine(s, obj(await s.call({ method: "GET", path: `/v1/app-connections/${id}` })), "login");
  await s.call({ method: "DELETE", path: `/v1/app-connections/${id}` });
}

// ─────────────── automations ───────────────

/** kit: the step runs on an app from the Integrations page, and not on a login kept for automations only. */
export type StepInfo = { name: string; app: string; action: string; label: string; kit?: true };
export type FlowInfo = { id: string; name: string; on: boolean; published: boolean; unpublishedChanges: boolean; trigger: StepInfo | null; steps: StepInfo[]; updated: string };

/** The header Composio's events reach an automation with. Its value is startValue(). */
export const EVENT_HEADER = "x-telos-event";
type Start = { app: string; action: string; config: J };
/**
 * What starts an automation from a connected app, kept in the secret that its webhook trigger checks. Activepieces
 * drops any field it doesn't know, so this is the one place in the trigger that can hold it.
 */
export const startValue = (secret: string, start: Start) => `${secret}.${encodeURIComponent(JSON.stringify(start))}`;
/** The trigger or action in a connected app behind a step that apps.ts wrote, or null for any other step. */
export function connectedStep(settings: J): Start | null {
  const input = obj(settings.input);
  const auth = obj(input.authFields);
  try {
    if (str(settings.pieceName) === `${PIECE_PREFIX}http`) {
      const q = new URL(str(input.url)).searchParams;
      return { app: q.get("app") ?? "", action: q.get("action") ?? "", config: {} };
    }
    if (str(auth.headerName) !== EVENT_HEADER) return null;
    const value = str(auth.headerValue);
    const start = obj(JSON.parse(decodeURIComponent(value.slice(value.indexOf(".") + 1))));
    return { app: str(start.app), action: str(start.action), config: obj(start.config) };
  } catch {
    return null;
  }
}
/** The step's app and action, the connected app's own when it has one. */
function faceOf(settings: J, action: string): { app: string; action: string; kit?: true } {
  const at = connectedStep(settings);
  return at ? { app: at.app, action: at.action, kit: true } : { app: shortName(str(settings.pieceName)), action };
}

/** The trigger and its steps, in order. */
export function stepsOf(trigger: J): StepInfo[] {
  const chain = (at: J, depth: number): J[] => (str(at.name) && depth < MAX_STEPS_READ ? [at, ...chain(obj(at.nextAction), depth + 1)] : []);
  return chain(obj(trigger.nextAction), 0).map((at) => {
    const st = obj(at.settings);
    return { name: str(at.name), ...faceOf(st, str(st.actionName) || str(at.type)), label: str(at.displayName) };
  });
}
const MAX_STEPS_READ = 50;

export function flowInfo(f: J): FlowInfo {
  const v = obj(f.version);
  const t = obj(v.trigger);
  const ts = obj(t.settings);
  const published = Boolean(str(f.publishedVersionId));
  return {
    id: str(f.id),
    name: str(v.displayName) || "Untitled",
    on: str(f.status) === "ENABLED",
    published,
    unpublishedChanges: published && str(v.state) === "DRAFT",
    trigger: str(ts.pieceName) ? { name: str(t.name), ...faceOf(ts, str(ts.triggerName)), label: str(t.displayName) } : null,
    steps: stepsOf(t),
    updated: str(f.updated),
  };
}

/** Notes Activepieces keeps beside a step. They change on their own, or when a step is tested, and never change what runs. */
const SIDE_NOTES = new Set(["sampleData", "valid", "lastUpdatedDate"]);
const inOrder = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(inOrder) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => !SIDE_NOTES.has(k)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, inOrder(x)])) : v;
/** A short fingerprint of what a flow's newest version does: its trigger and steps, with their settings. */
export const fingerprint = (f: J): string => createHash("sha256").update(JSON.stringify(inOrder(obj(obj(f.version).trigger)))).digest("hex");

export async function listFlows(s: Session): Promise<J[]> {
  const page = obj(await s.call({ method: "GET", path: "/v1/flows", query: { projectId: s.projectId, limit: MAX_LIST } }));
  return arr(page.data)
    .map(obj)
    .filter((f) => str(f.projectId) === s.projectId);
}

export async function getFlow(s: Session, id: unknown): Promise<J> {
  if (!isApId(id)) throw new ApError(0, "BAD_ID", "That automation wasn't found. Check list_flows for its id.");
  return mine(s, obj(await s.call({ method: "GET", path: `/v1/flows/${id}` })), "automation");
}

/** One change to a flow (Activepieces' flow operations, like CHANGE_STATUS). Checks the flow first. */
export async function flowOp(s: Session, id: string, type: string, request: J): Promise<J> {
  await getFlow(s, id);
  return mine(s, obj(await s.call({ method: "POST", path: `/v1/flows/${id}`, json: { type, request } })), "automation");
}

export async function deleteFlow(s: Session, id: unknown): Promise<void> {
  const f = await getFlow(s, id);
  await s.call({ method: "DELETE", path: `/v1/flows/${str(f.id)}` });
}

/** Turns a flow on: publishes its newest version when it has unpublished changes, else switches it on. */
/** The flow with the version that runs. getFlow gives the draft, which can hold a change that was never turned on. */
export async function getLiveFlow(s: Session, id: unknown): Promise<J> {
  const f = await getFlow(s, id);
  const live = str(f.publishedVersionId);
  if (!live || str(obj(f.version).id) === live) return f;
  return obj(await s.call({ method: "GET", path: `/v1/flows/${str(f.id)}`, query: { versionId: live } }));
}
export async function turnOn(s: Session, id: unknown): Promise<J> {
  const f = await getFlow(s, id);
  const v = obj(f.version);
  if (str(v.state) === "DRAFT" || !str(f.publishedVersionId)) return flowOp(s, str(f.id), "LOCK_AND_PUBLISH", { status: "ENABLED" });
  return flowOp(s, str(f.id), "CHANGE_STATUS", { status: "ENABLED" });
}

export const turnOff = async (s: Session, id: unknown): Promise<J> => flowOp(s, str((await getFlow(s, id)).id), "CHANGE_STATUS", { status: "DISABLED" });

// ─────────────── runs ───────────────

export type RunInfo = { id: string; flowId: string; status: string; started: string; finished: string; failedStep: string | null; test: boolean };
const runInfo = (r: J): RunInfo => ({ id: str(r.id), flowId: str(r.flowId), status: str(r.status), started: str(r.startTime) || str(r.created), finished: str(r.finishTime), failedStep: str(obj(r.failedStep).name) || null, test: str(r.environment) === "TESTING" });

export async function listRuns(s: Session, o: { flowId?: string; limit: number }): Promise<RunInfo[]> {
  if (o.flowId !== undefined) await getFlow(s, o.flowId);
  const page = obj(await s.call({ method: "GET", path: "/v1/flow-runs", query: { projectId: s.projectId, flowId: o.flowId, limit: o.limit } }));
  return arr(page.data)
    .map(obj)
    .filter((r) => str(r.projectId) === s.projectId)
    .map(runInfo);
}

export async function getRun(s: Session, id: unknown): Promise<J> {
  if (!isApId(id)) throw new ApError(0, "BAD_ID", "That run wasn't found.");
  return mine(s, obj(await s.call({ method: "GET", path: `/v1/flow-runs/${id}` })), "run");
}

/** Run statuses that are still going. */
export const RUNNING = new Set(["QUEUED", "RUNNING", "SCHEDULED", "PAUSED"]);
