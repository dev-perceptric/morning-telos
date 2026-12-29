"use client";

// Every chat in the workspace on one page: search by name, show mine or everyone's, and load more. The sidebar keeps
// the latest few (src/components/ThreadMenu.tsx). The list runs as the signed-in person, so row level security decides.

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";
import { ago } from "@/lib/home";
import { arrangeThreads, CHATS_PAGE, nameLike, SORT_COLUMN, type ThreadRow, type ThreadView } from "@/lib/threadList";
import { can } from "@/lib/workspace";
import { keep, recall } from "@/lib/kept";
import { Icon } from "./icons";
import { message, navigate } from "./nav";
import type { Workspace } from "./Settings";
import { renameThread, RenameField, ThreadMenu, useThreadsChanged, ViewMenu } from "./ThreadMenu";
import { Empty, ErrorText, input, PageHead, to } from "./ui";

const COLUMNS = "id, title, updated_at, created_at, created_by";
/** How long typing rests before the search runs. */
const SEARCH_WAIT_MS = 250;

/** Where the list is kept between visits, one for each way of sorting it. */
const chatsKey = (ws: string, view: ThreadView) => `chats:${ws}:${view.who}:${view.sort}`;

export function ChatsPage({
  sb,
  ws,
  userId,
  pinned,
  view,
  onView,
  onNew,
}: {
  sb: SupabaseClient;
  ws: Workspace;
  userId: string;
  pinned: ThreadRow[];
  view: ThreadView;
  onView: (v: ThreadView) => void;
  onNew: () => void;
}) {
  const editor = can(ws.role, "chat");
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  const [want, setWant] = useState(CHATS_PAGE);
  const [rows, setRows] = useState<ThreadRow[] | null>(() => recall<ThreadRow[]>(chatsKey(ws.id, view)));
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  useThreadsChanged(useCallback(() => setVersion((v) => v + 1), []));

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(typed.trim());
      setWant(CHATS_PAGE);
    }, SEARCH_WAIT_MS);
    return () => clearTimeout(t);
  }, [typed]);

  useEffect(() => {
    let live = true;
    let q = sb.from("threads").select(COLUMNS).eq("workspace_id", ws.id);
    if (view.who === "mine") q = q.eq("created_by", userId);
    if (query) q = q.ilike("title", nameLike(query));
    // One more than we show, to know whether there are more.
    q.order(SORT_COLUMN[view.sort], { ascending: false })
      .limit(want + 1)
      .then(({ data, error }) => {
        if (!live) return;
        if (error) return setError(message(error));
        const got = (data ?? []) as ThreadRow[];
        setError("");
        setRows(got.slice(0, want));
        if (!query) keep(chatsKey(ws.id, view), got.slice(0, CHATS_PAGE));
        setMore(got.length > want);
      });
    return () => {
      live = false;
    };
  }, [sb, ws.id, userId, view, query, want, version]);

  const pinIds = pinned.map((t) => t.id);
  // A search shows what it found, in order. Otherwise pinned chats come first.
  const lists = query ? { pinned: [], recent: rows ?? [] } : arrangeThreads(rows ?? [], pinned, pinIds);
  const row = (t: ThreadRow) => <ChatLine key={t.id} sb={sb} ws={ws.id} t={t} pinned={pinIds.includes(t.id)} editor={editor} sort={view.sort} />;

  return (
    <>
      <PageHead title="Chats" sub="Everything you and your team have talked about.">
        {editor ? (
          <button type="button" className="btn" onClick={onNew}>
            <Icon name="plus" small />
            New chat
          </button>
        ) : null}
      </PageHead>
      <div className="chats-bar">
        <input className={input} type="search" placeholder="Search chats by name" aria-label="Search chats by name" value={typed} maxLength={80} onChange={(e) => setTyped(e.target.value)} />
        <ViewMenu view={view} onView={onView} />
      </div>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {rows === null && !error ? <div className="card empty loading">Loading...</div> : null}
      {lists.pinned.length ? (
        <>
          <h2 className="grp-h">Pinned</h2>
          <div className="card list mb-6">{lists.pinned.map(row)}</div>
        </>
      ) : null}
      {lists.recent.length ? (
        <>
          {lists.pinned.length ? <h2 className="grp-h">Recent</h2> : null}
          <div className="card list">{lists.recent.map(row)}</div>
        </>
      ) : null}
      {rows && !lists.recent.length && !lists.pinned.length ? (
        <div className="card list">
          {query ? (
            <Empty art="lighthouse" title="No chats found">Try another word from the chat&apos;s name.</Empty>
          ) : (
            <Empty title={view.who === "mine" ? "None of your chats yet" : "No chats yet"} art="bubbles">
              Ask your team for something, and the chat shows up here.
            </Empty>
          )}
        </div>
      ) : null}
      {more ? (
        <button type="button" className="btn mt-4" onClick={() => setWant((n) => n + CHATS_PAGE)}>
          Show more
        </button>
      ) : null}
    </>
  );
}

/** One chat: its name, when it was last used, and its "..." menu. */
function ChatLine({ sb, ws, t, pinned, editor, sort }: { sb: SupabaseClient; ws: string; t: ThreadRow; pinned: boolean; editor: boolean; sort: ThreadView["sort"] }) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const path = `/chat/${t.id}`;
  if (editing)
    return (
      <div className="row">
        <RenameField
          value={t.title}
          onDone={async (title) => {
            setEditing(false);
            if (!title) return;
            try {
              setError("");
              await renameThread(sb, ws, t.id, title);
            } catch (e) {
              setError(message(e));
            }
          }}
        />
      </div>
    );
  return (
    <div className="row chat-row">
      <a
        className="main"
        href={to(path)}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          navigate(path);
        }}
      >
        <b>{t.title || "Chat"}</b>
        {error ? <small className="wrap">{error}</small> : null}
      </a>
      <span className="meta">{ago(sort === "created" ? (t.created_at ?? t.updated_at) : t.updated_at)}</span>
      <ThreadMenu sb={sb} ws={ws} thread={t} pinned={pinned} editor={editor} onRename={() => setEditing(true)} label={`Options for ${t.title || "this chat"}`} />
    </div>
  );
}
