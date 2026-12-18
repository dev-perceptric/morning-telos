// Settings > Text your team > Telegram, as a pure route (POST /api/telegram/link). The gate, the database and the
// config come in as deps, so tests run it without Supabase or Telegram. One body, one action:
//   status      where things stand: is Telegram set up, is this member's chat linked, alerts and workspaces
//   connect     makes a one-time code and answers the t.me link that carries it (editors and up)
//   alerts      turns Telegram alerts on or off, and picks where alerts go: text, Telegram or both
//   workspace   picks the workspace messages go to (editors and up in it)
//   disconnect  unlinks the chat. Nothing is sent to it again.
import { ALERT_KEYS, type AlertKey, type Gate } from "./smsRoutes.ts";
import { cleanZone } from "./sms.ts";
import { ALERTS_VIA, linkUrl, TELEGRAM_MESSAGES as M, type AlertsVia } from "./telegram.ts";
import { linkCodeHash, LINK_MINUTES, newLinkCode, type TelegramConfig } from "./telegramApi.ts";

export type Result = { status: number; body: Record<string, unknown> };

const OK = 200;
const BAD_REQUEST = 400;
const NOT_READY = 503;

export type ChatSettings = {
  workspace_id: string;
  username: string | null;
  alerts_via: AlertsVia;
  alert_approvals: boolean;
  alert_notes: boolean;
  alert_morning: boolean;
};

export type LinkDeps = {
  gate: Gate;
  config: TelegramConfig | null;
  row: (userId: string) => Promise<ChatSettings | null>;
  /** Whether this member also linked a phone for texts, so Settings can offer "Text and Telegram". */
  hasPhone: (userId: string) => Promise<boolean>;
  /** The workspaces this member edits in, so they can pick where messages go. */
  workspaces: (userId: string) => Promise<{ id: string; name: string }[]>;
  /** telegram_code_start(). */
  startCode: (userId: string, workspaceId: string, hash: string, zone: string, minutes: number) => Promise<string>;
  /** Saves the switches given, and where alerts go when given. */
  setAlerts: (userId: string, on: Partial<Record<AlertKey, boolean>>, via: AlertsVia | null) => Promise<void>;
  moveTo: (userId: string, workspaceId: string) => Promise<void>;
  remove: (userId: string) => Promise<void>;
  /** A new link code. Tests pass a fixed one. */
  newCode?: () => string;
};

const fail = (status: number, error: string): Result => ({ status, body: { error } });

async function status(userId: string, d: LinkDeps): Promise<Result> {
  const [row, workspaces, hasPhone] = await Promise.all([d.row(userId), d.workspaces(userId), d.hasPhone(userId)]);
  return {
    status: OK,
    body: {
      ready: Boolean(d.config),
      bot: d.config?.username ?? null,
      linked: Boolean(row),
      username: row?.username ?? null,
      workspaceId: row?.workspace_id ?? null,
      via: row?.alerts_via ?? "both",
      alerts: { approvals: Boolean(row?.alert_approvals), notes: Boolean(row?.alert_notes), morning: Boolean(row?.alert_morning) },
      hasPhone,
      workspaces,
    },
  };
}

const EDITOR_ACTIONS: readonly string[] = ["connect", "workspace"];

/** POST /api/telegram/link { workspaceId, action, ... }. Each member manages only their own chat. */
export async function linkRoute(b: Record<string, unknown>, d: LinkDeps): Promise<Result> {
  const action = typeof b.action === "string" ? b.action : "status";
  const who = await d.gate(EDITOR_ACTIONS.includes(action) ? "editor" : "viewer");
  if (!who.ok) return fail(who.status, who.error);
  const ws = String(b.workspaceId);
  const me = who.userId;
  if (action === "status") return status(me, d);
  if (action === "disconnect") {
    await d.remove(me);
    return { status: OK, body: { ok: true } };
  }
  if (action === "alerts") {
    if (!(await d.row(me))) return fail(BAD_REQUEST, M.notLinked);
    const on = Object.fromEntries(ALERT_KEYS.filter((k) => typeof b[k] === "boolean").map((k) => [k, b[k] as boolean]));
    const via = ALERTS_VIA.includes(b.via as AlertsVia) ? (b.via as AlertsVia) : null;
    await d.setAlerts(me, on, via);
    return status(me, d);
  }
  if (action === "workspace") {
    if (!(await d.row(me))) return fail(BAD_REQUEST, M.notLinked);
    await d.moveTo(me, ws);
    return status(me, d);
  }
  if (action === "connect") {
    if (!d.config) return fail(NOT_READY, M.notSetUp);
    const code = (d.newCode ?? newLinkCode)();
    const started = await d.startCode(me, ws, linkCodeHash(code), cleanZone(b.timeZone), LINK_MINUTES);
    if (started !== "ok") return fail(BAD_REQUEST, M.viewers);
    return { status: OK, body: { ok: true, url: linkUrl(d.config.username, code), minutes: LINK_MINUTES } };
  }
  return fail(BAD_REQUEST, "Unknown action.");
}
