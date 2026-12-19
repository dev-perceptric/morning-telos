import * as Sentry from "@sentry/nextjs";
import { CONNECT_MESSAGES, finishOAuth } from "@/lib/automations/connect";
import { appDetails } from "@/lib/automations/flows";
import { automationsBase, oauthApps, sessionOf } from "@/lib/automations/server";
import { AUTOMATION_MESSAGES } from "@/lib/automations/tenant";
import { envKeyring } from "@/lib/sealing";
import { adminClient, appOrigin } from "@/lib/serverAuth";

// Back from an app's own sign-in page (POST /api/automations, action oauth). The sealed note (state) says which
// workspace, person and app; it only opens on this server and runs out after 15 minutes. The person must still be an
// owner or admin there. Then Activepieces trades the code for a token, in the workspace's own project only, and the
// person goes back to the Automations tab with one line to show. The code is never logged.
export const dynamic = "force-dynamic";

function log(message: string) {
  console.error(message);
  Sentry.captureMessage(message, { level: "warning", tags: { area: "automations" } });
}

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const origin = appOrigin(request);
  const go = (p: Record<string, string>) => new Response(null, { status: 302, headers: { Location: `${origin}/automations?${new URLSearchParams(p)}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  const db = adminClient();
  const base = automationsBase();
  if (!db || !base) return go({ connect: "error", reason: AUTOMATION_MESSAGES.off });
  try {
    const out = await finishOAuth(q, {
      ring: envKeyring(),
      roleOf: async (ws, user) => {
        const { data, error } = await db.from("workspace_members").select("role").eq("workspace_id", ws).eq("user_id", user).maybeSingle();
        if (error) throw new Error(error.message);
        return (data as { role?: string } | null)?.role ?? null;
      },
      session: (ws) => sessionOf(db, ws, false),
      piece: (app) => appDetails(base, app),
      clients: oauthApps(),
      origin,
    });
    if (out.ok) return go({ connect: "done", app: out.login.app });
    return go({ connect: "error", reason: out.error });
  } catch (e) {
    log(`Connecting an app for automations failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 400));
    return go({ connect: "error", reason: CONNECT_MESSAGES.notReady });
  }
}
