"use client";

// What every answer card shares (src/components/Cards.tsx, src/components/WorkCards.tsx): who is looking and how to
// answer (CardsEnv), the card's frame, and the approvals behind a preview, read as the signed-in person and decided only
// through POST /api/approvals/:id (approvalRequest), like the Approvals page.

import type { SupabaseClient } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { approvalRequest } from "@/lib/cards";
import type { StepRow } from "@/lib/goals";
import { STATUS_LABEL, type ApprovalStatus } from "@/lib/approvals";
import { can } from "@/lib/workspace";
import { appLogo } from "@/lib/composio/catalog";
import type { AutomationRef } from "./AutomationPanel";
import { Icon, type IconName } from "./icons";
import { callApi, message } from "./nav";
import type { Workspace } from "./Settings";
import { ErrorText } from "./ui";

type StepStatus = StepRow["status"];

/** What every card in a chat shares: who is looking, how to answer, and what changed live on the stream. */
export type CardsEnv = {
  sb: SupabaseClient;
  ws: Workspace;
  threadId: string | null;
  /** Sends the person's answer as their next message. */
  reply: (text: string) => void;
  busy: boolean;
  /** Steps moved on the stream (update_step), by plan and position. */
  steps: Record<string, Record<number, StepStatus>>;
  /** Goes up when a goal changes (log_progress, a goal started here), so goal views read it again. */
  goalTick: number;
  onGoal: () => void;
  /** Opens an automation's screen beside the chat. */
  openAutomation: (a: AutomationRef) => void;
};
const CardsContext = createContext<CardsEnv | null>(null);
export const CardsProvider = CardsContext.Provider;
export const useEnv = () => {
  const env = useContext(CardsContext);
  if (!env) throw new Error("Cards need a CardsProvider.");
  return env;
};

/** The card's frame: a small gray heading on the left, a note on the right, then its body. */
/**
 * A card's frame. `icon` is the small picture before the title: the app the work comes from (AppLogo) or a line icon.
 * It is only decoration, so the title and note still say everything.
 */
export function Shell({ title, note, accent, children, label, icon }: { title: string; note?: React.ReactNode; accent?: boolean; label?: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className={`acard${accent ? " accent" : ""}`} aria-label={label ?? title}>
      <div className="acard-h">
        <span className="acard-t">
          {icon}
          <span>{title}</span>
        </span>
        {note ? <span>{note}</span> : null}
      </div>
      {children}
    </section>
  );
}

/** An app's logo (the same as on Apps and "Finish setup"), as decoration next to words that name it. */
export function AppLogo({ app, big }: { app: string; big?: boolean }) {
  const size = big ? LOGO_BIG : LOGO_SMALL;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={appLogo(app)} alt="" aria-hidden width={size} height={size} className={`alogo${big ? " big" : ""}`} loading="lazy" />;
}
const LOGO_SMALL = 16;
const LOGO_BIG = 20;

/** A line icon inside a card's button or row, before its words. */
export const Ico = ({ name }: { name: IconName }) => <Icon name={name} small className="aico" />;

export const Done = ({ children }: { children: React.ReactNode }) => (
  <div className="acard-ok" role="status">
    <Icon name="tick" small />
    <span className="wrap">{children}</span>
  </div>
);

// ─────────────── approvals behind previews ───────────────

export type ApRow = { id: number; status: ApprovalStatus; title: string; input: Record<string, unknown>; result: string | null };

/** The approvals a preview points at, read as the signed-in person, and a way to decide one. */
export function useApprovalRows(ids: number[]) {
  const { sb, ws } = useEnv();
  const [rows, setRows] = useState<Record<number, ApRow>>({});
  const key = ids.join(",");
  useEffect(() => {
    const list = key ? key.split(",").map(Number) : [];
    if (!list.length) return;
    let live = true;
    (async () => {
      const { data } = await sb.from("approvals").select("id, status, title, input, result").eq("workspace_id", ws.id).in("id", list);
      if (live) setRows(Object.fromEntries(((data ?? []) as ApRow[]).map((r) => [r.id, r])));
    })();
    return () => {
      live = false;
    };
  }, [sb, ws.id, key]);
  const decide = useCallback(
    async (id: number, action: "approve" | "deny", input?: Record<string, unknown> | null) => {
      const req = approvalRequest(ws.id, id, action, input);
      const out = await callApi<{ status?: ApprovalStatus; result?: string }>(sb, req.path, req.body);
      setRows((r) => ({ ...r, [id]: { ...(r[id] ?? { id, title: "", input: {}, result: null }), status: out.status ?? (action === "deny" ? "denied" : "done"), result: out.result ?? null } }));
      return out;
    },
    [sb, ws.id],
  );
  return { rows, decide };
}

export const decided = (s: ApprovalStatus | undefined) => s !== undefined && s !== "pending";
export const approvedish = (s: ApprovalStatus | undefined) => s === "done" || s === "approved" || s === "running";

/**
 * Approve and Skip for one approval a card points at, approving its details as saved. Shows where it stands once
 * decided, and a hint for people who can't approve. showTitle: the approval's own title above the buttons.
 */
export function ApproveBar({ id, approve = "Approve", done, showTitle, icon }: { id: number | null; approve?: string; done?: string; showTitle?: boolean; icon?: IconName }) {
  const env = useEnv();
  const editor = can(env.ws.role, "approve");
  const { rows, decide } = useApprovalRows(id === null ? [] : [id]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (id === null) return <p className="acard-hint">Preview only.</p>;
  const row = rows[id];
  const act = async (action: "approve" | "deny") => {
    setBusy(true);
    setError("");
    try {
      const out = await decide(id, action, null);
      if (out.status === "failed") setError(`It didn't work. ${out.result ?? ""}`.trim());
    } catch (e) {
      setError(message(e));
    }
    setBusy(false);
  };
  if (row && approvedish(row.status)) return <Done>{done ?? STATUS_LABEL[row.status]}</Done>;
  if (row && row.status !== "pending") return <p className="acard-hint">{STATUS_LABEL[row.status]}</p>;
  if (!editor) return <p className="acard-hint">An editor, admin or the owner can approve this.</p>;
  return (
    <>
      {showTitle && row?.title ? <p className="acard-hint">Waiting for you: {row.title}</p> : null}
      <div className="acard-b">
        <button type="button" className="btn primary sm" disabled={busy || !row} onClick={() => act("approve")}>
          {icon && !busy ? <Icon name={icon} small /> : null}
          {busy ? "Working..." : approve}
        </button>
        <button type="button" className="btn sm" disabled={busy || !row} onClick={() => act("deny")}>
          Skip
        </button>
      </div>
      {error ? <ErrorText>{error}</ErrorText> : null}
    </>
  );
}
