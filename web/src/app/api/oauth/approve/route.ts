import { CODE_TTL, readAuthorize, sha256, token } from "@/lib/oauth";
import { adminClient, appOrigin, requireRole } from "@/lib/serverAuth";

// Allow or Cancel on the consent page (/connect) for an AI app. Copied from Omniscient's approve route. Any member
// may connect an app for themselves: it acts as them, and each tool checks their role again on every call
// (src/lib/mcp/tools.ts). Returns where to send the browser: back to the app with a one-time code, or with
// access_denied. Body: { workspaceId, client_id, redirect_uri, code_challenge, code_challenge_method, state, deny }.
const BAD_REQUEST = 400;
const SERVER_ERROR = 500;

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const auth = await requireRole(request, body.workspaceId, "viewer");
  if ("denied" in auth) return auth.denied;
  const db = adminClient();
  if (!db) return Response.json({ error: "Morning Telos isn't set up for AI apps on this server yet." }, { status: SERVER_ERROR });
  const read = readAuthorize({ ...body, response_type: "code" });
  if (!read.ok) return Response.json({ error: read.error }, { status: BAD_REQUEST });
  const q = read.value;
  const { data } = await db.from("oauth_clients").select("redirect_uris").eq("id", q.clientId).maybeSingle();
  const client = data as { redirect_uris: string[] } | null;
  if (!client || !client.redirect_uris.includes(q.redirectUri)) return Response.json({ error: "Unknown app or return address. Start again from the app." }, { status: BAD_REQUEST });

  const back = new URL(q.redirectUri);
  if (body.deny === true) {
    back.searchParams.set("error", "access_denied");
  } else {
    const code = token();
    const { error } = await db.from("oauth_codes").insert({
      hash: sha256(code),
      client_id: q.clientId,
      redirect_uri: q.redirectUri,
      code_challenge: q.challenge,
      workspace_id: body.workspaceId,
      user_id: auth.user.id,
      expires_at: new Date(Date.now() + CODE_TTL).toISOString(),
    });
    if (error) {
      console.error(`OAuth code was not saved: ${error.message}`);
      return Response.json({ error: "Something went wrong. Try again." }, { status: SERVER_ERROR });
    }
    back.searchParams.set("code", code);
  }
  if (q.state) back.searchParams.set("state", q.state);
  back.searchParams.set("iss", appOrigin(request));
  return Response.json({ redirect: back.toString() });
}
