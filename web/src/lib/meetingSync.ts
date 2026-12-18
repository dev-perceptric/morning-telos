// After a call ends, the worker looks for its transcript in the business's own Google Meet or Zoom and writes notes.
// Transcripts can take a while to appear, so each call is checked every 30 minutes, at most 8 times over 3 days
// (supabase/048_meeting_notes.sql meeting_checks). Copied from Omniscient's src/lib/callSync.ts, src/lib/meet.ts and
// src/lib/zoom.ts. There each call starts from a calendar meeting; Morning Telos has no calendar sync, so it starts
// from the calls Meet and Zoom list themselves, and every call goes through Composio's actions (catalog.ts
// GOOGLEMEET_ACTIONS and ZOOM_ACTIONS) on the workspace's own connection.
// Pure: Composio, the download and the database come in as deps (src/lib/meetingServer.ts).

import { MeetingError, type Attendee, type NotesInput, type NotesResult } from "./meetingNotes.ts";
import { parseTranscript, type Line } from "./transcript.ts";

export const MS_PER_MINUTE = 60_000;
const MS_PER_SECOND = 1000;
const MS_PER_DAY = 86_400_000;
const RECHECK_MINUTES = 30;
/** Check a call again after this long. */
export const RECHECK_MS = RECHECK_MINUTES * MS_PER_MINUTE;
/** Stop checking a call after this many tries. */
export const MAX_ATTEMPTS = 8;
/** Look back this far for calls. */
export const LOOKBACK_DAYS = 3;
const SETTLE_MINUTES = 10;
/** A call must have ended this long ago before its transcript is looked for. */
export const SETTLE_MS = SETTLE_MINUTES * MS_PER_MINUTE;
/** Notes written in one run, so one workspace can't hold the worker. */
export const NOTES_PER_RUN = 3;
/** Calls looked at in one run. */
const CHECKS_PER_RUN = 10;
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
const PARTICIPANT_PAGE = 250;
const DAY_CHARS = 10;
const ERROR_CHARS = 200;
const why = (e: unknown) => String((e as Error)?.message ?? e).slice(0, ERROR_CHARS);

export type MeetingApp = "googlemeet" | "zoom";
/** Runs one of the app's listed actions on the workspace's own connection and returns its data. */
export type RunAction = (toolkit: MeetingApp, slug: string, args: Record<string, unknown>) => Promise<unknown>;
export type Found = { externalId: string; lines: Line[]; title: string | null; startedAt: string | null; attendees: Attendee[] } | "wait" | "none";
/** One finished call to look at: where it is from, its id, when it ended, and how to read its transcript. */
export type Candidate = { source: "meet" | "zoom"; key: string; endedAt: number; read: () => Promise<Found> };

const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");
const ms = (v: unknown) => {
  const t = Date.parse(str(v));
  return Number.isNaN(t) ? null : t;
};

/** The first list under one of these keys in Composio's answer, at the top or one level down. */
export function listOf(data: unknown, keys: string[]): Record<string, unknown>[] {
  const o = obj(data);
  const at = (x: Record<string, unknown>) => keys.map((k) => x[k]).find(Array.isArray) as unknown[] | undefined;
  const found = at(o) ?? Object.values(o).map(obj).map(at).find(Boolean);
  return (found ?? []).map(obj);
}

/** The next page's token, under either spelling. */
const nextToken = (data: unknown) => {
  const o = obj(data);
  const inner = Object.values(o).map(obj);
  return [o, ...inner].map((x) => str(x.nextPageToken) || str(x.next_page_token)).find(Boolean) ?? "";
};

/** Every page of a list, up to MAX_PAGES, one after another (each page needs the last one's token). */
async function allPages(fetchPage: (token: string) => Promise<unknown>, keys: string[]): Promise<Record<string, unknown>[]> {
  const step = async (token: string, page: number, got: Record<string, unknown>[]): Promise<Record<string, unknown>[]> => {
    const data = await fetchPage(token);
    const all = [...got, ...listOf(data, keys)];
    const next = nextToken(data);
    return next && page + 1 < MAX_PAGES ? step(next, page + 1, all) : all;
  };
  return step("", 0, []);
}

// ─────────────── Google Meet ───────────────

/** "abc" from "conferenceRecords/abc". */
const recordId = (name: string) => name.split("/").pop() ?? name;
const READY = new Set(["FILE_GENERATED", "ENDED"]);

/** A finished Meet call's transcript: "wait" while Meet is still writing it, "none" when the call had none. */
export async function meetTranscript(run: RunAction, record: { name: string; startTime: string }): Promise<Found> {
  const id = recordId(record.name);
  const transcripts = listOf(await run("googlemeet", "GOOGLEMEET_GET_TRANSCRIPTS_BY_CONFERENCE_RECORD_ID", { conference_record_id: id, page_size: PAGE_SIZE }), ["transcripts"]);
  if (!transcripts.length) return "none";
  const ready = transcripts.find((t) => READY.has(str(t.state)));
  if (!ready) return "wait";
  const transcriptId = recordId(str(ready.name));
  const [entries, people] = await Promise.all([
    allPages((token) => run("googlemeet", "GOOGLEMEET_LIST_TRANSCRIPT_ENTRIES", { conference_record_id: id, transcript_id: transcriptId, page_size: PAGE_SIZE, ...(token ? { page_token: token } : {}) }), ["transcriptEntries", "transcript_entries"]),
    allPages((token) => run("googlemeet", "GOOGLEMEET_LIST_PARTICIPANTS", { parent: record.name, page_size: PARTICIPANT_PAGE, ...(token ? { page_token: token } : {}) }), ["participants"]),
  ]);
  if (!entries.length) return str(ready.state) === "FILE_GENERATED" ? "none" : "wait";
  const nameOf = (p: Record<string, unknown>) => str(obj(p.signedInUser).displayName) || str(obj(p.signedinUser).displayName) || str(obj(p.anonymousUser).displayName) || str(obj(p.phoneUser).displayName) || "Someone";
  const names = new Map(people.map((p) => [str(p.name), nameOf(p)]));
  const start = ms(record.startTime) ?? 0;
  return {
    externalId: record.name,
    title: null,
    startedAt: record.startTime || null,
    attendees: [...new Set(names.values())].filter((n) => n !== "Someone").map((name) => ({ name, email: null })),
    lines: entries.map((e) => ({ speaker: names.get(str(e.participant)) ?? "Someone", text: str(e.text), at: Math.max(0, ((ms(e.startTime) ?? start) - start) / MS_PER_SECOND) })).filter((l) => l.text.trim()),
  };
}

/** Meet calls that ended in the last few days, newest first. */
export async function meetCandidates(run: RunAction, now: number): Promise<Candidate[]> {
  const since = new Date(now - LOOKBACK_DAYS * MS_PER_DAY).toISOString();
  const records = await allPages((token) => run("googlemeet", "GOOGLEMEET_LIST_CONFERENCE_RECORDS", { filter: `start_time>="${since}"`, page_size: PAGE_SIZE, ...(token ? { page_token: token } : {}) }), ["conference_records", "conferenceRecords"]);
  return records
    .map((r) => ({ name: str(r.name), startTime: str(r.startTime) || str(r.start_time), endedAt: ms(r.endTime) ?? ms(r.end_time) }))
    .filter((r): r is { name: string; startTime: string; endedAt: number } => Boolean(r.name) && r.endedAt !== null)
    .map((r) => ({ source: "meet" as const, key: r.name, endedAt: r.endedAt, read: () => meetTranscript(run, r) }));
}

// ─────────────── Zoom ───────────────

const DONE = "completed";

/** A Zoom cloud recording's transcript, through Composio's download (a short-lived file link). */
export async function zoomTranscript(run: RunAction, download: (url: string) => Promise<string>, m: { uuid: string; topic: string; start: string }): Promise<Found> {
  const data = obj(await run("zoom", "ZOOM_GET_MEETING_TRANSCRIPT", { meeting_id: m.uuid }));
  const content = obj(data.content ?? obj(data.data).content);
  const url = str(content.s3url);
  if (!url) return "wait";
  const lines = parseTranscript(await download(url));
  if (!lines.length) return "wait";
  return { externalId: m.uuid, title: m.topic || null, startedAt: m.start || null, attendees: [], lines };
}

/**
 * Zoom cloud recordings from the last few days. One with a finished transcript file is read; one still processing
 * waits; one with every file done and no transcript never has one.
 */
export async function zoomCandidates(run: RunAction, download: (url: string) => Promise<string>, now: number): Promise<Candidate[]> {
  const from = new Date(now - LOOKBACK_DAYS * MS_PER_DAY).toISOString().slice(0, DAY_CHARS);
  const to = new Date(now + MS_PER_DAY).toISOString().slice(0, DAY_CHARS);
  const meetings = await allPages((token) => run("zoom", "ZOOM_LIST_ALL_RECORDINGS", { user_id: "me", from, to, page_size: PAGE_SIZE, ...(token ? { next_page_token: token } : {}) }), ["meetings"]);
  return meetings
    .map((m) => {
      const files = (Array.isArray(m.recording_files) ? m.recording_files : []).map(obj);
      const ended = Math.max(0, ...files.map((f) => ms(f.recording_end) ?? 0));
      const transcript = files.find((f) => str(f.file_type).toUpperCase() === "TRANSCRIPT");
      const allDone = files.every((f) => !f.status || str(f.status) === DONE);
      const meeting = { uuid: str(m.uuid), topic: str(m.topic), start: str(m.start_time) };
      const read = async (): Promise<Found> => {
        if (!transcript) return allDone ? "none" : "wait";
        if (transcript.status && str(transcript.status) !== DONE) return "wait";
        return zoomTranscript(run, download, meeting);
      };
      return { source: "zoom" as const, key: meeting.uuid, endedAt: ended || (ms(m.start_time) ?? 0), read };
    })
    .filter((c) => c.key);
}

// ─────────────── one workspace's run ───────────────

export type Check = { source: string; external_id: string; attempts: number; checked_at: string };

export type SyncDeps = {
  /** The workspace's working meeting apps. */
  apps: () => Promise<MeetingApp[]>;
  run: RunAction;
  download: (url: string) => Promise<string>;
  /** Which of these calls already have notes. */
  done: (source: string, keys: string[]) => Promise<Set<string>>;
  checks: (source: string, keys: string[]) => Promise<Check[]>;
  /** Counts one more try for a call (attempts = MAX_ATTEMPTS stops it). */
  saveCheck: (source: string, key: string, attempts: number) => Promise<void>;
  notes: (input: Omit<NotesInput, "workspaceId">) => Promise<NotesResult>;
  /** The app's sign-in is gone: the Apps page asks to connect it again. */
  lostApp: (app: MeetingApp, e: unknown) => Promise<boolean>;
  log: (message: string) => void;
  now?: () => number;
};

/** Whether a call is due a check now: ended a while ago, no notes yet, and not checked too often or too lately. */
export function isDue(c: Pick<Candidate, "endedAt">, check: Check | undefined, now: number): boolean {
  if (c.endedAt > now - SETTLE_MS || c.endedAt < now - LOOKBACK_DAYS * MS_PER_DAY) return false;
  if (!check) return true;
  return check.attempts < MAX_ATTEMPTS && now - Date.parse(check.checked_at) > RECHECK_MS;
}

const SOURCE: Record<MeetingApp, "meet" | "zoom"> = { googlemeet: "meet", zoom: "zoom" };

/** The calls of one app that are due a check, each with its last check. */
async function dueFrom(app: MeetingApp, d: SyncDeps, now: number): Promise<{ app: MeetingApp; c: Candidate; check: Check | undefined }[]> {
  const all = app === "googlemeet" ? await meetCandidates(d.run, now) : await zoomCandidates(d.run, d.download, now);
  if (!all.length) return [];
  const keys = all.map((c) => c.key);
  const [done, checks] = await Promise.all([d.done(SOURCE[app], keys), d.checks(SOURCE[app], keys)]);
  const byKey = new Map(checks.map((c) => [c.external_id, c]));
  return all.filter((c) => !done.has(c.key) && isDue(c, byKey.get(c.key), now)).map((c) => ({ app, c, check: byKey.get(c.key) }));
}

type Tally = { notes: number; stop: boolean };

/** Reads one call's transcript and writes its notes. Returns the run's new tally; a plan at its cap stops the run. */
async function checkOne(c: Candidate, check: Check | undefined, d: SyncDeps, tally: Tally): Promise<Tally> {
  if (tally.stop || tally.notes >= NOTES_PER_RUN) return tally;
  const tries = (check?.attempts ?? 0) + 1;
  await d.saveCheck(c.source, c.key, tries);
  const found = await c.read();
  if (found === "none") {
    await d.saveCheck(c.source, c.key, MAX_ATTEMPTS);
    return tally;
  }
  if (found === "wait") return tally;
  try {
    await d.notes({ source: c.source, lines: found.lines, externalId: found.externalId, title: found.title, startedAt: found.startedAt, attendees: found.attendees });
    return { ...tally, notes: tally.notes + 1 };
  } catch (e) {
    if (!(e instanceof MeetingError)) throw e;
    // The plan is at its cap, or the notes are already there: nothing more this run, and this call isn't tried again.
    await d.saveCheck(c.source, c.key, MAX_ATTEMPTS);
    return { ...tally, stop: true };
  }
}

/** One meeting_sync job: look for new transcripts in the workspace's Meet and Zoom, and write up to 3 calls' notes. */
export async function syncMeetings(d: SyncDeps): Promise<{ notes: number; checked: number }> {
  const now = (d.now ?? Date.now)();
  const apps = await d.apps();
  const lists = await Promise.all(
    apps.map(async (app) => {
      try {
        return await dueFrom(app, d, now);
      } catch (e) {
        if (!(await d.lostApp(app, e))) d.log(`Meeting notes: ${app} calls weren't read: ${why(e)}`);
        return [];
      }
    }),
  );
  const due = lists.flat().slice(0, CHECKS_PER_RUN);
  // One at a time: each note counts against the plan, and a cap reached stops the rest.
  const tally = await due.reduce(
    (prev, { app, c, check }) =>
      prev.then((t) =>
        checkOne(c, check, d, t).catch(async (e) => {
          if (!(await d.lostApp(app, e))) d.log(`Meeting notes: ${c.source} call ${c.key} failed: ${why(e)}`);
          return t;
        }),
      ),
    Promise.resolve<Tally>({ notes: 0, stop: false }),
  );
  return { notes: tally.notes, checked: due.length };
}
