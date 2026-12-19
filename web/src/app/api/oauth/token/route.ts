import { ACCESS_TTL, newAccess, newRefresh, OAUTH_CORS, oauthError, pkceOk, REFRESH_TTL, REUSE_GRACE, SCOPE, sha256 } from "@/lib/oauth";
import { adminClient } from "@/lib/serverAuth";

// Swap a one-time code, or a refresh token, for an access token. Copied from Omniscient's token route. The access
// token lasts an hour and the refresh token 30 days from its last use. Each renewal replaces both; a refresh token
// used again after that is treated as copied, and the connection ends. Only hashes are stored (supabase/052_mcp.sql).
const MS_PER_SECOND = 1000;
const SERVER_ERROR = 500;
const NOT_READY = 503;
const NO_CONTENT = 204;

type CodeRow = { hash: string; client_id: string; redirect_uri: string; code_challenge: string; workspace_id: string; user_id: string; expires_at: string; used_at: string | null };
type TokenRow = { id: string; client_id: string | null; revoked_at: string | null; refresh_expires_at: string; refreshed_at: string | null };

const times = (now: number) => ({ expires_at: new Date(now + ACCESS_TTL).toISOString(), refresh_expires_at: new Date(now + REFRESH_TTL).toISOString() });

function issue(access: string, refresh: string) {
  return Response.json(
    { access_token: access, token_type: "Bearer", expires_in: Math.floor(ACCESS_TTL / MS_PER_SECOND), refresh_token: refresh, scope: SCOPE },
    { headers: { ...OAUTH_CORS, "Cache-Control": "no-store", Pragma: "no-cache" } },
  );
}

/** The form (or JSON) body as strings. */
async function params(request: Request): Promise<(k: string) => string> {
  const type = request.headers.get("content-type") ?? "";
  const raw = type.includes("application/json") ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : Object.fromEntries(new URLSearchParams(await request.text()));
  return (k) => (typeof raw[k] === "string" ? (raw[k] as string) : "");
}

export async function POST(request: Request) {
  const db = adminClient();
  if (!db) return oauthError("server_error", "Morning Telos isn't set up for AI apps on this server yet.", NOT_READY);
  const p = await params(request);
  const now = Date.now();

  if (p("grant_type") === "authorization_code") {
    // Mark the code used first, so the same code can never be swapped twice, even at the same moment.
    const { data: claimed } = await db.from("oauth_codes").update({ used_at: new Date(now).toISOString() }).eq("hash", sha256(p("code"))).is("used_at", null).select("*");
    const code = ((claimed ?? []) as CodeRow[])[0];
    if (!code || Date.parse(code.expires_at) < now) return oauthError("invalid_grant", "The code is wrong, used or expired. Connect again.");
    if (code.client_id !== p("client_id") || code.redirect_uri !== p("redirect_uri")) return oauthError("invalid_grant", "The code was issued to a different app or return address.");
    if (!pkceOk(p("code_verifier"), code.code_challenge)) return oauthError("invalid_grant", "The code_verifier doesn't match.");
    // The person may have left the workspace in the minutes since they said Allow.
    const { data: member } = await db.from("workspace_members").select("user_id").eq("workspace_id", code.workspace_id).eq("user_id", code.user_id).maybeSingle();
    if (!member) return oauthError("invalid_grant", "You are no longer in that workspace. Connect again.");
    const { data: client } = await db.from("oauth_clients").select("name").eq("id", code.client_id).maybeSingle();
    const access = newAccess();
    const refresh = newRefresh();
    const { error } = await db.from("oauth_tokens").insert({
      workspace_id: code.workspace_id,
      user_id: code.user_id,
      client_id: code.client_id,
      client_name: (client as { name?: string } | null)?.name ?? "An AI app",
      access_hash: sha256(access),
      refresh_hash: sha256(refresh),
      ...times(now),
    });
    if (error) return oauthError("server_error", "The connection wasn't saved. Try again.", SERVER_ERROR);
    return issue(access, refresh);
  }

  if (p("grant_type") === "refresh_token") {
    // A public client names itself on every renewal (OAuth 2.1).
    if (!p("client_id")) return oauthError("invalid_request", "Send client_id with the refresh token.");
    const hash = sha256(p("refresh_token"));
    const { data } = await db.from("oauth_tokens").select("id, client_id, revoked_at, refresh_expires_at, refreshed_at").eq("refresh_hash", hash).maybeSingle();
    const row = data as TokenRow | null;
    if (!row) {
      // An old refresh token: the app retrying within seconds, or a copy. A copy ends the connection.
      const { data: prev } = await db.from("oauth_tokens").select("id, client_id, revoked_at, refresh_expires_at, refreshed_at").eq("prev_refresh_hash", hash).maybeSingle();
      const old = prev as TokenRow | null;
      if (old && !old.revoked_at && old.client_id === p("client_id")) {
        const retry = old.refreshed_at && now - Date.parse(old.refreshed_at) < REUSE_GRACE;
        if (!retry) await db.from("oauth_tokens").update({ revoked_at: new Date(now).toISOString() }).eq("id", old.id);
      }
      return oauthError("invalid_grant", "This refresh token was already used. Connect again.");
    }
    if (row.revoked_at) return oauthError("invalid_grant", "This connection was removed. Connect again.");
    if (row.client_id !== p("client_id")) return oauthError("invalid_grant", "The refresh token belongs to a different app.");
    if (Date.parse(row.refresh_expires_at) < now) return oauthError("invalid_grant", "This connection wasn't used for 30 days. Connect again.");
    // Rotate both: the old access token and refresh token stop working. Only one renewal of the same token wins.
    const access = newAccess();
    const refresh = newRefresh();
    const { data: done, error } = await db
      .from("oauth_tokens")
      .update({ access_hash: sha256(access), refresh_hash: sha256(refresh), prev_refresh_hash: hash, refreshed_at: new Date(now).toISOString(), ...times(now) })
      .eq("id", row.id)
      .eq("refresh_hash", hash)
      .select("id");
    if (error) return oauthError("server_error", "The connection wasn't renewed. Try again.", SERVER_ERROR);
    if (!(done as unknown[] | null)?.length) return oauthError("invalid_grant", "This refresh token was already used. Connect again.");
    return issue(access, refresh);
  }

  return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
}

export function OPTIONS() {
  return new Response(null, { status: NO_CONTENT, headers: OAUTH_CORS });
}
