import * as Sentry from "@sentry/nextjs";
import { passEvent } from "@/lib/automations/appRuns";
import { automationsBase, eventDeps } from "@/lib/automations/server";
import { composioOn } from "@/lib/composio/composio";
import { adminClient } from "@/lib/serverAuth";

// Composio's webhook: something happened in a connected app that starts an automation, like a new Gmail message.
// switchOn (src/lib/automations/apps.ts) gives Composio this address. passEvent checks the signature and passes the
// event on. A 500 makes Composio send it again, and automation_events makes sure an automation runs once for it.
export const dynamic = "force-dynamic";

const MAX_BODY = 5_000_000;
const HTTP = { off: 503, tooBig: 413, failed: 500 } as const;

function log(message: string) {
  console.error(message);
  Sentry.captureMessage(message, { level: "warning", tags: { area: "automations" } });
}
const reply = (body: Record<string, unknown>, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const base = automationsBase();
  const db = adminClient();
  if (!base || !composioOn() || !db) return reply({ error: "Automations aren't set up here." }, HTTP.off);
  const text = await request.text();
  if (text.length > MAX_BODY) return reply({ error: "Too long." }, HTTP.tooBig);
  const h = (name: string) => request.headers.get(name) ?? "";
  try {
    const out = await passEvent({ id: h("webhook-id"), timestamp: h("webhook-timestamp"), signature: h("webhook-signature") }, text, eventDeps(db, base, log));
    return reply(out.body, out.status);
  } catch (e) {
    log(`App event failed: ${e instanceof Error ? e.message : String(e)}`);
    return reply({ error: "Try again." }, HTTP.failed);
  }
}
