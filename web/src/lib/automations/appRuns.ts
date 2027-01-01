// When an automation that uses a connected app runs (src/lib/automations/apps.ts builds it):
//   runStep      Activepieces calls POST /api/automations/step with the step's sealed pass and inputs. We run that one
//                action on the workspace's own connection and answer with what the app returned.
//   passEvent    Composio calls POST /api/automations/event, signed, when something happens in an app. We pass it on
//                to each automation it starts, once.
// Pure: the database, sealing and the network come in as deps. Not "server-only", so the tests load it.

import { createHmac, timingSafeEqual } from "node:crypto";
import { AppSetupError, needsReconnect, runTool, toolsOf, type ActionOpts } from "../composio/actions.ts";
import { appArgs, appName } from "../composio/catalog.ts";
import { composioUser } from "../composio/composio.ts";
import { TRIGGER_EVENT } from "../composio/events.ts";
import type { ConnRow } from "../composio/store.ts";
import type { Started, StepPass } from "./apps.ts";
import { apCall, ApError, obj, str, type ApNet } from "./client.ts";
import { EVENT_HEADER, getFlow, getLiveFlow, isApId } from "./flows.ts";
import type { Session } from "./tenant.ts";

type J = Record<string, unknown>;
export type Answer = { status: number; body: J };

const OK = 200;
const BAD = 400;
const UNAUTHORIZED = 401;
const FORBIDDEN = 403;
const MISSING = 404;
const CONFLICT = 409;
const APP_FAILED = 502;
const SERVER_ERROR = 500;
const MAX_LOG = 300;
const errText = (e: unknown) => String((e as Error)?.message ?? e).slice(0, MAX_LOG);
const no = (status: number, error: string): Answer => ({ status, body: { error } });

export type StepDeps = {
  /** Opens a pass. Throws when we didn't make it. */
  open: (sealed: string) => string;
  session: (workspaceId: string) => Promise<Session | null>;
  connections: (workspaceId: string) => Promise<ConnRow[]>;
  /** The workspace's plan or trial has ended. */
  ended: (workspaceId: string) => Promise<boolean>;
  markReconnect: (workspaceId: string, toolkit: string, why: string, account: string) => Promise<void>;
  net?: ActionOpts;
  log?: (message: string) => void;
};

function passOf(sealed: string | null, open: StepDeps["open"]): StepPass | null {
  try {
    const p = obj(JSON.parse(open(sealed ?? "")));
    const pass = { ws: str(p.ws), flow: str(p.flow), toolkit: str(p.toolkit), slug: str(p.slug) };
    return Object.values(pass).every(Boolean) ? pass : null;
  } catch {
    return null;
  }
}

/** Whether the automation the pass is for is still there, in this workspace. */
async function stillThere(pass: StepPass, deps: StepDeps): Promise<boolean> {
  const s = await deps.session(pass.ws);
  if (!s || s.workspaceId !== pass.ws) return false;
  return getFlow(s, pass.flow).then(
    () => true,
    (e: unknown) => {
      if (e instanceof ApError && (e.status === MISSING || e.status === FORBIDDEN || e.code === "OTHER_PROJECT")) return false;
      throw e;
    },
  );
}

/** Runs one step. A change is never tried again here: an email that may have gone out must not go out twice. */
export async function runStep(sealed: string | null, args: unknown, deps: StepDeps): Promise<Answer> {
  const pass = passOf(sealed, deps.open);
  if (!pass) return no(UNAUTHORIZED, "This step isn't allowed.");
  const { ws, toolkit, slug } = pass;
  const name = appName(toolkit);
  if (!(await stillThere(pass, deps))) return no(MISSING, "This automation was deleted.");
  if (await deps.ended(ws)) return no(FORBIDDEN, "Your plan has ended. Pick a plan in Settings to run automations again.");
  const row = (await deps.connections(ws)).find((r) => r.workspace_id === ws && r.toolkit === toolkit);
  if (!row || row.status !== "active") return no(CONFLICT, `Connect ${name} ${row ? "again " : ""}on the Integrations page.`);
  try {
    const t = (await toolsOf(toolkit, deps.net)).find((x) => x.slug === slug);
    if (!t || t.kind === "blocked") return no(FORBIDDEN, `${name} can't run this action any more.`);
    const data = await runTool({ toolkit, account: row.composio_account, user: composioUser(ws) }, slug, appArgs(toolkit, slug, obj(args)), { ...deps.net, ...(t.kind === "write" ? { tries: 1 } : {}) });
    return { status: OK, body: data && typeof data === "object" && !Array.isArray(data) ? (data as J) : { data } };
  } catch (e) {
    if (needsReconnect(e)) await deps.markReconnect(ws, toolkit, errText(e), row.composio_account).catch((x: unknown) => deps.log?.(`Reconnect wasn't saved: ${errText(x)}`));
    if (!(e instanceof AppSetupError)) deps.log?.(`Automation step ${slug} for workspace ${ws} failed: ${errText(e)}`);
    return e instanceof AppSetupError ? no(BAD, e.message) : no(APP_FAILED, `${name} didn't answer.`);
  }
}

// ─────────────── events ───────────────

const TOLERANCE_S = 300;
const MS = 1000;
export type EventHeaders = { id: string; timestamp: string; signature: string };

/** Composio's signature: "v1," and the base64 HMAC-SHA256 of "<id>.<timestamp>.<body>", at most 5 minutes old. */
export function signedByComposio(h: EventHeaders, body: string, secret: string, now = Date.now()): boolean {
  const at = Number(h.timestamp);
  if (!secret || !h.id || !Number.isFinite(at) || Math.abs(now / MS - at) > TOLERANCE_S) return false;
  const want = Buffer.from(createHmac("sha256", secret).update(`${h.id}.${h.timestamp}.${body}`).digest("base64"));
  return h.signature
    .split(" ")
    .filter((s) => s.startsWith("v1,"))
    .map((s) => Buffer.from(s.slice("v1,".length)))
    .some((got) => got.length === want.length && timingSafeEqual(got, want));
}

export type EventDeps = {
  /** The project's webhook secret. fresh: ask Composio again, for when it changed. */
  secret: (fresh: boolean) => Promise<string>;
  startedBy: (triggerId: string) => Promise<Started[]>;
  /** Marks an event as passed on to an automation. False when it already was. */
  claim: (flowId: string, eventId: string) => Promise<boolean>;
  unclaim: (flowId: string, eventId: string) => Promise<void>;
  session: (workspaceId: string) => Promise<Session | null>;
  ended: (workspaceId: string) => Promise<boolean>;
  /** ACTIVEPIECES_URL. */
  base: string;
  net?: ApNet;
  log?: (message: string) => void;
  now?: () => number;
};

/** Starts one automation with the event. Nothing happens when it is off or gone. */
async function startFlow(row: Started, eventId: string, data: J, deps: EventDeps): Promise<void> {
  if (!isApId(row.flow_id) || (await deps.ended(row.workspace_id))) return;
  const s = await deps.session(row.workspace_id);
  if (!s || s.workspaceId !== row.workspace_id) return;
  if (!(await deps.claim(row.flow_id, eventId))) return;
  try {
    const flow = await getLiveFlow(s, row.flow_id);
    if (str(flow.status) !== "ENABLED") return;
    const fields = obj(obj(obj(obj(obj(flow.version).trigger).settings).input).authFields);
    await apCall(deps.base, { method: "POST", path: `/v1/webhooks/${row.flow_id}`, headers: { [EVENT_HEADER]: str(fields.headerValue) }, json: data }, deps.net);
  } catch (e) {
    if (e instanceof ApError && e.status === MISSING) return;
    // Composio sends it again, so this automation must be able to take it then.
    await deps.unclaim(row.flow_id, eventId);
    throw e;
  }
}

/** One webhook call from Composio. A 500 makes Composio send it again. */
export async function passEvent(h: EventHeaders, body: string, deps: EventDeps): Promise<Answer> {
  const now = deps.now?.() ?? Date.now();
  const ok = signedByComposio(h, body, await deps.secret(false), now) || signedByComposio(h, body, await deps.secret(true), now);
  if (!ok) return no(UNAUTHORIZED, "Not signed by Composio.");
  let event: J;
  try {
    event = obj(JSON.parse(body));
  } catch {
    return no(BAD, "Not JSON.");
  }
  const meta = obj(event.metadata);
  if (event.type !== TRIGGER_EVENT || !str(meta.trigger_id)) return { status: OK, body: { ok: true } };
  const user = str(meta.user_id);
  const rows = (await deps.startedBy(str(meta.trigger_id))).filter((r) => !user || user === composioUser(r.workspace_id));
  const done = await Promise.allSettled(rows.map((r) => startFlow(r, h.id, obj(event.data), deps)));
  const failed = done.filter((r) => r.status === "rejected");
  failed.forEach((r) => deps.log?.(`An app event didn't reach its automation: ${errText(r.reason)}`));
  return failed.length ? no(SERVER_ERROR, "Try again.") : { status: OK, body: { ok: true } };
}
