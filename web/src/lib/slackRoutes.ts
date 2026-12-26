// Settings > Text your team > Slack, and coming back from Slack's own page, as pure routes. The gate, the database and
// Slack come in as deps, so tests run them without Supabase or Slack.
//   linkRoute     POST /api/slack/link { workspaceId, action }:
//     status      is Slack set up, which Slack is connected, and is this member linked
//     install     Slack's Add to Slack page (owner and admins). `state` goes in this browser's cookie too
//     link        a one-time code this member sends our bot (editors and up)
//     unlink      unlinks this member
//     disconnect  disconnects Slack for the whole workspace (owner and admins)
//   installRoute  GET /api/slack/callback, where Slack sends the person after Add to Slack
import { SLACK_MESSAGES as M } from "./slack.ts";
import { installUrl, openUrl, type Install, type SlackConfig } from "./slackApi.ts";
import type { Gate } from "./smsRoutes.ts";
import { linkCodeHash, LINK_MINUTES, newLinkCode } from "./telegramApi.ts";
import type { Role } from "./workspace.ts";

export type Result = { status: number; body: Record<string, unknown>; state?: string };
const fail = (status: number, error: string): Result => ({ status, body: { error } });

export type LinkDeps = {
  gate: Gate;
  config: SlackConfig | null;
  redirectUri: string;
  team: (workspaceId: string) => Promise<{ team_id: string; team_name: string; app_id: string } | null>;
  isLinked: (workspaceId: string, userId: string) => Promise<boolean>;
  /** slack_code_start(). */
  startCode: (kind: "install" | "link", userId: string, workspaceId: string, hash: string, minutes: number) => Promise<string>;
  unlink: (workspaceId: string, userId: string) => Promise<void>;
  /** Forgets this workspace's Slack and cancels the token. */
  disconnect: (workspaceId: string) => Promise<void>;
  /** A new code. Tests pass a fixed one. */
  newCode?: () => string;
};

const NEED: Record<string, Exclude<Role, "owner">> = { status: "viewer", unlink: "viewer", link: "editor", install: "admin", disconnect: "admin" };

export async function linkRoute(b: Record<string, unknown>, d: LinkDeps): Promise<Result> {
  const action = typeof b.action === "string" ? b.action : "status";
  if (!Object.hasOwn(NEED, action)) return fail(400, "Unknown action.");
  const who = await d.gate(NEED[action]);
  if (!who.ok) return fail(who.status, who.error);
  const ws = String(b.workspaceId);
  if (action === "unlink") await d.unlink(ws, who.userId);
  if (action === "disconnect") await d.disconnect(ws);
  if (action === "install" || action === "link") {
    if (!d.config) return fail(503, M.notSetUp);
    const code = (d.newCode ?? newLinkCode)();
    const started = await d.startCode(action, who.userId, ws, linkCodeHash(code), LINK_MINUTES);
    if (started !== "ok") return fail(403, action === "install" ? M.notAllowed : M.notEditor);
    return action === "install" ? { status: 200, body: { url: installUrl(d.config, d.redirectUri, code) }, state: code } : { status: 200, body: { code: `link ${code}` } };
  }
  const [team, linked] = await Promise.all([d.team(ws), d.isLinked(ws, who.userId)]);
  return { status: 200, body: { ready: Boolean(d.config), team: team?.team_name ?? null, open: team ? openUrl(team.app_id, team.team_id) : null, linked } };
}

// ─────────────── back from Slack ───────────────

export type InstallDeps = {
  config: SlackConfig | null;
  /** Trades the code for the bot token. "org" when they picked a whole organization. */
  trade: (code: string) => Promise<Install | "org">;
  /** Seals the token and calls slack_install(). */
  save: (codeHash: string, i: Install) => Promise<string>;
};

/**
 * What to tell the person, as a word in SLACK_BACK. `cookie` is the state this browser got when it tapped Add to Slack.
 * It has to be the same one, so nobody can send another company's admin a link that puts their Slack in the sender's
 * workspace.
 */
export async function installRoute(q: URLSearchParams, cookie: string | null, d: InstallDeps): Promise<string> {
  const state = q.get("state");
  if (!d.config) return "failed";
  if (!state || !cookie || linkCodeHash(state) !== linkCodeHash(cookie)) return "expired";
  const code = q.get("code");
  if (q.get("error") || !code) return "denied";
  const install = await d.trade(code);
  if (install === "org") return "org";
  const saved = await d.save(linkCodeHash(state), install);
  if (saved === "ok" || saved === "taken") return saved;
  return saved === "not_allowed" ? "failed" : "expired";
}
