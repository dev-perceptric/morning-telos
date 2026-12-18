"use client";

// Settings > Text your team > Telegram: tap Connect Telegram, then Start in our bot, then message the team there and
// pick which alerts come by Telegram (src/lib/telegram.ts, POST /api/telegram/link, supabase/051_telegram.sql). Each
// member manages only their own chat. Before the server has TELEGRAM_* it says Telegram is not set up yet.

import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { TELEGRAM_MESSAGES as M, type AlertsVia } from "@/lib/telegram";
import { SMS_MESSAGES } from "@/lib/sms";
import { callApi, message } from "./nav";
import type { Workspace } from "./Settings";
import { Empty, ErrorText, label, Notice, Switch } from "./ui";

type Alerts = { approvals: boolean; notes: boolean; morning: boolean };
type Status = {
  ready: boolean;
  bot: string | null;
  linked: boolean;
  username: string | null;
  workspaceId: string | null;
  via: AlertsVia;
  alerts: Alerts;
  hasPhone: boolean;
  workspaces: { id: string; name: string }[];
};

/** While a link is open, Settings checks every few seconds whether the member tapped Start. */
const POLL_MS = 3000;
const ALERT_ROWS: { key: keyof Alerts; title: string; hint: string }[] = [
  { key: "approvals", title: SMS_MESSAGES.alertApprovals, hint: "At most one message an hour, with how many wait." },
  { key: "notes", title: SMS_MESSAGES.alertNotes, hint: SMS_MESSAGES.alertNotesHint },
  { key: "morning", title: SMS_MESSAGES.alertMorning, hint: SMS_MESSAGES.alertMorningHint },
];
const VIA_OPTIONS: { value: AlertsVia; label: string }[] = [
  { value: "sms", label: M.viaSms },
  { value: "telegram", label: M.viaTelegram },
  { value: "both", label: M.viaBoth },
];

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const API = "/api/telegram/link";

export function TelegramSettings({ sb, ws }: { sb: SupabaseClient; ws: Workspace }) {
  const [s, setS] = useState<Status | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const out = await callApi<Status>(sb, API, { workspaceId: ws.id, action: "status" });
        if (live) setS(out);
      } catch (e) {
        if (live) setError(message(e));
      }
    })();
    return () => {
      live = false;
    };
  }, [sb, ws.id]);

  // After Open Telegram, watch for the link to land, then show the connected view.
  useEffect(() => {
    if (!url || s?.linked) return;
    const timer = setInterval(async () => {
      const out = await callApi<Status>(sb, API, { workspaceId: ws.id, action: "status" }).catch(() => null);
      if (!out?.linked) return;
      setS(out);
      setUrl("");
      setNotice(M.linked);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [url, s?.linked, sb, ws.id]);

  async function act(body: Record<string, unknown>, done?: (out: Status & { url?: string }) => void) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const out = await callApi<Status & { url?: string }>(sb, API, { workspaceId: ws.id, ...body });
      done?.(out);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  if (!s) return error ? <ErrorText>{error}</ErrorText> : null;
  if (!s.ready && !s.linked)
    return (
      <section className="card">
        <Empty title="Not set up yet">{M.notSetUp}</Empty>
      </section>
    );

  if (!s.linked)
    return (
      <section className="card pad">
        <div className="sh">
          <h2>{M.title}</h2>
        </div>
        <p className="hint-s mb-3">{M.intro}</p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn sm" disabled={busy} onClick={() => act({ action: "connect", timeZone: browserZone() }, (out) => setUrl(out.url ?? ""))}>
            {M.connect}
          </button>
          {url ? (
            <a className="btn primary sm" href={url} target="_blank" rel="noopener noreferrer">
              {M.open}
            </a>
          ) : null}
        </div>
        {url ? (
          <>
            <p className="hint-s mt-2">{M.openHint}</p>
            <p className="hint-s mt-1">{M.waiting}</p>
          </>
        ) : null}
        {notice ? <Notice>{notice}</Notice> : null}
        {error ? <ErrorText>{error}</ErrorText> : null}
      </section>
    );

  const alertsOn = s.via !== "sms" || !s.hasPhone;
  return (
    <section className="card pad">
      <div className="sh">
        <h2>{M.title}</h2>
      </div>
      <p className="hint-s mb-3">{M.intro}</p>
      <p className="text-[14px]">
        {s.username ? `${M.linkedAs} @${s.username}.` : `${M.linkedChat}.`}{" "}
        {s.bot ? (
          <a className="link" href={`https://t.me/${s.bot}`} target="_blank" rel="noopener noreferrer">
            {M.openChat}
          </a>
        ) : null}
      </p>

      {s.workspaces.length > 1 ? (
        <div className="fld mt-3">
          <label className={label} htmlFor="tg-ws">
            {M.workspace}
          </label>
          <select id="tg-ws" className="sel" value={s.workspaceId ?? ""} disabled={busy} onChange={(e) => act({ action: "workspace", workspaceId: e.target.value }, setS)}>
            {s.workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {s.hasPhone ? (
        <div className="fld mt-3">
          <label className={label} htmlFor="tg-via">
            {M.via}
          </label>
          <select id="tg-via" className="sel" value={s.via} disabled={busy} onChange={(e) => act({ action: "alerts", via: e.target.value }, setS)}>
            {VIA_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {alertsOn ? (
        <>
          <h3 className="mt-4 text-[13px] font-semibold">{M.alerts}</h3>
          <ul className="mt-2 flex flex-col gap-3">
            {ALERT_ROWS.map((r) => (
              <li key={r.key} className="flex items-center justify-between gap-3">
                <span className="min-w-0">
                  <b className="block text-[14px]">{r.title}</b>
                  <small className="block text-[12.5px] text-ink-4">{r.hint}</small>
                </span>
                <Switch on={s.alerts[r.key]} label={r.title} disabled={busy} onChange={(on) => act({ action: "alerts", [r.key]: on }, setS)} />
              </li>
            ))}
          </ul>
          <p className="hint-s mt-3">{M.quiet}</p>
        </>
      ) : (
        <p className="hint-s mt-3">{M.viaSmsHint}</p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn sm ghost"
          disabled={busy}
          onClick={() =>
            act({ action: "disconnect" }, () => {
              setS({ ...s, linked: false, username: null, workspaceId: null, alerts: { approvals: false, notes: false, morning: false }, via: "both" });
              setNotice(M.disconnected);
            })
          }
        >
          {M.disconnect}
        </button>
      </div>
      {notice ? <Notice>{notice}</Notice> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </section>
  );
}
