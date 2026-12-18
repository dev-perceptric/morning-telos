import { routeError } from "@/lib/routeError";
import { adminClient, roleGate } from "@/lib/serverAuth";
import { linkRoute } from "@/lib/telegramRoutes";
import { linkDeps } from "@/lib/telegramServer";

// Settings > Text your team > Telegram (src/lib/telegramRoutes.ts): POST { workspaceId, action, ... }. Each member
// links and manages only their own chat. Works with TELEGRAM_* empty too: status then says Telegram isn't set up yet.
export const dynamic = "force-dynamic";

const SERVER_ERROR = 500;

const reply = (out: { status: number; body: Record<string, unknown> }) => Response.json(out.body, { status: out.status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const { gate } = roleGate(request, body.workspaceId);
  const db = adminClient();
  if (!db) return reply({ status: SERVER_ERROR, body: { error: "Add SUPABASE_SECRET_KEY to the server's settings." } });
  try {
    return reply(await linkRoute(body, linkDeps(db, gate, process.env)));
  } catch (e) {
    return routeError(e, "telegram-link", "Something went wrong. Try again.");
  }
}
