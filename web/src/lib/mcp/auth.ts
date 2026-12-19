import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PREFIX, sha256 } from "../oauth.ts";
import { adminClient } from "../serverAuth.ts";
import { isRole, type Role } from "../workspace.ts";

// Every call to /api/mcp starts here, like Omniscient's src/lib/api/auth.ts: the access token picks the person and the
// workspace, and every query after is pinned to them. The person's role is read again on every call, so a role change
// or leaving the workspace takes effect at once. Leaving ends the connection for good.

export type McpCtx = {
  /** The server's client (service role). Every query names ctx.ws. */
  db: SupabaseClient;
  ws: string;
  userId: string;
  email: string | null;
  role: Role;
  tokenId: string;
  clientName: string;
  /** The chat ask_employee writes to, and when it last did. */
  thread: { id: string | null; at: string | null };
  /** The app's public address, for links back to chats and approvals. */
  origin: string;
};

export type AuthFail = { status: number; code: "not_configured" | "invalid_token" | "token_expired" | "rate_limited"; message: string };

const UNAUTHORIZED = 401;
const TOO_MANY = 429;
const NOT_READY = 503;
/** Calls one connection may make in a minute. */
export const PER_MINUTE = 120;
const MINUTE = 60_000;
const hits = new Map<string, { at: number; n: number }>();

/** One more call on this token. False when it made too many this minute. In memory, per server. */
export function underLimit(id: string, now = Date.now()): boolean {
  const h = hits.get(id);
  if (!h || now - h.at >= MINUTE) {
    hits.set(id, { at: now, n: 1 });
    return true;
  }
  h.n += 1;
  return h.n <= PER_MINUTE;
}

const fail = (status: number, code: AuthFail["code"], message: string): AuthFail => ({ status, code, message });

// "Bearer " at the start of the Authorization header, any case. Matches "Bearer mta_abc", not "Basic abc".
// https://regex101.com/?regex=%5EBearer%5Cs%2B&flags=i&testString=Bearer%20mta_abc%0ABasic%20abc
const BEARER = /^Bearer\s+/i;
/** The bearer token from the request, or "". */
export const bearer = (request: Request) => request.headers.get("authorization")?.replace(BEARER, "").trim() ?? "";

type TokenRow = { id: string; workspace_id: string; user_id: string; client_name: string; expires_at: string; revoked_at: string | null; last_used_at: string | null; thread_id: string | null; thread_at: string | null };

/** The connection behind the request's access token, or why it can't be used. */
export async function mcpAuth(request: Request, origin: string, now = Date.now()): Promise<McpCtx | AuthFail> {
  const db = adminClient();
  if (!db) return fail(NOT_READY, "not_configured", "Morning Telos isn't set up for AI apps on this server yet.");
  const key = bearer(request);
  if (!key.startsWith(PREFIX.access)) return fail(UNAUTHORIZED, "invalid_token", "Connect Morning Telos again.");
  const { data, error } = await db
    .from("oauth_tokens")
    .select("id, workspace_id, user_id, client_name, expires_at, revoked_at, last_used_at, thread_id, thread_at")
    .eq("access_hash", sha256(key))
    .maybeSingle();
  if (error) throw new Error(`Token wasn't read: ${error.message}`);
  const row = data as TokenRow | null;
  if (!row || row.revoked_at) return fail(UNAUTHORIZED, "invalid_token", "This connection was removed. Connect Morning Telos again.");
  if (Date.parse(row.expires_at) <= now) return fail(UNAUTHORIZED, "token_expired", "This access token expired. Renew it with the refresh token.");
  // The app acts as the person who connected it: when they leave the workspace, the connection ends.
  const m = await db.from("workspace_members").select("role, email").eq("workspace_id", row.workspace_id).eq("user_id", row.user_id).maybeSingle();
  if (m.error) throw new Error(`Member wasn't read: ${m.error.message}`);
  const member = m.data as { role: string; email: string | null } | null;
  if (!member || !isRole(member.role)) {
    await db.from("oauth_tokens").update({ revoked_at: new Date(now).toISOString() }).eq("id", row.id);
    return fail(UNAUTHORIZED, "invalid_token", "You are no longer in this workspace. Connect Morning Telos again.");
  }
  if (!underLimit(row.id, now)) return fail(TOO_MANY, "rate_limited", `Up to ${PER_MINUTE} calls a minute. Wait a moment and try again.`);
  // Saved at most once a minute. A failed save only leaves Settings showing an older time.
  if (!row.last_used_at || now - Date.parse(row.last_used_at) > MINUTE) await db.from("oauth_tokens").update({ last_used_at: new Date(now).toISOString() }).eq("id", row.id);
  return { db, ws: row.workspace_id, userId: row.user_id, email: member.email, role: member.role, tokenId: row.id, clientName: row.client_name, thread: { id: row.thread_id, at: row.thread_at }, origin };
}

export const isFail = (v: McpCtx | AuthFail): v is AuthFail => "code" in v;
