"use client";

// Settings > You > Text Telos: link a mobile number with a 6-digit code, then text the team from it and pick
// which alerts come by text (src/lib/sms.ts, POST /api/sms/phone, supabase/049_sms.sql). Each member manages only
// their own phone. Before the server has TELNYX_* it says texting isn't set up yet.

import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { cleanPhone, showPhone, SMS_MESSAGES as M } from "@/lib/sms";
import { ChannelHead, ChannelSoon } from "./Channel";
import { ArtChat, ArtCode, HowItWorks } from "./HowItWorks";
import { callApi, message } from "./nav";
import type { Workspace } from "./Settings";
import { ErrorText, input, label, Notice, Switch } from "./ui";

type Alerts = { approvals: boolean; notes: boolean; morning: boolean };
type Status = {
  ready: boolean;
  number: string | null;
  phone: string | null;
  workspaceId: string | null;
  alerts: Alerts;
  stopped: boolean;
  workspaces: { id: string; name: string }[];
};

const CODE_LENGTH = 6;
const ALERT_ROWS: { key: keyof Alerts; title: string; hint: string }[] = [
  { key: "approvals", title: M.alertApprovals, hint: M.alertApprovalsHint },
  { key: "notes", title: M.alertNotes, hint: M.alertNotesHint },
  { key: "morning", title: M.alertMorning, hint: M.alertMorningHint },
];

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function TextTeamSettings({ sb, ws }: { sb: SupabaseClient; ws: Workspace }) {
  const [s, setS] = useState<Status | null>(null);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const out = await callApi<Status>(sb, "/api/sms/phone", { workspaceId: ws.id, action: "status" });
        if (live) setS(out);
      } catch (e) {
        if (live) setError(message(e));
      }
    })();
    return () => {
      live = false;
    };
  }, [sb, ws.id]);

  async function act(body: Record<string, unknown>, done?: (out: Status & { sent?: boolean }) => void) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const out = await callApi<Status & { sent?: boolean }>(sb, "/api/sms/phone", { workspaceId: ws.id, ...body });
      done?.(out);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  if (!s) return error ? <ErrorText>{error}</ErrorText> : null;
  if (!s.ready && !s.phone) return <ChannelSoon name="Text messages" />;

  const sendCode = (e: React.FormEvent) => {
    e.preventDefault();
    const p = cleanPhone(phone);
    if (!p.ok) return setError(p.error);
    return act({ action: "send", phone: p.value, timeZone: browserZone() }, () => {
      setSent(true);
      setNotice(M.codeSent);
    });
  };
  const verify = (e: React.FormEvent) => {
    e.preventDefault();
    return act({ action: "verify", code }, (out) => {
      setS(out);
      setSent(false);
      setCode("");
      setNotice(M.linked);
    });
  };

  if (!s.phone)
    return (
      <>
        <TextFlow />
        <section className="card pad">
          <ChannelHead name="Text messages" sub={M.intro} />
          <form onSubmit={sendCode} className="fld">
            <label className={label} htmlFor="sms-phone">
              {M.phone}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input id="sms-phone" className={input} type="tel" autoComplete="tel" placeholder="(415) 555-0123" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={24} />
              <button type="submit" className="btn sm" disabled={busy || !phone.trim()}>
                {sent ? M.resend : M.sendCode}
              </button>
            </div>
            <small>{M.rates}</small>
          </form>
          {sent ? (
            <form onSubmit={verify} className="fld mt-3">
              <label className={label} htmlFor="sms-code">
                {M.code}
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input id="sms-code" className={input} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} maxLength={CODE_LENGTH + 1} />
                <button type="submit" className="btn primary sm" disabled={busy || !code.trim()}>
                  {M.verify}
                </button>
              </div>
            </form>
          ) : null}
          {notice ? <Notice>{notice}</Notice> : null}
          {error ? <ErrorText>{error}</ErrorText> : null}
        </section>
      </>
    );

  return (
    <section className="card pad">
      <ChannelHead name="Text messages" on sub={M.intro} />
      {s.number ? (
        <p className="text-[14px]">
          {M.textUs}{" "}
          <a className="link" href={`sms:${s.number}`}>
            <b>{showPhone(s.number)}</b>
          </a>
        </p>
      ) : null}
      <p className="hint-s mt-1">
        {M.phone}: {showPhone(s.phone)}
      </p>
      {s.stopped ? <Notice>{M.stopped}</Notice> : null}

      {s.workspaces.length > 1 ? (
        <div className="fld mt-3">
          <label className={label} htmlFor="sms-ws">
            {M.workspace}
          </label>
          <select id="sms-ws" className="sel" value={s.workspaceId ?? ""} disabled={busy} onChange={(e) => act({ action: "workspace", workspaceId: e.target.value }, setS)}>
            {s.workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}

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

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn sm ghost"
          disabled={busy}
          onClick={() =>
            act({ action: "remove" }, () => {
              setS({ ...s, phone: null, workspaceId: null, alerts: { approvals: false, notes: false, morning: false }, stopped: false });
              setNotice(M.removed);
            })
          }
        >
          {M.remove}
        </button>
      </div>
      {notice ? <Notice>{notice}</Notice> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </section>
  );
}

/** How texting the team works: add a number, text like a coworker, get a heads-up. */
function TextFlow() {
  return (
    <HowItWorks
      label="How texting works"
      steps={[
        { title: "Add your number", text: "We text you a 6-digit code, so we know the phone is yours.", art: <ArtCode /> },
        {
          title: "Text Telos anytime",
          text: "Ask from your phone, the way you'd text a coworker. Telegram works too.",
          art: (
            <ArtChat
              phone
              lines={[
                { me: true, text: "Any new leads today?" },
                { telos: true, text: "3 new ones. Replies wait for your approval." },
              ]}
            />
          ),
        },
        {
          title: "Get a heads-up",
          text: "We text you when something needs your approval. Never from 9 pm to 8 am.",
          art: <ArtChat phone lines={[{ text: "Morning Telos: 2 changes wait for your approval." }]} />,
        },
      ]}
    />
  );
}
