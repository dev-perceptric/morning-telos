import { newClientId, OAUTH_CORS, oauthError, readRegistration, registerAllowed } from "@/lib/oauth";
import { adminClient } from "@/lib/serverAuth";

// Dynamic client registration (RFC 7591): an AI app tells Morning Telos its name and where to send people back.
// Up to 20 an hour from one address. Copied from Omniscient's src/app/api/oauth/register/route.ts.
const MS_PER_SECOND = 1000;
const CREATED = 201;
const TOO_MANY = 429;
const SERVER_ERROR = 500;
const NOT_READY = 503;
const NO_CONTENT = 204;

export async function POST(request: Request) {
  const db = adminClient();
  if (!db) return oauthError("server_error", "Morning Telos isn't set up for AI apps on this server yet.", NOT_READY);
  const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || request.headers.get("x-real-ip") || "unknown";
  if (!registerAllowed(ip)) return oauthError("too_many_requests", "Too many apps registered from this address. Try again in an hour.", TOO_MANY);
  const read = readRegistration((await request.json().catch(() => ({}))) as Record<string, unknown>);
  if (!read.ok) return oauthError("invalid_redirect_uri", read.error);
  const id = newClientId();
  const { error } = await db.from("oauth_clients").insert({ id, name: read.name, redirect_uris: read.uris });
  if (error) return oauthError("server_error", error.message.includes("oauth_clients") ? "Run supabase/052_mcp.sql first." : "The app wasn't saved. Try again.", SERVER_ERROR);
  return Response.json(
    {
      client_id: id,
      client_id_issued_at: Math.floor(Date.now() / MS_PER_SECOND),
      client_name: read.name,
      redirect_uris: read.uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    { status: CREATED, headers: { ...OAUTH_CORS, "Cache-Control": "no-store" } },
  );
}

export function OPTIONS() {
  return new Response(null, { status: NO_CONTENT, headers: OAUTH_CORS });
}
