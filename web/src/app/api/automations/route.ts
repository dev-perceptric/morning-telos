import * as Sentry from "@sentry/nextjs";
import { forget, kitFor, switchOff, switchOn } from "@/lib/automations/apps";
import { ApError } from "@/lib/automations/client";
import { loginForm, loginValue, startOAuth } from "@/lib/automations/connect";
import { deleteFlow, allApps, appDetails, listConnections, removeConnection, saveConnection, searchApps, flowInfo, getFlow, listRuns } from "@/lib/automations/flows";
import { appLink, automationsBase, oauthApps, sessionOf } from "@/lib/automations/server";
import { AUTOMATION_MESSAGES } from "@/lib/automations/tenant";
import { testFlow } from "@/lib/automations/build";
import { flowsWithRuns } from "@/lib/automations/tools";
import { automationDeps } from "@/lib/teamTools";
import { envKeyring } from "@/lib/sealing";
import { adminClient, appOrigin, roleGate } from "@/lib/serverAuth";
import { NEEDS, type Action } from "@/lib/workspace";

// The Automations tab (src/components/Automations.tsx). POST { workspaceId, action, ... }. Every call reaches
// Activepieces only as this workspace's own user, in its own project (src/lib/automations/tenant.ts).
//   overview     members: the automations with their last run, and the app logins
//   apps         members: apps that match { q }
//   form         owners and admins: what logging in to { app } asks for. kind "integrations" for an app that connects
//                once for the whole team, on the Integrations page
//   connect      owners and admins: { app, answers } saves the login in the workspace's project
//   oauth        owners and admins: { app } answers with the app's own sign-in page (back at /api/automations/oauth)
//   disconnect   owners and admins: { id } removes a login
//   flow         members: one automation with its steps and its last runs { flowId }
//   turn_on, turn_off, delete  editors: { flowId }. The person's own click is the approval.
//   test         editors: { flowId, sample? } runs each step once, for real. The person's own click is the approval.
export const dynamic = "force-dynamic";
// A test waits for each step.
export const maxDuration = 300;

const NEED: Record<string, Action> = { overview: "viewApps", flow: "viewApps", apps: "viewApps", form: "connectApps", connect: "connectApps", oauth: "connectApps", disconnect: "connectApps", turn_on: "approve", turn_off: "approve", delete: "approve", test: "approve" };
const APPS_SHOWN = 40;
const RUNS_SHOWN = 5;

function log(message: string) {
  console.error(message);
  Sentry.captureMessage(message, { level: "warning", tags: { area: "automations" } });
}

const reply = (body: Record<string, unknown>, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const action = typeof body.action === "string" && Object.hasOwn(NEED, body.action) ? body.action : null;
  if (!action) return reply({ error: "Unknown action." }, 404);
  const { gate } = roleGate(request, body.workspaceId);
  const who = await gate(NEEDS[NEED[action]]);
  if (!who.ok) return reply({ error: who.status === 403 && NEED[action] === "connectApps" ? "Only owners and admins can connect apps." : who.error }, who.status);
  const ws = body.workspaceId as string;
  const base = automationsBase();
  if (!base) return action === "overview" ? reply({ on: false, flows: [], logins: [] }) : reply({ error: AUTOMATION_MESSAGES.off }, 503);
  const db = adminClient();
  if (!db) return reply({ error: "Add SUPABASE_SECRET_KEY to the server's settings." }, 500);

  const link = appLink(db, log);

  try {
    if (action === "overview") {
      const s = await sessionOf(db, ws, false);
      if (!s) return reply({ on: true, flows: [], logins: [] });
      const [flows, logins] = await Promise.all([flowsWithRuns(s), listConnections(s)]);
      return reply({ on: true, flows, logins });
    }
    if (action === "apps") {
      const clients = oauthApps();
      const found = searchApps(await allApps(base), typeof body.q === "string" ? body.q : "", APPS_SHOWN);
      return reply({ apps: found.map((a) => ({ ...a, oauthReady: Boolean(clients[a.app]) })) });
    }
    const piece = action === "form" || action === "connect" || action === "oauth" ? await appDetails(base, body.app) : null;
    if ((action === "form" || action === "connect" || action === "oauth") && !piece) return reply({ error: "That app can't be connected." }, 404);
    if (action === "form") {
      const form = loginForm(piece!, oauthApps());
      return reply({ form: kitFor(form.app, link, []) ? { ...form, kind: "integrations", help: "", fields: [] } : form });
    }
    if (action === "connect") {
      const form = loginForm(piece!, oauthApps());
      const value = loginValue(form, (body.answers ?? {}) as Record<string, unknown>);
      if (!value.ok) return reply({ error: value.error }, 400);
      const s = await sessionOf(db, ws, true);
      if (!s) return reply({ error: AUTOMATION_MESSAGES.off }, 503);
      const login = await saveConnection(s, { app: form.app, displayName: form.name, type: form.type, value: value.value });
      return reply({ login });
    }
    if (action === "oauth") {
      const client = oauthApps()[loginForm(piece!, {}).app];
      if (!client) return reply({ error: "This app's sign-in isn't set up yet. Ask Morning Telos to add it." }, 400);
      const s = await sessionOf(db, ws, true);
      if (!s) return reply({ error: AUTOMATION_MESSAGES.off }, 503);
      return reply({ url: await startOAuth({ s, piece: piece!, client, origin: appOrigin(request), ring: envKeyring(), user: who.userId }) });
    }
    const s = await sessionOf(db, ws, false);
    if (!s) return reply({ error: "That wasn't found." }, 404);
    if (action === "disconnect") {
      await removeConnection(s, body.id);
      return reply({ ok: true });
    }
    if (action === "flow") {
      const [f, runs] = await Promise.all([getFlow(s, body.flowId), listRuns(s, { flowId: String(body.flowId), limit: RUNS_SHOWN })]);
      return reply({ flow: flowInfo(f), runs });
    }
    if (action === "test") {
      const id = flowInfo(await getFlow(s, body.flowId)).id;
      const sample = body.sample && typeof body.sample === "object" && !Array.isArray(body.sample) ? (body.sample as Record<string, unknown>) : null;
      const steps = await testFlow(s, id, sample, automationDeps(db, log).wait);
      return reply({ ok: steps.length > 0 && steps.every((x) => x.status === "SUCCEEDED"), steps });
    }
    if (action === "delete") {
      const id = flowInfo(await getFlow(s, body.flowId)).id;
      await deleteFlow(s, id);
      await forget(s, id, link);
      return reply({ ok: true });
    }
    const f = flowInfo(action === "turn_on" ? await switchOn(s, body.flowId, link) : await switchOff(s, body.flowId, link));
    return reply({ flow: { id: f.id, on: f.on } });
  } catch (e) {
    if (e instanceof ApError && e.status > 0 && e.status < 500) return reply({ error: `Activepieces said: ${e.message}` }, 400);
    if (e instanceof ApError && e.status === 0 && e.code !== "UNREACHABLE") return reply({ error: e.message }, 400);
    log(`Automations ${action} for workspace ${ws} failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 400));
    return reply({ error: AUTOMATION_MESSAGES.failed }, 502);
  }
}
