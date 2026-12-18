import { sameOrigin } from "@/lib/linkedin/connect";
import { appOrigin, roleGate } from "@/lib/serverAuth";

// POST { workspaceId, accountId }: disconnects a LinkedIn in Settings, LinkedIn. The database decides who may
// (linkedin_account_disconnect, 043): the person who connected it, or an owner or admin. Its sealed cookies are
// deleted and its IP rests 30 days. Ported from Omniscient's DELETE /api/linkedin/connect.
export const dynamic = "force-dynamic";

const FORBIDDEN = 403;
const NOT_FOUND = 404;
const SERVER_ERROR = 500;
const OK = 200;
const NO_STORE = { "Cache-Control": "no-store" };

const json = (body: Record<string, unknown>, status = OK) => Response.json(body, { status, headers: NO_STORE });

export async function POST(request: Request) {
  if (!sameOrigin(request, appOrigin(request))) return json({ error: "Open this from Morning Telos." }, FORBIDDEN);
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const { gate, client } = roleGate(request, body.workspaceId);
  const who = await gate("viewer");
  if (!who.ok) return json({ error: who.error }, who.status);
  const sb = client();
  const { data: acc } = await sb.from("linkedin_accounts").select("id").eq("id", String(body.accountId ?? "")).eq("workspace_id", body.workspaceId as string).maybeSingle();
  if (!acc) return json({ error: "That LinkedIn isn't connected here." }, NOT_FOUND);
  const { error } = await sb.rpc("linkedin_account_disconnect", { p_account: (acc as { id: string }).id });
  if (error) {
    const own = error.message.includes("Only the person who connected");
    return json({ error: own ? "Only the person who connected this LinkedIn, or an admin, can disconnect it." : "Couldn't disconnect. Try again." }, own ? FORBIDDEN : SERVER_ERROR);
  }
  return json({ ok: true });
}
