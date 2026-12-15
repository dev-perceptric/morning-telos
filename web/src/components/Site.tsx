"use client";

// Archon's website on our own builder, on his Pages tab: a live preview of the draft, page by page, on a phone or a
// desktop. The page is drawn by the same renderer the live site will use (src/lib/sites/render.ts), inside a sandboxed
// frame. Archon makes every change in chat with his site tools (src/lib/sites/siteTools.ts).
import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useMemo, useRef, useState } from "react";
import { cleanBooking, DEFAULT_BOOKING, type Booking } from "@/lib/booking";
import { openSlots } from "@/lib/sites/bookingSlots";
import { renderPage } from "@/lib/sites/render";
import { themeOf, type Page, type Section, type SiteDoc } from "@/lib/sites/schema";
import { Face } from "./Chat";
import { can } from "@/lib/workspace";
import { Icon } from "./icons";
import { SiteDomain } from "./SiteDomain";
import { SitePhotos } from "./SitePhotos";
import { SiteStats } from "./SiteStats";
import type { Workspace } from "./Settings";
import { ErrorText } from "./ui";

/** domain: the owner's own domain once it's live. Sites show only there. takenDown: our team took the site down. */
type Live = { version: number | null; at: string | null; domain: string | null; takenDown?: boolean };
type Loaded = { site: SiteDoc; pages: Page[]; live: Live } | null;
type Device = "desktop" | "phone";

const BUILD_ASK = "Build me a website for my business. ";
const PUBLISH_ASK = "Check my website one last time, then publish it.";
const PUBLISH_AGAIN_ASK = "Publish the latest changes to my website.";

/** The tag by the site's name: Live only once visitors can reach it on the owner's domain. */
export const tagOf = (live: Live): { label: string; tone: string } => {
  if (live.takenDown) return { label: "Taken down", tone: "red" };
  if (live.version === null) return { label: "Draft", tone: "amber" };
  if (!live.domain) return { label: "Published", tone: "amber" };
  return { label: "Live", tone: "green" };
};

/** What the owner reads under the preview: who can see the site right now. */
export const shownText = (live: Live): string => {
  if (live.takenDown) return "Our team took your website down because it broke the rules for sites we host. Visitors can't see it. Reply to our email or write to support to talk about it.";
  if (live.version === null) return "This is a draft. Only your team can see it.";
  const when = live.at ? `, published ${new Date(live.at).toLocaleDateString()}` : "";
  if (!live.domain) return `Version ${live.version} is published${when}. No one can see it until you connect your own domain below.`;
  return `This is your draft. Visitors see version ${live.version}${when}. Changes go live when you publish.`;
};

/** The live site's address: the owner's own domain, once the site is published and the domain is live. */
export const liveUrl = (live: Live): string | null => (live.version !== null && live.domain ? `https://${live.domain}` : null);

export function ArchonSite({ sb, ws, editor, onAsk }: { sb: SupabaseClient; ws: Workspace; editor: boolean; onAsk: (text?: string) => void }) {
  const [data, setData] = useState<Loaded | undefined>(undefined);
  const [error, setError] = useState("");
  const [path, setPath] = useState("/");
  const [device, setDevice] = useState<Device>("desktop");
  const [replay, setReplay] = useState(0);
  const [sitesDomain, setSitesDomain] = useState("");
  const [rules, setRules] = useState<Booking>(DEFAULT_BOOKING);
  const frame = useRef<HTMLIFrameElement>(null);

  // Cleo's booking rules, so a booking section shows the same open times the live site will.
  useEffect(() => {
    let live = true;
    (async () => {
      const { data: pref } = await sb.from("agent_prefs").select("settings").eq("workspace_id", ws.id).eq("agent", "forms").maybeSingle();
      const saved = (pref?.settings as Record<string, unknown> | null)?.booking;
      if (live && saved) setRules(cleanBooking(saved));
    })();
    return () => {
      live = false;
    };
  }, [sb, ws.id]);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const r = await fetch("/api/sites/config");
        const j = (r.ok ? await r.json() : null) as { sitesDomain?: unknown } | null;
        if (live && typeof j?.sitesDomain === "string") setSitesDomain(j.sitesDomain);
      } catch {
        // No link to the live site. The rest of the tab still works.
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    (async () => {
      const { data: site, error: e } = await sb.from("sites").select("id, name, theme, header, footer, slug, live_version, published_at, taken_down_at").eq("workspace_id", ws.id).maybeSingle();
      if (!live) return;
      if (e) return setError("We couldn't load your website. Try again.");
      if (!site) return setData(null);
      const [{ data: pages, error: e2 }, { data: own }] = await Promise.all([
        sb.from("site_pages").select("path, title, description, sections").eq("workspace_id", ws.id).eq("site_id", site.id).order("position").order("path"),
        sb.from("site_domains").select("hostname").eq("workspace_id", ws.id).eq("state", "live").maybeSingle(),
      ]);
      if (!live) return;
      if (e2) return setError("We couldn't load your website's pages. Try again.");
      setError("");
      setData({ site: { name: site.name, theme: themeOf(site.theme), header: site.header as Section, footer: site.footer as Section }, pages: (pages ?? []) as Page[], live: { version: site.live_version ?? null, at: site.published_at ?? null, domain: (own?.hostname as string | undefined) ?? null, takenDown: Boolean(site.taken_down_at) } });
    })();
    return () => {
      live = false;
    };
  }, [sb, ws.id]);

  // Links between pages in the preview ask to switch pages. Only messages from our own frame count.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const to = (e.data as { mtPage?: unknown } | null)?.mtPage;
      if (typeof to === "string" && data?.pages.some((p) => p.path === to)) setPath(to);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [data]);

  const page = data?.pages.find((p) => p.path === path) ?? data?.pages[0];
  const booking = useMemo(() => (page?.sections.some((x) => x.type === "booking") ? openSlots(rules, ws.timezone, new Date()) : undefined), [page, rules, ws.timezone]);
  const html = useMemo(
    () => (data && page ? renderPage(data.site, page, { pages: data.pages.map((p) => ({ path: p.path, title: p.title })), preview: true, year: new Date().getFullYear(), booking }) : ""),
    [data, page, booking],
  );

  if (error) return <ErrorText>{error}</ErrorText>;
  if (data === undefined) return null;
  if (data === null)
    return (
      <div className="site-new card">
        <Face agent="web" size={32} />
        <div className="main">
          <b>Archon can build your website</b>
          <span>He uses what he knows about your business to make a fast site with real photos, clear buttons to book and smooth motion. You see it here before anyone else does.</span>
        </div>
        {editor ? (
          <button type="button" className="btn primary sm" onClick={() => onAsk(BUILD_ASK)}>
            <Icon name="plus" small />
            Build my website
          </button>
        ) : null}
      </div>
    );

  const url = liveUrl(data.live);
  const isLive = data.live.version !== null;
  return (
    <section className="site-prev" aria-label="Your website">
      <div className="po-bar">
        <b className="site-name">{data.site.name}</b>
        <span className={`tag ${tagOf(data.live).tone}`}>{tagOf(data.live).label}</span>
        {url ? (
          <a className="site-url" href={url} target="_blank" rel="noopener noreferrer">
            {url.replace("https://", "")}
          </a>
        ) : null}
        <span className="flex-1" />
        {data.pages.length > 1 ? (
          <select className="site-pick" aria-label="Page" value={page?.path ?? "/"} onChange={(e) => setPath(e.target.value)}>
            {data.pages.map((p) => (
              <option key={p.path} value={p.path}>
                {p.title} ({p.path})
              </option>
            ))}
          </select>
        ) : null}
        <span className="seg" role="radiogroup" aria-label="Screen">
          <button type="button" role="radio" aria-checked={device === "desktop"} onClick={() => setDevice("desktop")}>
            Desktop
          </button>
          <button type="button" role="radio" aria-checked={device === "phone"} onClick={() => setDevice("phone")}>
            Phone
          </button>
        </span>
        <button type="button" className="btn sm" onClick={() => setReplay((n) => n + 1)}>
          Replay motion
        </button>
        {editor ? (
          <button type="button" className="btn sm" onClick={() => onAsk("On my website, ")}>
            <Icon name="message" small />
            Ask for a change
          </button>
        ) : null}
        {editor && sitesDomain ? (
          <button type="button" className="btn primary sm" onClick={() => onAsk(isLive ? PUBLISH_AGAIN_ASK : PUBLISH_ASK)}>
            {isLive ? "Publish changes" : "Publish"}
          </button>
        ) : null}
      </div>
      <div className={`site-frame ${device}`}>
        <iframe key={`${page?.path}-${device}-${replay}`} ref={frame} title={`Preview of ${page?.title ?? "your website"}`} srcDoc={html} sandbox="allow-scripts allow-forms" />
      </div>
      <p className="hint-s">{shownText(data.live)}</p>
      {data.live.version !== null && !data.live.takenDown ? <SiteStats sb={sb} wsId={ws.id} /> : null}
      <SitePhotos sb={sb} ws={ws} editor={editor} />
      <SiteDomain sb={sb} ws={ws} admin={can(ws.role, "changeTeam")} live={isLive} />
    </section>
  );
}
