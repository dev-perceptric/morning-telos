import { OAUTH_CORS, sha256 } from "@/lib/oauth";
import { adminClient } from "@/lib/serverAuth";

// Token revocation (RFC 7009): an AI app ends its own connection with its access or refresh token. The answer is
// always 200, so it says nothing about which tokens exist.
const OK = 200;
const NO_CONTENT = 204;

export async function POST(request: Request) {
  const db = adminClient();
  const type = request.headers.get("content-type") ?? "";
  const raw = type.includes("application/json") ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : Object.fromEntries(new URLSearchParams(await request.text()));
  const value = typeof raw.token === "string" ? raw.token.trim() : "";
  if (db && value) {
    const hash = sha256(value);
    const at = new Date().toISOString();
    await db.from("oauth_tokens").update({ revoked_at: at }).eq("access_hash", hash).is("revoked_at", null);
    await db.from("oauth_tokens").update({ revoked_at: at }).eq("refresh_hash", hash).is("revoked_at", null);
  }
  return new Response(null, { status: OK, headers: { ...OAUTH_CORS, "Cache-Control": "no-store" } });
}

export function OPTIONS() {
  return new Response(null, { status: NO_CONTENT, headers: OAUTH_CORS });
}
