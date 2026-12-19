import { adminClient, requireRole } from "@/lib/serverAuth";
import { threadInWorkspace } from "@/lib/teamStore";
import { threadUsage } from "@/lib/threadUsage";

// How many credits one chat used, by teammate, for the chat menu. Anyone in the workspace may read it. AI use
// (ai_usage) is server only, so this reads it with the server key, through ai_thread_usage, for a chat in this
// workspace only.
export const dynamic = "force-dynamic";

const NOT_FOUND = 404;
const SERVER_ERROR = 500;
const fail = (error: string, status: number) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { workspaceId?: unknown; threadId?: unknown };
  const auth = await requireRole(request, body.workspaceId, "viewer");
  if ("denied" in auth) return auth.denied;
  const ws = body.workspaceId as string;
  const db = adminClient();
  if (!db) return fail("Add SUPABASE_SECRET_KEY to the server's settings.", SERVER_ERROR);
  const threadId = typeof body.threadId === "string" ? body.threadId : "";
  if (!(await threadInWorkspace(db, ws, threadId).catch(() => false))) return fail("That chat was not found.", NOT_FOUND);
  const { data, error } = await db.rpc("ai_thread_usage", { p_ws: ws, p_thread: threadId });
  if (error) return fail("We couldn't read this chat's credits. Try again.", SERVER_ERROR);
  return Response.json(threadUsage((data ?? []) as { agent: string | null; usd: number }[]), { headers: { "Cache-Control": "no-store" } });
}
