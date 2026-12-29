"use client";

// Jobs that start when something happens in an app, called automations in the code: what Archon built to link the
// business's apps (src/lib/automations), on our own Activepieces. The list on the Jobs page (Jobs.tsx) with on and off
// and the last run, the extra app logins they use, and Connect an app in a side sheet. App logins are saved in the workspace's own Activepieces project, never here. Everything goes
// through POST /api/automations, which reaches Activepieces only as this workspace.

import type { SupabaseClient } from "@supabase/supabase-js";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ago } from "@/lib/home";
import { can } from "@/lib/workspace";
import { recall } from "@/lib/kept";
import { useKept } from "./useKept";
import { Icon } from "./icons";
import { callApi, message } from "./nav";
import type { Workspace } from "./Settings";
import { Drawer, Empty, ErrorText, input, label, Switch } from "./ui";

type Step = { name: string; app: string; action: string; label: string };
type Flow = { id: string; name: string; on: boolean; unpublishedChanges: boolean; trigger: Step | null; steps: Step[]; lastRun: { status: string; at: string } | null };
type Login = { id: string; externalId: string; app: string; name: string; status: string };
type App = { app: string; name: string; description: string; logo: string; oauthReady: boolean; auth: string[] };
type Field = { key: string; label: string; secret: boolean; required: boolean; help: string; choices: string[] };
type Form = { app: string; name: string; logo: string; kind: "fields" | "oauth" | "none" | "unsupported" | "integrations"; help: string; fields: Field[] };
type Note = { ok: boolean; text: string };

const RUN_WORDS: Record<string, string> = { SUCCEEDED: "worked", FAILED: "failed", RUNNING: "running", QUEUED: "waiting to run", TIMEOUT: "took too long", PAUSED: "paused" };
/**
 * Underscores in a run status, read as spaces. Matches the "_" in "TIMED_OUT", nothing in "FAILED".
 * https://regex101.com/?flavor=javascript&regex=_&testString=TIMED_OUT%0AFAILED
 */
const UNDERSCORES = /_/g;
const runWord = (s: string) => RUN_WORDS[s] ?? s.toLowerCase().replace(UNDERSCORES, " ");
/** The longest reason from the address that is shown. */
const MAX_REASON = 200;
const TOAST_MS = 6000;
export const AUTOMATION_ASK = "Connect my apps so work happens on its own. For example: when a form comes in, add the lead to my CRM and email me.";

/** The app to open (?connect=gmail) or the line the way back from a sign-in page left, read once and then cleared. */
function useAddress(): { open: string | null; note: Note | null; setNote: (n: Note | null) => void } {
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const c = q.get("connect");
    if (!c) return;
    // Reading the address once on first render is the point of this effect.
    /* eslint-disable react-hooks/set-state-in-effect */
    if (c === "done") setNote({ ok: true, text: "Connected. Archon can use it in your jobs now." });
    else if (c === "error") setNote({ ok: false, text: (q.get("reason") ?? "That didn't work. Try again.").slice(0, MAX_REASON) });
    else setOpen(c);
    /* eslint-enable react-hooks/set-state-in-effect */
    window.history.replaceState(null, "", window.location.pathname);
  }, []);
  useEffect(() => {
    if (!note?.ok) return;
    const t = setTimeout(() => setNote(null), TOAST_MS);
    return () => clearTimeout(t);
  }, [note]);
  return { open, note, setNote };
}

/** The list. `onAsk` opens a chat with Archon; without it this person can't chat. */
export function AutomationJobs({ sb, ws, onAsk }: { sb: SupabaseClient; ws: Workspace; onAsk?: () => void }) {
  const admin = can(ws.role, "connectApps");
  const editor = can(ws.role, "approve");
  const [data, setData] = useState<{ on: boolean; flows: Flow[]; logins: Login[] } | null>(() => recall<{ on: boolean; flows: Flow[]; logins: Login[] }>(`automations:${ws.id}`));
  useKept(`automations:${ws.id}`, data);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [connecting, setConnecting] = useState<string | null>(null);
  const address = useAddress();

  const load = useCallback(async () => {
    try {
      setData(await callApi<{ on: boolean; flows: Flow[]; logins: Login[] }>(sb, "/api/automations", { workspaceId: ws.id, action: "overview" }));
      setError("");
    } catch (e) {
      setError(message(e));
    }
  }, [sb, ws.id]);
  useEffect(() => {
    // Loads once when the page opens; setState happens after the request, not during render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  useEffect(() => {
    // Opening the app the address asked for (?connect=gmail), once.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (address.open && admin) setConnecting(address.open);
  }, [address.open, admin]);

  async function act(key: string, body: Record<string, unknown>) {
    setBusy(key);
    setError("");
    try {
      await callApi(sb, "/api/automations", { workspaceId: ws.id, ...body });
      await load();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }

  return (
    <section className={data && !data.flows.length ? "" : "wide"} aria-label="When something happens">
      <div className="sh">
        <h2>
          <Icon name="bolt" small />
          When something happens
        </h2>
      </div>
      {address.note ? <p className={address.note.ok ? "hint-s" : "err"}>{address.note.text}</p> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      {data && !data.on ? <p className="hint-s">These jobs aren&apos;t set up on this server yet. Check back soon.</p> : null}

      <div className="card list">
        {data && !data.flows.length ? (
          <Empty art="dominoes" title="Starts by itself">
            <p>When a form comes in, the lead goes into your CRM and you get an email.</p>
            {onAsk && data.on ? (
              <button type="button" className="btn mt-4" onClick={onAsk}>
                Ask Archon
              </button>
            ) : null}
          </Empty>
        ) : null}
        {(data?.flows ?? []).map((f) => (
            <div key={f.id} className="row rt-row">
              <span className="main">
                <b className="wrap">{f.name}</b>
                <small className="wrap">
                  {[f.trigger?.label || f.trigger?.app, ...f.steps.map((s) => s.label || s.app)].filter(Boolean).join(" → ")}
                </small>
                <small className="wrap text-ink-4">
                  {f.lastRun ? `Last run ${runWord(f.lastRun.status)} ${ago(f.lastRun.at)}.` : "Hasn't run yet."}
                  {f.unpublishedChanges ? " Has changes that aren't live yet." : ""}
                </small>
              </span>
              {editor ? (
                <span className="rt-act">
                  <Switch on={f.on} disabled={busy === f.id} label={`${f.name} on or off`} onChange={(on) => void act(f.id, { action: on ? "turn_on" : "turn_off", flowId: f.id })} />
                </span>
              ) : (
                <span className={`status${f.on ? "" : " idle"}`}>{f.on ? "On" : "Off"}</span>
              )}
            </div>
          ))}
      </div>

      {data && (data.flows.length || data.logins.length) ? (
      <div className="card pad mt-6">
        <div className="sh">
          <h2>Extra app logins</h2>
          {admin && data?.on ? (
            <button type="button" className="btn sm" onClick={() => setConnecting("")}>
              <Icon name="plus" small />
              Connect an app
            </button>
          ) : null}
        </div>
        <p className="hint-s">
          Archon can already use the apps on your{" "}
          <Link className="link" href="/integrations">
            Integrations page
          </Link>
          . The logins here are extra ones, used by these jobs only.
        </p>
        {data && !data.logins.length ? <p className="hint-s mt-4">No apps are logged in yet.</p> : null}
        {data && data.logins.length ? (
          <ul className="mt-4 flex flex-col gap-3">
            {data.logins.map((l) => (
              <li key={l.id} className="flex items-center gap-3">
                <span className="min-w-0 flex-1">
                  <b className="block text-[14px]">{l.name}</b>
                  <small className="text-[12.5px] text-ink-4">{l.status === "ACTIVE" ? "Working" : "Needs a new login"}</small>
                </span>
                {admin ? (
                  <button type="button" className="btn sm" disabled={busy === l.id} onClick={() => void act(l.id, { action: "disconnect", id: l.id })}>
                    {busy === l.id ? "Removing" : "Remove"}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      ) : null}

      <Drawer open={connecting !== null} title="Connect an app" onClose={() => setConnecting(null)}>
        {connecting !== null ? (
          <ConnectApp
            sb={sb}
            ws={ws}
            start={connecting}
            onDone={() => {
              setConnecting(null);
              address.setNote({ ok: true, text: "Connected. Archon can use it in your jobs now." });
              void load();
            }}
          />
        ) : null}
      </Drawer>
    </section>
  );
}

function ConnectApp({ sb, ws, start, onDone }: { sb: SupabaseClient; ws: Workspace; start: string; onDone: () => void }) {
  const [q, setQ] = useState("");
  const [apps, setApps] = useState<App[] | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const pick = useCallback(
    async (app: string) => {
      setError("");
      setAnswers({});
      try {
        setForm((await callApi<{ form: Form }>(sb, "/api/automations", { workspaceId: ws.id, action: "form", app })).form);
      } catch (e) {
        setError(message(e));
      }
    },
    [sb, ws.id],
  );
  useEffect(() => {
    // Opening the app the chat asked for, once.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (start) void pick(start);
  }, [start, pick]);
  useEffect(() => {
    if (form) return;
    const t = setTimeout(async () => {
      try {
        setApps((await callApi<{ apps: App[] }>(sb, "/api/automations", { workspaceId: ws.id, action: "apps", q })).apps);
      } catch (e) {
        setError(message(e));
      }
    }, SEARCH_WAIT_MS);
    return () => clearTimeout(t);
  }, [sb, ws.id, q, form]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    setError("");
    try {
      if (form.kind === "oauth") {
        const { url } = await callApi<{ url: string }>(sb, "/api/automations", { workspaceId: ws.id, action: "oauth", app: form.app });
        window.location.assign(url);
        return;
      }
      await callApi(sb, "/api/automations", { workspaceId: ws.id, action: "connect", app: form.app, answers });
      onDone();
    } catch (x) {
      setError(message(x));
    } finally {
      setBusy(false);
    }
  }

  if (form) {
    return (
      <form className="flex flex-col gap-4" onSubmit={save}>
        <button type="button" className="link-u self-start text-[12.5px]" onClick={() => setForm(null)}>
          Back to all apps
        </button>
        <b className="text-[15px]">{form.name}</b>
        {form.kind === "unsupported" ? <p className="hint-s">This app&apos;s login isn&apos;t ready here yet. Morning Telos needs to set it up first.</p> : null}
        {form.kind === "integrations" ? (
          <>
            <p className="hint-s">Connect {form.name} once on the Integrations page, and your whole team can use it. Archon can too.</p>
            <Link className="btn self-start" href="/integrations">
              Open Integrations
            </Link>
          </>
        ) : null}
        {form.kind === "none" ? <p className="hint-s">This app needs no login. Connect it so Archon can use it.</p> : null}
        {form.kind === "oauth" ? <p className="hint-s">You sign in on {form.name}&apos;s own page. Your password never comes here.</p> : null}
        {form.help && form.kind === "fields" ? <p className="hint-s whitespace-pre-line">{form.help}</p> : null}
        {form.kind === "fields"
          ? form.fields.map((f) => (
              <label key={f.key} className="flex flex-col gap-1">
                <span className={label}>
                  {f.label}
                  {f.required ? "" : " (optional)"}
                </span>
                {f.choices.length ? (
                  <select className={input} value={answers[f.key] ?? ""} onChange={(e) => setAnswers({ ...answers, [f.key]: e.target.value })}>
                    <option value="">Pick one</option>
                    {f.choices.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input className={input} type={f.secret ? "password" : "text"} autoComplete="off" value={answers[f.key] ?? ""} onChange={(e) => setAnswers({ ...answers, [f.key]: e.target.value })} />
                )}
                {f.help ? <small className="text-[12px] text-ink-4">{f.help}</small> : null}
              </label>
            ))
          : null}
        {error ? <ErrorText>{error}</ErrorText> : null}
        {form.kind !== "unsupported" && form.kind !== "integrations" ? (
          <button type="submit" className="btn self-start" disabled={busy}>
            {busy ? "Connecting" : SUBMIT[form.kind](form.name)}
          </button>
        ) : null}
      </form>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <input className={input} placeholder="Search apps, like HubSpot or Google Sheets" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search apps" />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <ul className="flex flex-col gap-1">
        {(apps ?? []).map((a) => (
          <li key={a.app}>
            <button type="button" className="row w-full text-left" onClick={() => void pick(a.app)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {a.logo ? <img src={a.logo} alt="" width={24} height={24} className="shrink-0 rounded" /> : null}
              <span className="main min-w-0">
                <b className="wrap">{a.name}</b>
                <small className="wrap">{a.description}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {apps && !apps.length ? <p className="hint-s">No apps match. Try another word.</p> : null}
    </div>
  );
}
const SEARCH_WAIT_MS = 250;
const SUBMIT: Record<Exclude<Form["kind"], "integrations">, (name: string) => string> = { oauth: (n) => `Sign in with ${n}`, fields: () => "Connect", none: () => "Connect", unsupported: () => "Connect" };
