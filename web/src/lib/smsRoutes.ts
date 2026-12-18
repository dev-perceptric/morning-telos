// Settings > Text your team, as a pure route (POST /api/sms/phone). The gate, the database and Twilio come in as deps,
// so tests run it without Supabase or Twilio. One body, one action:
//   status     where things stand: is texting set up, the number to text, this member's phone, alerts and workspaces
//   send       texts a 6-digit code to a number (editors and up)
//   verify     checks the code and links the number to this member
//   alerts     turns alerts on or off
//   workspace  picks the workspace texts go to (editors and up in it)
//   remove     unlinks the phone. Nothing is texted to it again.
import { createHmac } from "node:crypto";
import { cleanCode, cleanPhone, cleanZone, codeText, newCode, SMS_MESSAGES as M, type TwilioConfig } from "./sms.ts";
import { TwilioError, TWILIO_STOPPED } from "./twilio.ts";

export type Result = { status: number; body: Record<string, unknown> };
type Min = "viewer" | "editor" | "admin" | "owner";
export type Gate = (min: Min) => Promise<{ ok: true; userId: string; email: string | null } | { ok: false; status: number; error: string }>;

const OK = 200;
const BAD_REQUEST = 400;
const TOO_MANY = 429;
const BAD_GATEWAY = 502;
const NOT_READY = 503;

export type PhoneRow = { phone: string; workspace_id: string; time_zone: string; alert_approvals: boolean; alert_notes: boolean; alert_morning: boolean };
export type AlertKey = "approvals" | "notes" | "morning";
export const ALERT_KEYS: readonly AlertKey[] = ["approvals", "notes", "morning"];

export type PhoneDeps = {
  gate: Gate;
  config: TwilioConfig | null;
  row: (userId: string) => Promise<PhoneRow | null>;
  /** The workspaces this member edits in, so they can pick where texts go. */
  workspaces: (userId: string) => Promise<{ id: string; name: string }[]>;
  isStopped: (phone: string) => Promise<boolean>;
  stop: (phone: string) => Promise<void>;
  /** sms_code_start(). */
  startCode: (userId: string, workspaceId: string, phone: string, hash: string, zone: string) => Promise<string>;
  /** The number of the code waiting for this member, if any. */
  pendingPhone: (userId: string) => Promise<string | null>;
  /** sms_code_check(). */
  checkCode: (userId: string, hash: string) => Promise<string>;
  /** Texts the code. Not counted in the daily caps; sms_code_start limits codes. */
  sendCode: (phone: string, body: string) => Promise<void>;
  /** Texts the welcome, with the rates line, to a newly linked number. */
  welcome: (userId: string) => Promise<void>;
  setAlerts: (userId: string, on: Partial<Record<AlertKey, boolean>>) => Promise<void>;
  moveTo: (userId: string, workspaceId: string) => Promise<void>;
  remove: (userId: string) => Promise<void>;
  log: (message: string) => void;
};

/** The code as stored: a SHA-256 HMAC keyed with the member and number, so the table never holds the code. */
export const codeHash = (code: string, userId: string, phone: string) => createHmac("sha256", `${userId}:${phone}`).update(code).digest("hex");

const fail = (status: number, error: string): Result => ({ status, body: { error } });

const START_ERRORS: Record<string, Result> = {
  not_member: fail(BAD_REQUEST, M.viewers),
  taken: fail(BAD_REQUEST, M.taken),
  too_many: fail(TOO_MANY, M.tooManyCodes),
  stopped: fail(BAD_REQUEST, M.stopped),
};
const CHECK_ERRORS: Record<string, Result> = {
  missing: fail(BAD_REQUEST, M.noCode),
  expired: fail(BAD_REQUEST, M.expiredCode),
  locked: fail(BAD_REQUEST, M.lockedCode),
  wrong: fail(BAD_REQUEST, M.badCode),
  taken: fail(BAD_REQUEST, M.taken),
  not_member: fail(BAD_REQUEST, M.viewers),
};

async function status(userId: string, d: PhoneDeps): Promise<Result> {
  const [row, workspaces] = await Promise.all([d.row(userId), d.workspaces(userId)]);
  return {
    status: OK,
    body: {
      ready: Boolean(d.config),
      number: d.config?.from ?? null,
      phone: row?.phone ?? null,
      workspaceId: row?.workspace_id ?? null,
      timeZone: row?.time_zone ?? null,
      alerts: { approvals: Boolean(row?.alert_approvals), notes: Boolean(row?.alert_notes), morning: Boolean(row?.alert_morning) },
      stopped: row ? await d.isStopped(row.phone) : false,
      workspaces,
    },
  };
}

/** POST /api/sms/phone { workspaceId, action, ... }. */
export async function phoneRoute(b: Record<string, unknown>, d: PhoneDeps): Promise<Result> {
  const action = typeof b.action === "string" ? b.action : "status";
  const who = await d.gate(action === "status" || action === "remove" || action === "alerts" ? "viewer" : "editor");
  if (!who.ok) return fail(who.status, who.error);
  const ws = String(b.workspaceId);
  const me = who.userId;
  if (action === "status") return status(me, d);
  if (action === "remove") {
    await d.remove(me);
    return { status: OK, body: { ok: true } };
  }
  if (action === "alerts") {
    const on = Object.fromEntries(ALERT_KEYS.filter((k) => typeof b[k] === "boolean").map((k) => [k, b[k] as boolean]));
    if (!(await d.row(me))) return fail(BAD_REQUEST, M.noCode);
    await d.setAlerts(me, on);
    return status(me, d);
  }
  if (action === "workspace") {
    if (!(await d.row(me))) return fail(BAD_REQUEST, M.noCode);
    await d.moveTo(me, ws);
    return status(me, d);
  }
  if (!d.config) return fail(NOT_READY, M.notSetUp);
  if (action === "send") {
    const phone = cleanPhone(b.phone);
    if (!phone.ok) return fail(BAD_REQUEST, phone.error);
    const code = newCode();
    const started = await d.startCode(me, ws, phone.value, codeHash(code, me, phone.value), cleanZone(b.timeZone));
    if (started !== "ok") return START_ERRORS[started] ?? fail(BAD_REQUEST, M.sendFailed);
    try {
      await d.sendCode(phone.value, codeText(code));
    } catch (e) {
      if (e instanceof TwilioError && e.code === TWILIO_STOPPED) {
        await d.stop(phone.value);
        return fail(BAD_REQUEST, M.stopped);
      }
      d.log(`Code text failed: ${String((e as Error)?.message ?? e)}`);
      return fail(BAD_GATEWAY, M.sendFailed);
    }
    return { status: OK, body: { ok: true, sent: true } };
  }
  if (action === "verify") {
    const code = cleanCode(b.code);
    if (!code) return fail(BAD_REQUEST, M.badCode);
    const phone = await d.pendingPhone(me);
    if (!phone) return fail(BAD_REQUEST, M.noCode);
    const checked = await d.checkCode(me, codeHash(code, me, phone));
    if (checked !== "ok") return CHECK_ERRORS[checked] ?? fail(BAD_REQUEST, M.badCode);
    // The number is linked even when the welcome text doesn't go. The next text carries the rates line instead.
    await d.welcome(me).catch((e) => d.log(`Welcome text failed: ${String((e as Error)?.message ?? e)}`));
    return status(me, d);
  }
  return fail(BAD_REQUEST, "Unknown action.");
}

