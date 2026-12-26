"use client";

// Settings > Text your team > Slack: an admin taps Add to Slack, then each member links their own Slack account with a
// one-time code and messages the team there (src/lib/slack.ts, POST /api/slack/link, supabase/060_slack.sql). Only
// Morning Telos staff see it for now.

import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useRef, useState } from "react";
import { SLACK_BACK, SLACK_MESSAGES as M } from "@/lib/slack";
import { can } from "@/lib/workspace";
import { ChannelHead, ChannelSoon } from "./Channel";
import { ArtChat } from "./HowItWorks";
import { Icon } from "./icons";
import { callApi, message } from "./nav";
import type { Workspace } from "./Settings";
import { useIsStaff } from "./Staff";
import { ErrorText } from "./ui";

type Status = { ready: boolean; team: string | null; open: string | null; linked: boolean };

const POLL_MS = 3000;
/** How long the note after a change stays on screen. */
const TOAST_MS = 6000;
const API = "/api/slack/link";

export function SlackSettings({ sb, ws }: { sb: SupabaseClient; ws: Workspace }) {
  return useIsStaff(sb) ? <SlackCard sb={sb} ws={ws} /> : null;
}

function SlackCard({ sb, ws }: { sb: SupabaseClient; ws: Workspace }) {
  const [s, setS] = useState<Status | null>(null);
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [menu, setMenu] = useState(false);
  const [asking, setAsking] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // How it went on Slack's page (GET /api/slack/callback), read once and then cleared.
    const back = SLACK_BACK[new URLSearchParams(window.location.search).get("slack") ?? ""];
    if (back) {
      // Reading the address once on first render is the point of this effect.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      (back.ok ? setToast : setError)(back.text);
      window.history.replaceState(null, "", window.location.pathname);
    }
    let live = true;
    callApi<Status>(sb, API, { workspaceId: ws.id, action: "status" })
      .then((out) => live && setS(out))
      .catch((e) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [sb, ws.id]);

  // While a code is on screen, watch for the person to send it.
  useEffect(() => {
    if (!code) return;
    const timer = setInterval(async () => {
      const out = await callApi<Status>(sb, API, { workspaceId: ws.id, action: "status" }).catch(() => null);
      if (!out?.linked) return;
      setS(out);
      setCode("");
      setToast(SLACK_BACK.ok.text);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [code, sb, ws.id]);

  async function act<T>(action: string, done: (out: T) => void) {
    setBusy(action);
    setError("");
    setToast("");
    try {
      done(await callApi<T>(sb, API, { workspaceId: ws.id, action }));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (!menu) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setMenu(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
    };
  }, [menu]);

  if (!s) return error ? <ErrorText>{error}</ErrorText> : null;
  if (!s.ready && !s.team) return <ChannelSoon name="Slack" />;

  const admin = can(ws.role, "connectApps");
  const install = () => act<{ url: string }>("install", (out) => window.location.assign(out.url));
  const copy = () =>
    navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  const pick = (go: () => void) => () => {
    setMenu(false);
    go();
  };

  return (
    <section className="card pad">
      <ChannelHead
        name="Slack"
        on={Boolean(s.team) && s.linked}
        sub={
          s.team ? (
            <>
              {M.connected} <b>{s.team}</b>
              {s.linked ? null : `. ${M.linkFirst}`}
            </>
          ) : admin ? (
            M.intro
          ) : (
            M.notAllowed
          )
        }
      >
        {!s.team && admin ? (
          <button type="button" className="btn primary" disabled={Boolean(busy)} onClick={install}>
            {busy === "install" ? M.adding : M.add}
          </button>
        ) : null}
        {s.team && !s.linked && !code ? (
          <button type="button" className="btn primary" disabled={Boolean(busy)} onClick={() => act<{ code: string }>("link", (out) => setCode(out.code))}>
            {M.link}
          </button>
        ) : null}
        {s.linked && s.open ? (
          <a className="btn primary" href={s.open} target="_blank" rel="noopener noreferrer">
            {M.open}
          </a>
        ) : null}
        {s.team && (admin || s.linked) ? (
          <div className="chan-more" ref={box}>
            <button type="button" className="icon-btn" aria-label="More for Slack" aria-haspopup="menu" aria-expanded={menu} disabled={Boolean(busy)} onClick={() => setMenu(!menu)}>
              <Icon name="more" small />
            </button>
            {menu ? (
              <div className="intg-menu" role="menu">
                {admin ? (
                  <button type="button" role="menuitem" onClick={pick(install)}>
                    <Icon name="refresh" small />
                    {M.reconnect}
                  </button>
                ) : null}
                {s.linked ? (
                  <button type="button" role="menuitem" onClick={pick(() => act<Status>("unlink", setS))}>
                    <Icon name="user" small />
                    {M.unlink}
                  </button>
                ) : null}
                {admin ? (
                  <button type="button" role="menuitem" className="bad" onClick={pick(() => setAsking(true))}>
                    <Icon name="close" small />
                    {M.disconnect}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </ChannelHead>

      {asking ? (
        <div className="chan-box">
          <p>{M.disconnectAsk}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn sm danger"
              disabled={Boolean(busy)}
              onClick={() =>
                act<Status>("disconnect", (out) => {
                  setS(out);
                  setCode("");
                  setAsking(false);
                  setToast(M.disconnected);
                })
              }
            >
              {busy === "disconnect" ? M.disconnecting : M.disconnectYes}
            </button>
            <button type="button" className="btn sm" disabled={Boolean(busy)} onClick={() => setAsking(false)}>
              {M.keep}
            </button>
          </div>
        </div>
      ) : null}
      {code ? (
        <div className="chan-box">
          <p>{M.linkHint}</p>
          <div className="chan-code">
            <code>{code}</code>
            <button type="button" className="btn sm" onClick={copy}>
              <Icon name={copied ? "tick" : "copy"} small />
              {copied ? M.copied : M.copy}
            </button>
            {s.open ? (
              <a className="btn primary sm" href={s.open} target="_blank" rel="noopener noreferrer">
                {M.open}
              </a>
            ) : null}
          </div>
          <p className="chan-wait" role="status">
            <span />
            {M.waiting}
          </p>
        </div>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}

      <ul className="chan-ways">
        <li>
          <div className="flow-art" aria-hidden="true">
            <ArtChat
              lines={[
                { me: true, text: "Any new leads today?" },
                { agent: "sales", text: "3 new ones. Replies wait for your OK." },
              ]}
            />
          </div>
          <b>{M.dmTitle}</b>
          <p>{M.dmText}</p>
        </li>
        <li>
          <div className="flow-art" aria-hidden="true">
            <ArtChat
              channel="sales"
              lines={[
                { me: true, text: "@Morning Telos our hours?" },
                { agent: "chief", text: "Weekdays from 9 to 5." },
              ]}
            />
          </div>
          <b>{M.channelTitle}</b>
          <p>{M.channelText}</p>
        </li>
      </ul>

      {toast ? (
        <div className="intg-toast" role="status">
          <Icon name="tick" small />
          <span>{toast}</span>
        </div>
      ) : null}
    </section>
  );
}
