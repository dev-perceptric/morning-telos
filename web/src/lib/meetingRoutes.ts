// The Meetings page's routes, as pure functions (src/app/api/meetings/*). The gate, the notes writer, the plan check and
// Deepgram come in as deps, so tests run them without Supabase, Anthropic or Deepgram.
//   uploadNotes  POST /api/meetings/upload   a pasted transcript or a .txt, .vtt or .srt file's text (editors and up)
//   audioNotes   POST /api/meetings/audio    a call recording, sent on to Deepgram and never stored (editors and up)
import { cleanEmail, MEETING_MESSAGES, MeetingError, type Attendee, type NotesInput, type NotesResult } from "./meetingNotes.ts";
import { parseTranscript, type Line } from "./transcript.ts";

export type Result = { status: number; body: Record<string, unknown> };
type Min = "viewer" | "editor" | "admin" | "owner";
export type Gate = (min: Min) => Promise<{ ok: true; userId: string; email: string | null } | { ok: false; status: number; error: string }>;

const BAD_REQUEST = 400;
const PAYMENT_REQUIRED = 402;
const TOO_LARGE = 413;
const UNSUPPORTED = 415;
const NOT_READY = 503;
const OK = 200;

/** The most transcript text one upload takes: a long call's file, with room to spare. */
export const MAX_TRANSCRIPT_CHARS = 600_000;
const BYTES_PER_MB = 1_048_576;
const MAX_AUDIO_MB = 500;
/** The biggest recording one upload takes. */
export const MAX_AUDIO_BYTES = MAX_AUDIO_MB * BYTES_PER_MB;
const MAX_TITLE = 200;
const MAX_GUESTS = 20;
/** A transcript needs at least this many lines to be a conversation. */
const MIN_LINES = 2;

export const UPLOAD_MESSAGES = {
  tooBig: "That file is too big. Upload a transcript under 600,000 characters.",
  audioTooBig: "That recording is too big. Upload one under 500 MB.",
  notAudio: "That isn't an audio or video file. Upload an .mp3, .m4a, .wav or .mp4 recording.",
  noSpeech: "We couldn't hear anyone talking in that recording.",
} as const;

export type UploadDeps = {
  gate: Gate;
  notes: (input: NotesInput) => Promise<NotesResult>;
};

export type AudioDeps = UploadDeps & {
  /** DEEPGRAM_API_KEY is set. */
  ready: boolean;
  /** The plan still has notes left this month. Checked before the recording goes to Deepgram, which costs money. */
  room: (workspaceId: string) => Promise<{ ok: true } | { ok: false; limit: number }>;
  transcribe: (audio: ReadableStream<Uint8Array>, contentType: string) => Promise<Line[]>;
};

const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const isoOf = (v: unknown) => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null);

/** Guests the person typed in, as attendees, so the follow-up has someone to go to. */
export function guestsFrom(v: unknown): Attendee[] {
  if (typeof v === "string") return guestsFrom(v.split(","));
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => cleanEmail(x))
    .filter((e): e is string => Boolean(e))
    .slice(0, MAX_GUESTS)
    .map((email) => ({ name: email, email }));
}

const done = (out: NotesResult): Result => ({ status: OK, body: { ok: true, id: out.id, title: out.title, todos: out.todos, followUpApproval: out.followUpApproval } });

/** Notes from the writer as an answer: a limit a person can fix is said as it is, anything else is thrown. */
async function answer(notes: () => Promise<NotesResult>): Promise<Result> {
  try {
    return done(await notes());
  } catch (e) {
    if (e instanceof MeetingError) return { status: BAD_REQUEST, body: { error: e.message } };
    throw e;
  }
}

/** POST /api/meetings/upload { workspaceId, text, title?, date?, guests? }. */
export async function uploadNotes(b: Record<string, unknown>, d: UploadDeps): Promise<Result> {
  const who = await d.gate("editor");
  if (!who.ok) return { status: who.status, body: { error: who.error } };
  if (typeof b.text === "string" && b.text.length > MAX_TRANSCRIPT_CHARS) return { status: TOO_LARGE, body: { error: UPLOAD_MESSAGES.tooBig } };
  const lines = parseTranscript(typeof b.text === "string" ? b.text : "");
  if (lines.length < MIN_LINES) return { status: BAD_REQUEST, body: { error: MEETING_MESSAGES.empty } };
  return answer(() =>
    d.notes({
      workspaceId: String(b.workspaceId),
      source: "upload",
      lines,
      title: str(b.title, MAX_TITLE),
      startedAt: isoOf(b.date),
      attendees: guestsFrom(b.guests),
      by: who.userId,
    }),
  );
}

const MEDIA_TYPES = ["audio/", "video/"];

/** POST /api/meetings/audio?workspaceId&title&date&guests, with the recording as the body. */
export async function audioNotes(
  req: { query: URLSearchParams; contentType: string; length: number | null; body: ReadableStream<Uint8Array> | null },
  d: AudioDeps,
): Promise<Result> {
  const who = await d.gate("editor");
  if (!who.ok) return { status: who.status, body: { error: who.error } };
  if (!d.ready) return { status: NOT_READY, body: { error: MEETING_MESSAGES.noAudio } };
  const type = req.contentType.split(";")[0].trim().toLowerCase();
  if (!MEDIA_TYPES.some((m) => type.startsWith(m)) || !req.body) return { status: UNSUPPORTED, body: { error: UPLOAD_MESSAGES.notAudio } };
  if (req.length !== null && req.length > MAX_AUDIO_BYTES) return { status: TOO_LARGE, body: { error: UPLOAD_MESSAGES.audioTooBig } };
  const ws = String(req.query.get("workspaceId"));
  const room = await d.room(ws);
  if (!room.ok) return { status: PAYMENT_REQUIRED, body: { error: room.limit ? MEETING_MESSAGES.cap(room.limit) : MEETING_MESSAGES.ended } };
  // A Deepgram failure is thrown: the route logs it and says MEETING_MESSAGES.failed.
  const lines = await d.transcribe(req.body, type);
  if (!lines.length) return { status: BAD_REQUEST, body: { error: UPLOAD_MESSAGES.noSpeech } };
  return answer(() =>
    d.notes({
      workspaceId: ws,
      source: "audio",
      lines,
      title: str(req.query.get("title"), MAX_TITLE),
      startedAt: isoOf(req.query.get("date")),
      attendees: guestsFrom(req.query.get("guests") ?? ""),
      by: who.userId,
    }),
  );
}
