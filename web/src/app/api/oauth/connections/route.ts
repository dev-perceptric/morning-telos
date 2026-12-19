import { adminClient, roleGate } from "@/lib/serverAuth";
import { isUuid } from "@/lib/teamStore";
import { NEEDS } from "@/lib/workspace";

// Settings, Connected apps: the AI apps this person connected to this workspace, and Remove. Each person sees and
// removes only their own (the tokens act as them). Body: { workspaceId, action: "list" | "revoke", id? }.
// The tokens table is server only (supabase/052_mcp.sql), so this route reads it for them.
export const dynamic = "force-dynamic";

const OK = 200;
const BAD_REQUEST = 400;
const NOT_FOUND = 404;
const SERVER_ERROR = 500;

type Row = { id: string; client_name: string; created_at: string; last_used_at: string | null; refresh_expires_at: string; revoked_at: string | null };
const reply = (body: Record<string, unknown>, status = OK) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const { gate } = roleGate(request, body.workspaceId);
  const who = await gate(NEEDS.viewSettings);
  if (!who.ok) return reply({ error: who.error }, who.status);
  const ws = body.workspaceId as string;
  const db = adminClient();
  if (!db) return reply({ error: "Add SUPABASE_SECRET_KEY to the server's settings." }, SERVER_ERROR);

  if (body.action === "revoke") {
    if (!isUuid(body.id)) return reply({ error: "That app was not found. It may be removed already." }, NOT_FOUND);
    const id = body.id;
    const { data, error } = await db.from("oauth_tokens").update({ revoked_at: new Date().toISOString() }).eq("id", id).eq("workspace_id", ws).eq("user_id", who.userId).is("revoked_at", null).select("id");
    if (error) return reply({ error: "Something went wrong. Try again." }, SERVER_ERROR);
    if (!(data as unknown[] | null)?.length) return reply({ error: "That app was not found. It may be removed already." }, NOT_FOUND);
    return reply({ ok: true });
  }
  if (body.action && body.action !== "list") return reply({ error: "Unknown action." }, BAD_REQUEST);
  const { data, error } = await db.from("oauth_tokens").select("id, client_name, created_at, last_used_at, refresh_expires_at, revoked_at").eq("workspace_id", ws).eq("user_id", who.userId).order("created_at", { ascending: false });
  if (error) return reply({ error: "Something went wrong. Try again." }, SERVER_ERROR);
  const now = Date.now();
  const apps = ((data ?? []) as Row[]).filter((r) => !r.revoked_at && Date.parse(r.refresh_expires_at) > now).map((r) => ({ id: r.id, name: r.client_name, connected_at: r.created_at, last_used_at: r.last_used_at }));
  return reply({ apps });
}
