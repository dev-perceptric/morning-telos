"use client";

// Spaces: one shared page per client (supabase/059_spaces.sql). The list, and one Space with what to know about the
// client, to-dos, and notes, shared emails and meetings on one timeline. Meetings and leads match by the client's
// website and email addresses. Everything runs as the signed-in person, so row level security decides who sees what.
import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";
import { ago } from "@/lib/home";
import type { Lead } from "@/lib/leads";
import type { Meeting } from "@/lib/meetingNotes";
import { cleanSpace, ITEM_COLUMNS, newTodos, sortTodos, SPACE_COLUMNS, spaceTimeline, type Space, type SpaceItem } from "@/lib/spaces";
import type { AgentKey } from "@/lib/team";
import { can } from "@/lib/workspace";
import { recall } from "@/lib/kept";
import { useKept } from "./useKept";
import { Icon } from "./icons";
import { MeetingDetail } from "./MeetingNotes";
import { navigate } from "./nav";
import type { Workspace } from "./Settings";
import { Drawer, Empty, ErrorText, PageHead, Section } from "./ui";

const LIST_LIMIT = 500;
const ITEM_LIMIT = 500;
const SAVE_FAILED = "That didn't save. Try again.";
const reach = (s: Space) => [s.domain, ...s.emails].filter(Boolean).join(", ");

type Ask = (k: AgentKey, text?: string) => void;

export function SpacesPage({ sb, ws, id, onAsk }: { sb: SupabaseClient; ws: Workspace; id: string | null; onAsk: Ask }) {
  return id ? <SpacePage key={id} sb={sb} ws={ws} id={id} onAsk={onAsk} /> : <SpaceList sb={sb} ws={ws} />;
}

function SpaceList({ sb, ws }: { sb: SupabaseClient; ws: Workspace }) {
  const editor = can(ws.role, "editSpaces");
  const [rows, setRows] = useState<Space[] | null>(() => recall<Space[]>(`spaces:${ws.id}`));
  useKept(`spaces:${ws.id}`, rows);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    let live = true;
    sb.from("spaces")
      .select(SPACE_COLUMNS)
      .eq("workspace_id", ws.id)
      .order("updated_at", { ascending: false })
      .limit(LIST_LIMIT)
      .then(({ data, error: e }) => {
        if (!live) return;
        if (e) return setError("We couldn't load your Spaces. Try again.");
        setRows((data ?? []) as Space[]);
      });
    return () => {
      live = false;
    };
  }, [sb, ws.id]);

  async function add(value: SpaceValue) {
    const { data, error: e } = await sb.from("spaces").insert({ ...value, workspace_id: ws.id }).select("id").single();
    if (e) return SAVE_FAILED;
    navigate(`/spaces/${(data as { id: string }).id}`);
    return "";
  }

  return (
    <>
      <PageHead title="Spaces" sub="One page for each client, shared with everyone here: notes, to-dos, emails, meetings and leads.">
        {editor ? (
          <button type="button" className="btn primary" onClick={() => setAdding(true)}>
            <Icon name="plus" small />
            New Space
          </button>
        ) : null}
      </PageHead>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <div className="card list">
        {rows?.map((s) => (
          <button key={s.id} type="button" className="row" onClick={() => navigate(`/spaces/${s.id}`)}>
            <span className="main">
              <b>{s.name}</b>
              <small>{s.about || reach(s) || "No details yet"}</small>
            </span>
            <span className="hint-s">{ago(s.updated_at)}</span>
          </button>
        ))}
        {rows && !rows.length ? (
          <Empty art="sprout" title="No Spaces yet">
            Make one for each client, so anyone who picks up the phone can see the whole story. Your meetings and leads with them show up on their own.
          </Empty>
        ) : null}
        {!rows && !error ? <div className="empty loading">Loading...</div> : null}
      </div>
      <Drawer open={adding} title="New Space" onClose={() => setAdding(false)}>
        {adding ? <SpaceForm onSave={add} /> : null}
      </Drawer>
    </>
  );
}

type SpaceValue = Pick<Space, "name" | "about" | "domain" | "emails">;

/** The client's details. onSave gives back a message to show, or "" when it saved. */
function SpaceForm({ space, onSave, onDelete }: { space?: Space; onSave: (v: SpaceValue) => Promise<string>; onDelete?: () => void }) {
  const [f, setF] = useState({ name: space?.name ?? "", about: space?.about ?? "", website: space?.domain ?? "", emails: space?.emails.join(", ") ?? "" });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [asking, setAsking] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const v = cleanSpace(f);
        if (!v.ok) return setProblem(v.error);
        setBusy(true);
        setProblem(await onSave(v.value));
        setBusy(false);
      }}
    >
      <div className="po-f dsec">
        <label htmlFor="sp-name">Client name</label>
        <input id="sp-name" type="text" value={f.name} maxLength={120} onChange={set("name")} />
        <label htmlFor="sp-about" className="mt-3">
          What should the team know?
        </label>
        <textarea id="sp-about" value={f.about} style={{ minHeight: 110 }} onChange={set("about")} />
        <label htmlFor="sp-site" className="mt-3">
          Website
        </label>
        <input id="sp-site" type="text" value={f.website} placeholder="acme.com" onChange={set("website")} />
        <label htmlFor="sp-emails" className="mt-3">
          Email addresses
        </label>
        <input id="sp-emails" type="text" value={f.emails} placeholder="ana@acme.com, bo@gmail.com" onChange={set("emails")} />
        <p className="hint-s mt-2">We use the website and emails to find your meetings and leads with this client.</p>
      </div>
      {problem ? <ErrorText>{problem}</ErrorText> : null}
      <div className="po-foot">
        <button type="submit" className="btn primary" disabled={busy}>
          {space ? "Save" : "Make Space"}
        </button>
        {onDelete ? (
          asking ? (
            <>
              <button type="button" className="btn danger" onClick={onDelete}>
                Delete Space
              </button>
              <button type="button" className="btn" onClick={() => setAsking(false)}>
                Cancel
              </button>
            </>
          ) : (
            <button type="button" className="btn" onClick={() => setAsking(true)}>
              Delete
            </button>
          )
        ) : null}
      </div>
      {asking ? <p className="hint-s">This deletes its notes, to-dos and shared emails for everyone. Meetings and leads stay.</p> : null}
    </form>
  );
}

type Loaded = { space: Space; items: SpaceItem[]; meetings: Meeting[]; leads: Lead[]; approvals: Record<number, string> };

function SpacePage({ sb, ws, id, onAsk }: { sb: SupabaseClient; ws: Workspace; id: string; onAsk: Ask }) {
  const editor = can(ws.role, "editSpaces");
  const [d, setD] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [note, setNote] = useState("");
  const [todo, setTodo] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [s, i, m, l] = await Promise.all([
      sb.from("spaces").select(SPACE_COLUMNS).eq("workspace_id", ws.id).eq("id", id).maybeSingle(),
      sb.from("space_items").select(ITEM_COLUMNS).eq("workspace_id", ws.id).eq("space_id", id).order("at", { ascending: false }).limit(ITEM_LIMIT),
      sb.rpc("space_meetings", { p_space: id }),
      sb.rpc("space_leads", { p_space: id }),
    ]);
    if (s.error || i.error || m.error || l.error) return setError("We couldn't load this Space. Try again.");
    if (!s.data) return setError("This Space isn't here anymore.");
    const meetings = (m.data ?? []) as Meeting[];
    const ids = meetings.map((x) => x.follow_up_approval).filter((x): x is number => typeof x === "number");
    const ap = ids.length ? await sb.from("approvals").select("id, status").eq("workspace_id", ws.id).in("id", ids) : null;
    setError("");
    setD({
      space: s.data as Space,
      items: (i.data ?? []) as SpaceItem[],
      meetings,
      leads: (l.data ?? []) as Lead[],
      approvals: Object.fromEntries(((ap?.data ?? []) as { id: number; status: string }[]).map((a) => [a.id, a.status])),
    });
  }, [sb, ws.id, id]);
  useEffect(() => {
    // Loading from Supabase on first render is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  /** Runs one change, then loads the page again. True when it saved. */
  async function save(q: PromiseLike<{ error: unknown }>): Promise<boolean> {
    setBusy(true);
    setError("");
    const { error: e } = await q;
    if (e) setError(SAVE_FAILED);
    else await load();
    setBusy(false);
    return !e;
  }
  const add = (rows: { kind: "note" | "todo"; title?: string; body?: string; who?: string | null }[]) => save(sb.from("space_items").insert(rows.map((r) => ({ ...r, workspace_id: ws.id, space_id: id }))));
  const item = (itemId: string) => ({
    change: (patch: { done: boolean }) => save(sb.from("space_items").update(patch).eq("workspace_id", ws.id).eq("id", itemId)),
    remove: () => save(sb.from("space_items").delete().eq("workspace_id", ws.id).eq("id", itemId)),
  });

  const back = (
    <button type="button" className="link-u mb-3 inline-flex items-center gap-1" onClick={() => navigate("/spaces")}>
      <Icon name="back" small />
      All Spaces
    </button>
  );
  if (!d) {
    return (
      <>
        {back}
        {error ? <ErrorText>{error}</ErrorText> : <div className="empty loading">Loading...</div>}
      </>
    );
  }
  const { space, items, meetings, leads } = d;
  const todos = sortTodos(items);
  const line = spaceTimeline(items, meetings);
  const open = todos.filter((t) => !t.done).length;

  return (
    <>
      {back}
      <PageHead title={space.name} sub={reach(space) || undefined}>
        <button type="button" className="btn" onClick={() => onAsk("chief", `Catch me up on ${space.name}. `)}>
          <Icon name="message" small />
          Ask Alexander
        </button>
        {editor ? (
          <button type="button" className="btn" onClick={() => setEditing(true)}>
            <Icon name="edit" small />
            Edit
          </button>
        ) : null}
      </PageHead>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {space.about ? <p className="mb-5 whitespace-pre-wrap">{space.about}</p> : null}

      <Section title="To-dos" num={open || undefined}>
        <div className="card list">
          {todos.map((t) => (
            <div key={t.id} className="row">
              <input type="checkbox" checked={t.done} disabled={!editor || busy} aria-label={`Done: ${t.title}`} onChange={(e) => void item(t.id).change({ done: e.target.checked })} />
              <span className="main">
                <span className={t.done ? "text-ink-4 line-through" : ""}>{t.title}</span>
                {t.who ? <small>{t.who}</small> : null}
              </span>
              {editor ? (
                <button type="button" className="icon-btn" aria-label={`Delete to-do: ${t.title}`} disabled={busy} onClick={() => void item(t.id).remove()}>
                  <Icon name="trash" small />
                </button>
              ) : null}
            </div>
          ))}
          {editor ? (
            <form
              className="row"
              onSubmit={async (e) => {
                e.preventDefault();
                if (todo.trim() && (await add([{ kind: "todo", title: todo.trim() }]))) setTodo("");
              }}
            >
              <input className="inp flex-1" type="text" aria-label="New to-do" placeholder="Add a to-do" value={todo} maxLength={300} onChange={(e) => setTodo(e.target.value)} />
              <button type="submit" className="btn sm" disabled={busy || !todo.trim()}>
                Add
              </button>
            </form>
          ) : null}
          {!editor && !todos.length ? <Empty title="No to-dos">Nothing is waiting on this client.</Empty> : null}
        </div>
      </Section>

      {leads.length ? (
        <Section title="Leads" num={leads.length}>
          <div className="card list">
            {leads.map((l) => (
              <button key={l.id} type="button" className="row" onClick={() => navigate("/team/sales")}>
                <span className="main">
                  <b>{l.name}</b>
                  <small>{l.next_step || l.email}</small>
                </span>
                <span className="tag">{l.stage === "open" ? "Open" : l.stage === "won" ? "Won" : "Lost"}</span>
              </button>
            ))}
          </div>
        </Section>
      ) : null}

      <Section title="Notes, emails and meetings">
        {editor ? (
          <form
            className="po-f mb-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (note.trim() && (await add([{ kind: "note", body: note.trim() }]))) setNote("");
            }}
          >
            <textarea aria-label="New note" placeholder="Write a note for the team" value={note} maxLength={8000} style={{ minHeight: 74 }} onChange={(e) => setNote(e.target.value)} />
            <button type="submit" className="btn sm mt-2" disabled={busy || !note.trim()}>
              Add note
            </button>
          </form>
        ) : null}
        <div className="card list">
          {line.map((e) =>
            e.kind === "meeting" ? (
              <button key={e.key} type="button" className="row" onClick={() => setMeeting(e.meeting)}>
                <Icon name="mic" small />
                <span className="main">
                  <b>{e.meeting.title}</b>
                  <small className="wrap">{e.meeting.summary}</small>
                </span>
                <span className="hint-s">{ago(e.at)}</span>
              </button>
            ) : (
              <div key={e.key} className="row">
                <Icon name={e.kind === "email" ? "mail" : "edit"} small />
                <span className="main">
                  {e.kind === "email" ? <b>{e.item.who ? `${e.item.who}: ${e.item.title}` : e.item.title}</b> : null}
                  <small className="wrap whitespace-pre-wrap">{e.item.body}</small>
                </span>
                <span className="hint-s">{ago(e.at)}</span>
                {editor ? (
                  <button type="button" className="icon-btn" aria-label={`Delete this ${e.kind}`} disabled={busy} onClick={() => void item(e.item.id).remove()}>
                    <Icon name="trash" small />
                  </button>
                ) : null}
              </div>
            ),
          )}
          {!line.length ? (
            <Empty title="Nothing here yet" icon="book">
              Add a note, or share an email from your Inbox. Meetings with this client show up here on their own.
            </Empty>
          ) : null}
        </div>
      </Section>

      <Drawer open={meeting !== null} title={meeting?.title ?? "Meeting"} onClose={() => setMeeting(null)}>
        {meeting ? (
          <>
            {editor && newTodos(meeting, items).length ? (
              <div className="dsec">
                <button type="button" className="btn sm" disabled={busy} onClick={() => void add(newTodos(meeting, items).map((t) => ({ kind: "todo" as const, ...t })))}>
                  <Icon name="plus" small />
                  Add its to-dos to this Space
                </button>
              </div>
            ) : null}
            <MeetingDetail m={meeting} status={d.approvals} editor={false} />
          </>
        ) : null}
      </Drawer>
      <Drawer open={editing} title="Edit Space" onClose={() => setEditing(false)}>
        {editing ? (
          <SpaceForm
            space={space}
            onSave={async (v) => {
              const ok = await save(sb.from("spaces").update({ ...v, updated_at: new Date().toISOString() }).eq("workspace_id", ws.id).eq("id", id));
              if (ok) setEditing(false);
              return ok ? "" : SAVE_FAILED;
            }}
            onDelete={async () => {
              const { error: e } = await sb.from("spaces").delete().eq("workspace_id", ws.id).eq("id", id);
              if (e) return setError(SAVE_FAILED);
              navigate("/spaces");
            }}
          />
        ) : null}
      </Drawer>
    </>
  );
}
