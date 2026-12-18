import { routeError } from "@/lib/routeError";
import { adminClient, roleGate } from "@/lib/serverAuth";
import { phoneRoute } from "@/lib/smsRoutes";
import { phoneDeps } from "@/lib/smsServer";

// Settings > Text your team (src/lib/smsRoutes.ts): POST { workspaceId, action, ... }. Each member links and manages
// only their own phone. Works with TWILIO_* empty too: status then says texting isn't set up yet.
export const dynamic = "force-dynamic";

const SERVER_ERROR = 500;

const reply = (out: { status: number; body: Record<string, unknown> }) => Response.json(out.body, { status: out.status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const { gate } = roleGate(request, body.workspaceId);
  const db = adminClient();
  if (!db) return reply({ status: SERVER_ERROR, body: { error: "Add SUPABASE_SECRET_KEY to the server's settings." } });
  try {
    return reply(await phoneRoute(body, phoneDeps(db, gate, process.env, (m) => console.error(`sms-phone: ${m}`))));
  } catch (e) {
    return routeError(e, "sms-phone", "Something went wrong. Try again.");
  }
}
