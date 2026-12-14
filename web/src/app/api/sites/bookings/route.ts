import { sendBuilt } from "@/lib/email";
import { routeError } from "@/lib/routeError";
import { adminClient, resendSettings, roleGate } from "@/lib/serverAuth";
import { bookingsRoute, type BookingRow } from "@/lib/sites/bookings";

// Booking requests from the live site (src/lib/sites/bookings.ts). GET ?workspaceId= lists them for any member. POST
// {workspaceId, id, action} confirms or declines one for an editor. Rows are written with the server key after the
// role check, and every query is held to the caller's workspace.
export const dynamic = "force-dynamic";

const NOT_SET = 500;
const COLUMNS = "id, starts_at, minutes, name, email, phone, note, status, created_at";

async function handle(request: Request): Promise<Response> {
  const body = request.method === "GET" ? {} : ((await request.json().catch(() => ({}))) as Record<string, unknown>);
  const ws = String((request.method === "GET" ? new URL(request.url).searchParams.get("workspaceId") : body.workspaceId) ?? "");
  const db = adminClient();
  if (!db) return Response.json({ error: "Add SUPABASE_SECRET_KEY to the server's settings." }, { status: NOT_SET });
  const { gate } = roleGate(request, ws);
  try {
    const out = await bookingsRoute(request.method, ws, body, gate, {
      async list(w, since) {
        const { data, error } = await db.from("site_bookings").select(COLUMNS).eq("workspace_id", w).gte("starts_at", since).order("starts_at");
        if (error) throw new Error(error.message);
        return (data ?? []) as BookingRow[];
      },
      async decide(w, id, status) {
        const { data, error } = await db.from("site_bookings").update({ status, decided_at: new Date().toISOString() }).eq("workspace_id", w).eq("id", id).eq("status", "requested").select(COLUMNS).maybeSingle();
        if (error) throw new Error(error.message);
        return (data as BookingRow | null) ?? null;
      },
      async workspace(w) {
        const { data, error } = await db.from("workspaces").select("name, timezone").eq("id", w).maybeSingle();
        if (error) throw new Error(error.message);
        return { name: String(data?.name ?? ""), timezone: String(data?.timezone ?? "") };
      },
      async send(to, mail) {
        return sendBuilt([to], mail, resendSettings());
      },
      now: () => new Date(),
    });
    return Response.json(out.body, { status: out.status, headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return routeError(e, "site-bookings", "We couldn't load the booking requests. Try again in a minute.");
  }
}

export const GET = handle;
export const POST = handle;
