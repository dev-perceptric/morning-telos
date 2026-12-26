import * as Sentry from "@sentry/nextjs";
import type { NextRequest } from "next/server";
import { adminClient, appOrigin } from "@/lib/serverAuth";
import { slackConfig, STATE_COOKIE } from "@/lib/slackApi";
import { installRoute } from "@/lib/slackRoutes";
import { installDeps } from "@/lib/slackServer";

// Back from Slack's Add to Slack page. src/lib/slackRoutes.ts checks who started it and saves the bot token, sealed.
// Then back to Settings, which says how it went (SLACK_BACK in src/lib/slack.ts).
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const base = appOrigin(request);
  let word = "failed";
  try {
    const db = adminClient();
    if (db) word = await installRoute(new URL(request.url).searchParams, request.cookies.get(STATE_COOKIE)?.value ?? null, installDeps(db, slackConfig(process.env), `${base}/api/slack/callback`));
  } catch (e) {
    const message = `Slack wasn't connected: ${e instanceof Error ? e.message : String(e)}`;
    console.error(message);
    Sentry.captureMessage(message, { level: "warning", tags: { area: "slack" } });
  }
  return new Response(null, {
    status: 302,
    headers: { Location: `${base}/settings/text?slack=${word}`, "Cache-Control": "no-store", "Set-Cookie": `${STATE_COOKIE}=; Path=/api/slack; Max-Age=0; HttpOnly; Secure; SameSite=Lax` },
  });
}
