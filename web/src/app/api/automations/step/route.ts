import * as Sentry from "@sentry/nextjs";
import { runStep } from "@/lib/automations/appRuns";
import { STEP_HEADER } from "@/lib/automations/apps";
import { stepDeps } from "@/lib/automations/server";
import { adminClient } from "@/lib/serverAuth";

// One step of a running automation, in an app connected on the Integrations page. Our Activepieces calls it with the
// step's sealed pass, which names the workspace, the automation and the one action it allows (runStep in
// src/lib/automations/appRuns.ts). There is no signed-in person here: the owner's approval was turning the automation on.
export const dynamic = "force-dynamic";
/** Seconds one step may take. */
export const maxDuration = 90;

const MAX_BODY = 1_000_000;
const HTTP = { tooBig: 413, bad: 400, failed: 500 } as const;

function log(message: string) {
  console.error(message);
  Sentry.captureMessage(message, { level: "warning", tags: { area: "automations" } });
}
const reply = (body: Record<string, unknown>, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const db = adminClient();
  if (!db) return reply({ error: "Add SUPABASE_SECRET_KEY to the server's settings." }, HTTP.failed);
  const text = await request.text();
  if (text.length > MAX_BODY) return reply({ error: "This step's inputs are too long." }, HTTP.tooBig);
  let args: unknown;
  try {
    args = text ? JSON.parse(text) : {};
  } catch {
    return reply({ error: "The inputs aren't JSON." }, HTTP.bad);
  }
  try {
    const out = await runStep(request.headers.get(STEP_HEADER), args, stepDeps(db, log));
    return reply(out.body, out.status);
  } catch (e) {
    log(`Automation step failed: ${e instanceof Error ? e.message : String(e)}`);
    return reply({ error: "That step didn't work. Try again in a few minutes." }, HTTP.failed);
  }
}
