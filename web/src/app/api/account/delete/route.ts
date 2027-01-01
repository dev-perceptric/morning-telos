import { deleteAccount } from "@/lib/accountDelete";
import { routeError } from "@/lib/routeError";
import { adminClient, signedInUser } from "@/lib/serverAuth";

// POST { confirm: "DELETE" }: the signed-in person deletes their own account (src/lib/accountDelete.ts). Their
// memberships, connected inbox, phones and own settings go with it (on delete cascade), and the inbox's sign-in is
// removed at Composio (mailboxes_drop in supabase/058_mailboxes.sql).
export const dynamic = "force-dynamic";

const reply = (body: Record<string, unknown>, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const user = await signedInUser(request);
  if (!user) return reply({ error: "Please sign in again." }, 401);
  const db = adminClient();
  if (!db) return reply({ error: "Add SUPABASE_SECRET_KEY to the server's settings." }, 500);
  try {
    const out = await deleteAccount(body, {
      owned: async () => {
        const { data, error } = await db.from("workspace_members").select("workspace_id").eq("user_id", user.id).eq("role", "owner");
        if (error) throw error;
        const ids = ((data ?? []) as { workspace_id: string }[]).map((r) => r.workspace_id);
        if (!ids.length) return [];
        const named = await db.from("workspaces").select("name").in("id", ids);
        if (named.error) throw named.error;
        return ((named.data ?? []) as { name: string }[]).map((w) => w.name);
      },
      remove: async () => {
        const { error } = await db.auth.admin.deleteUser(user.id);
        if (error) throw error;
      },
    });
    return reply(out.body, out.status);
  } catch (e) {
    return routeError(e, "account-delete", "We couldn't delete your account. Try again.");
  }
}
