"use client";

// Meetings: notes from the business's calls (supabase/048_meeting_notes.sql, src/lib/meetingNotes.ts). Each has a
// short summary, the to-dos with who does them, the notes and Telos's follow-up email. Notes come from Google Meet and
// Zoom transcripts on their own (Settings, Apps), from a notetaker's summary emailed to the team address, or from
// "Add notes" here: a pasted transcript, a .txt, .vtt or .srt file, or a recording. The list runs as the signed-in
// person, so row level security decides who sees what.
// Omniscient's call notes page, cut down to the list and one drawer.

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { MEETING_COLUMNS, type Meeting } from "@/lib/meetingNotes";
import { baseName, FOLLOW_UP_WORDS, followUpState, meetingMeta, summarySnippet } from "@/lib/meetingView";
import { can } from "@/lib/workspace";
import { recall } from "@/lib/kept";
import { useKept } from "./useKept";
import { Icon } from "./icons";
import { callApi, message, navigate } from "./nav";
import type { Workspace } from "./Settings";
import { Drawer, Empty, ErrorText, ListHead, PageHead } from "./ui";

const LIST_LIMIT = 100;
const FILE_TYPES = ".txt,.vtt,.srt,text/plain,text/vtt,audio/*,video/*";
/** Transcripts are read into the box. Anything else is a recording. */
const isTranscript = (f: File) => /\.(txt|vtt|srt)$/i.test(f.name) || f.type.startsWith("text/");
const GAP_PX = 10;
const TEXT_PX = 180;

type Status = Record<number, string>;

/** The meetings, newest first, and each follow-up's approval status. */
function useMeetings(sb: SupabaseClient, wsId: string, leadId?: string) {
  const [rows, setRows] = useState<Meeting[] | null>(() => recall<Meeting[]>(`meetings:${wsId}:${leadId ?? ""}`));
  useKept(`meetings:${wsId}:${leadId ?? ""}`, rows);
  const [status, setStatus] = useState<Status>({});
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const base = sb.from("meetings").select(MEETING_COLUMNS).eq("workspace_id", wsId);
    const { data, error } = await (leadId ? base.eq("lead_id", leadId) : base).order("created_at", { ascending: false }).limit(LIST_LIMIT);
    if (error) return setError(error.message.includes("meetings") ? "Meeting notes aren't set up yet. Try again soon." : error.message);
    const list = (data ?? []) as Meeting[];
    setError("");
    setRows(list);
    const ids = list.map((m) => m.follow_up_approval).filter((x): x is number => typeof x === "number");
    if (!ids.length) return setStatus({});
    const ap = await sb.from("approvals").select("id, status").eq("workspace_id", wsId).in("id", ids);
    setStatus(Object.fromEntries(((ap.data ?? []) as { id: number; status: string }[]).map((a) => [a.id, a.status])));
  }, [sb, wsId, leadId]);
  useEffect(() => {
    // Loading from Supabase on first render is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  return { rows, status, error, load, setRows };
}

export function MeetingNotesPage({ sb, ws }: { sb: SupabaseClient; ws: Workspace }) {
  const editor = can(ws.role, "editMeetings");
  const { rows, status, error, load, setRows } = useMeetings(sb, ws.id);
  const [open, setOpen] = useState<Meeting | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");

  async function remove(m: Meeting) {
    setProblem("");
    const { error } = await sb.from("meetings").delete().eq("workspace_id", ws.id).eq("id", m.id);
    if (error) return setProblem(message(error));
    setOpen(null);
    setRows((xs) => xs?.filter((x) => x.id !== m.id) ?? null);
  }

  return (
    <>
      <PageHead title="Note Taker">
        {editor ? (
          <button type="button" className="btn" onClick={() => setAdding(true)}>
            <Icon name="plus" small />
            Add notes
          </button>
        ) : null}
      </PageHead>
      {notice ? (
        <div className="note-box flex items-start justify-between gap-3" role="status">
          <span>{notice}</span>
          <button type="button" className="text-ink-4 hover:text-ink" aria-label="Close" onClick={() => setNotice("")}>
            <Icon name="close" small />
          </button>
        </div>
      ) : null}
      {error || problem ? <ErrorText>{error || problem}</ErrorText> : null}
      <div className="card list">
        {rows?.length ? (
          <>
          <ListHead cols={["Meeting", "To-dos"]} />
          {rows.map((m) => (
            <button key={m.id} type="button" className={`row${open?.id === m.id ? " picked" : ""}`} onClick={() => setOpen(m)}>
              <DayTile iso={m.started_at ?? m.created_at} />
              <span className="main">
                <b>{m.title}</b>
                <small className="wrap">{summarySnippet(m.summary)}</small>
              </span>
              <span className="cell">{m.todos.length ? <span className="tag">{m.todos.length === 1 ? "1 to-do" : `${m.todos.length} to-dos`}</span> : "None"}</span>
            </button>
          ))}
          </>
        ) : null}
        {rows && !rows.length ? (
          <Empty art="table" title="No meeting notes yet">
            Connect Zoom or Google Meet in Settings, or add a transcript.
          </Empty>
        ) : null}
      </div>

      <Drawer open={open !== null} title={open?.title ?? "Meeting"} onClose={() => setOpen(null)}>
        {open ? <MeetingDetail key={open.id} m={open} status={status} editor={editor} onDelete={() => remove(open)} /> : null}
      </Drawer>
      <Drawer open={adding} title="Add meeting notes" onClose={() => setAdding(false)}>
        {adding ? (
          <AddNotes
            sb={sb}
            wsId={ws.id}
            onDone={(text) => {
              setAdding(false);
              setNotice(text);
              load();
            }}
          />
        ) : null}
      </Drawer>
    </>
  );
}

/** The day of a meeting, like a page of a calendar. */
function DayTile({ iso }: { iso: string }) {
  const day = (o: Intl.DateTimeFormatOptions) => new Date(iso.slice(0, 10)).toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
  return (
    <time className="daybox" dateTime={iso}>
      <small>{day({ month: "short" })}</small>
      {day({ day: "numeric" })}
    </time>
  );
}

/** One meeting's summary, to-dos, people, follow-up and notes. Also on a lead's drawer. */
export function MeetingDetail({ m, status, editor, onDelete }: { m: Meeting; status: Status; editor: boolean; onDelete?: () => void }) {
  const [asking, setAsking] = useState(false);
  const state = followUpState(m, m.follow_up_approval ? status[m.follow_up_approval] : null);
  return (
    <>
      <div className="dsec">
        <p className="hint-s">{meetingMeta(m)}</p>
        <p>{m.summary}</p>
      </div>
      <div className="dsec">
        <h4>To-dos</h4>
        {m.todos.length ? (
          <ul className="todo-lines">
            {m.todos.map((t, i) => (
              <li key={i}>
                <span>{t.text}</span>
                <small>{[t.who, t.due].filter(Boolean).join(", ")}</small>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint-s">No to-dos.</p>
        )}
      </div>
      {m.attendees.length ? (
        <div className="dsec">
          <h4>On the call</h4>
          <p className="wrap-any">{m.attendees.map((a) => (a.email && a.email !== a.name ? `${a.name} (${a.email})` : a.name)).join(", ")}</p>
        </div>
      ) : null}
      <div className="dsec">
        <h4>Follow-up email</h4>
        <p className="hint-s">{FOLLOW_UP_WORDS[state]}</p>
        {m.follow_up ? (
          <div className="po-f">
            <p className="hint-s">To: {m.follow_up.to.join(", ") || "No guest emails found"}</p>
            <p className="hint-s">Subject: {m.follow_up.subject}</p>
            <p className="whitespace-pre-wrap">{m.follow_up.body}</p>
          </div>
        ) : null}
        {state === "waiting" && m.follow_up_approval ? (
          <button type="button" className="btn primary" style={{ marginTop: GAP_PX }} onClick={() => navigate(`/approvals/${m.follow_up_approval}`)}>
            Review and send
          </button>
        ) : null}
      </div>
      {m.notes ? (
        <div className="dsec">
          <h4>Notes</h4>
          <p className="whitespace-pre-wrap">{m.notes}</p>
        </div>
      ) : null}
      {editor && onDelete ? (
        <div className="po-foot">
          <span className="sp" />
          {asking ? (
            <span className="inline-flex flex-wrap items-center gap-2">
              <button type="button" className="btn sm danger" onClick={onDelete}>
                Delete notes
              </button>
              <button type="button" className="btn sm" onClick={() => setAsking(false)}>
                Cancel
              </button>
            </span>
          ) : (
            <button type="button" className="icon-btn" aria-label="Delete these notes" title="Delete these notes" onClick={() => setAsking(true)}>
              <Icon name="trash" />
            </button>
          )}
        </div>
      ) : null}
    </>
  );
}

/** The meeting notes for one lead, for the lead's drawer on Telos's Leads tab. Nothing when there are none. */
export function LeadMeetings({ sb, wsId, leadId }: { sb: SupabaseClient; wsId: string; leadId: string }) {
  const { rows, status } = useMeetings(sb, wsId, leadId);
  const [open, setOpen] = useState<string | null>(null);
  if (!rows?.length) return null;
  return (
    <div className="dsec">
      <h4>Meeting notes</h4>
      {rows.map((m) => (
        <div key={m.id} className="mb-2">
          <button type="button" className="link-u" aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)}>
            {m.title}
          </button>
          <small className="block">{meetingMeta(m)}</small>
          {open === m.id ? <MeetingDetail m={m} status={status} editor={false} /> : <p className="hint-s">{summarySnippet(m.summary)}</p>}
        </div>
      ))}
    </div>
  );
}

/** Add notes from a pasted transcript, a transcript file or a recording. */
function AddNotes({ sb, wsId, onDone }: { sb: SupabaseClient; wsId: string; onDone: (text: string) => void }) {
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [guests, setGuests] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const finished = (out: { title?: string; todos?: number; followUpApproval?: number | null }) =>
    onDone(`Notes for "${out.title ?? "your call"}" are ready, with ${out.todos ?? 0} to-dos.${out.followUpApproval ? " Telos's follow-up email is waiting for your approval." : ""}`);

  async function fromText() {
    setBusy(true);
    setProblem("");
    try {
      finished(await callApi(sb, "/api/meetings/upload", { workspaceId: wsId, text, title, date, guests }));
    } catch (e) {
      setProblem(message(e));
    }
    setBusy(false);
  }

  async function fromRecording(file: File) {
    setBusy(true);
    setProblem("");
    try {
      const token = (await sb.auth.getSession()).data.session?.access_token;
      const q = new URLSearchParams({ workspaceId: wsId, title: title || baseName(file.name), date, guests });
      const res = await fetch(`/api/meetings/audio?${q}`, {
        method: "POST",
        headers: { "Content-Type": file.type || "audio/mpeg", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: file,
      }).catch(() => null);
      if (!res) throw new Error("Couldn't reach the server. Check your connection and try again.");
      const out = (await res.json().catch(() => ({}))) as { error?: string; title?: string; todos?: number; followUpApproval?: number | null };
      if (!res.ok) throw new Error(out.error || "Something went wrong. Try again.");
      finished(out);
    } catch (e) {
      setProblem(message(e));
    }
    setBusy(false);
  }

  return (
    <div className="po-f">
      <label htmlFor="mt-title">Meeting name</label>
      <input id="mt-title" type="text" value={title} maxLength={200} placeholder="Pricing call with Bo" onChange={(e) => setTitle(e.target.value)} />
      <div className="row2">
        <div>
          <label htmlFor="mt-date">Date</label>
          <input id="mt-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label htmlFor="mt-guests">Guest emails</label>
          <input id="mt-guests" type="text" value={guests} placeholder="bo@shop.com, ana@shop.com" onChange={(e) => setGuests(e.target.value)} />
        </div>
      </div>
      <label htmlFor="mt-text" className="mt-3">
        Transcript
      </label>
      <textarea id="mt-text" value={text} style={{ minHeight: TEXT_PX }} placeholder={"Ana: Thanks for joining.\nBo: Happy to. Can you send the price list?"} onChange={(e) => setText(e.target.value)} />
      <p className="hint-s">We only keep the notes.</p>
      {problem ? <ErrorText>{problem}</ErrorText> : null}
      <div className="po-foot" style={{ marginTop: GAP_PX }}>
        <button type="button" className="btn primary" disabled={busy || !text.trim()} onClick={fromText}>
          {busy ? "Writing notes..." : "Write notes"}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => fileRef.current?.click()}>
          <Icon name="file" small />
          Upload a file
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        className="hidden"
        accept={FILE_TYPES}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (fileRef.current) fileRef.current.value = "";
          if (!f) return;
          if (!isTranscript(f)) return fromRecording(f);
          setText(await f.text());
          if (!title) setTitle(baseName(f.name));
        }}
      />
    </div>
  );
}
