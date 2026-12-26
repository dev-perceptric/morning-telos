// Slack's Web API with fetch and node:crypto, no SDK: the feature flag (SLACK_* in .env.example), the signature check on
// what Slack sends us, trading an install's code for a bot token, and posting messages. Server only.
// Never logs a message's words or a token.
import { createHmac, timingSafeEqual } from "node:crypto";

type Env = Record<string, string | undefined>;

export type SlackConfig = { clientId: string; clientSecret: string; signingSecret: string };

/**
 * SLACK_CLIENT_ID, SLACK_CLIENT_SECRET and SLACK_SIGNING_SECRET, or null when any is missing or the wrong shape. Null
 * turns Slack off: Settings says it is not set up yet and /api/slack/events answers 503.
 */
export function slackConfig(env: Env): SlackConfig | null {
  const clientId = (env.SLACK_CLIENT_ID ?? "").trim();
  const clientSecret = (env.SLACK_CLIENT_SECRET ?? "").trim();
  const signingSecret = (env.SLACK_SIGNING_SECRET ?? "").trim();
  if (!/^\d+\.\d+$/.test(clientId) || !/^[0-9a-f]{32}$/i.test(clientSecret) || !/^[0-9a-f]{32}$/i.test(signingSecret)) return null;
  return { clientId, clientSecret, signingSecret };
}

/**
 * What the app may do: see mentions, read direct messages sent to it and channels it was added to (for replies in its
 * own threads), and post. Keep it the same as the app's settings in Slack.
 */
export const SLACK_SCOPES = ["app_mentions:read", "channels:history", "chat:write", "groups:history", "im:history"] as const;

// ─────────────── is it really Slack ───────────────

/** A signed request older than this is refused, so a copied one can't be sent again later. */
const MAX_AGE_S = 300;

/** Whether Slack signed this exact body, just now. https://docs.slack.dev/authentication/verifying-requests-from-slack */
export function fromSlack(secret: string, r: { body: string; signature: string | null; timestamp: string | null }, nowMs: number): boolean {
  if (!r.signature || !r.timestamp || !/^\d{1,12}$/.test(r.timestamp)) return false;
  if (Math.abs(nowMs / 1000 - Number(r.timestamp)) > MAX_AGE_S) return false;
  const want = Buffer.from(`v0=${createHmac("sha256", secret).update(`v0:${r.timestamp}:${r.body}`).digest("hex")}`);
  const got = Buffer.from(r.signature);
  return got.length === want.length && timingSafeEqual(got, want);
}

// ─────────────── installing ───────────────

/** Slack's Add to Slack page. `state` comes back with the person, so we know who started it. */
export const installUrl = (cfg: SlackConfig, redirectUri: string, state: string) =>
  `https://slack.com/oauth/v2/authorize?${new URLSearchParams({ client_id: cfg.clientId, scope: SLACK_SCOPES.join(","), redirect_uri: redirectUri, state })}`;

/** Opens our app's direct messages in this Slack. */
export const openUrl = (appId: string, teamId: string) => `https://slack.com/app_redirect?${new URLSearchParams({ app: appId, team: teamId })}`;

// ─────────────── calling ───────────────

const TIMEOUT_MS = 15_000;
const TRIES = 3;
const MAX_WAIT_S = 30;

export class SlackError extends Error {
  /** Slack's own word for the problem, like channel_not_found. */
  readonly code: string;
  constructor(method: string, code: string) {
    super(`Slack ${method} failed: ${code}`);
    this.name = "SlackError";
    this.code = code;
  }
}

/** The install is gone: someone removed the app in Slack, or its token was revoked. */
export const isGone = (e: unknown) => e instanceof SlackError && ["token_revoked", "account_inactive", "invalid_auth", "app_uninstalled", "team_access_not_granted"].includes(e.code);

export type CallDeps = { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void> };
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** One Web API call. Waits and tries again when Slack says to slow down. A timeout isn't tried again: it may have posted. */
export async function callSlack(method: string, params: Record<string, string>, auth: string | null, deps: CallDeps = {}): Promise<Record<string, unknown>> {
  for (let n = 1; ; n++) {
    const res = await (deps.fetch ?? fetch)(`https://slack.com/api/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=utf-8", ...(auth ? { Authorization: auth } : {}) },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch((e: unknown) => {
      throw new SlackError(method, e instanceof Error && e.name === "TimeoutError" ? "timeout" : "unreachable");
    });
    if (res.status === 429 && n < TRIES) {
      await (deps.sleep ?? wait)(Math.min(Number(res.headers.get("retry-after")) || 1, MAX_WAIT_S) * 1000);
      continue;
    }
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!data || data.ok !== true) throw new SlackError(method, typeof data?.error === "string" ? data.error.slice(0, 80) : `http_${res.status}`);
    return data;
  }
}

export type Install = { teamId: string; teamName: string; botUser: string; appId: string; token: string; slackUser: string };

/** Trades the code from Add to Slack for this Slack's bot token. "org" when they picked a whole organization. */
export async function tradeCode(cfg: SlackConfig, code: string, redirectUri: string, deps: CallDeps = {}): Promise<Install | "org"> {
  const basic = `Basic ${Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64")}`;
  const d = await callSlack("oauth.v2.access", { code, redirect_uri: redirectUri }, basic, deps);
  const team = d.team as { id?: unknown; name?: unknown } | null;
  if (d.is_enterprise_install === true || !team) return "org";
  const out = { teamId: team.id, teamName: team.name, botUser: d.bot_user_id, appId: d.app_id, token: d.access_token, slackUser: (d.authed_user as { id?: unknown } | undefined)?.id };
  if (Object.values(out).some((v) => typeof v !== "string" || !v) || !String(out.token).startsWith("xoxb-")) throw new SlackError("oauth.v2.access", "incomplete_answer");
  return out as Install;
}

/** Slack asks for a few thousand characters at most in one message. */
export const SLACK_MAX_CHARS = 3500;

export type Spot = { channel: string; thread: string | null };
const post = { unfurl_links: "false", unfurl_media: "false" };

/** The calls one Slack's bot token makes. */
export function slackBot(token: string, deps: CallDeps = {}) {
  const auth = `Bearer ${token}`;
  const at = (s: Spot) => ({ channel: s.channel, ...(s.thread ? { thread_ts: s.thread } : {}) });
  return {
    /** Posts a message and returns its id. */
    post: async (s: Spot, text: string) => String((await callSlack("chat.postMessage", { ...at(s), ...post, text }, auth, deps)).ts),
    /** Changes a message we posted. */
    update: async (channel: string, ts: string, text: string) => void (await callSlack("chat.update", { channel, ts, text }, auth, deps)),
    /** A note in a channel that only this person sees. */
    whisper: async (s: Spot, user: string, text: string) => void (await callSlack("chat.postEphemeral", { ...at(s), user, text }, auth, deps)),
    /** Cancels the token. */
    revoke: async () => void (await callSlack("auth.revoke", {}, auth, deps)),
  };
}
export type SlackBot = ReturnType<typeof slackBot>;

/** Holds the state of an Add to Slack in the browser that started it (src/app/api/slack). */
export const STATE_COOKIE = "mt_slack_state";
