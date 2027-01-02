"use client";

// The whole client app: the sign-in screens, then the app shell with its pages. The shell is the current app's
// (app/public/index.html): a 252px sidebar with search, new chat, the pages with icons, recent chats and who is
// signed in; on a phone a top bar and a bottom tab bar with More.

import { keepFor } from "@/lib/kept";
import { askFromLink, askToKeep, keptAsk, withoutAsk } from "@/lib/emailLinks";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { StoredFile } from "@/lib/attachments";
import { identify, inWorkspace, isRecent, pageView, resetAnalytics, track, trackOnce } from "@/lib/analytics";
import { initial, paletteMatch, type PaletteItem } from "@/lib/home";
import type { ModelChoice } from "@/lib/models";
import { menuAt, menuFor, phoneMenu, type MenuItem } from "@/lib/menu";
import { routePath, wantsSignup, withoutSignup, WORK, type Route } from "@/lib/routes";
import { getSupabase, signOutNow, type SupaConfig } from "@/lib/supa";
import { cleanLink, LINK_NOTICES, readLink } from "@/lib/authLinks";
import { cleanWebsite } from "@/lib/signup";
import { can, inviteTokenFromPath, roleLabel } from "@/lib/workspace";
import { effectivePlan, PLANS } from "@/lib/plans";
import { CONNECT_KEY, connectQuery } from "@/lib/mcpConnect";
import { arrangeThreads, parseView, PINS_SHOWN, RECENT_SHOWN, SORT_COLUMN, THREADS_LOADED, VIEW_KEY, type ThreadRow, type ThreadView } from "@/lib/threadList";
import { ApprovalsPage } from "./Approvals";
import { ChatsPage } from "./Chats";
import { ConnectApp } from "./ConnectApp";
import { AuthScreen, NewPassword } from "./AuthScreen";
import { ThreadPage, type StartChat } from "./Chat";
import { Home } from "./Home";
import { Icon, Mark, type IconName } from "./icons";
import { KnowledgeDoor } from "./KnowledgeStart";
import { EmailWriterPage } from "./EmailWriter";
import { MailInboxPage } from "./MailInbox";
import { SchedulingPage } from "./Meetings";
import { MeetingNotesPage } from "./MeetingNotes";
import { message, navigate, readLocal, useRoute, writeLocal } from "./nav";
import { AutomationsPage } from "./Automations";
import { SettingsPage, type Workspace } from "./Settings";
import { SpacesPage } from "./Spaces";
import { SunriseLayout } from "./Sunrise";
import { ChatLists, useThreadsChanged } from "./ThreadMenu";
import { StaffPage, useIsStaff } from "./Staff";
import { ConnectSocialCard, SocialReturn } from "./Social";
import { WorkPage } from "./Work";
import { UseCasesPage } from "./UseCases";
import { btnPrimary, btnSecondary, Drawer, ErrorText, Frame, input, label, Notice, to } from "./ui";

// An invite token waits here from the moment the link is opened until the person is signed in.
const INVITE_KEY = "mt.invite";
const ASK_KEY = "mt.ask";
// The workspace on screen, for people in more than one.
const WS_KEY = "mt.workspace";
const NOTICE_KEY = "mt.notice";

export function App({ supabase, turnstileSiteKey, google = false }: { supabase: SupaConfig; turnstileSiteKey: string | null; google?: boolean }) {
  const sb = getSupabase(supabase);
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  // One page view per page, signed in or not (src/lib/analytics.ts; does nothing while PostHog is off).
  const viewed = routePath(useRoute());
  useEffect(() => pageView(), [viewed]);
  const [recovering, setRecovering] = useState(false);
  // Read once on load: an /invite/<token> link, or one saved before a sign-in redirect.
  const [invite, setInvite] = useState<string | null>(() => {
    const fromPath = inviteTokenFromPath(window.location.pathname);
    if (fromPath) writeLocal(INVITE_KEY, fromPath);
    return fromPath ?? readLocal(INVITE_KEY);
  });
  // Read once on load: an AI app's sign-in link (/connect?client_id=...), or one saved before a sign-in redirect.
  const [connect, setConnect] = useState<string | null>(() => {
    const fromPath = connectQuery(window.location.pathname, window.location.search);
    if (fromPath) writeLocal(CONNECT_KEY, fromPath);
    return fromPath ?? readLocal(CONNECT_KEY);
  });
  const clearConnect = useCallback(() => {
    writeLocal(CONNECT_KEY, null);
    setConnect(null);
    if (connectQuery(window.location.pathname, window.location.search)) navigate("/", true);
  }, []);
  // A link with a message typed in keeps it in the browser, so it's still there after someone new signs up.
  useState(() => {
    const ask = askToKeep(window.location.search, Date.now());
    if (ask) writeLocal(ASK_KEY, ask);
  });
  // Read once on load: the site's "Start free trial" link (#signup or /signup) opens the sign-up form.
  const [signup] = useState(() => wantsSignup(window.location.pathname, window.location.hash));

  // A word for the log in screen after an email link that couldn't sign the person in here (src/lib/authLinks.ts).
  const [linkNotice, setLinkNotice] = useState("");

  useEffect(() => {
    let live = true;
    const link = readLink(window.location.hash, window.location.search);
    const clean = () => window.history.replaceState(null, "", cleanLink(window.location.pathname, window.location.search));
    (async () => {
      if (link?.kind === "tokens") {
        const { error } = await sb.auth.setSession({ access_token: link.access_token, refresh_token: link.refresh_token });
        clean();
        if (error && live) setLinkNotice(LINK_NOTICES.failed);
      } else if (link?.kind === "error") {
        clean();
        if (live) setLinkNotice(link.notice);
      }
      const { data } = await sb.auth.getSession();
      if (link?.kind === "code") {
        clean();
        if (!data.session && live) setLinkNotice(LINK_NOTICES.confirmed);
      }
      if (!live) return;
      keepFor(data.session?.user.id ?? null);
      setSession(data.session);
    })();
    const { data } = sb.auth.onAuthStateChange((event, s) => {
      keepFor(s?.user.id ?? null);
      setSession(s);
      if (event === "PASSWORD_RECOVERY") setRecovering(true);
      if (event === "SIGNED_OUT") resetAnalytics();
    });
    return () => {
      live = false;
      data.subscription.unsubscribe();
    };
  }, [sb]);

  // Signed in, the sign-up link just opens home, so take it out of the address.
  useEffect(() => {
    if (!session) return;
    const clean = withoutSignup(window.location.pathname, window.location.search, window.location.hash);
    if (clean !== null) {
      window.history.replaceState(null, "", clean);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }
  }, [session]);

  const clearInvite = useCallback(() => {
    writeLocal(INVITE_KEY, null);
    setInvite(null);
  }, []);

  if (session === undefined) return <Loading />;
  if (recovering && session) return <NewPassword sb={sb} onDone={() => setRecovering(false)} />;
  if (!session) return <AuthScreen sb={sb} invited={Boolean(invite)} signup={signup} turnstileSiteKey={turnstileSiteKey} google={google} notice={linkNotice} />;
  if (invite) return <JoinInvite sb={sb} session={session} token={invite} onDone={clearInvite} />;
  if (connect) return <ConnectApp sb={sb} session={session} search={connect} onDone={clearConnect} />;
  return <Shell key={session.user.id} sb={sb} session={session} />;
}

function Loading() {
  return (
    <div className="boot" aria-busy="true">
      Loading...
    </div>
  );
}

/** Signed in with an invite link: join that workspace, then open it. */
function JoinInvite({ sb, session, token, onDone }: { sb: SupabaseClient; session: Session; token: string; onDone: () => void }) {
  const [error, setError] = useState("");
  const started = useRef(false);
  useEffect(() => {
    // Accept once, even when React runs effects twice in development.
    if (started.current) return;
    started.current = true;
    sb.rpc("accept_invite", { p_token: token }).then(({ data, error }) => {
      if (error) return setError(message(error));
      writeLocal(WS_KEY, String(data));
      writeLocal(NOTICE_KEY, "You joined the team. Welcome!");
      navigate("/", true);
      onDone();
    });
  }, [sb, token, onDone]);

  if (!error) return <Loading />;
  const wrongEmail = /Sign in with that email/.test(error);
  return (
    <Frame>
      <div>
        <h1 className="font-serif text-[26px] leading-tight">This invite didn&apos;t work</h1>
        <p className="mt-1 text-[15px] text-ink-3">You are logged in as {session.user.email}.</p>
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="flex flex-col gap-3">
        {wrongEmail ? (
          <button type="button" className={btnPrimary} onClick={() => void signOutNow(sb)}>
            Log out and use the invited email
          </button>
        ) : null}
        <button
          type="button"
          className={wrongEmail ? btnSecondary : btnPrimary}
          onClick={() => {
            navigate("/", true);
            onDone();
          }}
        >
          Go to my workspace
        </button>
      </div>
    </Frame>
  );
}

/** Signed in: load the person's workspaces. No workspace yet (Google sign-up) means set one up first. */
function Shell({ sb, session }: { sb: SupabaseClient; session: Session }) {
  const [list, setList] = useState<Workspace[] | null>(null);
  const [error, setError] = useState("");
  const [current, setCurrent] = useState<string | null>(() => readLocal(WS_KEY));
  // A message left by the screen before (like "You joined the team"). Shown once.
  const [notice, setNotice] = useState(() => readLocal(NOTICE_KEY) ?? "");
  useEffect(() => writeLocal(NOTICE_KEY, null), []);
  // The person, by user id only. A new account counts as signed_up once (any sign-up way: password, code, Google).
  useEffect(() => {
    identify(session.user.id);
    if (isRecent(session.user.created_at, Date.now())) trackOnce(`signup.${session.user.id}`, "signed_up");
  }, [session.user.id, session.user.created_at]);
  // Bump to load the list again (after a change).
  const [version, setVersion] = useState(0);
  const load = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    let live = true;
    sb.from("workspace_members")
      .select("role, created_at, workspace:workspaces(id, name, website, timezone, plan, status, trial_ends_at, created_at)")
      .eq("user_id", session.user.id)
      .order("created_at")
      .then(({ data, error }) => {
        if (!live) return;
        if (error) return setError(error.message);
        setError("");
        const rows = (data ?? []) as unknown as { role: Workspace["role"]; workspace: Omit<Workspace, "role"> | null }[];
        setList(rows.filter((r) => r.workspace).map((r) => ({ ...r.workspace!, role: r.role })));
      });
    return () => {
      live = false;
    };
  }, [sb, session.user.id, version]);

  const pick = useCallback((id: string) => {
    writeLocal(WS_KEY, id);
    setCurrent(id);
    navigate("/");
  }, []);

  // A list read before stays on screen when reading it again fails.
  if (error && !list?.length)
    return (
      <Frame>
        <ErrorText>{error}</ErrorText>
        <button
          type="button"
          className={btnPrimary}
          onClick={() => {
            setError("");
            setList(null);
            load();
          }}
        >
          Try again
        </button>
      </Frame>
    );
  if (!list) return <Loading />;
  if (!list.length) return <SetUpBusiness sb={sb} name={String(session.user.user_metadata?.name ?? "")} notice={notice} onDone={load} />;
  const ws = list.find((w) => w.id === current) ?? list[0];

  const gone = (text: string) => {
    writeLocal(WS_KEY, null);
    setCurrent(null);
    setList((l) => l && l.filter((w) => w.id !== ws.id));
    setNotice(text);
    navigate("/");
    load();
  };

  return (
    <KnowledgeDoor key={ws.id} sb={sb} ws={ws} onChanged={load}>
      <Frame2 sb={sb} session={session} list={list} ws={ws} notice={notice} onNotice={setNotice} onPick={pick} onChanged={load} onGone={gone} />
    </KnowledgeDoor>
  );
}

type Chrome = { pending: number; threads: ThreadRow[]; pinned: ThreadRow[] };

/**
 * The approvals count and the chats for the sidebar: the person's pinned chats and the latest ones, filtered and sorted
 * the way they chose (src/lib/threadList.ts). Looked up again on every page change and when a chat changes.
 */
function useChrome(sb: SupabaseClient, workspaceId: string, key: string, userId: string, view: ThreadView): Chrome & { reload: () => void } {
  const [c, setC] = useState<Chrome>({ pending: 0, threads: [], pinned: [] });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    const cols = "id, title, updated_at, created_at, created_by";
    let threads = sb.from("threads").select(cols).eq("workspace_id", workspaceId);
    if (view.who === "mine") threads = threads.eq("created_by", userId);
    const load = async () => {
      const [a, t, p] = await Promise.all([
        sb.from("approvals").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).eq("status", "pending"),
        threads.order(SORT_COLUMN[view.sort], { ascending: false }).limit(THREADS_LOADED),
        sb.from("thread_pins").select("thread_id").eq("workspace_id", workspaceId).eq("user_id", userId).order("created_at", { ascending: false }).limit(PINS_SHOWN),
      ]);
      const pinIds = p.error ? [] : ((p.data ?? []) as { thread_id: string }[]).map((r) => r.thread_id);
      const pinRows = pinIds.length ? await sb.from("threads").select(cols).eq("workspace_id", workspaceId).in("id", pinIds) : null;
      if (!live) return;
      const all = t.error ? [] : ((t.data ?? []) as ThreadRow[]);
      const split = arrangeThreads(all, pinRows && !pinRows.error ? ((pinRows.data ?? []) as ThreadRow[]) : [], pinIds);
      setC({ pending: a.error ? 0 : (a.count ?? 0), threads: split.recent, pinned: split.pinned });
    };
    void load();
    return () => {
      live = false;
    };
  }, [sb, workspaceId, key, n, userId, view.who, view.sort]);
  const reload = useCallback(() => setN((x) => x + 1), []);
  useThreadsChanged(reload);
  return { ...c, reload };
}

function go(e: React.MouseEvent, path: string) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  navigate(path);
}

/** The app around a workspace: the sidebar (or the phone's top and bottom bars), the page, and the search palette. */
function Frame2({
  sb,
  session,
  list,
  ws,
  notice,
  onNotice,
  onPick,
  onChanged,
  onGone,
}: {
  sb: SupabaseClient;
  session: Session;
  list: Workspace[];
  ws: Workspace;
  notice: string;
  onNotice: (t: string) => void;
  onPick: (id: string) => void;
  onChanged: () => void;
  onGone: (text: string) => void;
}) {
  const route = useRoute();
  const path = routePath(route);
  const [view, setView] = useState<ThreadView>(() => parseView(readLocal(VIEW_KEY)));
  const pickView = useCallback((v: ThreadView) => {
    setView(v);
    writeLocal(VIEW_KEY, JSON.stringify(v));
  }, []);
  const chrome = useChrome(sb, ws.id, path, session.user.id, view);
  const staff = useIsStaff(sb);
  const menu = menuFor(staff);
  const phone = phoneMenu(menu);
  const name = String(session.user.user_metadata?.name ?? "").trim();
  const email = session.user.email ?? "";
  const [palette, setPalette] = useState(false);
  const [more, setMore] = useState(false);
  // What's typed on Home, the model picked there, the first message of a chat being started, and the chat this tab
  // started (its page keeps streaming while the address changes from /chat to /chat/<id>).
  // A link from the website or one of our emails with ask=<message> starts with that message typed in (src/lib/emailLinks.ts).
  const [linkAsk] = useState(() => keptAsk(readLocal(ASK_KEY) ?? askToKeep(window.location.search, Date.now()), Date.now()));
  const [draft, setDraft] = useState(() => linkAsk?.text ?? "");
  const [model, setModel] = useState<ModelChoice>("auto");
  const [start, setStart] = useState<StartChat | null>(null);
  const [ownThread, setOwnThread] = useState<string | null>(null);
  // Goes up with every chat started, so each one gets a page of its own.
  const [chatNo, setChatNo] = useState(0);
  const reload = chrome.reload;
  // Every event from here on belongs to this workspace. A trial workspace its owner just made counts as trial_started.
  useEffect(() => {
    inWorkspace(ws.id, { plan: ws.plan });
    if (ws.role === "owner" && ws.plan === "trial" && isRecent(ws.created_at, Date.now())) trackOnce(`trial.${ws.id}`, "trial_started");
  }, [ws.id, ws.plan, ws.role, ws.created_at]);
  // The workspace's first chat, once (the chat list may still be loading, so the mark keeps it from counting twice).
  const firstChat = chrome.threads.length + chrome.pinned.length === 0;
  const wsId = ws.id;
  const startChat = useCallback((text: string, files: StoredFile[] = []) => {
    if (firstChat) trackOnce(`firstchat.${wsId}`, "first_chat_sent");
    setDraft("");
    setOwnThread(null);
    setChatNo((n) => n + 1);
    setStart({ text, files });
    navigate("/chat");
  }, [firstChat, wsId]);
  // Run it now on a schedule: a new chat that streams the routine.
  const runRoutine = useCallback((r: { id: string; title: string; instruction: string }) => {
    setOwnThread(null);
    setChatNo((n) => n + 1);
    setStart({ text: r.instruction, routineId: r.id, title: r.title });
    navigate("/chat");
  }, []);
  const started = useCallback(() => setStart(null), []);
  const threadMade = useCallback(
    (id: string) => {
      setOwnThread(id);
      reload();
    },
    [reload],
  );
  const ask = useCallback((text = "") => {
    setDraft(text);
    navigate("/");
    focusComposer();
  }, []);
  // Then the message is taken out of the address, so a reload doesn't type it in again, and Home opens with it.
  useEffect(() => {
    if (!linkAsk) return;
    if (readLocal(ASK_KEY) !== null) track("ask_opened", { page: linkAsk.from });
    writeLocal(ASK_KEY, null);
    if (askFromLink(window.location.search) !== null) window.history.replaceState(null, "", withoutAsk(window.location.pathname, window.location.search));
    navigate("/");
    focusComposer();
  }, [linkAsk]);
  const newChat = useCallback(() => {
    navigate("/");
    focusComposer();
  }, []);
  const logout = useCallback(() => {
    void signOutNow(sb);
  }, [sb]);

  // ⌘K or Ctrl+K opens and closes the search palette.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  // A new page starts at the top, like the current app. A chat keeps its own scroll.
  useEffect(() => {
    if (route.page !== "thread") window.scrollTo({ top: 0 });
    // A chat names the tab after itself (ThreadPage).
    if (route.page !== "thread") document.title = `${pageTitle(route)} · Morning Telos`;
  }, [path, route]);

  const at = menuAt(menu, route.page);
  const narrow = route.page === "home" || route.page === "thread";
  const waiting = (n: MenuItem) => (chrome.pending && n.tabs.some((t) => t.count) ? <span className="count" aria-label={`${chrome.pending} waiting for your approval`}>{chrome.pending}</span> : null);
  const current = (n: MenuItem) => (at.place === n.id ? "page" : undefined);

  return (
    <div className="shell">
      <aside className="sb" aria-label="Main navigation">
        <WorkspaceButton list={list} ws={ws} onPick={onPick} email={email} onLogout={logout} />
        <div className="sb-actions">
          <button type="button" className="search-btn" onClick={() => setPalette(true)}>
            <Icon name="search" small />
            <span className="sb-q">Search</span>
            <kbd>⌘K</kbd>
          </button>
        </div>
        <nav className="grp" aria-label="Main">
          {menu.map((n) => (
            <a key={n.id} className={`nl${at.place === n.id ? " on" : ""}`} href={n.path} aria-current={current(n)} onClick={(e) => go(e, n.path)}>
              <Icon name={n.icon as IconName} />
              {n.label}
              {waiting(n)}
            </a>
          ))}
        </nav>
        <ChatLists
          sb={sb}
          ws={ws.id}
          pinned={chrome.pinned}
          recent={chrome.threads}
          current={route.page === "thread" ? (route.id ?? null) : null}
          editor={can(ws.role, "chat")}
          view={view}
          onView={pickView}
          onNew={newChat}
          shown={RECENT_SHOWN}
        />
        <div className="sb-foot">
          <a className="me-btn" href={to("/settings/account")} onClick={(e) => go(e, "/settings/account")}>
            <span className="avatar-me">{initial(name || email)}</span>
            <span className="min-w-0">
              <b>{name || email}</b>
              <small>{roleLabel(ws.role)}</small>
            </span>
          </a>
          <button type="button" className="icon-btn" aria-label="Log out" title="Log out" onClick={logout}>
            <Icon name="logout" />
          </button>
        </div>
      </aside>

      <div className="mainw">
        <header className="mtop">
          <Mark />
          <b>{ws.name}</b>
          <button type="button" className="icon-btn" aria-label="Search" onClick={() => setPalette(true)}>
            <Icon name="search" />
          </button>
          <a className="avatar-me" href={to("/settings")} aria-label="Settings" onClick={(e) => go(e, "/settings")}>
            {initial(name || email)}
          </a>
        </header>
        <main className="mainp">
          {at.tabs.length ? (
            <nav className="tabs subnav" aria-label="Pages here">
              {at.tabs.map((t) => (
                <a key={t.page} href={t.path} aria-current={at.tab === t.page ? "page" : undefined} onClick={(e) => go(e, t.path)}>
                  <Icon name={TAB_ICONS[t.page] ?? "message"} small />
                  {t.label}
                  {t.count && chrome.pending ? <span className="count">{chrome.pending}</span> : null}
                </a>
              ))}
            </nav>
          ) : null}
          <div className={`view on${narrow ? " narrow" : ""}`} key={STAY.has(route.page) ? route.page : path}>
            {notice ? (
              <div className="note-box mb-4 flex items-start justify-between gap-3" role="status">
                <span>{notice}</span>
                <button type="button" className="text-ink-4 hover:text-ink" aria-label="Close" onClick={() => onNotice("")}>
                  <Icon name="close" small />
                </button>
              </div>
            ) : null}
            {route.page === "socialReturn" ? (
              <SocialReturn sb={sb} ws={ws} onPick={onPick} onNotice={onNotice} />
            ) : route.page === "settings" ? (
              <SettingsPage sb={sb} ws={ws} userId={session.user.id} tab={route.tab} onChanged={onChanged} onGone={onGone} email={email} name={name} onLogout={logout} />
            ) : route.page === "chats" ? (
              <ChatsPage key={ws.id} sb={sb} ws={ws} userId={session.user.id} pinned={chrome.pinned} view={view} onView={pickView} onNew={newChat} />
            ) : route.page === "thread" ? (
              <ThreadPage
                key={`${ws.id}:${route.id && route.id !== ownThread ? route.id : `new${chatNo}`}`}
                sb={sb}
                ws={ws}
                id={route.id}
                start={route.id ? null : start}
                model={model}
                onStarted={started}
                onThread={threadMade}
                onRun={runRoutine}
              />
            ) : route.page === "useCases" ? (
              <UseCasesPage ws={ws} onTry={startChat} />
            ) : route.page === "work" ? (
              <WorkPage key={`${ws.id}:${route.work}`} sb={sb} ws={ws} work={route.work} onAsk={ask} />
            ) : route.page === "knowledge" || route.page === "knowledgeStart" || route.page === "memory" ? (
              <SettingsPage sb={sb} ws={ws} userId={session.user.id} tab={route.page === "memory" ? "memory" : "knowledge"} onChanged={onChanged} onGone={onGone} email={email} name={name} onLogout={logout} />
            ) : route.page === "automations" ? (
              <AutomationsPage key={ws.id} sb={sb} ws={ws} onStart={startChat} onRun={runRoutine} />
            ) : route.page === "integrations" ? (
              <SettingsPage sb={sb} ws={ws} userId={session.user.id} tab="apps" onChanged={onChanged} onGone={onGone} email={email} name={name} onLogout={logout} onAsk={ask} />
            ) : route.page === "meetings" ? (
              <MeetingNotesPage sb={sb} ws={ws} />
            ) : route.page === "inbox" ? (
              <MailInboxPage sb={sb} ws={ws} userId={session.user.id} />
            ) : route.page === "writer" ? (
              <EmailWriterPage sb={sb} ws={ws} userId={session.user.id} onStart={startChat} onAsk={ask} />
            ) : route.page === "scheduling" ? (
              <SchedulingPage sb={sb} ws={ws} onAsk={ask} />
            ) : route.page === "spaces" ? (
              <SpacesPage sb={sb} ws={ws} id={route.id} onAsk={ask} />
            ) : route.page === "billing" ? (
              <SettingsPage sb={sb} ws={ws} userId={session.user.id} tab="billing" onChanged={onChanged} onGone={onGone} email={email} name={name} onLogout={logout} />
            ) : route.page === "staff" ? (
              <StaffPage sb={sb} id={route.id} />
            ) : route.page === "approvals" ? (
              <ApprovalsPage sb={sb} ws={ws} id={route.id} onDecided={reload} />
            ) : (
              <>
                <Home sb={sb} ws={ws} name={name} userId={session.user.id} draft={draft} onDraft={setDraft} onStart={startChat} model={model} onModel={setModel} />
                <ConnectSocialCard sb={sb} ws={ws} />
              </>
            )}
          </div>
        </main>
      </div>

      <nav className="tabbar" aria-label="Main">
        {phone.bar.map((n) => (
          <a key={n.id} className={at.place === n.id ? "on" : ""} href={n.path} aria-current={current(n)} onClick={(e) => go(e, n.path)}>
            <Icon name={n.icon as IconName} />
            {n.label}
            {waiting(n)}
          </a>
        ))}
        <button type="button" className={phone.more.some((n) => n.id === at.place) ? "on" : ""} onClick={() => setMore(true)}>
          <Icon name="more" />
          More
        </button>
      </nav>

      <Drawer open={more} title="More" onClose={() => setMore(false)}>
        <div className="card list">
          {phone.more.map((n) => (
            <a
              key={n.id}
              className="row"
              href={n.path}
              onClick={(e) => {
                setMore(false);
                go(e, n.path);
              }}
            >
              <Icon name={n.icon as IconName} />
              <span className="main">
                <b>{n.label}</b>
              </span>
              <Icon name="next" small />
            </a>
          ))}
          {list.length > 1
            ? list
                .filter((w) => w.id !== ws.id)
                .map((w) => (
                  <button key={w.id} type="button" className="row" onClick={() => onPick(w.id)}>
                    <Mark />
                    <span className="main">
                      <b>Switch to {w.name}</b>
                    </span>
                  </button>
                ))
            : null}
          <button type="button" className="row" onClick={logout}>
            <Icon name="logout" />
            <span className="main">
              <b>Log out</b>
            </span>
          </button>
        </div>
      </Drawer>

      {palette ? <Palette ws={ws} staff={staff} threads={[...chrome.pinned, ...chrome.threads]} onClose={() => setPalette(false)} onNew={newChat} /> : null}
    </div>
  );
}

/** Pages that stay on screen when only the id in the address changes, so picking another item doesn't reload the page. */
const STAY = new Set(["thread", "staff", "approvals"]);

const TAB_ICONS: Record<string, IconName> = { home: "edit", chats: "message", approvals: "shield" };
const TITLES: Record<string, string> = { home: "New chat", useCases: "Ideas", chats: "Chats", thread: "Chat", inbox: "Inbox", spaces: "Spaces", knowledge: "Knowledge", automations: "Automations", integrations: "Integrations", writer: "Email Writer", scheduling: "Scheduling Assistant", meetings: "Note Taker", memory: "Memory", approvals: "Approvals", settings: "Settings", billing: "Billing", invite: "Invite", staff: "Staff" };
const pageTitle = (r: Route) => (r.page === "work" ? WORK[r.work].title : TITLES[r.page]);

/** Put the cursor in Home's message box once Home is on screen. */
function focusComposer() {
  setTimeout(() => {
    const ta = document.getElementById("composer") as HTMLTextAreaElement | null;
    ta?.focus();
    ta?.setSelectionRange(ta.value.length, ta.value.length);
  }, 80);
}

/**
 * The business at the top of the sidebar. It opens the workspace menu, like Omniscient's and Lindy's: the workspace and
 * your plan, the other workspaces to switch to, then Invite people, Settings, Plans & billing and Log out.
 */
function WorkspaceButton({ list, ws, onPick, email, onLogout }: { list: Workspace[]; ws: Workspace; onPick: (id: string) => void; email: string; onLogout: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const plan = planLabel(ws);
  const others = list.filter((w) => w.id !== ws.id);
  const goTo = (e: React.MouseEvent, path: string) => {
    setOpen(false);
    go(e, path);
  };
  return (
    <div className="dd ws-dd" ref={box}>
      <button type="button" className="ws" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Mark />
        <span className="min-w-0">
          <b>{ws.name}</b>
          <small>{plan}</small>
        </span>
        <Icon name="down" small />
      </button>
      <div className={`dd-menu ws-menu${open ? " on" : ""}`} role="menu" aria-label="Workspace">
        <div className="ws-head">
          <Mark />
          <span className="min-w-0">
            <b className="wrap">{ws.name}</b>
            <small className="wrap">
              {plan} · {email}
            </small>
          </span>
        </div>
        {others.length ? (
          <>
            <div className="dd-sep" />
            <p className="dd-h">Switch workspace</p>
            {others.map((w) => (
              <button
                key={w.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onPick(w.id);
                }}
              >
                <span className="dd-t wrap">{w.name}</span>
                <span className="n">{roleLabel(w.role)}</span>
              </button>
            ))}
          </>
        ) : null}
        <div className="dd-sep" />
        {can(ws.role, "invite") ? (
          <a role="menuitem" href={to("/settings/members")} onClick={(e) => goTo(e, "/settings/members")}>
            <Icon name="team" small />
            Invite people
          </a>
        ) : null}
        <a role="menuitem" href={to("/settings")} onClick={(e) => goTo(e, "/settings")}>
          <Icon name="gear" small />
          Settings
        </a>
        <a role="menuitem" href={to("/billing")} onClick={(e) => goTo(e, "/billing")}>
          <Icon name="card" small />
          Plans &amp; billing
        </a>
        <div className="dd-sep" />
        <button
          type="button"
          role="menuitem"
          className="danger"
          onClick={() => {
            setOpen(false);
            onLogout();
          }}
        >
          <Icon name="logout" small />
          Log out
        </button>
      </div>
    </div>
  );
}

/** The plan in a few words, under the workspace's name: "Free trial, 9 days left", "4,000 credits a month". */
function planLabel(ws: Workspace) {
  const p = effectivePlan(ws);
  if (p.plan === "trial") return `Free trial, ${p.daysLeft} day${p.daysLeft === 1 ? "" : "s"} left`;
  if (p.plan === "expired") return "No plan";
  if (p.plan === "internal") return "Morning Telos team";
  return PLANS[p.plan].name;
}

const PAGES: PaletteItem[] = [
  { label: "Ideas", group: "Pages", path: "/use-cases", keywords: "ideas results start" },
  { label: "Needs your approval", group: "Pages", path: "/approvals", keywords: "approvals waiting" },
  { label: "Chats", group: "Pages", path: "/chats", keywords: "chief of staff history conversations messages" },
  { label: "How Telos works", group: "Pages", path: "/settings/telos", keywords: "trust autopilot pause booking settings" },
  { label: "Automations", group: "Pages", path: "/automations", keywords: "jobs routines schedules connect apps zapier flows workflows" },
  { label: "Knowledge", group: "Pages", path: "/knowledge", keywords: "docs" },
  { label: "Memory", group: "Pages", path: "/memory", keywords: "facts" },
  { label: "Email Writer", group: "Pages", path: "/writer", keywords: "drafts replies customers voice style" },
  { label: "Scheduling Assistant", group: "Pages", path: "/scheduling", keywords: "calendar meetings booking invites" },
  { label: "Note Taker", group: "Pages", path: "/meetings", keywords: "meetings calls notes transcript recording zoom meet follow-up" },
  { label: "Inbox", group: "Pages", path: "/inbox", keywords: "email gmail outlook drafts replies labels" },
  { label: "Spaces", group: "Pages", path: "/spaces", keywords: "clients customers notes shared" },
  { label: "Plans & billing", group: "Pages", path: "/billing", keywords: "plan billing settings" },
  { label: "Account", group: "Pages", path: "/settings/account", keywords: "settings profile password log out" },
  { label: "Brand", group: "Pages", path: "/settings/brand", keywords: "settings colors fonts" },
  { label: "Settings", group: "Pages", path: "/settings", keywords: "business" },
  { label: "Members", group: "Pages", path: "/settings/members", keywords: "settings people invite" },
  { label: "Social accounts", group: "Pages", path: "/settings/social", keywords: "settings" },
  { label: "Integrations", group: "Pages", path: "/integrations", keywords: "apps settings connect gmail outlook hubspot slack" },
  { label: "Skills", group: "Pages", path: "/settings/skills", keywords: "settings" },
];

/** Search or jump to: pages and chats, like the current app's palette. Arrows move, Enter opens. */
function Palette({ ws, staff, threads, onClose, onNew }: { ws: Workspace; staff: boolean; threads: Chrome["threads"]; onClose: () => void; onNew: () => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const items: PaletteItem[] = [
    ...(can(ws.role, "chat") ? [{ label: "New chat", group: "Actions" as const, path: "/" }] : []),
    ...PAGES,
    ...(staff ? [{ label: "Staff", group: "Pages" as const, path: "/staff", keywords: "admin workspaces customers" }] : []),
    ...threads.map((t) => ({ label: t.title || "Chat", group: "Chats" as const, path: `/chat/${t.id}` })),
  ];
  const found = paletteMatch(items, q);
  const pick = Math.min(sel, Math.max(found.length - 1, 0));
  const run = (it: PaletteItem | undefined) => {
    if (!it) return;
    onClose();
    if (it.group === "Actions") onNew();
    else navigate(it.path);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);
  let last = "";
  return (
    <div className="pal-wrap on" role="dialog" aria-modal="true" aria-label="Search" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pal">
        <div className="field">
          <Icon name="search" />
          <input
            autoFocus
            placeholder="Search pages and chats"
            aria-label="Search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (found.length) setSel((pick + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length);
              } else if (e.key === "Enter") {
                e.preventDefault();
                run(found[pick]);
              }
            }}
          />
          <kbd>esc</kbd>
        </div>
        <div className="pal-l">
          {found.length ? (
            found.map((it, i) => {
              const head = it.group !== last ? <h5>{it.group}</h5> : null;
              last = it.group;
              return (
                <Fragment key={`${it.group}:${it.path}`}>
                  {head}
                  <button type="button" className={i === pick ? "on" : ""} onMouseEnter={() => setSel(i)} onClick={() => run(it)}>
                    <span className="pi">{it.group === "Actions" ? "+" : it.group === "Chats" ? "#" : "›"}</span>
                    <span className="min-w-0 wrap">{it.label}</span>
                  </button>
                </Fragment>
              );
            })
          ) : (
            <div className="empty">
              <b>No results</b>Try another word.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** For people who signed up with Google or an email code, or who left or deleted their only workspace: tell us about the business, then make the workspace. */
function SetUpBusiness({ sb, name, notice, onDone }: { sb: SupabaseClient; name: string; notice?: string; onDone: () => void }) {
  // An email sign-up doesn't ask for a name, so ask here. Telos greets people and signs emails with it.
  const [askName] = useState(!name.trim());
  const [person, setPerson] = useState("");
  const [business, setBusiness] = useState("");
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (askName && !person.trim()) return setError("Enter your name.");
    if (!business.trim()) return setError("Enter your business name.");
    setBusy(true);
    setError("");
    try {
      if (askName) {
        const { error } = await sb.auth.updateUser({ data: { name: person.trim().slice(0, 80) } });
        if (error) throw error;
      }
      const { error } = await sb.rpc("create_workspace", { p_name: business.trim(), p_website: cleanWebsite(website) || null, p_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      if (error) throw error;
      onDone();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }
  return (
    <SunriseLayout risen>
      <div className="flex w-full flex-col gap-5">
      {notice ? <Notice>{notice}</Notice> : null}
      <div>
        <h1 className="font-serif text-[26px] leading-tight">{askName ? "Welcome" : `Welcome, ${name.trim().split(" ")[0]}`}</h1>
        <p className="mt-1 text-[15px] text-ink-3">Tell us about your business so Telos can get to work.</p>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-4">
        {askName ? (
          <div>
            <label className={label} htmlFor="person">
              Your name
            </label>
            <input id="person" autoComplete="name" value={person} onChange={(e) => setPerson(e.target.value)} required autoFocus className={input} />
          </div>
        ) : null}
        <div>
          <label className={label} htmlFor="biz">
            Business name
          </label>
          <input id="biz" autoComplete="organization" value={business} onChange={(e) => setBusiness(e.target.value)} required autoFocus={!askName} className={input} />
        </div>
        <div>
          <label className={label} htmlFor="site">
            Website <span className="font-normal text-ink-4">(optional)</span>
          </label>
          <input id="site" inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="yourbusiness.com" value={website} onChange={(e) => setWebsite(e.target.value)} className={input} />
          <p className="hint-s mt-1">Telos reads it to learn your business.</p>
        </div>
        {error ? <ErrorText>{error}</ErrorText> : null}
        <button type="submit" className={btnPrimary} disabled={busy}>
          {busy ? "Setting up..." : "Start my free trial"}
        </button>
      </form>
      </div>
    </SunriseLayout>
  );
}
