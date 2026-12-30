"use client";

// One automation's screen. It opens beside the chat when Telos builds or changes one, and in a side sheet from the
// Automations tab. Two kinds: a flow (starts when something happens in an app, on our Activepieces through POST
// /api/automations) and a schedule (a job Telos does on set days and times, the routines table). Each shows what
// starts it, what it does, a test, its last runs and the on and off switch.

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";
import { appLogo, isAppId } from "@/lib/composio/catalog";
import { cleanRoutine, DAYS, daysText, timeText, type Routine } from "@/lib/routines";
import { appWord, runWord, stepWord, whenAgo } from "@/lib/automationWords";
import { can } from "@/lib/workspace";
import { openConnectTab, useAppsList } from "./connectOpen";
import { Icon } from "./icons";
import { callApi, message, navigate } from "./nav";
import type { Workspace } from "./Settings";
import { ErrorText, input, label, Switch } from "./ui";

export type AutomationRef = { ref: "flow" | "schedule"; id: string };
type Step = { name: string; app: string; action: string; label: string; kit?: boolean };
export type Flow = { id: string; name: string; on: boolean; unpublishedChanges: boolean; trigger: Step | null; steps: Step[] };
type Run = { id: string; status: string; started: string; test: boolean };
type TestStep = { step: string; status: string; output: string };
type RunNow = (r: { id: string; title: string; instruction: string }) => void;

export const ROUTINE_COLUMNS = "id, agent, title, instruction, days, at_time, enabled, last_run_at, last_note, last_thread_id";

type Props = {
  sb: SupabaseClient;
  ws: Workspace;
  item: AutomationRef;
  /** Goes up when Telos changes it, so the screen reads it again. */
  version?: number;
  /** After a change here, so the list behind it reads again. gone: it was deleted. */
  onChanged?: (gone?: boolean) => void;
  onRun?: RunNow;
};

/** The screen beside the chat, with its own frame. On a phone it covers the page. */
export function AutomationPanel({ onClose, busy, onAsk, ...p }: Props & { onClose: () => void; busy: boolean; onAsk?: (text: string) => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <aside className="au-screen" aria-label="Automation">
      <div className="au-bar">
        <span className="mono-chip">
          <Icon name={p.item.ref === "flow" ? "bolt" : "clock"} small />
          {p.item.ref === "flow" ? "Automation" : "Schedule"}
        </span>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="au-in">
        <AutomationView {...p} onChanged={(gone) => (gone ? onClose() : undefined)} />
        {onAsk ? <p className="au-tip">{busy ? "Telos is working on it..." : "Want something different? Say so in the chat, and Telos changes it here."}</p> : null}
      </div>
    </aside>
  );
}

export function AutomationView(p: Props) {
  return p.item.ref === "flow" ? <FlowView {...p} /> : <ScheduleView {...p} />;
}

// ─────────────── when something happens in an app ───────────────

function FlowView({ sb, ws, item, version = 0, onChanged }: Props) {
  const editor = can(ws.role, "approve");
  const admin = can(ws.role, "connectApps");
  const apps = useAppsList(sb, ws.id);
  const [d, setD] = useState<{ flow: Flow; runs: Run[] } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [asking, setAsking] = useState<"test" | "delete" | null>(null);
  const [test, setTest] = useState<{ ok: boolean; steps: TestStep[] } | null>(null);

  const call = useCallback(<T,>(body: Record<string, unknown>) => callApi<T>(sb, "/api/automations", { workspaceId: ws.id, flowId: item.id, ...body }), [sb, ws.id, item.id]);
  const load = useCallback(async () => {
    try {
      setD(await call<{ flow: Flow; runs: Run[] }>({ action: "flow" }));
      setError("");
    } catch (e) {
      setError(message(e));
    }
  }, [call]);
  useEffect(() => {
    // Reads the automation when the screen opens and after each change Telos makes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, version]);
  // An app is connected in another tab: look again when this one comes back.
  const reloadApps = apps.load;
  useEffect(() => {
    const again = () => document.visibilityState === "visible" && void reloadApps();
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [reloadApps]);

  async function act(name: string, fn: () => Promise<void>) {
    setBusy(name);
    setError("");
    setAsking(null);
    try {
      await fn();
    } catch (e) {
      setError(message(e));
    }
    setBusy("");
  }
  const turn = (on: boolean) =>
    act("turn", async () => {
      await call({ action: on ? "turn_on" : "turn_off" });
      await load();
      onChanged?.();
    });
  const runTest = () =>
    act("test", async () => {
      setTest(null);
      setTest(await call<{ ok: boolean; steps: TestStep[] }>({ action: "test" }));
      await load();
    });
  const remove = () =>
    act("delete", async () => {
      await call({ action: "delete" });
      onChanged?.(true);
    });

  if (!d) return error ? <ErrorText>{error}</ErrorText> : <div className="empty loading">Loading...</div>;
  const { flow, runs } = d;
  const steps = [...(flow.trigger ? [flow.trigger] : []), ...flow.steps];
  // Only steps that use an app from the Integrations page. Any other app's login was checked when Telos built this.
  const missing = [...new Set(steps.filter((s) => s.kit).map((s) => s.app))].filter((a) => apps.list?.on && apps.list.connections.find((c) => c.toolkit === a)?.status !== "active");
  const result = (name: string) => test?.steps.find((s) => s.step === name);

  return (
    <>
      <div className="au-h">
        <h2>{flow.name}</h2>
        <span className={`status${flow.on ? "" : " idle"}`}>{flow.on ? "On" : "Off"}</span>
      </div>
      {flow.unpublishedChanges ? <p className="hint-s">It has changes that aren&apos;t live yet. Turn it off and on again to use them.</p> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      <ol className="au-steps">
        {steps.map((s, i) => {
          const r = result(s.name);
          return (
            <li key={s.name}>
              <span className="au-n">{i + 1}</span>
              <div className="au-step">
                {isAppId(s.app) ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={appLogo(s.app)} alt="" width={28} height={28} className="lg-img" />
                ) : (
                  <span className="lg-img">
                    <Icon name={i ? "bolt" : "play"} />
                  </span>
                )}
                <span className="main">
                  <small>{i === 0 && flow.trigger ? "When this happens" : "Then"} · {appWord(s.app)}</small>
                  <b className="wrap">{s.label || s.action}</b>
                  {r ? <small className={`wrap ${r.status === "SUCCEEDED" ? "au-ok" : "au-bad"}`}>{stepWord(r)}</small> : null}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
      {missing.map((a) => (
        <div key={a} className="au-need">
          <span className="main">{appWord(a)} needs to be connected first.</span>
          {admin ? (
            <button type="button" className="btn sm" onClick={() => act("connect", () => openConnectTab(sb, ws.id, a))}>
              Connect
            </button>
          ) : (
            <small>Ask an owner or admin.</small>
          )}
        </div>
      ))}
      {editor ? (
        <div className="au-act">
          <button type="button" className={`btn${flow.on ? "" : " primary"}`} disabled={Boolean(busy) || (!flow.on && missing.length > 0)} onClick={() => void turn(!flow.on)}>
            {busy === "turn" ? "One moment..." : flow.on ? "Turn off" : "Turn on"}
          </button>
          <button type="button" className="btn" disabled={Boolean(busy) || !flow.steps.length || missing.length > 0} onClick={() => setAsking("test")}>
            {busy === "test" ? "Testing..." : "Test it"}
          </button>
          <button type="button" className="icon-btn" aria-label="Delete automation" title="Delete automation" disabled={Boolean(busy)} onClick={() => setAsking("delete")}>
            <Icon name="trash" small />
          </button>
        </div>
      ) : (
        <p className="hint-s">An editor, admin or the owner can turn this on.</p>
      )}
      {asking ? (
        <Confirm
          text={asking === "test" ? "A test runs every step once, for real. If a step sends an email or adds a record, it really does." : "This deletes the automation and its history for good."}
          yes={asking === "test" ? "Run the test" : "Delete"}
          danger={asking === "delete"}
          onYes={() => void (asking === "test" ? runTest() : remove())}
          onNo={() => setAsking(null)}
        />
      ) : null}
      {test ? <p className={test.ok ? "au-ok" : "au-bad"} role="status">{test.ok ? flow.on ? "The test worked." : "The test worked. It's ready to turn on." : "The test stopped at a step that didn't work. Tell Telos, and it will look into it."}</p> : null}
      <h3 className="au-sub">Last runs</h3>
      {runs.length ? (
        <ul className="au-runs">
          {runs.map((r) => (
            <li key={r.id}>
              <span className={r.status === "FAILED" ? "au-bad" : ""}>{runWord(r.status)}</span>
              {r.test ? <span className="tag">Test</span> : null}
              <small>{whenAgo(r.started)}</small>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint-s">It hasn&apos;t run yet.</p>
      )}
    </>
  );
}

// ─────────────── on set days and times ───────────────

function ScheduleView({ sb, ws, item, version = 0, onChanged, onRun }: Props) {
  const editor = can(ws.role, "editRoutines");
  const [row, setRow] = useState<Routine | null>(null);
  const [f, setF] = useState<Pick<Routine, "title" | "instruction" | "days" | "at_time"> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);

  const load = useCallback(async () => {
    const { data, error: e } = await sb.from("routines").select(ROUTINE_COLUMNS).eq("workspace_id", ws.id).eq("id", item.id).maybeSingle();
    if (e) return setError("We couldn't load this schedule. Try again.");
    if (!data) return setError("This schedule isn't here anymore.");
    const r = data as Routine;
    setError("");
    setRow(r);
    setF({ title: r.title, instruction: r.instruction, days: r.days, at_time: r.at_time });
  }, [sb, ws.id, item.id]);
  useEffect(() => {
    // Reads the schedule when the screen opens and after each change Telos makes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, version]);

  if (!row || !f) return error ? <ErrorText>{error}</ErrorText> : <div className="empty loading">Loading...</div>;
  const dirty = f.title !== row.title || f.instruction !== row.instruction || f.at_time !== row.at_time || f.days.join() !== row.days.join();

  async function save(patch: Record<string, unknown>) {
    setBusy(true);
    setError("");
    const { error: e } = await sb.from("routines").update(patch).eq("id", item.id).eq("workspace_id", ws.id);
    if (e) setError(message(e));
    else {
      await load();
      onChanged?.();
    }
    setBusy(false);
  }
  /** Saves what changed in the form too, so the switch never turns on something other than what is on screen. */
  const saveForm = (more: Record<string, unknown> = {}) => {
    const c = cleanRoutine(f);
    if (!c.ok) return setError(c.error);
    void save({ title: c.value.title, instruction: c.value.instruction, days: c.value.days, at_time: c.value.at_time, ...more });
  };
  async function remove() {
    const { error: e } = await sb.from("routines").delete().eq("id", item.id).eq("workspace_id", ws.id);
    if (e) return setError(message(e));
    onChanged?.(true);
  }

  return (
    <>
      <div className="au-h">
        <h2>{row.title}</h2>
        {editor ? <Switch on={row.enabled} disabled={busy} label={`${row.title} on or off`} onChange={(on) => saveForm({ enabled: on })} /> : <span className={`status${row.enabled ? "" : " idle"}`}>{row.enabled ? "On" : "Off"}</span>}
      </div>
      <p className="hint-s">
        {row.enabled ? "On" : "Off"}. {daysText(row.days)} at {timeText(row.at_time)}, {ws.timezone.replace(/_/g, " ")} time.
      </p>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <fieldset className="au-form" disabled={!editor || busy}>
        <ScheduleFields value={f} onChange={setF} id="au" />
      </fieldset>
      {editor ? (
        <div className="au-act">
          {dirty ? (
            <button type="button" className="btn primary" disabled={busy} onClick={() => saveForm()}>
              Save changes
            </button>
          ) : !row.enabled ? (
            <button type="button" className="btn primary" disabled={busy} onClick={() => saveForm({ enabled: true })}>
              Turn on
            </button>
          ) : null}
          {onRun ? (
            <button type="button" className="btn" disabled={busy || dirty} onClick={() => onRun(row)}>
              Run it now
            </button>
          ) : null}
          <button type="button" className="icon-btn" aria-label="Delete schedule" title="Delete schedule" onClick={() => setAsking(true)}>
            <Icon name="trash" small />
          </button>
        </div>
      ) : null}
      {asking ? <Confirm text="This deletes the schedule for good. The chats from past runs stay." yes="Delete" danger onYes={() => void remove()} onNo={() => setAsking(false)} /> : null}
      <h3 className="au-sub">Last run</h3>
      <p className="hint-s">{row.last_run_at ? `It ran ${whenAgo(row.last_run_at)}.` : "It hasn't run yet."}</p>
      {row.last_note ? <p className="rt-note">{row.last_note}</p> : null}
      {row.last_thread_id ? (
        <button type="button" className="link-u self-start" onClick={() => navigate(`/chat/${row.last_thread_id}`)}>
          Open the last run
        </button>
      ) : null}
    </>
  );
}

type Fields = Pick<Routine, "title" | "instruction" | "days" | "at_time">;
/** Name, what to do, days and time. Shared by the screen and the new schedule form. */
export function ScheduleFields({ value: f, onChange, id }: { value: Fields; onChange: (f: Fields) => void; id: string }) {
  return (
    <>
      <div className="fld">
        <label className={label} htmlFor={`${id}-title`}>
          Name
        </label>
        <input id={`${id}-title`} className={input} value={f.title} maxLength={120} placeholder="Weekly report" onChange={(e) => onChange({ ...f, title: e.target.value })} />
      </div>
      <div className="fld">
        <label className={label} htmlFor={`${id}-what`}>
          What Telos does
        </label>
        <textarea id={`${id}-what`} className="ta" value={f.instruction} maxLength={4000} placeholder="Look at last week's leads, bookings and posts, and write me a one page report." onChange={(e) => onChange({ ...f, instruction: e.target.value })} />
      </div>
      <fieldset className="fld">
        <legend className={label}>Days</legend>
        <div className="daypick">
          {DAYS.map((d, i) => (
            <label key={d}>
              <input type="checkbox" checked={f.days.includes(i)} onChange={() => onChange({ ...f, days: f.days.includes(i) ? f.days.filter((x) => x !== i) : [...f.days, i].sort() })} />
              {d}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="fld">
        <label className={label} htmlFor={`${id}-time`}>
          Time
        </label>
        <input id={`${id}-time`} type="time" className={input} value={f.at_time} onChange={(e) => onChange({ ...f, at_time: e.target.value })} />
      </div>
    </>
  );
}

function Confirm({ text, yes, danger, onYes, onNo }: { text: string; yes: string; danger?: boolean; onYes: () => void; onNo: () => void }) {
  return (
    <div className="au-ask" role="alert">
      <p>{text}</p>
      <div className="au-act">
        <button type="button" className={`btn sm${danger ? " danger" : " primary"}`} onClick={onYes}>
          {yes}
        </button>
        <button type="button" className="btn sm" onClick={onNo}>
          Cancel
        </button>
      </div>
    </div>
  );
}
