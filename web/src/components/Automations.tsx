"use client";

// The Automations tab: everything Telos does by itself, in one list. Flows start when something happens in an app
// (src/lib/automations, on our own Activepieces through POST /api/automations). Schedules are jobs Telos does on set
// days and times (the routines table, read and changed as the signed-in person, so row level security decides).
// The box on top starts a chat that builds one. A row opens its screen (AutomationPanel.tsx). App logins used only by
// flows are saved in the workspace's own Activepieces project, never here.

import type { SupabaseClient } from "@supabase/supabase-js";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { runWord, shownIn, whenAgo, type AutomationView as View } from "@/lib/automationWords";
import { isAppId } from "@/lib/composio/catalog";
import { cleanRoutine, daysText, DEFAULT_DAYS, DEFAULT_TIME, MAX_ROUTINES, timeText, type Routine } from "@/lib/routines";
import { can } from "@/lib/workspace";
import { recall } from "@/lib/kept";
import { useKept } from "./useKept";
import { AutomationView, ROUTINE_COLUMNS, ScheduleFields, type AutomationRef, type Flow } from "./AutomationPanel";
import { Logos } from "./Home";
import { Icon } from "./icons";
import { callApi, message } from "./nav";
import type { Workspace } from "./Settings";
import { Drawer, Empty, ErrorText, input, label, PageHead, Switch } from "./ui";

type FlowRow = Flow & { lastRun: { status: string; at: string } | null };
type Login = { id: string; externalId: string; app: string; name: string; status: string };
type App = { app: string; name: string; description: string; logo: string; oauthReady: boolean; auth: string[] };
type Field = { key: string; label: string; secret: boolean; required: boolean; help: string; choices: string[] };
type Form = { app: string; name: string; logo: string; kind: "fields" | "oauth" | "none" | "unsupported" | "integrations"; help: string; fields: Field[] };
type Note = { ok: boolean; text: string };

/** The longest reason from the address that is shown. */
const MAX_REASON = 200;
const TOAST_MS = 6000;
/** Jobs to start from. Each one starts a chat, where Telos asks what's missing and builds it. */
const IDEAS = [
  { icon: "mail", title: "Sort my inbox each morning", ask: "Every weekday at 8 AM, look at my inbox and list what needs a reply." },
  { icon: "team", title: "Follow up with new leads", ask: "When a new form entry comes in, add the lead to my list and draft a reply for me." },
  { icon: "chart", title: "Send me a weekly report", ask: "Every Friday at 4 PM, write me a report on how the week went." },
  { icon: "message", title: "Plan next week's posts", ask: "Every Thursday at 10 AM, draft 3 posts for next week and leave them for my approval." },
] as const;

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
    if (c === "done") setNote({ ok: true, text: "Connected. Telos can use it in your automations now." });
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

type Overview = { on: boolean; flows: FlowRow[]; logins: Login[] };
type Row = { ref: AutomationRef; name: string; on: boolean; what: string; last: string; apps: string[] };

export function AutomationsPage({ sb, ws, onStart, onRun }: { sb: SupabaseClient; ws: Workspace; onStart: (text: string) => void; onRun: (r: { id: string; title: string; instruction: string }) => void }) {
  const admin = can(ws.role, "connectApps");
  const editor = can(ws.role, "editRoutines");
  const [data, setData] = useState<Overview | null>(() => recall<Overview>(`automations:${ws.id}`));
  useKept(`automations:${ws.id}`, data);
  const [schedules, setSchedules] = useState<Routine[] | null>(() => recall<Routine[]>(`routines:${ws.id}`));
  useKept(`routines:${ws.id}`, schedules);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [connecting, setConnecting] = useState<string | null>(null);
  const [open, setOpen] = useState<AutomationRef | null>(null);
  const [adding, setAdding] = useState(false);
  const [view, setView] = useState<View>("all");
  const [text, setText] = useState("");
  const address = useAddress();

  // The two lists load on their own, so schedules show even while the automations server can't be reached.
  const load = useCallback(async () => {
    const [flows, rows] = await Promise.allSettled([
      callApi<Overview>(sb, "/api/automations", { workspaceId: ws.id, action: "overview" }),
      sb.from("routines").select(ROUTINE_COLUMNS).eq("workspace_id", ws.id).order("created_at"),
    ]);
    if (flows.status === "fulfilled") setData(flows.value);
    if (rows.status === "fulfilled" && !rows.value.error) setSchedules((rows.value.data ?? []) as Routine[]);
    setError(flows.status === "rejected" ? message(flows.reason) : rows.status === "rejected" || rows.value.error ? "We couldn't load your schedules. Try again." : "");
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

  async function act(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError("");
    try {
      await fn();
      await load();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }
  const turn = (r: Row, on: boolean) =>
    act(r.ref.id, async () => {
      if (r.ref.ref === "flow") return callApi(sb, "/api/automations", { workspaceId: ws.id, action: on ? "turn_on" : "turn_off", flowId: r.ref.id });
      const { error: e } = await sb.from("routines").update({ enabled: on }).eq("id", r.ref.id).eq("workspace_id", ws.id);
      if (e) throw e;
    });
  const closeOpen = useCallback(() => setOpen(null), []);
  const closeForm = useCallback(() => setAdding(false), []);
  const closeConnect = useCallback(() => setConnecting(null), []);

  const rows: Row[] = [
    ...(data?.flows ?? []).map((f) => ({
      ref: { ref: "flow" as const, id: f.id },
      name: f.name,
      on: f.on,
      what: [f.trigger?.label || f.trigger?.app, ...f.steps.map((s) => s.label || s.app)].filter(Boolean).join(" → "),
      last: f.lastRun ? `${runWord(f.lastRun.status)} ${whenAgo(f.lastRun.at)}` : "Hasn't run yet",
      apps: [...new Set([f.trigger?.app, ...f.steps.map((s) => s.app)])].filter((a): a is string => isAppId(a)),
    })),
    ...(schedules ?? []).map((r) => ({
      ref: { ref: "schedule" as const, id: r.id },
      name: r.title,
      on: r.enabled,
      what: `${daysText(r.days)} at ${timeText(r.at_time)}`,
      last: r.last_note ?? (r.last_run_at ? `Ran ${whenAgo(r.last_run_at)}` : "Hasn't run yet"),
      apps: [],
    })),
  ];
  const shown = shownIn(rows, view);
  const loaded = data !== null || schedules !== null;
  const start = (t: string) => t.trim() && onStart(t.trim());

  return (
    <>
      <PageHead title="Automations" sub="Tell Telos about a job you keep repeating. It builds the automation, and you turn it on.">
        {editor && schedules && schedules.length < MAX_ROUTINES ? (
          <button type="button" className="btn" onClick={() => setAdding(true)}>
            <Icon name="plus" small />
            New schedule
          </button>
        ) : null}
      </PageHead>
      {address.note ? <p className={address.note.ok ? "hint-s" : "err"}>{address.note.text}</p> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}

      {can(ws.role, "chat") ? (
        <section className="au-new">
          <form
            className="composer down"
            onSubmit={(e) => {
              e.preventDefault();
              start(text);
            }}
          >
            <label className="sr" htmlFor="au-new">
              What should Telos automate?
            </label>
            <textarea
              id="au-new"
              rows={2}
              value={text}
              placeholder="When a form comes in, add the lead to my CRM and email me"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                start(text);
              }}
            />
            <div className="au-send">
              <button type="submit" className="btn primary" disabled={!text.trim()}>
                Build it
              </button>
            </div>
          </form>
          <div className="au-ideas">
            {IDEAS.map((i) => (
              <button key={i.title} type="button" className="mono-chip" onClick={() => start(i.ask)}>
                <Icon name={i.icon} small />
                {i.title}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {rows.length ? (
        <div className="seg" role="tablist" aria-label="Show">
          {(["all", "on", "off"] as const).map((v) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)}>
              {v === "all" ? "All" : v === "on" ? "On" : "Off"} <span className="seg-n">{shownIn(rows, v).length}</span>
            </button>
          ))}
        </div>
      ) : null}
      <div className="card list mt-4">
        {!loaded && !error ? <div className="empty loading">Loading...</div> : null}
        {loaded && !rows.length ? (
          <Empty art="dominoes" title="No automations yet">
            Describe one above, or pick an idea to start from.
          </Empty>
        ) : null}
        {loaded && rows.length && !shown.length ? <Empty art="clock" title={view === "on" ? "Nothing is on" : "Nothing is off"} /> : null}
        {shown.map((r) => (
          <div key={r.ref.id} className="row rt-row">
            <button type="button" className="au-row" onClick={() => setOpen(r.ref)}>
              {r.apps.length ? <Logos ids={r.apps.slice(0, 3)} /> : <span className="lg-img"><Icon name={r.ref.ref === "flow" ? "bolt" : "clock"} /></span>}
              <span className="main">
                <b className="wrap">{r.name}</b>
                <small className="wrap">{r.what}</small>
                <small className="wrap text-ink-4">{r.last}</small>
              </span>
            </button>
            {editor ? (
              <span className="rt-act">
                <Switch on={r.on} disabled={busy === r.ref.id} label={`${r.name} on or off`} onChange={(on) => void turn(r, on)} />
              </span>
            ) : (
              <span className={`status${r.on ? "" : " idle"}`}>{r.on ? "On" : "Off"}</span>
            )}
          </div>
        ))}
      </div>
      {data && !data.on ? <p className="hint-s mt-4">Automations between apps aren&apos;t set up on this server yet. Schedules work now.</p> : null}

      {data?.on ? (
      <section className="card pad mt-6">
        <div className="sh">
          <h2>App logins</h2>
          {admin ? (
            <button type="button" className="btn sm" onClick={() => setConnecting("")}>
              <Icon name="plus" small />
              Connect an app
            </button>
          ) : null}
        </div>
        <p className="hint-s">
          Telos can already use the apps on your{" "}
          <Link className="link" href="/integrations">
            Integrations page
          </Link>
          . The logins here are extra ones, used in your automations only.
        </p>
        {!data.logins.length ? <p className="hint-s mt-4">No apps are logged in yet.</p> : null}
        {data.logins.length ? (
          <ul className="mt-4 flex flex-col gap-3">
            {data.logins.map((l) => (
              <li key={l.id} className="flex items-center gap-3">
                <span className="min-w-0 flex-1">
                  <b className="block text-[14px]">{l.name}</b>
                  <small className="text-[12.5px] text-ink-4">{l.status === "ACTIVE" ? "Working" : "Needs a new login"}</small>
                </span>
                {admin ? (
                  <button type="button" className="btn sm" disabled={busy === l.id} onClick={() => void act(l.id, () => callApi(sb, "/api/automations", { workspaceId: ws.id, action: "disconnect", id: l.id }))}>
                    {busy === l.id ? "Removing" : "Remove"}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </section>
      ) : null}

      <Drawer open={open !== null} title={open?.ref === "schedule" ? "Schedule" : "Automation"} onClose={closeOpen}>
        {open ? (
          <div className="au-in">
            <AutomationView
              sb={sb}
              ws={ws}
              item={open}
              onRun={onRun}
              onChanged={(gone) => {
                if (gone) setOpen(null);
                void load();
              }}
            />
          </div>
        ) : null}
      </Drawer>
      <Drawer open={adding} title="New schedule" onClose={closeForm}>
        <NewSchedule
          sb={sb}
          ws={ws}
          onSaved={() => {
            setAdding(false);
            void load();
          }}
        />
      </Drawer>
      <Drawer open={connecting !== null} title="Connect an app" onClose={closeConnect}>
        {connecting !== null ? (
          <ConnectApp
            sb={sb}
            ws={ws}
            start={connecting}
            onDone={() => {
              setConnecting(null);
              address.setNote({ ok: true, text: "Connected. Telos can use it in your automations now." });
              void load();
            }}
          />
        ) : null}
      </Drawer>
    </>
  );
}

/** A schedule made by hand, for people who'd rather fill in a form. */
function NewSchedule({ sb, ws, onSaved }: { sb: SupabaseClient; ws: Workspace; onSaved: () => void }) {
  const [f, setF] = useState({ title: "", instruction: "", days: DEFAULT_DAYS, at_time: DEFAULT_TIME });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const c = cleanRoutine(f);
    if (!c.ok) return setError(c.error);
    setBusy(true);
    setError("");
    const { error: x } = await sb.from("routines").insert({ workspace_id: ws.id, ...c.value });
    setBusy(false);
    if (x) return setError(message(x));
    onSaved();
  }
  return (
    <form onSubmit={save}>
      <ScheduleFields value={f} onChange={setF} id="new" />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <button type="submit" className="btn primary" disabled={busy}>
        {busy ? "Saving..." : "Save and turn on"}
      </button>
    </form>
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
            <p className="hint-s">Connect {form.name} once on the Integrations page, and Telos can use it everywhere.</p>
            <Link className="btn self-start" href="/integrations">
              Open Integrations
            </Link>
          </>
        ) : null}
        {form.kind === "none" ? <p className="hint-s">This app needs no login. Connect it so Telos can use it.</p> : null}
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
