import { routeError } from "@/lib/routeError";
import { adminClient, appOrigin, roleGate, signedInUser } from "@/lib/serverAuth";
import { slackConfig, STATE_COOKIE } from "@/lib/slackApi";
import { linkRoute } from "@/lib/slackRoutes";
import { linkDeps } from "@/lib/slackServer";
import { isStaff } from "@/lib/staff";
import { LINK_MINUTES } from "@/lib/telegramApi";

// Settings > Text your team > Slack (src/lib/slackRoutes.ts): POST { workspaceId, action }.
// Only Morning Telos staff (STAFF_EMAILS) for now, while we try it in our own Slack.
export const dynamic = "force-dynamic";

const reply = (body: Record<string, unknown>, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

export async function POST(request: Request) {
  if (!isStaff(await signedInUser(request), process.env.STAFF_EMAILS)) return reply({ error: "Not found." }, 404);
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const { gate } = roleGate(request, body.workspaceId);
  const db = adminClient();
  if (!db) return reply({ error: "Add SUPABASE_SECRET_KEY to the server's settings." }, 500);
  try {
    const out = await linkRoute(body, linkDeps(db, gate, slackConfig(process.env), `${appOrigin(request)}/api/slack/callback`, console.error));
    // The callback checks this against the state Slack hands back, so only this browser can finish what it started.
    return reply(out.body, out.status, out.state ? { "Set-Cookie": `${STATE_COOKIE}=${out.state}; Path=/api/slack; Max-Age=${LINK_MINUTES * 60}; HttpOnly; Secure; SameSite=Lax` } : {});
  } catch (e) {
    return routeError(e, "slack-link", "Something went wrong. Try again.");
  }
}
