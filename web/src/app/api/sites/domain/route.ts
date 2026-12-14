import { routeError } from "@/lib/routeError";
import { adminClient, roleGate } from "@/lib/serverAuth";
import { domainRoute } from "@/lib/sites/domains";
import { domainDeps } from "@/lib/sites/domainsServer";

// The website's own domain (src/lib/sites/domains.ts). GET ?workspaceId= shows it to any member. POST
// {workspaceId, hostname} connects one, POST {workspaceId, action: "check"} checks it again, and DELETE
// {workspaceId} disconnects it. Those three need an admin. The table is written with the server key after the check.
export const dynamic = "force-dynamic";

const NOT_SET = 500;

async function handle(request: Request): Promise<Response> {
  const body = request.method === "GET" ? {} : ((await request.json().catch(() => ({}))) as Record<string, unknown>);
  const ws = request.method === "GET" ? new URL(request.url).searchParams.get("workspaceId") : body.workspaceId;
  const db = adminClient();
  if (!db) return Response.json({ error: "Add SUPABASE_SECRET_KEY to the server's settings." }, { status: NOT_SET });
  const { gate } = roleGate(request, ws);
  try {
    const out = await domainRoute(request.method, String(ws ?? ""), body, gate, domainDeps(db, (m) => console.error(m)));
    return Response.json(out.body, { status: out.status, headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return routeError(e, "site-domain", "We couldn't reach Cloudflare. Try again in a minute.");
  }
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
