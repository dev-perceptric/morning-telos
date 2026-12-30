// Building and testing one automation (an Activepieces flow) from Telos's plan: a trigger and up to 10 app steps.
// checkSpec cleans what Telos sent, resolveSpec checks it against the apps (each app, trigger and action exists, each
// login is this workspace's own and for that app, and every required field is filled), and buildFlow writes it to the
// flow's draft with Activepieces' flow operations (UPDATE_TRIGGER, ADD_ACTION). A draft never runs on its own: only
// turnOn (flows.ts) puts it live, after the owner's approval.
// A step in an app connected on the Integrations page is checked and written by apps.ts.
// Pure: the session and the network come in as deps. Not "server-only".

import { kitFor, resolveKitStep, withPass, type AppLink } from "./apps.ts";
import { ApError, arr, obj, str, type ApNet } from "./client.ts";
import { appDetails, BLOCKED_ACTIONS, flowOp, getFlow, getRun, pieceName, RUNNING, shortName, stepsOf, type ConnectionInfo } from "./flows.ts";
import type { Session } from "./tenant.ts";

type J = Record<string, unknown>;
type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

export const MAX_STEPS = 10;
const MAX_NAME = 100;
const MAX_INPUT_CHARS = 20_000;
/** Step names in Activepieces: the trigger is "trigger", the steps "step_1", "step_2" and on. */
export const TRIGGER_NAME = "trigger";
export const stepName = (i: number) => `step_${i + 1}`;

export type StepSpec = { app: string; name: string; connection: string | null; input: J; label: string };
export type FlowSpec = { title: string; trigger: StepSpec; steps: StepSpec[] };

/**
 * Underscores in an action name, for its label. Matches the "_" in "send_email", nothing in "email".
 * https://regex101.com/?flavor=javascript&regex=_&testString=send_email%0Aemail
 */
const UNDERSCORES = /_/g;
/** How many of an app's triggers or actions an error lists. */
const LISTED = 30;
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function stepSpec(v: unknown, kind: "trigger" | "action", where: string): Checked<StepSpec> {
  const o = obj(v);
  const app = pieceName(o.app);
  if (!app) return { ok: false, error: `${where}: pick an app from list_apps. Apps that reach any address or database can't be used.` };
  const name = text(o[kind], MAX_NAME);
  if (!name) return { ok: false, error: `${where}: add the ${kind} name from list_apps.` };
  if (BLOCKED_ACTIONS.has(name)) return { ok: false, error: `${where}: ${name} can't be used. Pick one of the app's own actions.` };
  const input = obj(o.input);
  if (JSON.stringify(input).length > MAX_INPUT_CHARS) return { ok: false, error: `${where}: the input is too long.` };
  const connection = o.connection === undefined || o.connection === null || o.connection === "" ? null : text(o.connection, MAX_NAME);
  return { ok: true, value: { app, name, connection, input, label: text(o.label, MAX_NAME) || name.replace(UNDERSCORES, " ") } };
}

/** Cleans build_flow's input: a title, a trigger and 1 to 10 steps. */
export function checkSpec(input: J): Checked<FlowSpec> {
  const title = text(input.title, MAX_NAME);
  if (!title) return { ok: false, error: "Give the automation a short title." };
  const trigger = stepSpec(input.trigger, "trigger", "trigger");
  if (!trigger.ok) return trigger;
  const raw = arr(input.steps);
  if (!raw.length || raw.length > MAX_STEPS) return { ok: false, error: `Add 1 to ${MAX_STEPS} steps.` };
  const steps = raw.map((s, i) => stepSpec(s, "action", stepName(i)));
  const bad = steps.find((s) => !s.ok);
  if (bad && !bad.ok) return bad;
  return { ok: true, value: { title, trigger: trigger.value, steps: steps.map((s) => (s as { value: StepSpec }).value) } };
}

/** Field types that are only text on screen, never filled in. */
const NOT_FIELDS = new Set(["MARKDOWN"]);

/** Required fields the step left out. */
export function missingFields(props: J, input: J): string[] {
  return Object.entries(props)
    .map(([k, p]) => [k, obj(p)] as const)
    .filter(([k, p]) => k !== "auth" && p.required === true && p.defaultValue === undefined && !NOT_FIELDS.has(str(p.type)))
    .filter(([k]) => input[k] === undefined || input[k] === null || input[k] === "")
    .map(([k]) => k);
}

type Resolved = { title: string; trigger: J; actions: J[] };
/** Whose automation it is, and the apps connected on the Integrations page. */
export type Owner = { ws: string; link: AppLink };

async function resolveStep(s: StepSpec, kind: "trigger" | "action", where: string, base: string, net: ApNet | undefined, logins: ConnectionInfo[], owner?: Owner): Promise<Checked<J>> {
  const kit = kitFor(s.app, owner?.link, logins);
  if (owner && kit) return resolveKitStep(s, kit, kind, where, { ...owner, base, net });
  const piece = await appDetails(base, s.app, net);
  if (!piece) return { ok: false, error: `${where}: ${shortName(s.app)} isn't an app we have. Check list_apps.` };
  const list = obj(kind === "trigger" ? piece.triggers : piece.actions);
  const def = obj(list[s.name]);
  if (!str(def.name)) return { ok: false, error: `${where}: ${shortName(s.app)} has no ${kind} called ${s.name}. It has: ${Object.keys(list).filter((k) => !BLOCKED_ACTIONS.has(k)).slice(0, LISTED).join(", ")}.` };
  const needsLogin = def.requireAuth !== false && piece.auth !== undefined && piece.auth !== null;
  const input: J = { ...s.input };
  delete input.auth;
  if (needsLogin) {
    const login = logins.find((c) => c.externalId === s.connection && c.app === shortName(s.app));
    if (!login) return { ok: false, error: `${where}: ${shortName(s.app)} needs a login. Use one from list_apps (connected logins), or ask the owner to connect it with connect_app.` };
    input.auth = `{{connections['${login.externalId}']}}`;
  }
  const missing = missingFields(obj(def.props), input);
  if (missing.length) return { ok: false, error: `${where}: fill in ${missing.join(", ")}.` };
  const settings = { pieceName: s.app, pieceVersion: str(piece.version), input, propertySettings: {}, ...(kind === "trigger" ? { triggerName: s.name } : { actionName: s.name, errorHandlingOptions: {} }) };
  return { ok: true, value: { type: kind === "trigger" ? "PIECE_TRIGGER" : "PIECE", valid: true, displayName: s.label, settings } };
}

/** Checks the plan against the apps and this workspace's own logins. */
export async function resolveSpec(spec: FlowSpec, base: string, logins: ConnectionInfo[], net?: ApNet, owner?: Owner): Promise<Checked<Resolved>> {
  const all = await Promise.all([resolveStep(spec.trigger, "trigger", "trigger", base, net, logins, owner), ...spec.steps.map((s, i) => resolveStep(s, "action", stepName(i), base, net, logins, owner))]);
  const bad = all.find((r) => !r.ok);
  if (bad && !bad.ok) return bad;
  const [trigger, ...actions] = all.map((r) => (r as { value: J }).value);
  return { ok: true, value: { title: spec.title, trigger: { ...trigger, name: TRIGGER_NAME }, actions: actions.map((a, i) => ({ ...a, name: stepName(i) })) } };
}

/** Writes the plan to a new flow, or over an existing flow's draft. Returns the flow. */
export async function buildFlow(s: Session, r: Resolved, flowId: string | null, link?: AppLink): Promise<J> {
  const start = flowId ? await getFlow(s, flowId) : obj(await s.call({ method: "POST", path: "/v1/flows", json: { displayName: r.title, projectId: s.projectId } }));
  if (str(start.projectId) !== s.projectId) throw new ApError(0, "OTHER_PROJECT", "That automation isn't in this workspace.");
  const id = str(start.id);
  const old = stepsOf(obj(obj(start.version).trigger)).map((x) => x.name);
  if (old.length) await flowOp(s, id, "DELETE_ACTION", { names: old });
  if (flowId) await flowOp(s, id, "CHANGE_NAME", { displayName: r.title });
  const afterTrigger = await flowOp(s, id, "UPDATE_TRIGGER", r.trigger);
  return r.actions.reduce<Promise<J>>(async (prev, action, i) => {
    await prev;
    return flowOp(s, id, "ADD_ACTION", { parentStep: i === 0 ? TRIGGER_NAME : stepName(i - 1), action: withPass(action, s.workspaceId, id, link) });
  }, Promise.resolve(afterTrigger));
}

// ─────────────── testing ───────────────

export type StepResult = { step: string; status: string; output: string };
const MAX_OUTPUT = 600;
const clip = (v: unknown) => {
  const t = typeof v === "string" ? v : JSON.stringify(v ?? null);
  return t.length > MAX_OUTPUT ? `${t.slice(0, MAX_OUTPUT)}...` : t;
};

/** A web call's output without its headers, which can hold a secret and mean nothing to the owner. */
function withoutHeaders(output: unknown): unknown {
  const { headers, ...rest } = obj(output);
  return headers === undefined ? output : rest;
}

/** What one step did in a run: its status, and its output or error, cut short. */
export function stepOutcome(run: J, step: string): StepResult {
  const st = obj(obj(run.steps)[step]);
  const failed = str(st.status) === "FAILED";
  return { step, status: str(st.status) || str(run.status), output: clip(failed ? (st.errorMessage ?? withoutHeaders(st.output)) : withoutHeaders(st.output)) };
}

export type Waiting = { sleep: (ms: number) => Promise<void>; pollMs: number; maxMs: number };

async function untilDone(s: Session, runId: string, w: Waiting, waited = 0): Promise<J> {
  const run = await getRun(s, runId);
  if (!RUNNING.has(str(run.status)) || waited >= w.maxMs) return run;
  await w.sleep(w.pollMs);
  return untilDone(s, runId, w, waited + w.pollMs);
}

/**
 * Tests each step of the flow's newest version once, in order, for real, the way the Activepieces editor does. With a
 * sample, the trigger's output is set to it first. Stops at the first step that doesn't succeed.
 */
export async function testFlow(s: Session, id: string, sample: J | null, w: Waiting): Promise<StepResult[]> {
  const f = sample ? await flowOp(s, id, "SAVE_SAMPLE_DATA", { stepName: TRIGGER_NAME, payload: sample, type: "OUTPUT" }) : await getFlow(s, id);
  const v = obj(f.version);
  const steps = stepsOf(obj(v.trigger));
  const run = async (i: number, done: StepResult[]): Promise<StepResult[]> => {
    if (i >= steps.length) return done;
    const started = obj(await s.call({ method: "POST", path: "/v1/sample-data/test-step", json: { projectId: s.projectId, flowVersionId: str(v.id), stepName: steps[i].name } }));
    if (str(started.projectId) !== s.projectId) throw new ApError(0, "OTHER_PROJECT", "That run isn't in this workspace.");
    const result = stepOutcome(await untilDone(s, str(started.id), w), steps[i].name);
    const all = [...done, result];
    return result.status === "SUCCEEDED" ? run(i + 1, all) : all;
  };
  return run(0, []);
}
