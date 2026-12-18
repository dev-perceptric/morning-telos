"use client";

// Settings, LinkedIn: each person connects their own LinkedIn by pasting two cookies (li_at and JSESSIONID) from
// Chrome. POST /api/linkedin/connect checks them with one LinkedIn read through an IP of the account's own, then seals
// and saves them (src/lib/linkedin/connect.ts, supabase/043_linkedin.sql). The list shows who is connected and how it
// is going; the person who connected an account, or an admin, can disconnect it. Owners and admins turn the workspace's
// LinkedIn switch on (linkedin_set_live): reading LinkedIn messages with leads starts then (044); sending also needs the
// server's LINKEDIN_LIVE. Midas's LinkedIn outreach builds on this. Ported from Omniscient's LinkedInSettings.tsx, with a paste form instead of the Chrome extension.

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";
import { clampLimit, LIMIT_SPECS, limitsOf, statusLook, usageLines, type AccountStatus, type AccountUse, type Limits } from "@/lib/linkedin/limits";
import { can } from "@/lib/workspace";
import { callApi, message } from "./nav";
import type { Workspace } from "./Settings";
import { NetworkMark } from "./Social";
import { Empty, ErrorText, input, label, Notice } from "./ui";

type Account = AccountUse & {
  id: string;
  user_id: string;
  display_name: string | null;
  profile_url: string | null;
  status: AccountStatus;
  state_reason: string | null;
  invites_paused_until: string | null;
  limits: unknown;
  warm_from: string | null;
};
type Data = { accounts: Account[]; emails: Map<string, string>; live: boolean; limits: Limits };

const LOGO_SIZE = 30;
const STEPS = [
  "Open linkedin.com in Chrome and sign in.",
  "Right-click anywhere on the page and pick Inspect. This opens DevTools.",
  "At the top of DevTools, open Application. On the left, open Cookies and pick https://www.linkedin.com.",
  "Find li_at in the list. Copy its value and paste it below. Do the same for JSESSIONID.",
] as const;
const WARNING = "LinkedIn can limit or close accounts that use automation. Midas works slowly, but the risk stays with your account. Connect only if you accept it.";

async function loadLinkedIn(sb: SupabaseClient, ws: string): Promise<Data> {
  const [accounts, members, workspace] = await Promise.all([
    sb
      .from("linkedin_accounts_list")
      .select("id, user_id, display_name, profile_url, status, state_reason, invites_paused_until, limits, warm_from, invites_today, messages_today, invites_week, messages_week, pending_invites, invites_waiting, queued").eq("workspace_id", ws).neq("status", "off").order("display_name"),
    sb.from("workspace_members").select("user_id, email").eq("workspace_id", ws),
    sb.from("workspaces").select("linkedin_live, linkedin_limits").eq("id", ws).maybeSingle(),
  ]);
  if (accounts.error) throw new Error("Couldn't load LinkedIn. Try again.");
  const emails = new Map(((members.data ?? []) as { user_id: string; email: string | null }[]).map((m) => [m.user_id, m.email ?? ""]));
  const w = workspace.data as { linkedin_live?: boolean; linkedin_limits?: unknown } | null;
  return { accounts: (accounts.data ?? []) as Account[], emails, live: Boolean(w?.linkedin_live), limits: limitsOf(w?.linkedin_limits) };
}

function StatusTag({ a }: { a: Account }) {
  const look = statusLook(a);
  return <span className={`tag ${look.tone}`}>{look.label}</span>;
}

const LIVE_ON = "On. Midas reads your team's LinkedIn messages with your leads every few minutes. Sending also needs Morning Telos to turn it on. Until then, Midas only shows what he would send.";
const LIVE_OFF = "Off. Midas doesn't read or send anything on LinkedIn. Turn it on and he starts reading LinkedIn messages with your leads now.";

/** The workspace's LinkedIn switch (workspaces.linkedin_live, linkedin_set_live). Owners and admins change it. */
function LiveSwitch({ sb, ws, on, admin, onChanged }: { sb: SupabaseClient; ws: Workspace; on: boolean; admin: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const flip = async (next: boolean) => {
    setBusy(true);
    setError("");
    const { error: e } = await sb.rpc("linkedin_set_live", { p_ws: ws.id, p_on: next });
    setBusy(false);
    if (e) return setError("That didn't save. Try again.");
    onChanged();
  };
  return (
    <section className="card pad mb-4">
      <label className="flex items-start gap-3" htmlFor="li-live">
        <input id="li-live" type="checkbox" checked={on} disabled={!admin || busy} onChange={(e) => flip(e.target.checked)} />
        <span>
          <b>Read and send on LinkedIn</b>
          <small className="hint-s block">{on ? LIVE_ON : LIVE_OFF}</small>
          {admin ? null : <small className="hint-s block">Only owners and admins can change this.</small>}
        </span>
      </label>
      {error ? <ErrorText>{error}</ErrorText> : null}
    </section>
  );
}

/** The two-cookie form, with the steps to find them. */
function ConnectForm({ sb, ws, again, onDone }: { sb: SupabaseClient; ws: Workspace; again: boolean; onDone: (name: string) => void }) {
  const [liAt, setLiAt] = useState("");
  const [jsession, setJsession] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const out = await callApi<{ name?: string }>(sb, "/api/linkedin/connect", {
        workspaceId: ws.id,
        li_at: liAt,
        jsessionid: jsession,
        userAgent: navigator.userAgent,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      setLiAt("");
      setJsession("");
      onDone(out.name ?? "LinkedIn");
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const connectLabel = again ? "Connect again" : "Connect";
  return (
    <form className="card pad flex flex-col gap-3" onSubmit={submit}>
      <ol className="hint-s list-decimal pl-5 flex flex-col gap-1">
        {STEPS.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <p className="hint-s">Keep these values private. Anyone who has them can use your LinkedIn.</p>
      <div>
        <label className={label} htmlFor="li-at">
          li_at
        </label>
        <input id="li-at" className={input} type="password" autoComplete="off" spellCheck={false} value={liAt} onChange={(e) => setLiAt(e.target.value)} required />
      </div>
      <div>
        <label className={label} htmlFor="li-jsession">
          JSESSIONID
        </label>
        <input id="li-jsession" className={input} type="password" autoComplete="off" spellCheck={false} placeholder="ajax:..." value={jsession} onChange={(e) => setJsession(e.target.value)} required />
      </div>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <div>
        <button type="submit" className="btn primary" disabled={busy || !liAt.trim() || !jsession.trim()}>
          {busy ? "Checking with LinkedIn" : connectLabel}
        </button>
      </div>
    </form>
  );
}

/** One connected account: its logo, name, owner, status, and the buttons this person may use. */
function AccountRow({ a, who, mine, canDisconnect, onReconnect, onDisconnect }: { a: Account; who: string; mine: boolean; canDisconnect: boolean; onReconnect: () => void; onDisconnect: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const name = a.display_name || "LinkedIn";
  return (
    <div className="row flex-wrap">
      <NetworkMark network="linkedin" size={LOGO_SIZE} />
      <span className="main">
        {a.profile_url ? (
          <a className="link-u font-semibold" href={a.profile_url} target="_blank" rel="noopener noreferrer">
            {name}
          </a>
        ) : (
          <b>{name}</b>
        )}
        <small className="wrap">{mine ? "You" : who}</small>
        {a.state_reason && a.status !== "live" ? <small className="wrap">{a.state_reason}</small> : null}
        {a.status === "live"
          ? usageLines(a).map((line) => (
              <small key={line} className="wrap block">
                {line}
              </small>
            ))
          : null}
      </span>
      <StatusTag a={a} />
      {mine ? (
        <button type="button" className="btn sm" onClick={onReconnect}>
          Reconnect
        </button>
      ) : null}
      {canDisconnect && asking ? (
        <span className="inline-flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            className="btn sm danger"
            onClick={async () => {
              await onDisconnect();
              setAsking(false);
            }}
          >
            Disconnect
          </button>
          <button type="button" className="btn sm" onClick={() => setAsking(false)}>
            Cancel
          </button>
        </span>
      ) : null}
      {canDisconnect && !asking ? (
        <button type="button" className="btn sm" onClick={() => setAsking(true)}>
          Disconnect
        </button>
      ) : null}
    </div>
  );
}

/** The workspace's LinkedIn limits, for every account in it (linkedin_set_limits). Owners and admins change them. */
function LimitsForm({ sb, ws, limits, admin, onSaved }: { sb: SupabaseClient; ws: Workspace; limits: Limits; admin: boolean; onSaved: () => void }) {
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(LIMIT_SPECS.map((x) => [x.key, String(limits[x.key])])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setSaved(false);
    const next = Object.fromEntries(LIMIT_SPECS.map((x) => [x.key, clampLimit(x, draft[x.key] ?? "", limits[x.key])]));
    const { error: err } = await sb.rpc("linkedin_set_limits", { p_ws: ws.id, p_limits: next });
    setBusy(false);
    if (err) return setError("That didn't save. Try again.");
    setSaved(true);
    onSaved();
  };
  return (
    <section className="mb-4">
      <div className="sh">
        <h2>Limits</h2>
      </div>
      <form className="card pad flex flex-col gap-3" onSubmit={save}>
        <p className="hint-s">Midas stays under these on every LinkedIn in this workspace. New accounts start at 5 invites a day and add 2 a day up to the limit. LinkedIn allows at most 25 invites and 80 messages a day here.</p>
        <div className="row2">
          {LIMIT_SPECS.map((x) => (
            <div key={x.key}>
              <label className={label} htmlFor={`li-${x.key}`}>
                {x.label}
                {x.unit ? ` (${x.unit})` : ""}
              </label>
              <input
                id={`li-${x.key}`}
                className={input}
                type="number"
                min={x.min}
                max={x.max}
                disabled={!admin || busy}
                value={draft[x.key] ?? ""}
                onChange={(e) => setDraft((d) => ({ ...d, [x.key]: e.target.value }))}
              />
            </div>
          ))}
        </div>
        {error ? <ErrorText>{error}</ErrorText> : null}
        {saved ? <Notice>Saved. Midas uses the new limits from his next send.</Notice> : null}
        {admin ? (
          <div>
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? "Saving" : "Save limits"}
            </button>
          </div>
        ) : (
          <small className="hint-s">Only owners and admins can change these.</small>
        )}
      </form>
    </section>
  );
}

export function LinkedInSettings({ sb, ws, userId }: { sb: SupabaseClient; ws: Workspace; userId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [again, setAgain] = useState(false);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const admin = can(ws.role, "editSettings");
  const canConnect = can(ws.role, "connectLinkedIn");

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const d = await loadLinkedIn(sb, ws.id);
        if (!live) return;
        setData(d);
        setError("");
      } catch (e) {
        if (live) setError(message(e));
      }
    })();
    return () => {
      live = false;
    };
  }, [sb, ws.id, version]);

  const disconnect = async (a: Account) => {
    setError("");
    setDone("");
    try {
      await callApi(sb, "/api/linkedin/disconnect", { workspaceId: ws.id, accountId: a.id });
      setDone(`${a.display_name || "LinkedIn"} is disconnected. Midas won't use it.`);
      setAgain(false);
      reload();
    } catch (e) {
      setError(message(e));
    }
  };

  const connected = (name: string) => {
    setDone(`Connected as ${name}.`);
    setAgain(false);
    reload();
  };

  if (!data) return error ? <ErrorText>{error}</ErrorText> : null;
  const mine = data.accounts.find((a) => a.user_id === userId) ?? null;
  const showForm = canConnect && (!mine || again || mine.status === "reconnect");
  return (
    <>
      <p className="hint-s mb-3">{WARNING}</p>
      <LiveSwitch sb={sb} ws={ws} on={data.live} admin={admin} onChanged={reload} />
      {done ? <Notice>{done}</Notice> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      {data.accounts.length ? (
        <div className="card list mb-4">
          {data.accounts.map((a) => (
            <AccountRow
              key={a.id}
              a={a}
              who={data.emails.get(a.user_id) || "A teammate"}
              mine={a.user_id === userId}
              canDisconnect={admin || a.user_id === userId}
              onReconnect={() => setAgain(true)}
              onDisconnect={() => disconnect(a)}
            />
          ))}
        </div>
      ) : null}
      {data.accounts.length ? <LimitsForm key={JSON.stringify(data.limits)} sb={sb} ws={ws} limits={data.limits} admin={admin} onSaved={reload} /> : null}
      {!data.accounts.length && !canConnect ? (
        <section className="card">
          <Empty title="No LinkedIn connected">Editors and admins can connect their own LinkedIn here.</Empty>
        </section>
      ) : null}
      {showForm ? (
        <section>
          <div className="sh">
            <h2>{mine ? "Connect your LinkedIn again" : "Connect your LinkedIn"}</h2>
          </div>
          <ConnectForm sb={sb} ws={ws} again={Boolean(mine)} onDone={connected} />
        </section>
      ) : null}
    </>
  );
}
