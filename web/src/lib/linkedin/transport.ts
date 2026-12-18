import "server-only";
// Adapted from Omentir (https://github.com/vanshyadav1408/Omentir), MIT License, Copyright (c) the Omentir authors.
// The HTTP side of the LinkedIn client: LinkedIn's own web API ("Voyager") with the rep's cookies and browser user
// agent, through the rep's own static IP (an undici ProxyAgent). Rules that keep accounts safe:
// - One IP per account (proxyPool.ts); production refuses to call LinkedIn without it.
// - The browser's own user agent, csrf token and cookies, so requests look like the rep's logged-in tab.
// - One request at a time per account with human-like gaps: reads 1.2 to 2.8 seconds apart, writes 3 to 6.5. An
//   in-process queue keeps one process in order, and with a Pacer (pacing.ts) the gap is kept in Postgres
//   (linkedin_accounts.next_action_at, 043), so every server process shares it. A 429 or 999 rests the whole
//   account for at least a minute.
// - Redirects are never followed: one to sign-in or a security check means the session is gone or held.
// - Cookies LinkedIn rotates on an answer are handed to the account's hooks to save.
// - Only a clear HTTP refusal is a LinkedInError (nothing was sent). A timeout, a dropped connection or a 5xx after a
//   send is LinkedInUnconfirmed: the send may have gone out, so nothing repeats it.
// LinkedIn's body never leaves this file: it can echo cookies, so only our kind and the status do.

import { fetch as undiciFetch, ProxyAgent, type Dispatcher } from "undici";
import { csrfToken, mergeSetCookies, serializeCookies, type CookieJar } from "./cookies.ts";
import { ACCEPT_NORMALIZED } from "./endpoints.ts";
import { ambiguousWrite, errorKindOf, LinkedInError, LinkedInUnconfirmed, neverConnected, type LinkedInErrorKind } from "./errors.ts";
import { proxyUrlFor, type Proxy } from "./proxyPool.ts";

export const VOYAGER_BASE = "https://www.linkedin.com/voyager/api";
export const WEB_BASE = "https://www.linkedin.com";
const CLIENT_VERSION = "1.13.37";
const TIMEOUT_MS = 30_000;
const DISPLAY_DENSITY = 2;
const DISPLAY_WIDTH = 1920;
const DISPLAY_HEIGHT = 1080;
const MAX_DISPATCHERS = 64;
const OK_MIN = 200;
const OK_MAX = 299;
const NO_CONTENT = 204;
const TOO_MANY = 429;
const LINKEDIN_BLOCKED = 999;
const SECOND_MS = 1000;
/** After a 429 or 999 the whole account rests at least this long. */
export const BACKOFF_MS = 60_000;
const READ_GAP_MIN_MS = 1_200;
const READ_GAP_MAX_MS = 2_800;
const WRITE_GAP_MIN_MS = 3_000;
const WRITE_GAP_MAX_MS = 6_500;
const REDIRECT_MIN = 300;
const REDIRECT_MAX = 399;
export const READ_GAP_MS: [number, number] = [READ_GAP_MIN_MS, READ_GAP_MAX_MS];
export const WRITE_GAP_MS: [number, number] = [WRITE_GAP_MIN_MS, WRITE_GAP_MAX_MS];

export type Session = { jar: CookieJar; userAgent: string; timeZone: string; proxy: Proxy | null };
export type Fetcher = (url: string, init: Record<string, unknown>) => Promise<Response>;
export type Me = { memberId: string; name: string; publicIdentifier: string | null; profileUrl: string | null };

/** What the account's owner hears from the transport: cookies LinkedIn rotated, and a session LinkedIn ended. */
export type Hooks = {
  onCookies?: (jar: CookieJar, revision: number) => void | Promise<void>;
  onExpired?: (kind: Extract<LinkedInErrorKind, "reconnect" | "restricted">) => void | Promise<void>;
};
/** Keeps the gap between requests across processes (pacing.ts). take waits for this account's next slot. */
export type Pacer = { take: (write: boolean, gapMs: number) => Promise<void>; defer: (ms: number) => Promise<void> };
/** One connected account, as every operation takes it. */
export type Account = {
  id: string;
  memberId: string;
  session: Session;
  revision?: number;
  pacer?: Pacer;
  hooks?: Hooks;
  fetcher?: Fetcher;
  env?: NodeJS.ProcessEnv;
  gaps?: { read: [number, number]; write: [number, number] };
};
export type VoyagerRequest = {
  method?: "GET" | "POST";
  path: string;
  body?: unknown;
  accept?: string;
  /** A send: paced as a write, and an unclear answer is LinkedInUnconfirmed. */
  write?: boolean;
  /** A linkedin.com page action (not Voyager): answered as text. */
  web?: boolean;
  referer?: string;
};

// ---------------------------------------------------------------- proxy

const dispatchers = new Map<string, Dispatcher>();
async function closeQuietly(d: Dispatcher | undefined) {
  try {
    await d?.close();
  } catch {
    // An old connection that won't close is dropped all the same.
  }
}
function dispatcherFor(url: string): Dispatcher {
  const hit = dispatchers.get(url);
  if (hit) return hit;
  if (dispatchers.size >= MAX_DISPATCHERS) {
    const oldest = dispatchers.keys().next().value;
    if (oldest) {
      void closeQuietly(dispatchers.get(oldest));
      dispatchers.delete(oldest);
    }
  }
  const d = new ProxyAgent(url);
  dispatchers.set(url, d);
  return d;
}

/** undici's fetch, through the IP's proxy when there is one. */
const defaultFetcher: Fetcher = (url, init) => undiciFetch(url, init as Parameters<typeof undiciFetch>[1]) as unknown as Promise<Response>;

// ---------------------------------------------------------------- pacing (in process)

const accountQueues = new Map<string, Promise<void>>();
const nextRequestAt = new Map<string, number>();

export const jitter = ([min, max]: [number, number]) => min + Math.floor(Math.random() * (max - min));
export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Runs `task` after every earlier request for this account in this process has finished and its gap has passed. With
 * a pacer the gap is taken from Postgres instead, shared with the other worker processes.
 */
export async function runPaced<T>(
  accountId: string,
  write: boolean,
  task: () => Promise<T>,
  o: { gaps?: { read: [number, number]; write: [number, number] }; pacer?: Pacer } = {},
): Promise<T> {
  const gaps = o.gaps ?? { read: READ_GAP_MS, write: WRITE_GAP_MS };
  const previous = accountQueues.get(accountId) ?? Promise.resolve();
  let release = () => {};
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = (async () => {
    await previous;
    await current;
  })();
  accountQueues.set(accountId, chained);
  await previous;
  try {
    const waitMs = (nextRequestAt.get(accountId) ?? 0) - Date.now();
    if (waitMs > 0) await wait(waitMs);
    if (o.pacer) await o.pacer.take(write, jitter(write ? gaps.write : gaps.read));
    return await task();
  } finally {
    if (!o.pacer) nextRequestAt.set(accountId, Math.max(nextRequestAt.get(accountId) ?? 0, Date.now() + jitter(write ? gaps.write : gaps.read)));
    release();
    if (accountQueues.get(accountId) === chained) accountQueues.delete(accountId);
  }
}

/**
 * After a 429 or 999 the whole account backs off, not just the call that got it: in Postgres with a pacer (the next
 * take answers rate_limited instead of holding a worker), else in this process.
 */
async function deferAccount(acc: Account, ms: number) {
  if (!acc.pacer) {
    nextRequestAt.set(acc.id, Math.max(nextRequestAt.get(acc.id) ?? 0, Date.now() + ms));
    return;
  }
  try {
    await acc.pacer.defer(ms);
  } catch {
    // Unsaved, the rest is lost; LinkedIn answers 429 again and it's saved then.
    nextRequestAt.set(acc.id, Math.max(nextRequestAt.get(acc.id) ?? 0, Date.now() + ms));
  }
}

// ---------------------------------------------------------------- the live jar

// The jar each account last used in this process, with LinkedIn's rotations applied, and how many times it turned.
const liveJars = new Map<string, { jar: CookieJar; revision: number }>();

/** The session an account sends with now: its rotated jar when LinkedIn turned one in this process. */
export function sessionOf(acc: Account): Session {
  const live = liveJars.get(acc.id);
  return live ? { ...acc.session, jar: live.jar } : acc.session;
}

/** Forgets an account's rotated jar (a reconnect or disconnect brings a new one). */
export const forgetJar = (accountId: string) => liveJars.delete(accountId);

// ---------------------------------------------------------------- one request

/** The headers a logged-in linkedin.com tab sends on a Voyager call. */
export function headersFor(s: Session, accept = ACCEPT_NORMALIZED, hasBody = false): Record<string, string> {
  return {
    "user-agent": s.userAgent,
    accept,
    "accept-language": "en-US,en;q=0.9",
    "csrf-token": csrfToken(s.jar),
    cookie: serializeCookies(s.jar),
    "x-li-lang": "en_US",
    "x-restli-protocol-version": "2.0.0",
    "x-li-track": JSON.stringify({
      clientVersion: CLIENT_VERSION,
      mpVersion: CLIENT_VERSION,
      osName: "web",
      timezone: s.timeZone || "UTC",
      deviceFormFactor: "DESKTOP",
      mpName: "voyager-web",
      displayDensity: DISPLAY_DENSITY,
      displayWidth: DISPLAY_WIDTH,
      displayHeight: DISPLAY_HEIGHT,
    }),
    referer: "https://www.linkedin.com/feed/",
    ...(hasBody ? { "content-type": "application/json; charset=UTF-8", origin: WEB_BASE } : {}),
  };
}

/** The headers for a linkedin.com page action (the sent-invitations page's withdraw). */
function webHeadersFor(s: Session, accept: string, referer: string | undefined): Record<string, string> {
  return {
    "user-agent": s.userAgent,
    accept,
    "accept-language": "en-US,en;q=0.9",
    cookie: serializeCookies(s.jar),
    "csrf-token": csrfToken(s.jar),
    "content-type": "application/json",
    origin: WEB_BASE,
    referer: referer ?? "https://www.linkedin.com/feed/",
  };
}

async function bodyOf(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return "";
  }
}

function setCookieHeaders(res: Response): string[] {
  const headers = res.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof headers.getSetCookie === "function") return headers.getSetCookie();
  const single = res.headers.get("set-cookie");
  return single ? [single] : [];
}

function retryAfterMs(value: string | null): number {
  const seconds = Number(value);
  return value && Number.isFinite(seconds) && seconds >= 0 ? seconds * SECOND_MS : 0;
}

const sessionKind = (kind: LinkedInErrorKind) => kind === "reconnect" || kind === "restricted";

async function expire(hooks: Hooks | undefined, kind: LinkedInErrorKind) {
  if (!sessionKind(kind)) return;
  try {
    await hooks?.onExpired?.(kind as "reconnect" | "restricted");
  } catch {
    // Marking the account is best effort; the error still stops this call.
  }
}

/**
 * Sends once and checks what every answer needs checked: the connection opened, the cookies LinkedIn rotated (a
 * cleared li_at is a sign-out) and redirects. The answer, with the rotated jar or null.
 */
async function sendOnce(
  s: Session,
  req: VoyagerRequest,
  o: { fetcher?: Fetcher; env?: NodeJS.ProcessEnv; hooks?: Hooks },
): Promise<{ res: Response; rotated: CookieJar | null }> {
  const proxyUrl = proxyUrlFor(s.proxy, o.env ?? process.env);
  const hasBody = req.body !== undefined;
  const accept = req.accept ?? ACCEPT_NORMALIZED;
  const init: Record<string, unknown> = {
    method: req.method ?? "GET",
    redirect: "manual",
    headers: req.web ? webHeadersFor(s, accept, req.referer) : headersFor(s, accept, hasBody),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...(hasBody ? { body: JSON.stringify(req.body) } : {}),
  };
  if (proxyUrl) init.dispatcher = dispatcherFor(proxyUrl);
  let res: Response;
  try {
    res = await (o.fetcher ?? defaultFetcher)(`${req.web ? WEB_BASE : VOYAGER_BASE}${req.path}`, init);
  } catch (e) {
    // Nothing reached LinkedIn when no connection opened. Otherwise a send may have gone out.
    if (neverConnected(e)) throw new LinkedInError("unreachable");
    if (req.write) throw new LinkedInUnconfirmed();
    throw new LinkedInError("failed");
  }
  const rotated = mergeSetCookies(s.jar, setCookieHeaders(res));
  if (rotated && !rotated.li_at) {
    await expire(o.hooks, "reconnect");
    throw new LinkedInError("reconnect", res.status);
  }
  if (res.status >= OK_MIN && res.status <= OK_MAX) return { res, rotated };
  if (res.status >= REDIRECT_MIN && res.status <= REDIRECT_MAX) {
    // A redirect to sign-in or a security check ends the session; any other is never followed.
    const kind = errorKindOf(res.status, res.headers.get("location"), "", req.write);
    await expire(o.hooks, kind);
    throw new LinkedInError(kind, res.status);
  }
  return { res, rotated };
}

/**
 * One Voyager GET with no account behind it yet (the /me check when a rep connects). The parsed JSON, with the jar
 * LinkedIn rotated (or null when it didn't). Throws LinkedInError with a fixed kind.
 */
export async function voyagerGet(s: Session, path: string, o: { fetcher?: Fetcher; env?: NodeJS.ProcessEnv } = {}): Promise<{ data: unknown; jar: CookieJar | null }> {
  const { res, rotated } = await sendOnce(s, { path }, o);
  if (res.status < OK_MIN || res.status > OK_MAX) throw new LinkedInError(errorKindOf(res.status, res.headers.get("location"), await bodyOf(res)), res.status);
  try {
    return { data: await res.json(), jar: rotated };
  } catch {
    throw new LinkedInError("failed", res.status);
  }
}

/**
 * One request for a connected account, in its paced queue. The parsed JSON (undefined for an empty answer), or the
 * text for a page action. Rotated cookies go to the account's hooks; an ended session marks the account through them.
 */
export async function voyagerRequest(acc: Account, req: VoyagerRequest): Promise<unknown> {
  return runPaced(
    acc.id,
    Boolean(req.write),
    async () => {
      const { res, rotated } = await sendOnce(sessionOf(acc), req, { fetcher: acc.fetcher, env: acc.env, hooks: acc.hooks });
      if (rotated) {
        const revision = (liveJars.get(acc.id)?.revision ?? acc.revision ?? 0) + 1;
        liveJars.set(acc.id, { jar: rotated, revision });
        try {
          await acc.hooks?.onCookies?.(rotated, revision);
        } catch {
          // Saving the jar is retried on the next rotation; this answer still counts.
        }
      }
      const status = res.status;
      if (status >= OK_MIN && status <= OK_MAX) {
        if (status === NO_CONTENT) return undefined;
        const body = await bodyOf(res);
        if (req.web) return body;
        if (!body) return undefined;
        try {
          return JSON.parse(body) as unknown;
        } catch {
          if (req.write) throw new LinkedInUnconfirmed();
          throw new LinkedInError("failed", status);
        }
      }
      const body = await bodyOf(res);
      if (req.write && ambiguousWrite(status)) throw new LinkedInUnconfirmed();
      const kind = errorKindOf(status, null, body, req.write);
      await expire(acc.hooks, kind);
      if (status === TOO_MANY || status === LINKEDIN_BLOCKED) await deferAccount(acc, Math.max(retryAfterMs(res.headers.get("retry-after")), BACKOFF_MS));
      throw new LinkedInError(kind, status);
    },
    { gaps: acc.gaps, pacer: acc.pacer },
  );
}

// ---------------------------------------------------------------- /me

type Rec = Record<string, unknown>;
const obj = (v: unknown): Rec | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

// A LinkedIn profile urn and its member id: accepts "urn:li:fs_miniProfile:ACoAA1", "urn:li:fsd_profile:ACoAA1";
// refuses "urn:li:company:1", "ACoAA1".
// https://regex101.com/?regex=%5Eurn%3Ali%3A(%3F%3Afsd_profile%7Cfs_miniProfile%7Cfs_profile%7Cfs_normalized_profile%7Cmember%7Cperson)%3A(%5B%5E%2C)%5D%2B)%24&testString=urn%3Ali%3Afs_miniProfile%3AACoAA1
const PROFILE_URN = /^urn:li:(?:fsd_profile|fs_miniProfile|fs_profile|fs_normalized_profile|member|person):([^,)]+)$/;
const memberIdOf = (urn: unknown) => str(urn)?.match(PROFILE_URN)?.[1];

/** /me answers with the account's MiniProfile, inline or among `included`. Null when it doesn't. */
export function mapMe(response: unknown): Me | null {
  const r = obj(response);
  const data = obj(r?.data);
  const included = (Array.isArray(r?.included) ? r.included : []).map(obj).filter((e): e is Rec => !!e);
  const ref = str(data?.["*miniProfile"]);
  const mini = (ref ? included.find((e) => e.entityUrn === ref) : undefined) ?? obj(data?.miniProfile) ?? included.find((e) => typeof e.$type === "string" && e.$type.endsWith("MiniProfile"));
  if (!mini) return null;
  const memberId = memberIdOf(mini.dashEntityUrn) ?? memberIdOf(mini.entityUrn);
  if (!memberId) return null;
  const publicIdentifier = str(mini.publicIdentifier) ?? null;
  const name = [str(mini.firstName), str(mini.lastName)].filter(Boolean).join(" ") || "LinkedIn";
  return { memberId, name, publicIdentifier, profileUrl: publicIdentifier ? `https://www.linkedin.com/in/${publicIdentifier}` : null };
}

/** Who this session is: one /me read. */
export async function getMe(s: Session, o: { fetcher?: Fetcher; env?: NodeJS.ProcessEnv } = {}): Promise<{ me: Me; jar: CookieJar }> {
  const { data, jar } = await voyagerGet(s, "/me", o);
  const me = mapMe(data);
  if (!me) throw new LinkedInError("reconnect");
  return { me, jar: jar ?? s.jar };
}
