// The apps the business connected on the Integrations page (Gmail, Google Sheets and the rest, through Composio), as
// steps in Telos's automations, so nobody connects the same app twice.
//
// Activepieces still runs the automation. A step in a connected app is an HTTP step that Telos can't write himself
// (http is in BLOCKED_APPS): it calls our own /api/automations/step with a sealed pass for one action in one
// automation, and we run the action on the workspace's connection. An automation that starts from a connected app has a
// webhook trigger that only we can call: Composio sends the event to /api/automations/event and we pass it on.
// src/lib/automations/appRuns.ts is the other half, for when a step or an event arrives.
// Pure, and safe in the browser (Team.tsx loads tools.ts): sealing and the database come in as deps.

import { AppSetupError, hiccup, toolsOf, type ActionOpts, type Conn, type JsonSchema } from "../composio/actions.ts";
import { inputsOf, toolkitOf } from "../composio/appAction.ts";
import { ALL_APPS, appArgs, appName, TOOLKITS } from "../composio/catalog.ts";
import { composioUser } from "../composio/composio.ts";
import { eventsOf, startEvent, stopEvent } from "../composio/events.ts";
import type { ConnRow } from "../composio/store.ts";
import { ApError, obj, str, type ApNet } from "./client.ts";
import { connectedStep, enginePiece, EVENT_HEADER, getLiveFlow, shortName, startValue, turnOff, turnOn, type ConnectionInfo } from "./flows.ts";
import type { Session } from "./tenant.ts";

type J = Record<string, unknown>;
type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

/** What a step's pass allows: one action, in one automation, for one workspace. */
export type StepPass = { ws: string; flow: string; toolkit: string; slug: string };
/** Which Composio trigger starts an automation that is on (supabase/057_automation_events.sql). */
export type Started = { flow_id: string; workspace_id: string; toolkit: string; trigger_id: string };

export type AppLink = {
  /** The workspace's app_connections rows (server only). */
  connections: (workspaceId: string) => Promise<ConnRow[]>;
  /** Whether this app connects on the Integrations page on this server. */
  connectable: (toolkit: string) => boolean;
  /** Where Activepieces reaches our step route, and where Composio reaches our event route. */
  stepUrl: string;
  eventUrl: string;
  seal: (pass: StepPass) => string;
  /** A new secret for an automation's webhook trigger. */
  secret: () => string;
  started: {
    get: (workspaceId: string, flowId: string) => Promise<Started | null>;
    save: (row: Started) => Promise<void>;
    remove: (workspaceId: string, flowId: string) => Promise<void>;
    /** How many automations a Composio trigger starts. */
    count: (triggerId: string) => Promise<number>;
  };
  net?: ActionOpts;
  log?: (message: string) => void;
};

export const STEP_HEADER = "x-telos-step";
/** Seconds Activepieces waits for our step route. The action itself gets 60. */
const STEP_TIMEOUT_S = 90;
const ACTIONS_LISTED = 40;
const MAX_ABOUT = 140;
/** The trigger's settings travel in a header, so they stay well under what servers take. */
const MAX_START = 4000;

/** Activepieces' names for apps that Composio names differently. */
const ALIASES: Readonly<Record<string, string>> = {
  "microsoft-outlook": "outlook",
  "microsoft-onedrive": "one_drive",
  "microsoft-sharepoint": "share_point",
  "microsoft-excel-365": "excel",
  "microsoft-onenote": "onenote",
  "microsoft-365-planner": "microsoft_planner",
  "microsoft-dynamics-crm": "dynamics365",
  "google-my-business": "google_business_profile",
  "zoho-crm": "zoho",
  "lead-connector": "highlevel_location",
};

/**
 * The toolkit when this app is used through the Integrations page. Null for an app Composio doesn't have, one that
 * doesn't connect on this server, one still in beta (chat only), one whose own login does more in automations (keyed), or one this business already logged in to for automations.
 */
export function kitFor(app: string, link: AppLink | undefined, logins: ConnectionInfo[]): string | null {
  const name = shortName(app.trim().toLowerCase());
  const kit = toolkitOf(ALIASES[name] ?? name);
  if (!link || !kit || TOOLKITS[kit].keyed || TOOLKITS[kit].beta || !link.connectable(kit) || logins.some((l) => l.app === name)) return null;
  return kit;
}

/** The app's name the way Telos writes it: "google-sheets" and "googlesheets" both work, "help_scout" is help-scout. */
const nameOf = (toolkit: string) => toolkit.split("_").join("-");
/** Where the owner connects an app for the whole team. */
export const INTEGRATIONS_PATH = "/integrations";

const plain = (e: unknown, toolkit: string): string => (e instanceof AppSetupError ? e.message : `${appName(toolkit)} didn't answer. Try again in a moment.`);
const said = (e: unknown, toolkit: string) => new ApError(0, "APP", plain(e, toolkit));

async function connOf(ws: string, toolkit: string, link: AppLink): Promise<Checked<Conn>> {
  const row = (await link.connections(ws)).find((r) => r.workspace_id === ws && r.toolkit === toolkit);
  if (!row) return { ok: false, error: `${appName(toolkit)} isn't connected yet. Ask the owner to connect it on the Integrations page (connect_app has the link).` };
  if (row.status !== "active") return { ok: false, error: `${appName(toolkit)} needs to be connected again on the Integrations page.` };
  return { ok: true, value: { toolkit, account: row.composio_account, user: composioUser(ws) } };
}

// ─────────────── for list_apps ───────────────

const matches = (words: string[], ...text: string[]) => words.every((w) => text.join(" ").toLowerCase().includes(w));
const wordsOf = (q: string) => q.toLowerCase().split(" ").filter(Boolean);

/** Connected-page apps that match the words, the connected ones first. */
export async function searchKits(ws: string, q: string, link: AppLink, logins: ConnectionInfo[]) {
  const on = new Set((await link.connections(ws)).filter((r) => r.workspace_id === ws && r.status === "active").map((r) => r.toolkit));
  return ALL_APPS.filter((a) => kitFor(a.toolkit, link, logins) && matches(wordsOf(q), a.toolkit, a.name))
    .map((a) => ({ app: nameOf(a.toolkit), name: a.name, connected: on.has(a.toolkit) }))
    .sort((a, b) => Number(b.connected) - Number(a.connected));
}

/** One app's triggers and actions, or with part, that one's fields. */
export async function kitDetails(ws: string, toolkit: string, o: { part: string; query: string }, link: AppLink): Promise<Checked<J>> {
  const conn = await connOf(ws, toolkit, link);
  try {
    const [events, all] = await Promise.all([eventsOf(toolkit, link.net), toolsOf(toolkit, link.net)]);
    const tools = all.filter((t) => t.kind !== "blocked");
    const app = { app: nameOf(toolkit), name: appName(toolkit), connected: conn.ok, ...(conn.ok ? {} : { note: conn.error }) };
    const slug = o.part.trim().toUpperCase();
    if (slug) {
      const ev = events.find((e) => e.slug === slug);
      if (ev) return { ok: true, value: { ...app, trigger: ev.slug, about: ev.description, fields: inputsOf(ev.config), gives: inputsOf(ev.gives), use: "A later step reads these as {{trigger['output'].body.<field>}}." } };
      const t = tools.find((x) => x.slug === slug);
      if (!t) return { ok: false, error: `${appName(toolkit)} has no trigger or action called ${slug}.` };
      return { ok: true, value: { ...app, action: t.slug, about: t.description, fields: inputsOf(t.input), use: "A later step reads what it returns as {{step_1['output'].body.<field>}}." } };
    }
    const short = (x: { slug: string; name: string; description: string }) => ({ name: x.slug, label: x.name, about: x.description.slice(0, MAX_ABOUT) });
    const words = wordsOf(o.query);
    const hits = tools.filter((t) => matches(words, t.slug, t.name, t.description));
    return { ok: true, value: { ...app, note: `${conn.ok ? "" : `${conn.error} `}Ask again with part to see one trigger's or action's fields.${hits.length > ACTIONS_LISTED ? " Narrow the actions with query." : ""}`, triggers: events.map(short), actions: hits.slice(0, ACTIONS_LISTED).map(short) } };
  } catch (e) {
    return { ok: false, error: plain(e, toolkit) };
  }
}

// ─────────────── for build_flow ───────────────

const missingIn = (s: JsonSchema, input: J) => (s.required ?? []).filter((k) => input[k] === undefined || input[k] === null || input[k] === "");

export type KitStep = { app: string; name: string; input: J; label: string };

/**
 * One trigger or action in a connected app, checked, as the Activepieces step that reaches it. A step's pass names its
 * automation, so passFor adds it once the automation has an id.
 */
export async function resolveKitStep(s: KitStep, toolkit: string, kind: "trigger" | "action", where: string, o: { ws: string; base: string; net?: ApNet; link: AppLink }): Promise<Checked<J>> {
  const conn = await connOf(o.ws, toolkit, o.link);
  if (!conn.ok) return { ok: false, error: `${where}: ${conn.error}` };
  const slug = s.name.toUpperCase();
  const none = { ok: false as const, error: `${where}: ${appName(toolkit)} has no ${kind} called ${s.name} that can be used. Check list_apps with this app.` };
  const missing = (keys: string[]) => ({ ok: false as const, error: `${where}: fill in ${keys.join(", ")}.` });
  try {
    if (kind === "trigger") {
      const ev = (await eventsOf(toolkit, o.link.net)).find((e) => e.slug === slug);
      if (!ev) return none;
      const left = missingIn(ev.config, s.input);
      if (left.length) return missing(left);
      const headerValue = startValue(o.link.secret(), { app: toolkit, action: slug, config: s.input });
      if (headerValue.length > MAX_START) return { ok: false, error: `${where}: the settings are too long.` };
      const input = { authType: "header", authFields: { headerName: EVENT_HEADER, headerValue } };
      const settings = { ...(await enginePiece(o.base, "webhook", o.net)), input, propertySettings: {}, triggerName: "catch_webhook" };
      return { ok: true, value: { type: "PIECE_TRIGGER", valid: true, displayName: s.label, settings } };
    }
    const t = (await toolsOf(toolkit, o.link.net)).find((x) => x.slug === slug);
    if (!t || t.kind === "blocked") return none;
    const left = missingIn(t.input, s.input);
    if (left.length) return missing(left);
    const input = { method: "POST", url: `${o.link.stepUrl}?${new URLSearchParams({ app: toolkit, action: slug })}`, headers: {}, queryParams: {}, authType: "NONE", authFields: {}, body_type: "json", body: { data: appArgs(toolkit, slug, s.input) }, timeout: STEP_TIMEOUT_S, followRedirects: false, failureMode: "continue_none" };
    const settings = { ...(await enginePiece(o.base, "http", o.net)), input, propertySettings: {}, actionName: "send_request", errorHandlingOptions: {} };
    return { ok: true, value: { type: "PIECE", valid: true, displayName: s.label, settings } };
  } catch (e) {
    if (e instanceof ApError) throw e;
    return { ok: false, error: `${where}: ${plain(e, toolkit)}` };
  }
}

/** The step with its pass for this automation. Any step that isn't in a connected app comes back as it is. */
export function withPass(step: J, ws: string, flowId: string, link: AppLink | undefined): J {
  const settings = obj(step.settings);
  const at = connectedStep(settings);
  if (!at || !link || str(step.type) !== "PIECE") return step;
  return { ...step, settings: { ...settings, input: { ...obj(settings.input), headers: { [STEP_HEADER]: link.seal({ ws, flow: flowId, toolkit: at.app, slug: at.action }) } } } };
}

// ─────────────── on and off ───────────────

/** Stops Composio watching for an automation, unless another automation starts from the same trigger. */
async function stop(ws: string, flowId: string, link: AppLink): Promise<void> {
  const row = await link.started.get(ws, flowId);
  if (!row) return;
  await link.started.remove(ws, flowId);
  await release(row.trigger_id, link);
}
async function release(triggerId: string, link: AppLink): Promise<void> {
  if (await link.started.count(triggerId)) return;
  // It may be gone already, like when the app was disconnected.
  await stopEvent(triggerId, link.net).catch((e: unknown) => link.log?.(`Composio trigger wasn't removed: ${e instanceof Error ? e.message : String(e)}`));
}

/** Has Composio watch for what starts this automation. A trigger it replaces is stopped. */
async function start(ws: string, flow: J, link: AppLink): Promise<void> {
  const flowId = str(flow.id);
  const at = connectedStep(obj(obj(obj(flow.version).trigger).settings));
  if (!at) return stop(ws, flowId, link);
  const conn = await connOf(ws, at.app, link);
  if (!conn.ok) throw new ApError(0, "APP", conn.error);
  const before = await link.started.get(ws, flowId);
  const triggerId = await startEvent(conn.value, at.action, at.config, link.eventUrl, link.net).catch((e: unknown) => {
    // Composio says why a filter or setting is wrong; an outage says only that the app didn't answer.
    throw e instanceof AppSetupError || hiccup(e) ? said(e, at.app) : new ApError(0, "APP", `${appName(at.app)} couldn't start this automation. ${e instanceof Error ? e.message : ""}`.trim());
  });
  await link.started.save({ flow_id: flowId, workspace_id: ws, toolkit: at.app, trigger_id: triggerId });
  if (before && before.trigger_id !== triggerId) await release(before.trigger_id, link);
}

/** Turns an automation on, and has Composio watch for what starts it. When it can't, the automation goes back off. */
export async function switchOn(s: Session, id: unknown, link?: AppLink): Promise<J> {
  const on = await turnOn(s, id);
  if (!link) return on;
  try {
    await start(s.workspaceId, await getLiveFlow(s, id), link);
    return on;
  } catch (e) {
    await turnOff(s, id);
    throw e;
  }
}

export async function switchOff(s: Session, id: unknown, link?: AppLink): Promise<J> {
  const off = await turnOff(s, id);
  if (link) await stop(s.workspaceId, str(off.id), link);
  return off;
}

/** After an automation is deleted: nothing watches for it any more. */
export const forget = async (s: Session, flowId: string, link?: AppLink): Promise<void> => (link ? stop(s.workspaceId, flowId, link) : undefined);

/** After an app is connected again: the automations it starts are watched on the new connection. */
export async function restart(s: Session, flowIds: string[], link: AppLink): Promise<void> {
  await Promise.all(flowIds.map(async (id) => start(s.workspaceId, await getLiveFlow(s, id), link)));
}
