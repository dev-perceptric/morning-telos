"use client";

// Inbox: the signed-in person's own Gmail or Outlook (supabase/058_mailboxes.sql), which nobody else here can see.
// The list is read from the database as the person, so row level security decides who sees what. It's brought up to
// date when the page opens, when the person comes back to it and on "Check now" (POST /api/mailbox/check), and by the
// worker every five minutes. A conversation is read live from the inbox and shown as plain text, so nothing inside an
// email can run or load here. A reply goes out only when the person presses Send (src/app/api/mailbox/send).
import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { appLogo } from "@/lib/composio/catalog";
import { ago } from "@/lib/home";
import { CHECK_GAP_MS, draftWords, labelName, LABELS, linkParts, MAIL_APPS, MAIL_COLUMNS, MAIL_MESSAGES, MAILBOX_COLUMNS, MAX_REPLY, openNotes, type Label, type MailApp, type Mailbox, type MailThread, type OpenMessage, type OpenThread } from "@/lib/mail";
import { SPACE_COLUMNS, spaceFor, type Space } from "@/lib/spaces";
import { can } from "@/lib/workspace";
import { recall } from "@/lib/kept";
import { useKept } from "./useKept";
import { Icon } from "./icons";
import { callApi, message, navigate } from "./nav";
import type { Workspace } from "./Settings";
import { Drawer, Dropdown, Empty, ErrorText, Notice, PageHead, Switch } from "./ui";

const LIST_LIMIT = 200;
/** The list is loaded again this often while the page is open, since the worker reads the inbox in the background. */
const REFRESH_MS = 60_000;
/** And this often while new email is being read, so it shows up as it's sorted. */
const CHECKING_MS = 5_000;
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
  const [checking, setChecking] = useState(false);
  /** Replies the person has started, by thread, so opening another email doesn't lose them. */
  const [texts, setTexts] = useState<Record<string, string>>({});
  /** Threads answered here, with the last email's time then. The next read gives them their new label. */
  const [answered, setAnswered] = useState<Record<string, string>>({});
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
    const t = setInterval(() => void load(), checking ? CHECKING_MS : REFRESH_MS);
    return () => clearInterval(t);
  }, [load, checking]);

  /** When the page last asked for new email, so coming back to the tab again and again asks once. */
  const askedAt = useRef(0);
  const check = useCallback(
    async (pressed: boolean) => {
      if (!pressed && Date.now() - askedAt.current < CHECK_GAP_MS) return;
      askedAt.current = Date.now();
      setChecking(true);
      try {
        await callApi(sb, "/api/mailbox/check", { workspaceId: ws.id });
      } catch (e) {
        if (pressed) setSaid({ note: "", problem: message(e) });
      }
      await load();
      setChecking(false);
    },
    [sb, ws.id, load],
  );
  const live = editor && box?.status === "active" ? box.id : null;
  useEffect(() => {
    if (!live) return;
    // Asking for new email when the page opens is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void check(false);
    const back = () => document.visibilityState === "visible" && void check(false);
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [live, check]);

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
      setOpen(null);
      setBox(null);
      setThreads([]);
      setNote("Your inbox is disconnected. The labels and drafts already in it stay there.");
    });

  // An email answered here leaves "To reply" at once.
  const all = (threads ?? []).map((t) => (answered[t.id] === t.last_at && t.label === "reply" ? { ...t, label: "waiting" as const } : t));
  const count = (id: Label) => all.filter((t) => t.label === id).length;
  const list = view === "all" ? all : all.filter((t) => t.label === view);
  const current = all.find((t) => t.id === open) ?? null;
  const tabs = [...LABELS.map((l) => ({ v: l.id as Label | "all", t: l.name, n: count(l.id) })).filter((t) => t.n || t.v === "reply" || t.v === view), { v: "all" as const, t: "All", n: all.length }];

  return (
    <>
      <PageHead title="Inbox" sub="Your own email, sorted, with replies ready for you to check and send. Only you can see this page.">
        {box ? (
          <>
            {live ? (
              <button type="button" className="btn" disabled={checking} onClick={() => void check(true)}>
                <Icon name="refresh" small />
                {checking ? "Checking..." : "Check now"}
              </button>
            ) : null}
            <button type="button" className="btn" onClick={() => setSetup(true)}>
              <Icon name="gear" small />
              Inbox settings
            </button>
          </>
        ) : null}
      </PageHead>
      {note ? <Notice>{note}</Notice> : null}
      {error || problem ? <ErrorText>{error || problem}</ErrorText> : null}
      {box === undefined && !error ? <div className="empty loading">Loading...</div> : null}

      {box === null ? (
        <div className="card">
          <Empty art="mailbox" title="Connect your inbox">
            {editor
              ? "Telos sorts new email with labels and writes replies that sound like you. Nothing goes out until you press Send, and nobody else in your workspace can see your email."
              : MAIL_MESSAGES.adminsOnly}
          </Empty>
          {editor ? (
            <>
              <div className="flex flex-wrap justify-center gap-3">
                {MAIL_APPS.map((a) => (
                  <button key={a.id} type="button" className="btn" disabled={busy} onClick={() => connect(a.id)}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={appLogo(a.id)} alt="" width={18} height={18} />
                    Connect {a.name}
                  </button>
                ))}
              </div>
              <p className="hint-s px-5 pb-6 pt-4 text-center">Gmail and Outlook work today. Other mail apps, like Yahoo and iCloud, aren&apos;t supported yet.</p>
            </>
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
          <div className={`ib${current ? " reading" : ""}`}>
            <section className="ib-list" aria-label="Emails">
              <div className="ib-tabs">
                {tabs.map((t) => (
                  <button key={t.v} type="button" className="ib-tab" aria-pressed={view === t.v} onClick={() => setView(t.v)}>
                    {t.t}
                    <span>{t.n}</span>
                  </button>
                ))}
              </div>
              <div className="ib-rows">
                {list.map((t) => (
                  <button key={t.id} type="button" className="ib-row" aria-current={open === t.id} onClick={() => setOpen(t.id)}>
                    <span className="ib-top">
                      <b>{t.person_name || t.person_email}</b>
                      <time dateTime={t.last_at}>{ago(t.last_at)}</time>
                    </span>
                    <span className="ib-sub">{t.subject || "(No subject)"}</span>
                    <span className="ib-sum">{t.summary}</span>
                    {view === "all" || t.draft_state === "ready" || t.draft_state === "outdated" ? (
                      <span className={TAG[t.label] ?? "tag"}>{t.label === "reply" && t.draft_state === "ready" ? "Reply ready" : t.label === "reply" && t.draft_state === "outdated" ? "Draft to check" : labelName(t.label)}</span>
                    ) : null}
                  </button>
                ))}
                {threads && !list.length ? (
                  <Empty title={view === "reply" && box.synced_at ? "Nobody is waiting on you" : "Nothing here yet"}>
                    {box.synced_at ? "New email shows up here by itself." : box.status === "active" ? "We're reading your last few days of email. It usually takes a few minutes." : "Connect your inbox again to see new email."}
                  </Empty>
                ) : null}
              </div>
              <p className="ib-foot" aria-live="polite">
                {box.address ? <span className="wrap-any">{box.address}</span> : null}
                <span>{checking ? "Checking for new email" : box.synced_at ? `Checked ${ago(box.synced_at) === "now" ? "just now" : `${ago(box.synced_at)} ago`}` : "Not checked yet"}</span>
              </p>
            </section>
            <section className="ib-read" aria-label="Open email">
              {current ? (
                <Reader
                  key={current.id}
                  sb={sb}
                  ws={ws}
                  t={current}
                  app={appName(box.toolkit)}
                  live={Boolean(live)}
                  text={texts[current.id] ?? current.draft ?? ""}
                  onText={(text) => setTexts((x) => ({ ...x, [current.id]: text }))}
                  onDraft={(d) => {
                    setThreads((xs) => xs?.map((x) => (x.id === current.id ? { ...x, ...d } : x)) ?? null);
                    if (d.draft) setTexts((x) => ({ ...x, [current.id]: d.draft! }));
                  }}
                  onSent={() => {
                    setTexts((x) => ({ ...x, [current.id]: "" }));
                    setAnswered((x) => ({ ...x, [current.id]: current.last_at }));
                  }}
                  onShared={(space) => setNote(`Added to ${space}. Telos can see it there.`)}
                  onBack={() => setOpen(null)}
                />
              ) : (
                <Empty title="Pick an email" art="mailbox">
                  The whole conversation opens here, with a reply box under it.
                </Empty>
              )}
            </section>
          </div>
        </>
      ) : null}

      <Drawer open={setup && Boolean(box)} title="Inbox settings" onClose={() => setSetup(false)}>
        {box ? <Setup box={box} busy={busy} editor={editor} onChange={change} onDisconnect={disconnect} /> : null}
      </Drawer>
    </>
  );
}

/** An email's text, with its web addresses as links. Everything else stays text, so an email can't add HTML here. */
function MailText({ text }: { text: string }) {
  return (
    <div className="ib-text">
      {linkParts(text).map((p, i) =>
        p.href ? (
          <a key={i} href={p.href} target="_blank" rel="noopener noreferrer nofollow">
            {p.t}
          </a>
        ) : (
          p.t
        ),
      )}
    </div>
  );
}

function Message({ m }: { m: OpenMessage }) {
  const [full, setFull] = useState(false);
  return (
    <article className={`ib-msg${m.mine ? " mine" : ""}`}>
      <header>
        <b>{m.mine ? "You" : m.name || m.email}</b>
        <small className="wrap-any">{m.mine ? `to ${m.to}` : m.name === m.email ? "" : m.email}</small>
        <time dateTime={m.at}>{new Date(m.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</time>
      </header>
      <MailText text={full && m.full ? m.full : m.text || "(This email has no text.)"} />
      {m.full ? (
        <button type="button" className="link-u" aria-expanded={full} onClick={() => setFull(!full)}>
          {full ? "Hide earlier text" : "Show earlier text"}
        </button>
      ) : null}
    </article>
  );
}

function Reader({
  sb,
  ws,
  t,
  app,
  live,
  text,
  onText,
  onDraft,
  onSent,
  onShared,
  onBack,
}: {
  sb: SupabaseClient;
  ws: Workspace;
  t: MailThread;
  app: string;
  /** The person may use this inbox and it's signed in. */
  live: boolean;
  text: string;
  onText: (text: string) => void;
  onDraft: (d: Pick<MailThread, "draft" | "draft_state">) => void;
  onSent: () => void;
  onShared: (space: string) => void;
  onBack: () => void;
}) {
  const [mail, setMail] = useState<OpenThread | null>(null);
  const [failed, setFailed] = useState("");
  const [tries, setTries] = useState(0);
  const [doing, setDoing] = useState<"" | "draft" | "send">("");
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState("");
  /** The [notes] still in the reply when Send was pressed. A second press sends it as it is. */
  const [notes, setNotes] = useState("");

  // Opened, or a new email came in on this thread: read it again.
  useEffect(() => {
    if (!live) return;
    let on = true;
    callApi<{ thread: OpenThread }>(sb, "/api/mailbox/thread", { workspaceId: ws.id, threadId: t.id })
      .then((out) => {
        if (!on) return;
        setMail(out.thread);
        setFailed("");
      })
      .catch((e) => on && setFailed(message(e)));
    return () => {
      on = false;
    };
  }, [sb, ws.id, t.id, t.last_at, live, tries]);

  // A long conversation opens at its newest message. On a phone the page itself scrolls, so this does nothing there.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const last = body.current?.lastElementChild as HTMLElement | null;
    if (mail && last && body.current) body.current.scrollTop = last.offsetTop - body.current.offsetTop - 16;
  }, [mail]);

  async function act(what: "draft" | "send", fn: () => Promise<void>) {
    setDoing(what);
    setProblem("");
    setDone("");
    try {
      await fn();
    } catch (e) {
      setProblem(message(e));
      // The thread may have moved on, so show what's in it now.
      if (what === "send") setTries((n) => n + 1);
    }
    setDoing("");
  }
  const write = () =>
    act("draft", async () => {
      const out = await callApi<{ state: MailThread["draft_state"]; draft: string | null }>(sb, "/api/mailbox/draft", { workspaceId: ws.id, threadId: t.id });
      onDraft({ draft: out.draft, draft_state: out.state });
    });
  function send() {
    const left = openNotes(text).join(" ");
    if (left && notes !== left) return setNotes(left);
    void act("send", async () => {
      const out = await callApi<{ to: string; draftThere: boolean }>(sb, "/api/mailbox/send", { workspaceId: ws.id, threadId: t.id, text, last: mail!.last });
      setNotes("");
      setDone(`Sent to ${out.to}.${out.draftThere ? ` A draft is still in this thread in ${app}. You can delete it there.` : ""}`);
      onSent();
      setTries((n) => n + 1);
    });
  }

  const to = mail?.reply;
  const words = done ? "" : draftWords(t, app);
  const over = text.trim().length > MAX_REPLY;
  return (
    <>
      <header className="ib-head">
        <button type="button" className="btn sm ghost ib-back" onClick={onBack}>
          <Icon name="back" small />
          Back
        </button>
        <h2>{t.subject || "(No subject)"}</h2>
        {t.url ? (
          <a className="btn sm" href={t.url} target="_blank" rel="noopener noreferrer">
            <Icon name="external" small />
            Open in {app}
          </a>
        ) : null}
      </header>
      <div className="ib-body" ref={body}>
        {t.summary ? <p className="ib-gist">{t.summary}</p> : null}
        {failed ? (
          <ErrorText>
            {failed}{" "}
            <button type="button" className="link-u" onClick={() => setTries((n) => n + 1)}>
              Try again
            </button>
          </ErrorText>
        ) : null}
        {!mail && !failed ? <p className="empty loading">{live ? "Opening the conversation..." : "Connect your inbox again to read the whole conversation."}</p> : null}
        {mail?.messages.map((m) => <Message key={m.id} m={m} />)}
      </div>
      {done || (live && mail) ? (
        <footer className="ib-reply">
          {done ? (
            <p className="note-box" role="status">
              {done}
            </p>
          ) : null}
          {problem ? <ErrorText>{problem}</ErrorText> : null}
          {live && to ? (
            <>
              <label htmlFor="ib-text">
                Reply to {to.name}
                {to.name === to.email ? "" : ` (${to.email})`}
              </label>
              {words ? <p className="hint-s">{words}</p> : null}
              <textarea
                id="ib-text"
                rows={5}
                value={text}
                disabled={doing !== ""}
                placeholder="Write your reply"
                onChange={(e) => {
                  setNotes("");
                  setDone("");
                  onText(e.target.value);
                }}
              />
              {notes ? (
                <p className="hint-s" role="alert">
                  Telos left {notes} for you to fill in. Change it first, or press Send anyway.
                </p>
              ) : null}
              {over ? <p className="hint-s">{MAIL_MESSAGES.tooLong}</p> : null}
              <div className="ib-act">
                <button type="button" className="btn primary" disabled={doing !== "" || !text.trim() || over} onClick={send}>
                  {doing === "send" ? "Sending..." : notes ? "Send anyway" : "Send"}
                </button>
                {!text.trim() && !mail?.draftThere && mail?.messages.at(-1)?.mine === false ? (
                  <button type="button" className="btn" disabled={doing !== ""} onClick={write}>
                    <Icon name="edit" small />
                    {doing === "draft" ? "Writing..." : "Write a draft"}
                  </button>
                ) : null}
              </div>
            </>
          ) : live && mail && !done ? (
            <p className="hint-s">
              This email can&apos;t take a reply from here. You can still answer it in {app}.
            </p>
          ) : null}
          {live ? <ShareToSpace sb={sb} ws={ws} t={t} onShared={onShared} /> : null}
        </footer>
      ) : null}
    </>
  );
}

/** Puts this email's subject and summary on a client's Space, where everyone in the workspace reads it. */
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
    <details className="ib-more">
      <summary>Add to a Space</summary>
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
    </details>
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
