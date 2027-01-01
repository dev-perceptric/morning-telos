// Alerts to a member outside the app, by any channel (texts in src/lib/smsInbound.ts, Telegram in
// src/lib/telegramInbound.ts): approvals waiting, meeting notes ready and the morning summary, for members who turned
// them on, never from 9 pm to 8 am their time. Each channel keeps its own switches and cursors on its own row
// (sms_phones, telegram_chats) and brings its own way to send. Pure: the database and the sending come in as deps.
import { APPROVAL_ALERT_GAP_MS, approvalsText, isQuiet, localTime, morningDue, morningText, notesText } from "./sms.ts";

const DAY = 86_400_000;
const ERROR_CHARS = 300;

export type Role = "owner" | "admin" | "editor" | "viewer";

/** One member's alert switches and cursors on one channel. */
export type AlertRow = {
  user_id: string;
  workspace_id: string;
  time_zone: string;
  alert_approvals: boolean;
  alert_notes: boolean;
  alert_morning: boolean;
  approvals_seen_at: string;
  /** When the last approvals alert went on this channel (sms_phones.approvals_texted_at, telegram_chats.approvals_sent_at). */
  approvals_texted_at: string | null;
  notes_seen_at: string;
  morning_sent_on: string | null;
};

/** The cursors an alert moves. */
export type AlertPatch = Partial<Pick<AlertRow, "morning_sent_on" | "approvals_seen_at" | "approvals_texted_at" | "notes_seen_at">>;

export type RunAlertDeps<R extends AlertRow> = {
  appUrl: string;
  now: () => number;
  /** Rows with at least one alert on. */
  rows: () => Promise<R[]>;
  /** True when nothing may go to this row now (like a number that replied STOP). */
  blocked: (row: R) => Promise<boolean>;
  role: (workspaceId: string, userId: string) => Promise<Role | null>;
  /** Approvals waiting in the workspace: all of them, and those that came after `since`. */
  pending: (workspaceId: string, since: string) => Promise<{ total: number; fresh: number }>;
  /** Meetings with notes saved after `since`, oldest first. */
  notesSince: (workspaceId: string, since: string) => Promise<{ title: string; todos: number; created_at: string }[]>;
  /** What the team did (activity rows) and how many meetings got notes since a time. */
  dayCounts: (workspaceId: string, since: string) => Promise<{ done: number; notes: number }>;
  /** True when no approvals alert went to this member on this channel in the last hour; saves the time. */
  claimApprovals: (userId: string) => Promise<boolean>;
  /** Moves the cursors, only while the row still holds the values in `was`. False when another run moved them first. */
  mark: (userId: string, patch: AlertPatch, was: AlertPatch) => Promise<boolean>;
  /** Sends one alert. True when it went. */
  send: (row: R, body: string) => Promise<boolean>;
  /** Whether a send that threw didn't go out and may work on the next run. */
  tryLater: (e: unknown) => boolean;
  log: (message: string) => void;
  /** Names the channel in logs, like "Text alerts". */
  label: string;
};

export type AlertCounts = { sent: number; held: number; skipped: number };

/** One member's alerts. Returns how many went, "held" in quiet hours, or "skipped". */
async function alertsFor<R extends AlertRow>(p: R, d: RunAlertDeps<R>, now: number): Promise<number | "held" | "skipped"> {
  if (await d.blocked(p)) return "skipped";
  const role = await d.role(p.workspace_id, p.user_id);
  if (!role || role === "viewer") return "skipped";
  if (isQuiet(now, p.time_zone)) return "held";
  const nowIso = new Date(now).toISOString();

  // The cursors move before the alert goes, so two runs at once never send it twice. An alert that didn't go puts them back.
  const send = async (body: string, moved: AlertPatch, was: AlertPatch) => {
    try {
      return await d.send(p, body);
    } catch (e) {
      if (d.tryLater(e)) await d.mark(p.user_id, was, moved);
      throw e;
    }
  };

  // The morning summary covers approvals and notes too, so nothing else goes with it.
  if (p.alert_morning && morningDue(now, p.time_zone, p.morning_sent_on)) {
    const since = new Date(now - DAY).toISOString();
    const [counts, waiting] = await Promise.all([d.dayCounts(p.workspace_id, since), d.pending(p.workspace_id, nowIso)]);
    const today = { morning_sent_on: localTime(now, p.time_zone).date };
    if (!(await d.mark(p.user_id, { ...today, approvals_seen_at: nowIso, notes_seen_at: nowIso }, { morning_sent_on: p.morning_sent_on }))) return 0;
    const text = morningText({ ...counts, approvals: waiting.total }, d.appUrl);
    const was = { morning_sent_on: p.morning_sent_on, approvals_seen_at: p.approvals_seen_at, notes_seen_at: p.notes_seen_at };
    return text && (await send(text, today, was)) ? 1 : 0;
  }

  let sent = 0;
  if (p.alert_approvals) {
    const texted = p.approvals_texted_at ? Date.parse(p.approvals_texted_at) : 0;
    const waiting = now - texted >= APPROVAL_ALERT_GAP_MS ? await d.pending(p.workspace_id, p.approvals_seen_at) : null;
    if (waiting?.fresh && (await d.claimApprovals(p.user_id)) && (await send(approvalsText(waiting.total, `${d.appUrl}/approvals`), {}, { approvals_seen_at: p.approvals_seen_at, approvals_texted_at: p.approvals_texted_at }))) sent += 1;
  }
  if (p.alert_notes) {
    const notes = await d.notesSince(p.workspace_id, p.notes_seen_at);
    const newest = notes.at(-1);
    if (newest) {
      const moved = { notes_seen_at: newest.created_at };
      const was = { notes_seen_at: p.notes_seen_at };
      if ((await d.mark(p.user_id, moved, was)) && (await send(notesText(notes, `${d.appUrl}/meetings`), moved, was))) sent += 1;
    }
  }
  return sent;
}

/** Runs every member's alerts on one channel. One member's problem is logged and never stops the others. */
export async function runAlerts<R extends AlertRow>(d: RunAlertDeps<R>): Promise<AlertCounts> {
  const now = d.now();
  const rows = await d.rows();
  return rows.reduce<Promise<AlertCounts>>(async (before, p) => {
    const c = await before;
    try {
      const out = await alertsFor(p, d, now);
      if (out === "held") return { ...c, held: c.held + 1 };
      if (out === "skipped") return { ...c, skipped: c.skipped + 1 };
      return { ...c, sent: c.sent + out };
    } catch (e) {
      d.log(`${d.label} for a member of workspace ${p.workspace_id} failed: ${String((e as Error)?.message ?? e).slice(0, ERROR_CHARS)}`);
      return { ...c, skipped: c.skipped + 1 };
    }
  }, Promise.resolve({ sent: 0, held: 0, skipped: 0 }));
}
