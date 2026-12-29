"use client";

// Inbox: the signed-in person's own Gmail or Outlook (supabase/058_mailboxes.sql), which nobody else here can see.
// New email is sorted with labels, and email that needs an answer gets a reply draft in its thread
// (src/lib/mailSync.ts). Nothing is sent. One email's summary can be put on a client's Space for the team. The lists
// run as the person, so row level security decides who sees what.
import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";
import { appLogo } from "@/lib/composio/catalog";
import { ago } from "@/lib/home";
import { canReply, draftWords, labelName, LABELS, MAIL_APPS, MAIL_COLUMNS, MAIL_MESSAGES, MAILBOX_COLUMNS, type Label, type MailApp, type Mailbox, type MailThread } from "@/lib/mail";
import { SPACE_COLUMNS, spaceFor, type Space } from "@/lib/spaces";
import { can } from "@/lib/workspace";
import { recall } from "@/lib/kept";
import { useKept } from "./useKept";
import { Icon } from "./icons";
import { callApi, message, navigate } from "./nav";
import type { Workspace } from "./Settings";
import { Drawer, Dropdown, Empty, ErrorText, Notice, PageHead, Switch } from "./ui";

const LIST_LIMIT = 200;
/** The page looks again this often while it's open, since the worker reads the inbox in the background. */
const REFRESH_MS = 60_000;
const TAG: Partial<Record<Label, string>> = { reply: "tag clay", waiting: "tag clay", done: "tag green" };
const appName = (id: MailApp) => MAIL_APPS.find((a) => a.id === id)!.name;

/** What the sign-in page came back with (/inbox?app=connected, or app=error&reason=...). */
function backFrom(search: string): { note: string; problem: string } {
  const q = new URLSearchParams(search);
  if (q.get("app") === "connected") return { note: MAIL_MESSAGES.connected, problem: "" };
  if (q.get("app") === "error") return { note: "", problem: q.get("reason") || MAIL_MESSAGES.failed };
  return { note: "", problem: "" };
}

export function MailInboxPage({ sb, ws, userId }: { sb: SupabaseClient; ws: Workspace; userId: string }) {
  const editor = can(ws.role, "connectInbox");
  const [box, setBox] = useState<Mailbox | null | undefined>(() => recall<Mailbox>(`mailbox:${ws.id}`) ?? undefined);
  useKept(`mailbox:${ws.id}`, box);
  const [threads, setThreads] = useState<MailThread[] | null>(() => recall<MailThread[]>(`mail:${ws.id}`));
  useKept(`mail:${ws.id}`, threads);
  const [view, setView] = useState<Label | "all">("reply");
  const [open, setOpen] = useState<string | null>(null);
  const [setup, setSetup] = useState(false);
  const [{ note, problem }, setSaid] = useState(() => backFrom(window.location.search));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const setNote = (text: string) => setSaid({ note: text, problem: "" });

  useEffect(() => {
    if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  const load = useCallback(async () => {
    const b = await sb.from("mailboxes").select(MAILBOX_COLUMNS).eq("workspace_id", ws.id).eq("user_id", userId).maybeSingle();
    if (b.error) return setError("We couldn't load your inbox. Try again.");
    const mine = b.data as Mailbox | null;
    setBox(mine);
    if (!mine) return setThreads([]);
    const t = await sb.from("mail_threads").select(MAIL_COLUMNS).eq("mailbox_id", mine.id).order("last_at", { ascending: false }).limit(LIST_LIMIT);
    if (t.error) return setError("We couldn't load your email. Try again.");
    setError("");
    setThreads((t.data ?? []) as MailThread[]);
  }, [sb, ws.id, userId]);
  useEffect(() => {
    // Loading from Supabase on first render is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const t = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setSaid({ note: "", problem: "" });
    try {
      await fn();
    } catch (e) {
      setSaid({ note: "", problem: message(e) });
    }
    setBusy(false);
  }
  const connect = (toolkit: MailApp) => run(async () => window.location.assign((await callApi<{ url: string }>(sb, "/api/mailbox/connect", { workspaceId: ws.id, toolkit })).url));
  const change = (patch: { organize?: boolean; drafts?: boolean }) =>
    run(async () => {
      const { error: e } = await sb.from("mailboxes").update(patch).eq("id", box!.id);
      if (e) throw new Error("That didn't save. Try again.");
      setBox({ ...box!, ...patch });
    });
  const disconnect = () =>
    run(async () => {
      const { error: e } = await sb.from("mailboxes").delete().eq("id", box!.id);
      if (e) throw new Error("That didn't work. Try again.");
      setSetup(false);
      setBox(null);
      setThreads([]);
      setNote("Your inbox is disconnected. The labels and drafts already in it stay there.");
    });

  const all = threads ?? [];
  const list = view === "all" ? all : all.filter((t) => t.label === view);
  const count = (id: Label) => all.filter((t) => t.label === id).length;
  const current = all.find((t) => t.id === open) ?? null;

  return (
    <>
      <PageHead title="Inbox" sub="Your own email, sorted, with replies ready for you to check and send. Only you can see this page.">
        {box ? (
          <button type="button" className="btn" onClick={() => setSetup(true)}>
            <Icon name="gear" small />
            Inbox settings
          </button>
        ) : null}
      </PageHead>
      {note ? <Notice>{note}</Notice> : null}
      {error || problem ? <ErrorText>{error || problem}</ErrorText> : null}
      {box === undefined && !error ? <div className="empty loading">Loading...</div> : null}

      {box === null ? (
        <div className="card">
          <Empty art="mailbox" title="Connect your inbox">
            {editor
              ? "We sort new email with labels and write reply drafts that sound like you. Every draft waits in your inbox, so nothing goes out until you send it. Your teammates can't see your email."
              : MAIL_MESSAGES.adminsOnly}
          </Empty>
          {editor ? (
            <div className="flex flex-wrap justify-center gap-3 pb-6">
              {MAIL_APPS.map((a) => (
                <button key={a.id} type="button" className="btn" disabled={busy} onClick={() => connect(a.id)}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={appLogo(a.id)} alt="" width={18} height={18} />
                  Connect {a.name}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {box ? (
        <>
          {box.last_error ? (
            <div className="note-box mb-4 flex flex-wrap items-center justify-between gap-3" role="status">
              <span>{box.last_error}</span>
              {box.status === "reconnect" && editor ? (
                <button type="button" className="btn sm" disabled={busy} onClick={() => connect(box.toolkit)}>
                  Connect again
                </button>
              ) : null}
            </div>
          ) : null}
          <div className="po-bar">
            <Dropdown
              label="Show"
              left
              value={view}
              onChange={(v) => setView(v as Label | "all")}
              items={[...LABELS.map((l) => ({ v: l.id, t: l.name, n: count(l.id) })), { v: "all", t: "All email", n: all.length }]}
            />
            <span className="flex-1" />
            <span className="hint-s">
              {box.address ? `${box.address}. ` : ""}
              {box.synced_at ? `Last checked: ${ago(box.synced_at)}` : "First check starts within a few minutes"}
            </span>
          </div>
          <div className="card list vis">
            {list.map((t) => (
              <button key={t.id} type="button" className={`row${open === t.id ? " sel" : ""}`} onClick={() => setOpen(t.id)}>
                <span className="main">
                  <b>
                    {t.person_name || t.person_email}: {t.subject || "(No subject)"}
                  </b>
                  <small className="wrap">{t.summary}</small>
                </span>
                <span className="goal-r">
                  <span className={TAG[t.label] ?? "tag"}>{t.draft_state === "ready" && t.label === "reply" ? "Draft ready" : labelName(t.label)}</span>
                  <span className="hint-s">{ago(t.last_at)}</span>
                </span>
              </button>
            ))}
            {threads && !list.length ? (
              <Empty title={view === "reply" && box.synced_at ? "Nobody is waiting on you" : "Nothing here yet"} art="mailbox">
                {box.synced_at ? "New email is sorted about every five minutes." : "We're reading your last few days of email. It usually takes a few minutes."}
              </Empty>
            ) : null}
          </div>
        </>
      ) : null}

      <Drawer open={current !== null} title={current?.subject || "(No subject)"} onClose={() => setOpen(null)}>
        {current && box ? (
          <ThreadDrawer
            key={current.id}
            sb={sb}
            ws={ws}
            t={current}
            app={appName(box.toolkit)}
            editor={editor && box.status === "active"}
            onDraft={(d) => setThreads((xs) => xs?.map((x) => (x.id === current.id ? { ...x, ...d } : x)) ?? null)}
            onShared={(space) => {
              setOpen(null);
              setNote(`Added to ${space}. Your team can see it there.`);
            }}
          />
        ) : null}
      </Drawer>
      <Drawer open={setup && Boolean(box)} title="Inbox settings" onClose={() => setSetup(false)}>
        {box ? <Setup box={box} busy={busy} editor={editor} onChange={change} onDisconnect={disconnect} /> : null}
      </Drawer>
    </>
  );
}

function ThreadDrawer({
  sb,
  ws,
  t,
  app,
  editor,
  onDraft,
  onShared,
}: {
  sb: SupabaseClient;
  ws: Workspace;
  t: MailThread;
  app: string;
  editor: boolean;
  onDraft: (d: Pick<MailThread, "draft" | "draft_state">) => void;
  onShared: (space: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const words = draftWords(t, app);
  const canDraft = editor && t.label === "reply" && t.draft_state !== "ready" && t.draft_state !== "yours" && canReply({ mine: false, fromEmail: t.person_email });

  async function write() {
    setBusy(true);
    setProblem("");
    try {
      const out = await callApi<{ state: MailThread["draft_state"]; draft: string | null }>(sb, "/api/mailbox/draft", { workspaceId: ws.id, threadId: t.id });
      onDraft({ draft: out.draft, draft_state: out.state });
    } catch (e) {
      setProblem(message(e));
    }
    setBusy(false);
  }

  return (
    <>
      <div className="facts dsec">
        <div>
          <small>With</small>
          <b className="wrap-any">{t.person_name || t.person_email}</b>
        </div>
        <div>
          <small>Label</small>
          <b>{labelName(t.label)}</b>
        </div>
        <div>
          <small>Last email</small>
          <b>{ago(t.last_at)}</b>
        </div>
      </div>
      <div className="dsec">
        {t.summary ? <p>{t.summary}</p> : null}
        {t.person_email !== t.person_name ? <p className="hint-s wrap-any">{t.person_email}</p> : null}
      </div>
      {words || t.draft || canDraft ? (
        <div className="dsec">
          <h4>Reply draft</h4>
          {words ? <p className="hint-s">{words}</p> : null}
          {t.draft ? <p className="mt-2 whitespace-pre-wrap">{t.draft}</p> : null}
          {problem ? <ErrorText>{problem}</ErrorText> : null}
          {canDraft ? (
            <button type="button" className="btn mt-2" disabled={busy} onClick={write}>
              <Icon name="edit" small />
              {busy ? "Writing..." : "Write a draft"}
            </button>
          ) : null}
        </div>
      ) : null}
      {editor ? <ShareToSpace sb={sb} ws={ws} t={t} onShared={onShared} /> : null}
      {t.url ? (
        <div className="po-foot">
          <a className="btn primary" href={t.url} target="_blank" rel="noopener noreferrer">
            <Icon name="external" small />
            Open in {app}
          </a>
        </div>
      ) : null}
    </>
  );
}

/** Puts this email's subject and summary on a client's Space, where the whole team reads it. */
function ShareToSpace({ sb, ws, t, onShared }: { sb: SupabaseClient; ws: Workspace; t: MailThread; onShared: (space: string) => void }) {
  const [spaces, setSpaces] = useState<Space[] | null>(null);
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let live = true;
    sb.from("spaces")
      .select(SPACE_COLUMNS)
      .eq("workspace_id", ws.id)
      .order("name")
      .limit(500)
      .then(({ data }) => live && setSpaces((data ?? []) as Space[]));
    return () => {
      live = false;
    };
  }, [sb, ws.id]);
  if (!spaces) return null;
  const space = spaces.find((s) => s.id === picked) ?? spaceFor(spaces, t.person_email) ?? spaces[0];

  async function share() {
    setBusy(true);
    setProblem("");
    const { error } = await sb.from("space_items").insert({ workspace_id: ws.id, space_id: space.id, kind: "email", title: t.subject || "(No subject)", body: t.summary, who: t.person_name || t.person_email, at: t.last_at });
    setBusy(false);
    if (error) return setProblem("That didn't save. Try again.");
    onShared(space.name);
  }

  return (
    <div className="dsec">
      <h4>Share with your team</h4>
      {space ? (
        <>
          <p className="hint-s">This puts the subject and the summary above on the client&apos;s Space. The email itself stays private.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Dropdown label="Space" left value={space.id} onChange={setPicked} items={spaces.map((s) => ({ v: s.id, t: s.name }))} />
            <button type="button" className="btn" disabled={busy} onClick={share}>
              Add to Space
            </button>
          </div>
        </>
      ) : (
        <p className="hint-s">
          Make a Space for this client first, then you can add the email to it.{" "}
          <button type="button" className="link-u" onClick={() => navigate("/spaces")}>
            Open Spaces
          </button>
        </p>
      )}
      {problem ? <ErrorText>{problem}</ErrorText> : null}
    </div>
  );
}

function Setup({ box, busy, editor, onChange, onDisconnect }: { box: Mailbox; busy: boolean; editor: boolean; onChange: (p: { organize?: boolean; drafts?: boolean }) => void; onDisconnect: () => void }) {
  const [asking, setAsking] = useState(false);
  const app = appName(box.toolkit);
  return (
    <>
      <div className="dsec flex items-start justify-between gap-4">
        <span>
          <h4>Sort my email</h4>
          <p className="hint-s">
            New email gets a label in {app}: {LABELS.map((l) => l.name).join(", ")}. Nothing is archived or deleted.
          </p>
        </span>
        <Switch on={box.organize} label="Sort my email" disabled={busy || !editor} onChange={(organize) => onChange({ organize })} />
      </div>
      <div className="dsec flex items-start justify-between gap-4">
        <span>
          <h4>Write reply drafts</h4>
          <p className="hint-s">Email that needs an answer gets a draft in its thread, written from your Knowledge in your own style. Each one uses a few AI credits, and you send it yourself.</p>
        </span>
        <Switch on={box.drafts} label="Write reply drafts" disabled={busy || !editor} onChange={(drafts) => onChange({ drafts })} />
      </div>
      {box.voice ? (
        <div className="dsec">
          <h4>How you write</h4>
          <p className="hint-s whitespace-pre-wrap">{box.voice}</p>
        </div>
      ) : null}
      <div className="dsec">
        <h4>Disconnect</h4>
        <p className="hint-s">This signs us out of {box.address ?? `your ${app}`} and clears this page. Labels and drafts already in your inbox stay.</p>
        {asking ? (
          <span className="mt-2 inline-flex flex-wrap items-center gap-2">
            <button type="button" className="btn sm danger" disabled={busy} onClick={onDisconnect}>
              Disconnect inbox
            </button>
            <button type="button" className="btn sm" onClick={() => setAsking(false)}>
              Cancel
            </button>
          </span>
        ) : (
          <button type="button" className="btn sm mt-2" onClick={() => setAsking(true)}>
            Disconnect
          </button>
        )}
      </div>
    </>
  );
}
