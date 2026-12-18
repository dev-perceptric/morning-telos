import "server-only";
// Connecting an owner's own LinkedIn (Omniscient's docs/linkedin-plan.md, "Connect"). The two cookies come from the
// paste form in Settings, LinkedIn (src/components/LinkedIn.tsx). Nothing is saved unless every check passes: the
// cookies look right, an IP of the person's own is held, LinkedIn's /me answers through that IP, and the account, IP
// and sealed cookies save together (linkedin_account_save, 043). A reconnect keeps the IP the account already has.
// Cookie values are never logged or returned, and LinkedIn's answers never leave transport.ts.

import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkSession, cleanTimeZone, cleanUserAgent } from "./cookies.ts";
import { CONNECT_MESSAGE, LinkedInError } from "./errors.ts";
import { holdProxy, poolMode, releaseProxy, type Proxy } from "./proxyPool.ts";
import { sealReady, sealSession } from "./seal.ts";
import { getMe, type Me, type Session } from "./transport.ts";

const BAD_REQUEST = 400;
const CONFLICT = 409;
const SERVER_ERROR = 500;
const UNAVAILABLE = 503;

export class ConnectError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ConnectError";
    this.status = status;
  }
}

export type ConnectInput = { li_at?: unknown; jsessionid?: unknown; userAgent?: unknown; timeZone?: unknown };
export type Probe = (s: Session) => Promise<{ me: Me; jar: Session["jar"] }>;
export type Connected = { accountId: string; name: string; profileUrl: string | null };

const NO_FREE_IP = "No free IP for LinkedIn right now. Try again later.";
// The database's own refusals that a rep can act on (043), and what they read.
const SAVE_REFUSALS: [string, string, number][] = [
  ["A teammate already connected this LinkedIn", "A teammate already connected this LinkedIn.", CONFLICT],
  ["Disconnect your other LinkedIn first", "Disconnect your other LinkedIn first.", CONFLICT],
];

/**
 * The id the account is saved under: the one LinkedIn member already has in this workspace, else a new one. The jar is
 * sealed for this id, and linkedin_account_save refuses a different one, so a sealed jar never lands on another row.
 */
async function accountIdFor(db: SupabaseClient, ws: string, memberId: string): Promise<string> {
  const { data, error } = await db.from("linkedin_accounts").select("id").eq("workspace_id", ws).eq("member_id", memberId).maybeSingle();
  if (error) throw new ConnectError("Couldn't save your LinkedIn. Try again.", SERVER_ERROR);
  return (data as { id: string } | null)?.id ?? randomUUID();
}

/** The IP the person's account already goes through, so a reconnect keeps it. */
async function keptProxy(db: SupabaseClient, ws: string, userId: string): Promise<Proxy | null> {
  const { data: acc } = await db.from("linkedin_accounts").select("id, proxy_id").eq("workspace_id", ws).eq("user_id", userId).neq("status", "off").maybeSingle();
  const a = acc as { id: string; proxy_id: string | null } | null;
  if (!a?.proxy_id) return null;
  const { data } = await db.from("linkedin_proxies").select("id, host, port, country").eq("id", a.proxy_id).eq("account_id", a.id).maybeSingle();
  return (data as Proxy | null) ?? null;
}

function saveError(message: string): ConnectError {
  const hit = SAVE_REFUSALS.find(([needle]) => message.includes(needle));
  return hit ? new ConnectError(hit[1], hit[2]) : new ConnectError("Couldn't save your LinkedIn. Try again.", SERVER_ERROR);
}

function probeError(e: unknown): ConnectError {
  if (!(e instanceof LinkedInError)) return new ConnectError(CONNECT_MESSAGE.failed, UNAVAILABLE);
  console.warn("LinkedIn connect refused", JSON.stringify({ kind: e.kind, status: e.status }));
  const status = e.kind === "reconnect" || e.kind === "restricted" ? BAD_REQUEST : UNAVAILABLE;
  return new ConnectError(CONNECT_MESSAGE[e.kind], status);
}

/**
 * Only the app's own pages may connect or disconnect: the request's Origin is this address, or the app's public one
 * (`app`, appOrigin). A request from another site or an extension is refused before anything else.
 */
export function sameOrigin(request: Request, app: string): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  return origin === new URL(request.url).origin || origin === app;
}

/** Checks the session through the person's own IP and saves it. `db` is the server's client (it seals and saves). */
export async function connectLinkedIn(
  db: SupabaseClient,
  o: { ws: string; userId: string; input: ConnectInput; country?: string; env?: NodeJS.ProcessEnv; probe?: Probe },
): Promise<Connected> {
  const env = o.env ?? process.env;
  const checked = checkSession({ li_at: o.input.li_at, jsessionid: o.input.jsessionid });
  if (!checked.ok) throw new ConnectError(checked.error, BAD_REQUEST);
  const userAgent = cleanUserAgent(o.input.userAgent);
  if (!userAgent) throw new ConnectError("Connect from Chrome on your computer.", BAD_REQUEST);
  if (!sealReady(env)) throw new ConnectError(CONNECT_MESSAGE.unconfigured, SERVER_ERROR);
  const mode = poolMode(env);
  if (mode === "unconfigured") throw new ConnectError(CONNECT_MESSAGE.unconfigured, UNAVAILABLE);

  const kept = mode === "pool" ? await keptProxy(db, o.ws, o.userId) : null;
  const held = mode === "pool" && !kept ? await holdProxy(db, o.userId, o.country) : null;
  if (mode === "pool" && !kept && !held) throw new ConnectError(NO_FREE_IP, UNAVAILABLE);
  const giveBack = async () => {
    if (!held) return;
    try {
      await releaseProxy(db, held.id, o.userId);
    } catch {
      // The hold runs out on its own in 30 minutes.
    }
  };

  const timeZone = cleanTimeZone(o.input.timeZone);
  const session: Session = { jar: checked.jar, userAgent, timeZone, proxy: kept ?? held };
  let probed: Awaited<ReturnType<Probe>>;
  try {
    probed = await (o.probe ?? ((s) => getMe(s, { env })))(session);
  } catch (e) {
    await giveBack();
    throw probeError(e);
  }

  const { me, jar } = probed;
  let accountId: string;
  try {
    accountId = await accountIdFor(db, o.ws, me.memberId);
  } catch (e) {
    await giveBack();
    throw e;
  }
  const { data, error } = await db.rpc("linkedin_account_save", {
    p_account: accountId,
    p_ws: o.ws,
    p_user: o.userId,
    p_member_id: me.memberId,
    p_name: me.name,
    p_profile_url: me.profileUrl,
    p_user_agent: userAgent,
    p_timezone: timeZone,
    p_proxy: held?.id ?? null,
    p_sealed: sealSession(jar, accountId, env),
  });
  if (error || typeof data !== "string") {
    await giveBack();
    throw saveError(error?.message ?? "");
  }
  return { accountId: data, name: me.name, profileUrl: me.profileUrl };
}
