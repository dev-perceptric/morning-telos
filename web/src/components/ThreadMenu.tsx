"use client";

// Chats in the sidebar and the chat header: each chat's "..." menu (Rename, Pin, Copy link, Delete, and the credits
// the chat used with a breakdown by teammate), renaming in place, and the sidebar's Pinned and Recent lists with the
// Mine or Everyone filter and the sort. Renames, pins and deletes go straight to Supabase, where row level security
// decides (supabase/011_ai_team.sql, 054_chat_threads.sql). Credits come from POST /api/chat/usage.

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { menuPlace } from "@/lib/menuPlace";
import { renamed, RENAME_MAX, SORT_LABELS, THREADS_CHANGED, threadLink, WHO_LABELS, type ThreadRow, type ThreadSort, type ThreadView, type ThreadWho } from "@/lib/threadList";
import { creditsText, type ThreadUsage } from "@/lib/threadUsage";
import { Icon } from "./icons";
import { callApi, message, navigate } from "./nav";
import { to } from "./ui";

/** What changed, sent with THREADS_CHANGED so an open chat's header follows a rename made in the sidebar. */
export type ThreadsChange = { id: string; title?: string; deleted?: boolean };
export function announceThreads(change: ThreadsChange) {
  window.dispatchEvent(new CustomEvent<ThreadsChange>(THREADS_CHANGED, { detail: change }));
}

/** A pin, drawn here so the shared icon set stays as it is. */
function PinIcon() {
  return (
    <svg className="ico sm" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M9 4h6l-1 6 4 3v2H6v-2l4-3ZM12 15v6" />
    </svg>
  );
}

/** A small menu placed on the page next to its button. Closes on a click outside, Escape, scroll or resize. */
function useMenu() {
  const [place, setPlace] = useState<React.CSSProperties | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const open = place !== null;
  useEffect(() => {
    if (!open) return;
    const close = () => setPlace(null);
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && close();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
      window.removeEventListener("resize", close);
    };
  }, [open]);
  const toggle = (e: React.MouseEvent<HTMLButtonElement>, onOpen?: () => void) => {
    e.preventDefault();
    e.stopPropagation();
    if (open) return setPlace(null);
    onOpen?.();
    setPlace(menuPlace(e.currentTarget.getBoundingClientRect(), window.innerWidth, window.innerHeight));
  };
  return { place, open, box, toggle, close: () => setPlace(null) };
}

/** Pins or unpins a chat for the signed-in person. */
async function setPin(sb: SupabaseClient, ws: string, id: string, on: boolean) {
  const user = (await sb.auth.getUser()).data.user;
  if (!user) throw new Error("Please sign in again.");
  const r = on
    ? await sb.from("thread_pins").insert({ user_id: user.id, thread_id: id, workspace_id: ws })
    : await sb.from("thread_pins").delete().eq("user_id", user.id).eq("thread_id", id).eq("workspace_id", ws);
  if (r.error && r.error.code !== "23505") throw new Error(r.error.message);
}

/** Renames a chat. The database marks the name as the person's, so a smart name never replaces it. */
export async function renameThread(sb: SupabaseClient, ws: string, id: string, title: string) {
  const r = await sb.from("threads").update({ title }).eq("id", id).eq("workspace_id", ws).select("id");
  if (r.error) throw new Error(r.error.message);
  if (!(r.data ?? []).length) throw new Error("You can't rename this chat.");
  announceThreads({ id, title });
}

/** The "..." menu for one chat. */
export function ThreadMenu({
  sb,
  ws,
  thread,
  pinned,
  editor,
  onRename,
  label = "Chat options",
}: {
  sb: SupabaseClient;
  ws: string;
  thread: { id: string; title: string };
  pinned: boolean;
  /** Editors and up rename and delete chats. Everyone can pin and copy links. */
  editor: boolean;
  onRename: () => void;
  label?: string;
}) {
  const { place, open, box, toggle, close } = useMenu();
  const [usage, setUsage] = useState<ThreadUsage | null>(null);
  const [why, setWhy] = useState(false);
  const [sure, setSure] = useState(false);
  const [note, setNote] = useState("");
  const id = thread.id;
  const reset = () => {
    setWhy(false);
    setSure(false);
    setNote("");
  };

  // The chat's credits load each time the menu opens.
  useEffect(() => {
    if (!open) return;
    let live = true;
    const load = async () => {
      try {
        const u = await callApi<ThreadUsage>(sb, "/api/chat/usage", { workspaceId: ws, threadId: id });
        if (live) setUsage(u);
      } catch {
        if (live) setUsage(null);
      }
    };
    void load();
    return () => {
      live = false;
    };
  }, [open, sb, ws, id]);

  const act = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      setNote(message(e));
    }
  };
  const pin = () =>
    act(async () => {
      await setPin(sb, ws, id, !pinned);
      close();
      announceThreads({ id });
    });
  const copy = () =>
    act(async () => {
      await navigator.clipboard.writeText(threadLink(window.location.origin, id));
      setNote("Link copied.");
    });
  const remove = () =>
    act(async () => {
      const r = await sb.from("threads").delete().eq("id", id).eq("workspace_id", ws).select("id");
      if (r.error) throw new Error(r.error.message);
      if (!(r.data ?? []).length) throw new Error("You can't delete this chat.");
      close();
      announceThreads({ id, deleted: true });
      if (window.location.pathname === `/chat/${id}`) navigate("/");
    });

  return (
    <div className="th-more" ref={box}>
      <button type="button" className="icon-btn th-more-b" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={(e) => toggle(e, reset)}>
        <Icon name="more" small />
      </button>
      {place ? (
        <div className="ask-menu th-menu" role="menu" aria-label={label} style={place}>
          {editor ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                onRename();
              }}
            >
              <Icon name="edit" small />
              Rename
            </button>
          ) : null}
          <button type="button" role="menuitem" onClick={pin}>
            <PinIcon />
            {pinned ? "Unpin" : "Pin"}
          </button>
          <button type="button" role="menuitem" onClick={copy}>
            <Icon name="copy" small />
            Copy link
          </button>
          {editor ? <DeleteItem sure={sure} onAsk={() => setSure(true)} onCancel={() => setSure(false)} onDelete={remove} /> : null}
          <div className="th-credits">
            <span>
              Credits used: <b>{usage ? creditsText(usage.credits, usage.usd) : "..."}</b>
            </span>
            {usage && usage.parts.length ? (
              <button type="button" className="link" aria-expanded={why} onClick={() => setWhy(!why)}>
                {why ? "Hide" : "Ask why"}
              </button>
            ) : null}
          </div>
          {why && usage ? (
            <ul className="th-why" aria-label="What used credits in this chat">
              {usage.parts.map((p) => (
                <li key={p.key}>
                  <span>{p.label}</span>
                  <b>{creditsText(p.credits, p.usd)}</b>
                </li>
              ))}
              <li className="th-why-note">Each answer, tool and search uses credits. Longer chats use more.</li>
            </ul>
          ) : null}
          {note ? (
            <p className="th-note" role="status">
              {note}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Delete, then a second step that asks first. */
function DeleteItem({ sure, onAsk, onCancel, onDelete }: { sure: boolean; onAsk: () => void; onCancel: () => void; onDelete: () => void }) {
  if (!sure)
    return (
      <button type="button" role="menuitem" className="danger" onClick={onAsk}>
        <Icon name="trash" small />
        Delete
      </button>
    );
  return (
    <div className="th-sure" role="group" aria-label="Delete this chat?">
      <span>Delete this chat for everyone?</span>
      <button type="button" className="danger" onClick={onDelete}>
        Delete
      </button>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

/** Renaming in place. Enter or leaving the box saves, Escape cancels. */
export function RenameField({ value, onDone, className = "" }: { value: string; onDone: (title: string | null) => void; className?: string }) {
  const [text, setText] = useState(value);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(save ? renamed(text, value) : null);
  };
  return (
    <input
      className={`th-rename ${className}`}
      aria-label="Chat name"
      autoFocus
      maxLength={RENAME_MAX}
      value={text}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          finish(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          finish(false);
        }
      }}
    />
  );
}

function go(e: React.MouseEvent, path: string) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  navigate(path);
}

/** One chat in the sidebar: its link, and its menu on hover. */
function ChatRow({ sb, ws, t, on, pinned, editor }: { sb: SupabaseClient; ws: string; t: ThreadRow; on: boolean; pinned: boolean; editor: boolean }) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  if (editing)
    return (
      <div className="rc rc-edit">
        <RenameField
          value={t.title}
          onDone={async (title) => {
            setEditing(false);
            if (!title) return;
            try {
              await renameThread(sb, ws, t.id, title);
            } catch (e) {
              setError(message(e));
            }
          }}
        />
      </div>
    );
  return (
    <div className={`rc-row${on ? " on" : ""}`}>
      <a className={`rc${on ? " on" : ""}`} href={`/chat/${t.id}`} title={error || t.title || "Chat"} aria-current={on ? "page" : undefined} onClick={(e) => go(e, `/chat/${t.id}`)}>
        <span>{t.title || "Chat"}</span>
      </a>
      <ThreadMenu sb={sb} ws={ws} thread={t} pinned={pinned} editor={editor} onRename={() => setEditing(true)} label={`Options for ${t.title || "this chat"}`} />
    </div>
  );
}

/** The filter menu on the Recent heading: whose chats show, and in what order. */
export function ViewMenu({ view, onView }: { view: ThreadView; onView: (v: ThreadView) => void }) {
  const { place, open, box, toggle, close } = useMenu();
  const option = (checked: boolean, text: string, pick: () => void) => (
    <button
      key={text}
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      onClick={() => {
        pick();
        close();
      }}
    >
      <span className="th-check">{checked ? <Icon name="tick" small /> : null}</span>
      {text}
    </button>
  );
  return (
    <div className="th-more" ref={box}>
      <button type="button" className="icon-btn th-head-b" aria-label="Filter and sort chats" title="Filter and sort chats" aria-haspopup="menu" aria-expanded={open} onClick={(e) => toggle(e)}>
        <Icon name="down" small />
      </button>
      {place ? (
        <div className="ask-menu th-menu" role="menu" aria-label="Filter and sort chats" style={place}>
          <h6>Show</h6>
          {(Object.keys(WHO_LABELS) as ThreadWho[]).map((w) => option(view.who === w, w === "mine" ? "My chats" : "Everyone in the workspace", () => onView({ ...view, who: w })))}
          <h6>Sort by</h6>
          {(Object.keys(SORT_LABELS) as ThreadSort[]).map((s) => option(view.sort === s, SORT_LABELS[s], () => onView({ ...view, sort: s })))}
        </div>
      ) : null}
    </div>
  );
}

/** The sidebar's Pinned and Recent lists. */
export function ChatLists({
  sb,
  ws,
  pinned,
  recent,
  current,
  editor,
  view,
  onView,
  onNew,
  shown,
}: {
  sb: SupabaseClient;
  ws: string;
  pinned: ThreadRow[];
  recent: ThreadRow[];
  current: string | null;
  editor: boolean;
  view: ThreadView;
  onView: (v: ThreadView) => void;
  onNew: () => void;
  shown: number;
}) {
  const row = (t: ThreadRow, isPinned: boolean) => <ChatRow key={t.id} sb={sb} ws={ws} t={t} on={current === t.id} pinned={isPinned} editor={editor} />;
  return (
    <>
      {pinned.length ? (
        <div className="grp">
          <h6>Pinned</h6>
          {pinned.map((t) => row(t, true))}
        </div>
      ) : null}
      <div className="grp">
        <div className="th-head">
          <h6>
            Recent
            {view.who === "mine" ? <span className="th-tag"> · {WHO_LABELS.mine}</span> : null}
          </h6>
          <ViewMenu view={view} onView={onView} />
          {editor ? (
            <button type="button" className="icon-btn th-head-b" aria-label="New chat" title="New chat" onClick={onNew}>
              <Icon name="plus" small />
            </button>
          ) : null}
        </div>
        {recent.length ? recent.slice(0, shown).map((t) => row(t, false)) : <span className="rc none">{view.who === "mine" ? "None of your chats yet" : "No chats yet"}</span>}
        {recent.length ? (
          <a
            className="rc all"
            href={to("/chats")}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
              e.preventDefault();
              navigate("/chats");
            }}
          >
            See all chats
          </a>
        ) : null}
      </div>
    </>
  );
}

/** Reads the list again whenever a chat is renamed, pinned or deleted anywhere on the page. */
export function useThreadsChanged(onChange: (c: ThreadsChange) => void) {
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  }, [onChange]);
  const handler = useCallback((e: Event) => latest.current((e as CustomEvent<ThreadsChange>).detail ?? { id: "" }), []);
  useEffect(() => {
    window.addEventListener(THREADS_CHANGED, handler);
    return () => window.removeEventListener(THREADS_CHANGED, handler);
  }, [handler]);
}
