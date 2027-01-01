import { cancelPlans, type BillingIds } from "@/lib/billing";
import { closeWorkspace, removeFiles } from "@/lib/closeoutDb";
import { adminClient, roleGate } from "@/lib/serverAuth";
import { mailSettings } from "@/lib/email";
import { sendMail } from "@/lib/workspaceMail";
import { deleteWorkspace } from "@/lib/workspaceRoutes";
import { logError, routeError } from "@/lib/routeError";

// Delete a whole workspace (owner only). The person types the business name to confirm. Members, invites
// and everything else with this workspace_id go with it (on delete cascade). Sends a goodbye email when email is set up.
// Before anything is deleted, every Stripe subscription still billing the workspace is canceled (src/lib/billing.ts).
// First its brand keys in Arrowsterr and Capybaroar are revoked and each brand's removal is queued for 30 days later
// (src/lib/closeout.ts). A partner that is down never stops the delete: its revoke is queued and tried again.
// Last, its uploaded files are removed from storage.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const ws = body.workspaceId;
  const { gate, client } = roleGate(request, ws);
  const mail = mailSettings(process.env);
  try {
    const out = await deleteWorkspace(body, {
      gate,
      workspaceName: async () => (await client().from("workspaces").select("name").eq("id", ws).maybeSingle()).data?.name ?? null,
      cancelPlan: async () => {
        // The Stripe ids are server only, so reading them needs the full-access client.
        const db = adminClient();
        if (!db) throw new Error("Add SUPABASE_SECRET_KEY to the server's settings.");
        const { data, error } = await db.from("workspaces").select("stripe_customer_id, stripe_subscription_id").eq("id", ws).maybeSingle();
        if (error) throw error;
        if (data) await cancelPlans(String(ws), data as BillingIds);
      },
      report: (e) => logError(e, "workspace-delete-plan"),
      remove: async () => {
        // services and jobs are server only, so closing the brands needs the full-access client.
        const db = adminClient();
        if (!db) throw new Error("Add SUPABASE_SECRET_KEY to the server's settings.");
        await closeWorkspace(db, String(ws));
        const { error } = await db.from("workspaces").delete().eq("id", ws);
        if (error) throw error;
        // The delete also queued a delete_files job (supabase/067_delete_files.sql), which tries again if this fails.
        await removeFiles(db, String(ws)).catch((e) => logError(e, "workspace-delete-files"));
      },
      send: (to, m) => sendMail(mail, to, m),
    });
    return Response.json(out.body, { status: out.status, headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return routeError(e, "workspace-delete", "We couldn't delete the workspace. Try again.");
  }
}
