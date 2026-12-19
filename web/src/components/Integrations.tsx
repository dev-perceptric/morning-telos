"use client";

// Integrations: every tool the business can connect, as tiles, laid out like Lindy's. A search box and a group filter
// on top, then Connected (a green dot and a menu to reconnect or disconnect), Popular and All. Each tile shows the
// app, one line on what the team does with it, who on the team uses it and its Connect button. Apps the server can't
// connect yet say Needs setup instead of a broken button. Our own ways in (social accounts, team email, texting, the
// Chrome extension, Claude and ChatGPT) open their own screens in Settings.
// Owners and admins connect each app in one click: Composio's sign-in page opens, and it comes back here
// (POST /api/apps/connect, GET /api/apps/composio) with a short note. A self-hosted WordPress site takes its address
// first (POST /api/apps/wordpress). Ask Alexander starts a chat where he suggests what to connect.
// /settings/apps opens this page too (src/lib/routes.ts).

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { APP_MESSAGES, appLogo, isAppId } from "@/lib/composio/catalog";
import { TOOLS, TOOLS_PRODUCT } from "@/lib/connectFlow";
import { connectedNote, filterTiles, TILE_GROUPS, TILES, tileSections, tileState, type Tile, type TileGroup, type TileState } from "@/lib/integrations";
import type { Connectable } from "@/lib/partner";
import { AGENTS, agentFace, type AgentKey } from "@/lib/team";
import { can } from "@/lib/workspace";
import { stateOf, useAppsList, type AppsList } from "./connectOpen";
import { Icon } from "./icons";
import { callApi, getApi, message, navigate } from "./nav";
import { useStartConnect } from "./Social";
import type { Workspace } from "./Settings";
import { Dropdown, ErrorText, input, PageHead, to } from "./ui";

/** How long the note after a connect stays on screen. */
const TOAST_MS = 6000;
/** Teammate faces on a tile. */
const MAX_FACES = 4;
/** The longest error line the way back may show. */
const MAX_REASON = 200;
/** What Ask Alexander starts the chat with. */
export const ASK_TEXT = "What should I connect so the team can help me more?";

type Note = { ok: boolean; text: string };

/** The line the way back from the sign-in page left in the address, read once and then cleared. */
function useReturnNote(): [Note | null, (n: Note | null) => void] {
  const [note, setNote] = useState<Note | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const app = q.get("app");
    if (!app) return;
    const toolkit = q.get("toolkit") ?? "";
    // Reading the address once on first render is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNote(app === "connected" && isAppId(toolkit) ? { ok: true, text: connectedNote([toolkit]) } : { ok: false, text: (q.get("reason") ?? APP_MESSAGES.failed).slice(0, MAX_REASON) });
    window.history.replaceState(null, "", window.location.pathname);
  }, []);
  useEffect(() => {
    if (!note?.ok) return;
    const t = setTimeout(() => setNote(null), TOAST_MS);
    return () => clearTimeout(t);
  }, [note]);
  return [note, setNote];
}

export function IntegrationsPage({ sb, ws, onAsk }: { sb: SupabaseClient; ws: Workspace; onAsk?: (agent: AgentKey, text?: string) => void }) {
  const admin = can(ws.role, "connectApps");
  const { list, error: listError, load } = useAppsList(sb, ws.id);
  const [note, setNote] = useReturnNote();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<TileGroup | "all">("all");

  const connect = async (id: string, site = "") => {
    setError("");
    setBusy(id);
    try {
      const { url } =
        id === "wordpress"
          ? await callApi<{ url: string }>(sb, "/api/apps/wordpress", { workspaceId: ws.id, action: "connect", site })
          : await callApi<{ url: string }>(sb, "/api/apps/connect", { workspaceId: ws.id, toolkit: id });
      window.location.assign(url);
    } catch (e) {
      setError(message(e));
      setBusy("");
    }
  };
  const disconnect = async (id: string) => {
    setError("");
    setBusy(id);
    try {
      if (id === "wordpress") {
        const out = await callApi<{ note?: string }>(sb, "/api/apps/wordpress", { workspaceId: ws.id, action: "disconnect" });
        if (out.note) setNote({ ok: true, text: out.note });
      } else {
        const c = list?.connections.find((x) => x.toolkit === id);
        if (c) await callApi(sb, "/api/apps/disconnect", { workspaceId: ws.id, id: c.id });
      }
      await load();
    } catch (e) {
      setError(message(e));
    }
    setBusy("");
  };

  const filtering = query.trim() !== "" || group !== "all";
  const shown = filterTiles(TILES, query, group);
  const state = list ? stateOf(list) : null;
  const sections = state ? tileSections(shown, state, filtering) : null;
  const tile = (t: Tile) =>
    state ? <IntegrationTile key={t.id} tile={t} st={tileState(t, state)} list={list!} admin={admin} busy={busy === t.id} onConnect={(site) => connect(t.id, site)} onDisconnect={() => disconnect(t.id)} /> : null;

  return (
    <div className="intg">
      <PageHead title="Integrations" sub={admin ? "Connect the tools your business already uses. Your team reads from them, and any change waits for your OK." : "The tools your team can read and work in. Owners and admins can connect more."}>
        {onAsk ? (
          <button type="button" className="btn" onClick={() => onAsk("chief", ASK_TEXT)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={agentFace("chief")} alt="" width={20} height={20} className="intg-face" />
            Ask Alexander what to connect
          </button>
        ) : null}
      </PageHead>
      <div className="intg-bar">
        <label className="intg-q">
          <Icon name="search" small />
          <input className={input} type="search" placeholder="Search apps" aria-label="Search apps" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={60} />
        </label>
        <Dropdown label="Filter by group" value={group} items={[{ v: "all", t: "All groups" }, ...TILE_GROUPS.map((g) => ({ v: g.id, t: g.label }))]} onChange={(v) => setGroup(v as TileGroup | "all")} />
      </div>
      {note ? (
        <div className={`intg-toast${note.ok ? "" : " bad"}`} role="status">
          <Icon name={note.ok ? "tick" : "alert"} small />
          <span>{note.text}</span>
          <button type="button" className="icon-btn" aria-label="Close" onClick={() => setNote(null)}>
            <Icon name="close" small />
          </button>
        </div>
      ) : null}
      {error || listError ? <ErrorText>{error || listError}</ErrorText> : null}
      {list && !list.on ? <p className="hint-s mb-3">{APP_MESSAGES.off} The apps that need it say Needs setup.</p> : null}
      {!sections && !listError ? <div className="card empty">Loading...</div> : null}
      {sections ? (
        <>
          {sections.connected.length ? <TileRow title="Connected" n={sections.connected.length}>{sections.connected.map(tile)}</TileRow> : null}
          {sections.popular.length ? <TileRow title="Popular">{sections.popular.map(tile)}</TileRow> : null}
          {sections.rest.length ? <TileRow title={filtering ? "Results" : "All"}>{sections.rest.map(tile)}</TileRow> : null}
          {!shown.length ? <div className="card empty">No apps match. Try another word, or ask Alexander.</div> : null}
        </>
      ) : null}
      {admin ? <ToolsSection sb={sb} ws={ws} /> : null}
    </div>
  );
}

function TileRow({ title, n, children }: { title: string; n?: number; children: React.ReactNode }) {
  return (
    <section className="intg-sec">
      <h2 className="grp-h">
        {title}
        {n ? <span className="num">{n}</span> : null}
      </h2>
      <div className="intg-grid">{children}</div>
    </section>
  );
}

/** One app: logo, name, what the team does with it, who uses it, and what can be done now. */
function IntegrationTile(p: { tile: Tile; st: TileState; list: AppsList; admin: boolean; busy: boolean; onConnect: (site?: string) => void; onDisconnect: () => void }) {
  const { tile: t, st } = p;
  const [menu, setMenu] = useState(false);
  const [asking, setAsking] = useState(false);
  const [site, setSite] = useState("");
  const [siteForm, setSiteForm] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const away = useCallback((e: MouseEvent) => !box.current?.contains(e.target as Node) && setMenu(false), []);
  useEffect(() => {
    if (!menu) return;
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [menu, away]);

  const conn = p.list.connections.find((c) => c.toolkit === t.id);
  const wp = t.id === "wordpress" ? p.list.wordpress : null;
  const label = conn?.label ? `Connected as ${conn.label}` : t.blurb;
  const sub = wp ? `${wp.site}, as ${wp.login}` : label;
  const connected = st === "connected" || st === "reconnect";
  const canMenu = p.admin && connected && t.kind !== "own";
  const who = t.agents.length ? t.agents.map((k) => AGENTS[k].god).join(", ") : "Your whole team";

  const action = () => {
    if (t.kind === "own")
      return (
        <a
          className="btn sm"
          href={to(t.path ?? "/settings")}
          onClick={(e) => {
            e.preventDefault();
            navigate(t.path ?? "/settings");
          }}
        >
          {st === "connected" ? "Manage" : "Set up"}
        </a>
      );
    if (st === "needs_setup") return <span className="pillst off" title="This app isn't set up on our server yet.">Needs setup</span>;
    if (!p.admin) return st === "connected" ? null : <span className="pillst off">Not connected</span>;
    if (st === "reconnect")
      return (
        <button type="button" className="btn sm" disabled={p.busy} onClick={() => (t.id === "wordpress" ? setSiteForm(true) : p.onConnect())}>
          {p.busy ? "Opening..." : "Sign in again"}
        </button>
      );
    if (st === "ready")
      return (
        <button type="button" className="btn sm" disabled={p.busy} onClick={() => (t.id === "wordpress" ? setSiteForm(true) : p.onConnect())}>
          {p.busy ? "Opening..." : "Connect"}
        </button>
      );
    return null;
  };

  return (
    <div className={`intg-tile${connected ? " on" : ""}`} ref={box}>
      <div className="intg-top">
        {t.kind === "own" ? (
          <span className="lg-img intg-ic" aria-hidden>
            <Icon name={t.icon ?? "grid"} small />
          </span>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={appLogo(t.id)} alt="" width={36} height={36} className="lg-img intg-ic" loading="lazy" />
        )}
        <span className="intg-name">
          <b>{t.name}</b>
          {st === "connected" ? <span className="intg-dot" aria-label="Connected" /> : null}
          {st === "reconnect" ? <span className="pillst error">Needs you to sign in again</span> : null}
        </span>
        {canMenu ? (
          <button type="button" className="icon-btn intg-more" aria-label={`More for ${t.name}`} aria-expanded={menu} onClick={() => setMenu(!menu)}>
            <Icon name="more" small />
          </button>
        ) : null}
        {menu ? (
          <div className="intg-menu" role="menu">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(false);
                if (t.id === "wordpress") setSiteForm(true);
                else p.onConnect();
              }}
            >
              <Icon name="refresh" small />
              Reconnect
            </button>
            <button
              type="button"
              role="menuitem"
              className="bad"
              onClick={() => {
                setMenu(false);
                setAsking(true);
              }}
            >
              <Icon name="close" small />
              Disconnect
            </button>
          </div>
        ) : null}
      </div>
      <p className="intg-blurb">{sub}</p>
      {asking ? (
        <div className="intg-ask">
          <span>Disconnect {t.name}? Your team can&apos;t use it after this.</span>
          <span className="flex gap-2">
            <button type="button" className="btn sm danger" disabled={p.busy} onClick={p.onDisconnect}>
              {p.busy ? "Disconnecting..." : "Yes, disconnect"}
            </button>
            <button type="button" className="btn sm" disabled={p.busy} onClick={() => setAsking(false)}>
              Keep it
            </button>
          </span>
        </div>
      ) : null}
      {!asking && siteForm ? (
        <form
          className="intg-ask"
          onSubmit={(e) => {
            e.preventDefault();
            p.onConnect(site || p.list.wordpress?.site || "");
          }}
        >
          <input className={input} aria-label="Your WordPress site's address" placeholder={p.list.wordpress?.site ?? "yourbusiness.com"} value={site} onChange={(e) => setSite(e.target.value)} maxLength={300} autoFocus />
          <span className="flex gap-2">
            <button type="submit" className="btn sm primary" disabled={p.busy || (!site.trim() && !p.list.wordpress)}>
              {p.busy ? "Opening..." : "Connect WordPress"}
            </button>
            <button type="button" className="btn sm" onClick={() => setSiteForm(false)}>
              Cancel
            </button>
          </span>
        </form>
      ) : null}
      {!asking && !siteForm ? (
        <div className="intg-foot">
          <span className="intg-who" title={`Used by ${who}`}>
            {t.agents.length ? (
              <span className="faces" aria-hidden>
                {t.agents.slice(0, MAX_FACES).map((k) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={k} src={agentFace(k)} alt="" width={20} height={20} />
                ))}
              </span>
            ) : null}
            <small>{who}</small>
          </span>
          {action()}
        </div>
      ) : null}
    </div>
  );
}

/**
 * SEO tools Theseus reads, like Cloudflare for which AI tools visit the site. Owners and admins sign in on the tool's
 * own page, and it comes back through /settings/social/return. Hidden until there is a tool to connect.
 */
function ToolsSection({ sb, ws }: { sb: SupabaseClient; ws: Workspace }) {
  const [tools, setTools] = useState<Connectable[]>([]);
  const { start, busy, error } = useStartConnect(sb, ws.id);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const r = await getApi<{ mode: string; integrations: Connectable[] }>(sb, `/api/seo/integrations?${new URLSearchParams({ workspaceId: ws.id })}`);
        if (live) setTools(r.mode === "branded" ? (r.integrations ?? []) : []);
      } catch {
        if (live) setTools([]);
      }
    })();
    return () => {
      live = false;
    };
  }, [sb, ws.id]);
  if (!tools.length) return null;
  return (
    <TileRow title="SEO tools">
      {tools.map((t) => (
        <div key={t.id} className="intg-tile">
          <div className="intg-top">
            {TOOLS[t.id] ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={TOOLS[t.id].logo} alt="" width={36} height={36} className="lg-img intg-ic" />
            ) : (
              <span className="ini">{t.name[0]}</span>
            )}
            <span className="intg-name">
              <b>{t.name}</b>
            </span>
          </div>
          <p className="intg-blurb">{TOOLS[t.id]?.blurb ?? ""}</p>
          <div className="intg-foot">
            <span className="intg-who">
              <small>Theseus</small>
            </span>
            <button type="button" className="btn sm" onClick={() => start(t.id, "branded", { to: "settings" }, TOOLS_PRODUCT)} disabled={Boolean(busy)}>
              {busy === t.id ? "Opening..." : "Connect"}
            </button>
          </div>
        </div>
      ))}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </TileRow>
  );
}
