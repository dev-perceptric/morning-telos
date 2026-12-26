"use client";

// Settings > Text your team > Slack: an admin taps Add to Slack, then each member links their own Slack account with a
// one-time code and messages the team there (src/lib/slack.ts, POST /api/slack/link, supabase/060_slack.sql). Only
// Morning Telos staff see it for now.

import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { SLACK_BACK, SLACK_MESSAGES as M } from "@/lib/slack";
import { can } from "@/lib/workspace";
import { Icon } from "./icons";
import { callApi, message } from "./nav";
import type { Workspace } from "./Settings";
import { useIsStaff } from "./Staff";
import { Empty, ErrorText, Notice } from "./ui";

type Status = { ready: boolean; team: string | null; open: string | null; linked: boolean };

const POLL_MS = 3000;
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
  const [notice, setNotice] = useState("");

  useEffect(() => {
    // How it went on Slack's page (GET /api/slack/callback), read once and then cleared.
    const back = SLACK_BACK[new URLSearchParams(window.location.search).get("slack") ?? ""];
    if (back) {
      // Reading the address once on first render is the point of this effect.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      (back.ok ? setNotice : setError)(back.text);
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
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [code, sb, ws.id]);

  async function act<T>(action: string, done: (out: T) => void) {
    setBusy(action);
    setError("");
    setNotice("");
    try {
      done(await callApi<T>(sb, API, { workspaceId: ws.id, action }));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }

  const admin = can(ws.role, "connectApps");
  const said = (
    <>
      {notice ? <Notice>{notice}</Notice> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </>
  );
  if (!s) return error ? <ErrorText>{error}</ErrorText> : null;
  if (!s.ready && !s.team)
    return (
      <section className="card">
        <Empty title="Not set up yet">{M.notSetUp}</Empty>
      </section>
    );

  return (
    <section className="card pad">
      <div className="sh">
        <h2>{M.title}</h2>
      </div>
      <p className="hint-s mb-3">{M.intro}</p>
      {!s.team ? (
        admin ? (
          <button type="button" className="btn primary sm" disabled={Boolean(busy)} onClick={() => act<{ url: string }>("install", (out) => window.location.assign(out.url))}>
            {busy === "install" ? M.adding : M.add}
          </button>
        ) : (
          <p className="hint-s">{M.notAllowed}</p>
        )
      ) : (
        <>
          <p className="text-[14px]">
            {M.connected} <b>{s.team}</b>. {s.linked ? M.linked : null}
          </p>
          {code ? (
            <div className="mt-3">
              <p className="hint-s mb-2">{M.linkHint}</p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="break-all text-[13px]">{code}</code>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() =>
                    navigator.clipboard?.writeText(code).then(() => {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    })
                  }
                >
                  <Icon name={copied ? "tick" : "copy"} small />
                  {copied ? M.copied : M.copy}
                </button>
              </div>
            </div>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {!s.linked && !code ? (
              <button type="button" className="btn primary sm" disabled={Boolean(busy)} onClick={() => act<{ code: string }>("link", (out) => setCode(out.code))}>
                {M.link}
              </button>
            ) : null}
            {s.open && (s.linked || code) ? (
              <a className="btn primary sm" href={s.open} target="_blank" rel="noopener noreferrer">
                {M.open}
              </a>
            ) : null}
            {s.linked ? (
              <button type="button" className="btn sm ghost" disabled={Boolean(busy)} onClick={() => act<Status>("unlink", setS)}>
                {M.unlink}
              </button>
            ) : null}
            {admin ? (
              <button
                type="button"
                className="btn sm ghost"
                disabled={Boolean(busy)}
                onClick={() => {
                  if (!window.confirm(`${M.disconnect}? ${M.disconnectHint}`)) return;
                  act<Status>("disconnect", (out) => {
                    setS(out);
                    setCode("");
                    setNotice(M.disconnected);
                  });
                }}
              >
                {M.disconnect}
              </button>
            ) : null}
          </div>
        </>
      )}
      {said}
    </section>
  );
}
