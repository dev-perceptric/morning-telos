import { returnHost } from "@/lib/oauth";
import { adminClient } from "@/lib/serverAuth";

// The consent page (/connect) asks which AI app is asking, and checks where it wants to send the person back.
// Copied from Omniscient's src/app/api/oauth/client/route.ts. Public: it only says an app's own name.
const BAD_REQUEST = 400;
const NOT_FOUND = 404;

export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get("client_id") ?? "";
  const redirect = url.searchParams.get("redirect_uri") ?? "";
  const db = adminClient();
  const { data } = db && id ? await db.from("oauth_clients").select("name, redirect_uris").eq("id", id).maybeSingle() : { data: null };
  const client = data as { name: string; redirect_uris: string[] } | null;
  if (!client) return Response.json({ error: "This app isn't registered. Start the connection again from the app." }, { status: NOT_FOUND });
  if (!client.redirect_uris.includes(redirect)) return Response.json({ error: "This app sent a return address it didn't register. Start again from the app." }, { status: BAD_REQUEST });
  return Response.json({ name: client.name, host: returnHost(redirect) }, { headers: { "Cache-Control": "no-store" } });
}
