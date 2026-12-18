// Meeting notes end to end with fakes: Composio's real Google Meet and Zoom actions (fixtures/composio-meetings.json),
// the transcript reader, notetaker emails, the notes writer with a fake Claude, the meeting_sync pacing, the upload
// routes, find_meetings and what the page shows. Nothing reaches Composio, Anthropic, Deepgram or Supabase.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { access } from "../src/lib/composio/appAction.ts";
import { appAction, APPS, GOOGLEMEET_ACTIONS, groupOf, TOOLKITS, ZOOM_ACTIONS } from "../src/lib/composio/catalog.ts";
import { deepgramReady, DEEPGRAM_URL, transcribe } from "../src/lib/deepgram.ts";
import { MAX_AUDIO_BYTES, MAX_TRANSCRIPT_CHARS, audioNotes, guestsFrom, uploadNotes, UPLOAD_MESSAGES, type Gate } from "../src/lib/meetingRoutes.ts";
import {
  cleanNotes,
  FOLLOW_UP_AGENT,
  followUpArgs,
  guestsOf,
  MEETING_MESSAGES,
  MeetingError,
  NOTES_AGENT,
  notesPrompt,
  writeMeetingNotes,
  type Meeting,
  type NewMeeting,
  type NotesDeps,
  type NotesInput,
} from "../src/lib/meetingNotes.ts";
import { isDue, LOOKBACK_DAYS, MAX_ATTEMPTS, meetCandidates, RECHECK_MS, SETTLE_MS, syncMeetings, zoomCandidates, type Check, type RunAction, type SyncDeps } from "../src/lib/meetingSync.ts";
import { MEETING_READERS, meetingText, meetingToolSource } from "../src/lib/meetingTools.ts";
import { baseName, followUpState, meetingMeta, summarySnippet, todoLine } from "../src/lib/meetingView.ts";
import { forwardedHeader, notetakerEmail, notetakerOf, notetakerTitle } from "../src/lib/notetaker.ts";
import { meetingNoteLimit, PLANS } from "../src/lib/plans.ts";
import type { ClaudeAnswer } from "../src/lib/siteScan.ts";
import { AGENTS } from "../src/lib/team.ts";
import { merge, parseTranscript, transcriptText } from "../src/lib/transcript.ts";

const WS = "11111111-2222-4333-8444-555555555555";
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = MINUTES_PER_HOUR * MS_PER_MINUTE;
const NOW = Date.parse("2026-12-18T15:00:00Z");
const OK = 200;
const BAD = 400;
const PAYMENT = 402;
const FORBIDDEN = 403;
const TOO_BIG = 413;
const UNSUPPORTED = 415;
const NOT_READY = 503;
const HTTP = { ok: OK, bad: BAD, payment: PAYMENT, forbidden: FORBIDDEN, tooBig: TOO_BIG, unsupported: UNSUPPORTED, notReady: NOT_READY } as const;
/** The fake approval id and to-do count the fakes hand back. */
const APPROVAL_ID = 77;
const ROUTE_APPROVAL = 9;
const TWO = 2;
const THREE = 3;

// ─────────────── the apps (Composio's real actions) ───────────────

type FixtureTool = { slug: string; tags: string[]; input_parameters: { properties?: Record<string, unknown>; required?: string[] } };
const FIX = JSON.parse(readFileSync(new URL("./fixtures/composio-meetings.json", import.meta.url), "utf8")) as Record<"googlemeet" | "zoom", FixtureTool[]>;
const LISTS = { googlemeet: GOOGLEMEET_ACTIONS, zoom: ZOOM_ACTIONS } as const;

test("meeting apps: Google Meet and Zoom in their own group, read only, each action real on Composio; Teams is left out", () => {
  assert.deepEqual(
    APPS.filter((a) => a.group === "meetings").map((a) => [a.toolkit, a.name]),
    [["googlemeet", "Google Meet"], ["zoom", "Zoom"]],
  );
  assert.equal(groupOf("zoom"), "meetings");
  assert.ok(!("microsoft_teams" in TOOLKITS), "Teams needs a tenant admin's grant for transcripts, so it isn't offered");
  // Meet's managed app only sees meetings it made itself, so it needs our own Google app with meetings.space.readonly.
  assert.equal(TOOLKITS.googlemeet.managed, false);
  assert.equal(TOOLKITS.zoom.managed, true);
  (["googlemeet", "zoom"] as const).forEach((toolkit) => {
    const real = new Map(FIX[toolkit].map((t) => [t.slug, t]));
    const list = LISTS[toolkit];
    Object.entries(list).forEach(([slug, a]) => {
      assert.equal(a.kind, "read", slug);
      assert.ok(real.get(slug)?.tags.includes("readOnlyHint"), `${slug} is a live read-only ${toolkit} action`);
    });
    assert.equal(TOOLKITS[toolkit].actions, list);
  });
  // Cleo reads them for follow-ups. Nobody else changes anything there: there is nothing to change.
  assert.ok(access("forms").toolkits.includes("googlemeet") && access("forms").toolkits.includes("zoom"));
  assert.ok(access("chief").reads);
});

test("meeting_sync asks Composio only for listed reads, with inputs each action really takes", async () => {
  const calls: [string, string, Record<string, unknown>][] = [];
  const run: RunAction = async (toolkit, slug, args) => {
    calls.push([toolkit, slug, args]);
    return {};
  };
  await meetCandidates(run, NOW);
  await zoomCandidates(run, async () => "", NOW);
  const meet = await meetCandidates(async (toolkit, slug, args) => {
    calls.push([toolkit, slug, args]);
    if (slug === "GOOGLEMEET_LIST_CONFERENCE_RECORDS") return { conference_records: [{ name: "conferenceRecords/abc", startTime: "2026-12-18T13:00:00Z", endTime: "2026-12-18T14:00:00Z" }] };
    if (slug === "GOOGLEMEET_GET_TRANSCRIPTS_BY_CONFERENCE_RECORD_ID") return { transcripts: [{ name: "conferenceRecords/abc/transcripts/t1", state: "FILE_GENERATED" }] };
    return {};
  }, NOW);
  await meet[0].read();
  const zoom = await zoomCandidates(async (toolkit, slug, args) => {
    calls.push([toolkit, slug, args]);
    if (slug === "ZOOM_LIST_ALL_RECORDINGS") return { meetings: [{ uuid: "u1==", topic: "Call", start_time: "2026-12-18T13:00:00Z", recording_files: [{ file_type: "TRANSCRIPT", status: "completed", recording_end: "2026-12-18T14:00:00Z" }] }] };
    return { content: { s3url: "https://files.test/t.vtt" } };
  }, async () => "WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\nAna: Hi\n\n2\n00:00:03.000 --> 00:00:04.000\nBo: Hello", NOW);
  await zoom[0].read();
  // Every action the sync uses: the call list, the transcript list and entries, and the participants of each app.
  const ACTIONS_USED = 6;
  assert.ok(new Set(calls.map((c) => c[1])).size >= ACTIONS_USED);
  calls.forEach(([toolkit, slug, args]) => {
    assert.equal(appAction(toolkit, slug)?.kind, "read", slug);
    const t = FIX[toolkit as "googlemeet" | "zoom"].find((x) => x.slug === slug)!;
    const props = Object.keys(t.input_parameters.properties ?? {});
    Object.keys(args).forEach((k) => assert.ok(props.includes(k), `${slug} takes ${k}`));
    (t.input_parameters.required ?? []).forEach((k) => assert.ok(k in args, `${slug} needs ${k}`));
  });
});

// ─────────────── transcripts ───────────────

const TWELVE_SECONDS = 12;
const SECONDS_LATE = 5;

test("parseTranscript reads WebVTT with voice tags, SRT, and plain Name: lines, and joins a speaker's lines", () => {
  const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<v Ana Ruiz>Thanks for joining.</v>\n\n00:00:04.000 --> 00:00:05.000\n<v Ana Ruiz>Shall we start?\n\n00:01:05.000 --> 00:01:07.000\n<v Bo>Sure.";
  assert.deepEqual(parseTranscript(vtt), [
    { speaker: "Ana Ruiz", text: "Thanks for joining. Shall we start?", at: 1 },
    { speaker: "Bo", text: "Sure.", at: MINUTES_PER_HOUR + SECONDS_LATE },
  ]);
  const srt = "1\n00:00:01,000 --> 00:00:02,000\nAna: Hi\n\n2\n00:00:03,000 --> 00:00:04,000\nBo: Hello";
  assert.deepEqual(parseTranscript(srt).map((l) => l.speaker), ["Ana", "Bo"]);
  assert.deepEqual(parseTranscript("\uFEFF[0:12] Ana: Hi\r\nBo: Yes\nsee https://x.com"), [
    { speaker: "Ana", text: "Hi", at: TWELVE_SECONDS },
    { speaker: "Bo", text: "Yes" },
    { speaker: "", text: "see https://x.com" },
  ]);
  assert.deepEqual(merge([{ speaker: "", text: "a" }, { speaker: "", text: "b" }]).length, TWO, "lines with no speaker stay apart");
});

test("transcriptText keeps the start and end of a long call", () => {
  const LINES = 50;
  const PAD = 40;
  const MAX = 600;
  const NOTE_ROOM = 100;
  const lines = Array.from({ length: LINES }, (_, i) => ({ speaker: "Ana", text: `line ${i} ${"x".repeat(PAD)}` }));
  const out = transcriptText(lines, MAX);
  assert.ok(out.includes("line 0") && out.includes(`line ${LINES - 1}`) && out.includes("middle of the call left out"));
  assert.ok(out.length < MAX + NOTE_ROOM);
});

// ─────────────── notetaker emails ───────────────

test("notetakerOf: Otter, Fireflies, Fathom, tl;dv and Read.ai by domain; Zoom and Gemini only for summaries; receipts aren't notes", () => {
  assert.equal(notetakerOf("Otter <no-reply@otter.ai>", "Meeting notes"), "otter");
  assert.equal(notetakerOf("fred@fireflies.ai", "Your meeting recap"), "fireflies");
  assert.equal(notetakerOf("notes@mail.fathom.video", "Call summary"), "fathom");
  assert.equal(notetakerOf("x@tldv.io", "Recap"), "tldv");
  assert.equal(notetakerOf("x@read.ai", "Report"), "readai");
  assert.equal(notetakerOf("no-reply@zoom.us", "Meeting summary for Pricing"), "zoom");
  assert.equal(notetakerOf("no-reply@zoom.us", "Your Zoom invoice"), null);
  assert.equal(notetakerOf("gemini-notes@google.com", "Notes: Pricing"), "gemini");
  assert.equal(notetakerOf("billing@otter.ai", "Your receipt"), null);
  assert.equal(notetakerOf("ana@bakery.com", "Meeting notes"), null);
  assert.equal(notetakerOf("x@nototter.ai", "Meeting notes"), null);
});

test("notetakerEmail: sent by the app, or forwarded by a person; forwardedHeader and notetakerTitle", () => {
  assert.deepEqual(notetakerEmail({ from: "no-reply@otter.ai", subject: "Notes", text: "", forward: false }), { vendor: "otter", subject: "Notes", direct: true });
  const text = "---------- Forwarded message ---------\nFrom: Fathom <x@fathom.video>\nSubject: Recap: Pricing call\n\nBody";
  assert.deepEqual(forwardedHeader(text), { from: "Fathom <x@fathom.video>", subject: "Recap: Pricing call" });
  assert.deepEqual(notetakerEmail({ from: "ana@bakery.com", subject: "Fwd: Recap", text, forward: true }), { vendor: "fathom", subject: "Recap: Pricing call", direct: false });
  assert.equal(notetakerEmail({ from: "ana@bakery.com", subject: "Fwd: lunch", text: "From: bo@x.com\nHi", forward: true }), null);
  assert.equal(notetakerTitle('Meeting notes for "Pricing call with Bo"'), "Pricing call with Bo");
  assert.equal(notetakerTitle("Re: Recap: Weekly sync"), "Weekly sync");
  assert.equal(notetakerTitle("Weekly sync - Meeting notes"), "Weekly sync");
  assert.equal(notetakerTitle(""), null);
});

// ─────────────── Deepgram (faked) ───────────────

const FIRST_AT = 1.5;
const SECOND_AT = 3;

test("deepgram: needs DEEPGRAM_API_KEY; speaker turns become lines; errors say so", async () => {
  assert.equal(deepgramReady({}), false);
  assert.equal(deepgramReady({ DEEPGRAM_API_KEY: " k " }), true);
  const seen: { url: string; auth: string; type: string }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    const h = init.headers as Record<string, string>;
    seen.push({ url, auth: h.Authorization, type: h["Content-Type"] });
    return new Response(JSON.stringify({ results: { utterances: [{ speaker: 0, transcript: "Hi there", start: FIRST_AT }, { speaker: 1, transcript: " ", start: TWO }, { speaker: 1, transcript: "Hello", start: SECOND_AT }] } }));
  }) as unknown as typeof fetch;
  const lines = await transcribe(new Blob(["x"]).stream(), "audio/mpeg", { env: { DEEPGRAM_API_KEY: "dg-test" }, fetch: fake });
  assert.deepEqual(lines, [
    { speaker: "Speaker 1", text: "Hi there", at: FIRST_AT },
    { speaker: "Speaker 2", text: "Hello", at: SECOND_AT },
  ]);
  assert.ok(seen[0].url.startsWith(DEEPGRAM_URL) && seen[0].url.includes("diarize=true"));
  assert.equal(seen[0].auth, "Token dg-test");
  const bad = (async () => new Response(JSON.stringify({ err_msg: "Bad audio" }), { status: HTTP.bad })) as unknown as typeof fetch;
  await assert.rejects(transcribe(new Blob(["x"]).stream(), "audio/mpeg", { env: { DEEPGRAM_API_KEY: "k" }, fetch: bad }), (e: Error) => e.message.includes("Bad audio"));
});

// ─────────────── writing notes (fake Claude) ───────────────

const ANSWER = {
  title: "Pricing call with Bo",
  summary: "Bo wants the new price list \u2014 by Friday.",
  notes: "**Next steps**\n- Send the price list",
  attendees: [
    { name: "Ana Lopez", email: "ana@bakery.com" },
    { name: "Bo", email: "BO@shop.com" },
    { name: "Bo", email: "bo@shop.com" },
    { name: "Cy", email: "not an email" },
  ],
  todos: [
    { text: "Send the price list", who: "Ana", due: "2026-12-19", quote: "I'll send it Friday" },
    { text: "Made up", who: "Bo", due: null, quote: "" },
    { text: "Bad date", who: null, due: "Friday", quote: "we'll see" },
  ],
  follow_up: { subject: "Thanks for today", body: "Hi Bo, thanks for the call." },
};

const INPUT_TOKENS = 1000;
const OUTPUT_TOKENS = 200;
const answer = (o: unknown = ANSWER, stopReason = "end_turn"): ClaudeAnswer => ({ text: JSON.stringify(o), stopReason, model: "test-model", usage: { input_tokens: INPUT_TOKENS, output_tokens: OUTPUT_TOKENS } as ClaudeAnswer["usage"] });

function notesWorld(o: { claude?: NotesDeps["claude"]; cap?: { ok: true } | { ok: false; limit: number }; seen?: boolean; inbox?: "gmail" | "outlook" | null; lead?: string | null } = {}) {
  const saved: NewMeeting[] = [];
  const approvals: { app: string; title: string; to: string[] }[] = [];
  const lines: { agent: string; text: string; approval: number | null }[] = [];
  const prompts: { system: string; user: string }[] = [];
  const meter: unknown[] = [];
  const d: NotesDeps = {
    claude:
      o.claude === undefined
        ? async (req) => {
            prompts.push({ system: req.system, user: req.user });
            return answer();
          }
        : o.claude,
    take: async () => o.cap ?? { ok: true },
    seen: async () => o.seen ?? false,
    team: async () => ({ name: "Ana's Bakery", emails: ["ana@bakery.com"], domain: "bakery.com" }),
    leadByEmails: async (ws, emails) => {
      if (ws !== WS || !emails.includes("bo@shop.com")) return null;
      return o.lead === undefined ? "lead-1" : o.lead;
    },
    save: async (m) => {
      saved.push(m);
      return { id: "m-1" };
    },
    inbox: async () => (o.inbox === undefined ? "gmail" : o.inbox),
    approval: async (ws, app, title, f) => {
      approvals.push({ app, title, to: f.to });
      return APPROVAL_ID;
    },
    setApproval: async () => {},
    activity: async (ws, agent, text, approval) => {
      lines.push({ agent, text, approval });
    },
    meter: async (row) => {
      meter.push(row);
    },
    log: () => {},
  };
  return { d, saved, approvals, lines, prompts, meter };
}

const INPUT: NotesInput = { workspaceId: WS, source: "upload", lines: [{ speaker: "Ana", text: "I'll send it Friday" }, { speaker: "Bo", text: "Great" }], startedAt: "2026-12-18T13:00:00Z", by: "u-ana" };

test("writeMeetingNotes: saves the checked notes, links the lead, and Cleo's follow-up waits for approval to the guests only", async () => {
  const w = notesWorld();
  const out = await writeMeetingNotes(INPUT, w.d, NOW);
  assert.deepEqual(out, { id: "m-1", title: "Pricing call with Bo", summary: "Bo wants the new price list, by Friday.", todos: TWO, followUpApproval: APPROVAL_ID });
  const m = w.saved[0];
  assert.equal(m.workspace_id, WS);
  assert.equal(m.source, "upload");
  assert.equal(m.lead_id, "lead-1");
  assert.equal(m.created_by, "u-ana");
  assert.deepEqual(m.todos, [
    { text: "Send the price list", who: "Ana", due: "2026-12-19" },
    { text: "Bad date", who: null, due: null },
  ]);
  assert.deepEqual(m.attendees, [
    { name: "Ana Lopez", email: "ana@bakery.com" },
    { name: "Bo", email: "bo@shop.com" },
    { name: "Cy", email: null },
  ]);
  assert.deepEqual(m.follow_up, { to: ["bo@shop.com"], subject: "Thanks for today", body: "Hi Bo, thanks for the call." });
  assert.ok(!JSON.stringify(m).includes("I'll send it Friday"), "the transcript itself is never stored");
  assert.deepEqual(w.approvals, [{ app: "gmail", title: "Pricing call with Bo", to: ["bo@shop.com"] }]);
  assert.equal(w.lines[0].agent, NOTES_AGENT);
  assert.ok(w.lines[0].text.includes("2 to-dos") && w.lines[0].text.includes("Cleo drafted the follow-up"));
  assert.deepEqual(w.lines[1], { agent: FOLLOW_UP_AGENT, text: 'drafted the follow-up email for "Pricing call with Bo" for your approval', approval: APPROVAL_ID });
  assert.equal(w.meter.length, 1);
  assert.ok(w.prompts[0].user.includes("<transcript>") && w.prompts[0].user.includes("Ana: I'll send it Friday"));
});

test("writeMeetingNotes: no inbox means no approval; a notetaker summary is marked as one", async () => {
  const w = notesWorld({ inbox: null });
  const out = await writeMeetingNotes({ ...INPUT, summaryFrom: "Otter" }, w.d, NOW);
  assert.equal(out.followUpApproval, null);
  assert.equal(w.approvals.length, 0);
  assert.ok(!w.lines[0].text.includes("Cleo"));
  assert.ok(w.prompts[0].user.includes('<summary from="Otter">'));
  assert.ok(w.prompts[0].system.includes("notetaker app"));
});

const TRIAL = 5;
const STARTER = 30;
const PRO = 100;

test("writeMeetingNotes: empty, already saved, over the cap and plan ended are MeetingErrors; no AI or a refusal is not", async () => {
  await assert.rejects(writeMeetingNotes({ ...INPUT, lines: [] }, notesWorld().d), (e) => e instanceof MeetingError && e.message === MEETING_MESSAGES.empty);
  await assert.rejects(writeMeetingNotes({ ...INPUT, externalId: "x" }, notesWorld({ seen: true }).d), (e) => e instanceof MeetingError && e.message === MEETING_MESSAGES.seen);
  await assert.rejects(writeMeetingNotes(INPUT, notesWorld({ cap: { ok: false, limit: STARTER } }).d), (e) => e instanceof MeetingError && e.message.includes(`${STARTER} meeting notes`));
  await assert.rejects(writeMeetingNotes(INPUT, notesWorld({ cap: { ok: false, limit: 0 } }).d), (e) => e instanceof MeetingError && e.message === MEETING_MESSAGES.ended);
  await assert.rejects(writeMeetingNotes(INPUT, notesWorld({ claude: null }).d), (e) => !(e instanceof MeetingError));
  const refused = notesWorld({ claude: async () => answer(ANSWER, "refusal") });
  await assert.rejects(writeMeetingNotes(INPUT, refused.d), (e: Error) => e.message === MEETING_MESSAGES.failed);
  assert.equal(refused.saved.length, 0);
});

test("cleanNotes, guestsOf, followUpArgs and notesPrompt", () => {
  assert.equal(cleanNotes({}), null);
  assert.equal(cleanNotes({ summary: "x", follow_up: { subject: "", body: "Hi" } })!.followUp!.subject, "Thanks for today");
  assert.deepEqual(guestsOf([{ name: "a", email: "a@bakery.com" }, { name: "b", email: "b@x.com" }, { name: "c", email: "me@y.com" }], ["me@y.com"], "bakery.com"), ["b@x.com"]);
  assert.deepEqual(followUpArgs("gmail", { to: ["a@x.com", "b@x.com"], subject: "S", body: "B" }), { recipient_email: "a@x.com", extra_recipients: ["b@x.com"], subject: "S", body: "B", is_html: false });
  assert.deepEqual(followUpArgs("outlook", { to: ["a@x.com"], subject: "S", body: "B" }), { to: "a@x.com", subject: "S", body: "B", is_html: false });
  const p = notesPrompt({ ...INPUT, title: "Call", attendees: [{ name: "Bo", email: "bo@shop.com" }] }, { name: "Ana's Bakery", emails: ["ana@bakery.com"] }, "2026-12-18");
  assert.ok(p.includes("Team: Ana's Bakery (ana@bakery.com)") && p.includes("Meeting: Call on 2026-12-18") && p.includes("Bo <bo@shop.com>"));
});

test("the follow-up is Cleo's, who may send email; Alexander only tells the owner, and stays read-only", () => {
  assert.equal(FOLLOW_UP_AGENT, "forms");
  assert.ok(!AGENTS[FOLLOW_UP_AGENT].readOnly);
  assert.ok(access(FOLLOW_UP_AGENT).toolkits.includes("gmail") && access(FOLLOW_UP_AGENT).toolkits.includes("outlook"));
  assert.equal(NOTES_AGENT, "chief");
  assert.equal(AGENTS[NOTES_AGENT].readOnly, true);
  assert.equal(access(NOTES_AGENT).reads, true);
});

test("plan caps: notes per month by plan, none once the plan ended", () => {
  assert.deepEqual([PLANS.trial.meetingNotes, PLANS.starter.meetingNotes, PLANS.pro.meetingNotes], [TRIAL, STARTER, PRO]);
  assert.equal(meetingNoteLimit("starter"), STARTER);
  assert.equal(meetingNoteLimit("expired"), 0);
});

// ─────────────── meeting_sync pacing ───────────────

test("isDue: waits 10 minutes after the call, checks every 30 minutes, at most 8 times, for 3 days", () => {
  const ended = NOW - MS_PER_HOUR;
  const check = (attempts: number, ago: number): Check => ({ source: "zoom", external_id: "k", attempts, checked_at: new Date(NOW - ago).toISOString() });
  assert.equal(isDue({ endedAt: NOW - SETTLE_MS / TWO }, undefined, NOW), false);
  assert.equal(isDue({ endedAt: ended }, undefined, NOW), true);
  assert.equal(isDue({ endedAt: ended }, check(1, RECHECK_MS / TWO), NOW), false);
  assert.equal(isDue({ endedAt: ended }, check(1, RECHECK_MS + 1), NOW), true);
  assert.equal(isDue({ endedAt: ended }, check(MAX_ATTEMPTS, RECHECK_MS * TWO), NOW), false);
  assert.equal(isDue({ endedAt: NOW - LOOKBACK_DAYS * HOURS_PER_DAY * MS_PER_HOUR - 1 }, undefined, NOW), false);
});

function syncWorld(o: { meetings?: unknown[]; transcript?: string; notesFail?: Error; done?: string[]; checks?: Check[]; runFail?: Error } = {}) {
  const notes: Omit<NotesInput, "workspaceId">[] = [];
  const saved: [string, string, number][] = [];
  const lost: string[] = [];
  const d: SyncDeps = {
    apps: async () => ["zoom"],
    run: async (toolkit, slug) => {
      if (o.runFail) throw o.runFail;
      if (slug === "ZOOM_LIST_ALL_RECORDINGS") return { meetings: o.meetings ?? [] };
      return { content: { s3url: "https://files.test/x.vtt" } };
    },
    download: async () => o.transcript ?? "Ana: Hi\nBo: Hello",
    done: async () => new Set(o.done ?? []),
    checks: async () => o.checks ?? [],
    saveCheck: async (source, key, attempts) => {
      saved.push([source, key, attempts]);
    },
    notes: async (input) => {
      if (o.notesFail) throw o.notesFail;
      notes.push(input);
      return { id: "m", title: "t", summary: "", todos: 0, followUpApproval: null };
    },
    lostApp: async (app) => {
      lost.push(app);
      return true;
    },
    log: () => {},
    now: () => NOW,
  };
  return { d, notes, saved, lost };
}

const rec = (uuid: string, o: { transcript?: string | null; endedAgo?: number; files?: string } = {}) => ({
  uuid,
  topic: `Call ${uuid}`,
  start_time: new Date(NOW - TWO * MS_PER_HOUR).toISOString(),
  recording_files: [
    { file_type: "MP4", status: o.files ?? "completed", recording_end: new Date(NOW - (o.endedAgo ?? MS_PER_HOUR)).toISOString() },
    ...(o.transcript === null ? [] : [{ file_type: "TRANSCRIPT", status: o.transcript ?? "completed", recording_end: new Date(NOW - (o.endedAgo ?? MS_PER_HOUR)).toISOString() }]),
  ],
});

test("syncMeetings: a finished Zoom transcript becomes notes; one without a transcript is never tried again; one still processing waits", async () => {
  const w = syncWorld({ meetings: [rec("a"), rec("b", { transcript: null }), rec("c", { transcript: "processing" }), rec("d")], done: ["d"] });
  const out = await syncMeetings(w.d);
  assert.deepEqual(out, { notes: 1, checked: THREE });
  assert.equal(w.notes[0].source, "zoom");
  assert.equal(w.notes[0].externalId, "a");
  assert.equal(w.notes[0].title, "Call a");
  assert.deepEqual(w.notes[0].lines.map((l) => l.speaker), ["Ana", "Bo"]);
  assert.deepEqual(w.saved, [["zoom", "a", 1], ["zoom", "b", 1], ["zoom", "b", MAX_ATTEMPTS], ["zoom", "c", 1]]);
});

test("syncMeetings: a plan at its cap stops the run and that call isn't tried again; a lost sign-in asks to reconnect", async () => {
  const w = syncWorld({ meetings: [rec("a"), rec("b")], notesFail: new MeetingError("cap") });
  const out = await syncMeetings(w.d);
  assert.equal(out.notes, 0);
  assert.deepEqual(w.saved, [["zoom", "a", 1], ["zoom", "a", MAX_ATTEMPTS]]);
  const gone = syncWorld({ runFail: new Error("Connect Zoom again in Settings, Apps.") });
  assert.deepEqual(await syncMeetings(gone.d), { notes: 0, checked: 0 });
  assert.deepEqual(gone.lost, ["zoom"]);
});

// ─────────────── the upload routes ───────────────

const editor: Gate = async () => ({ ok: true, userId: "u-ana", email: "ana@bakery.com" });
const viewer: Gate = async () => ({ ok: false, status: HTTP.forbidden, error: "You need editor access in this workspace to do that." });
const fakeNotes = (got: NotesInput[]) => async (input: NotesInput) => {
  got.push(input);
  return { id: "m-1", title: input.title ?? "Call", summary: "s", todos: TWO, followUpApproval: ROUTE_APPROVAL };
};

test("uploadNotes: editors only; a transcript with guests becomes notes; too short or too big is said plainly", async () => {
  const got: NotesInput[] = [];
  assert.equal((await uploadNotes({ workspaceId: WS, text: "Ana: Hi\nBo: Hello" }, { gate: viewer, notes: fakeNotes(got) })).status, HTTP.forbidden);
  const ok = await uploadNotes({ workspaceId: WS, text: "Ana: Hi\nBo: Hello", title: " Pricing ", date: "2026-12-18", guests: "bo@shop.com, junk" }, { gate: editor, notes: fakeNotes(got) });
  assert.deepEqual(ok, { status: HTTP.ok, body: { ok: true, id: "m-1", title: "Pricing", todos: TWO, followUpApproval: ROUTE_APPROVAL } });
  assert.deepEqual(got[0].attendees, [{ name: "bo@shop.com", email: "bo@shop.com" }]);
  assert.equal(got[0].source, "upload");
  assert.equal(got[0].by, "u-ana");
  assert.equal(got[0].startedAt, "2026-12-18T00:00:00.000Z");
  assert.deepEqual(await uploadNotes({ workspaceId: WS, text: "Hi" }, { gate: editor, notes: fakeNotes(got) }), { status: HTTP.bad, body: { error: MEETING_MESSAGES.empty } });
  assert.equal((await uploadNotes({ workspaceId: WS, text: "x".repeat(MAX_TRANSCRIPT_CHARS + 1) }, { gate: editor, notes: fakeNotes(got) })).status, HTTP.tooBig);
  const capped = await uploadNotes({ workspaceId: WS, text: "Ana: Hi\nBo: Hello" }, { gate: editor, notes: async () => Promise.reject(new MeetingError("cap reached")) });
  assert.deepEqual(capped, { status: HTTP.bad, body: { error: "cap reached" } });
  assert.deepEqual(guestsFrom(["A@x.com", "a@x.com", THREE]), [{ name: "a@x.com", email: "a@x.com" }, { name: "a@x.com", email: "a@x.com" }]);
});

test("audioNotes: not set up without the key; audio only; size and plan checked before Deepgram is paid", async () => {
  const got: NotesInput[] = [];
  const paid: string[] = [];
  const base = {
    gate: editor,
    ready: true,
    room: async () => ({ ok: true }) as const,
    transcribe: async (_: ReadableStream<Uint8Array>, type: string) => {
      paid.push(type);
      return [{ speaker: "Speaker 1", text: "Hi" }];
    },
    notes: fakeNotes(got),
  };
  const req = (o: { type?: string; length?: number | null } = {}) => ({ query: new URLSearchParams({ workspaceId: WS, title: "Call", guests: "bo@shop.com" }), contentType: o.type ?? "audio/mpeg; codecs=x", length: o.length ?? THREE, body: new Blob(["x"]).stream() });
  assert.deepEqual(await audioNotes(req(), { ...base, ready: false }), { status: HTTP.notReady, body: { error: MEETING_MESSAGES.noAudio } });
  assert.deepEqual(await audioNotes(req({ type: "application/pdf" }), base), { status: HTTP.unsupported, body: { error: UPLOAD_MESSAGES.notAudio } });
  assert.equal((await audioNotes(req({ length: MAX_AUDIO_BYTES + 1 }), base)).status, HTTP.tooBig);
  assert.equal((await audioNotes(req(), { ...base, room: async () => ({ ok: false, limit: TRIAL }) as const })).status, HTTP.payment);
  assert.deepEqual(paid, [], "nothing went to Deepgram yet");
  const ok = await audioNotes(req(), base);
  assert.equal(ok.status, HTTP.ok);
  assert.deepEqual(paid, ["audio/mpeg"]);
  assert.equal(got[0].source, "audio");
  assert.deepEqual(got[0].attendees, [{ name: "bo@shop.com", email: "bo@shop.com" }]);
  assert.deepEqual(await audioNotes(req(), { ...base, transcribe: async () => [] }), { status: HTTP.bad, body: { error: UPLOAD_MESSAGES.noSpeech } });
});

// ─────────────── find_meetings and the page ───────────────

const MEETING: Meeting = {
  id: "m-1",
  workspace_id: WS,
  title: "Pricing call",
  started_at: "2026-12-18T13:00:00Z",
  source: "zoom",
  attendees: [{ name: "Bo", email: "bo@shop.com" }],
  summary: "Bo wants prices.",
  notes: "- prices",
  todos: [{ text: "Send prices", who: "Ana", due: "2026-12-19" }],
  follow_up: { to: ["bo@shop.com"], subject: "Thanks", body: "Hi" },
  follow_up_approval: ROUTE_APPROVAL,
  lead_id: null,
  created_at: "2026-12-18T14:00:00Z",
};

test("find_meetings: Alexander, Cleo and Midas read the workspace's notes; nobody else gets the tool", async () => {
  const asked: [string, { text?: string; limit: number }][] = [];
  const source = meetingToolSource({
    find: async (ws, q) => {
      asked.push([ws, q]);
      return q.text === "nobody" ? [] : [MEETING];
    },
  });
  assert.deepEqual(MEETING_READERS, ["chief", "forms", "sales"]);
  const ctx = (agent: string) => ({ agent, workspace: { id: WS } }) as unknown as Parameters<typeof source>[0];
  assert.equal((await source(ctx("social"))).tools.length, 0);
  const [tool] = (await source(ctx("chief"))).tools;
  assert.equal(tool.definition.name, "find_meetings");
  const TOO_MANY = 99;
  const MOST = 20;
  const out = await tool.run({ query: "  Bo ", limit: TOO_MANY }, ctx("chief"));
  assert.deepEqual(asked[0], [WS, { text: "Bo", limit: MOST }]);
  assert.ok(String(out.content).includes("Send prices (Ana) by 2026-12-19"));
  assert.ok(String((await tool.run({ query: "nobody" }, ctx("chief"))).content).includes('No meeting notes match "nobody"'));
  assert.ok(meetingText(MEETING).includes("waiting for approval 9"));
});

test("the page: meta line, snippet, to-do lines, follow-up state and file names", () => {
  assert.equal(meetingMeta(MEETING), "2026-12-18 · Zoom transcript · 1 to-do");
  const LONG = 500;
  const SNIPPET = 160;
  assert.equal(summarySnippet("x".repeat(LONG)).length, SNIPPET);
  assert.equal(todoLine({ text: "Call Bo", who: null, due: null }), "Call Bo");
  assert.equal(followUpState(MEETING, "pending"), "waiting");
  assert.equal(followUpState(MEETING, "done"), "sent");
  assert.equal(followUpState(MEETING, "denied"), "not_sent");
  assert.equal(followUpState({ ...MEETING, follow_up_approval: null }, null), "draft");
  assert.equal(followUpState({ ...MEETING, follow_up: null }, null), "none");
  assert.equal(baseName("Pricing call.mp3"), "Pricing call");
});

test("env: DEEPGRAM_API_KEY and the meeting apps' auth configs are in .env.example and web-compose.yml", () => {
  const example = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
  const compose = readFileSync(new URL("../../deploy/web-compose.yml", import.meta.url), "utf8");
  ["DEEPGRAM_API_KEY", "COMPOSIO_AUTH_CONFIG_GOOGLEMEET", "COMPOSIO_AUTH_CONFIG_ZOOM"].forEach((k) => {
    assert.ok(example.split("\n").includes(`${k}=`), k);
    assert.ok(compose.includes(k), k);
  });
});
