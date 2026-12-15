"use client";

// The staff console's website tools (src/lib/staff.ts): visitors' reports about a customer's website, and the buttons
// that take it down, put it back and close a report. Each change asks first, then calls POST /api/staff/<action>,
// which writes a staff_actions row.
import type { SupabaseClient } from "@supabase/supabase-js";
import { useState } from "react";
import { REPORT_REASONS, type ReportReason } from "@/lib/sites/reports";
import { REASON_MAX, type StaffReport, type StaffSite } from "@/lib/staff";
import { callApi, message, navigate } from "./nav";
import { Empty, ErrorText, input, Notice } from "./ui";

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const reasonText = (r: string) => REPORT_REASONS[r as ReportReason] ?? r;
/** Whether the website is up, in a few words. */
function siteState(site: StaffSite): string {
  if (site.takenDownAt) return `Taken down ${when(site.takenDownAt)}: ${site.takenDownReason ?? ""}`;
  return site.liveVersion ? `Published, version ${site.liveVersion}` : "A draft only";
}

function ReportRow({ r, workspace, action }: { r: StaffReport; workspace?: string; action?: React.ReactNode }) {
  return (
    <div className="row items-start">
      <span className="main">
        <b className="wrap">{reasonText(r.reason)}</b>
        <small className="wrap">{[workspace, r.host, r.email || null, when(r.created_at)].filter(Boolean).join(", ")}</small>
        {r.details ? <p className="mt-1 text-[13px] text-ink-3 wrap">{r.details}</p> : null}
      </span>
      {action ?? <span className={`tag ${r.status === "open" ? "amber" : ""}`}>{r.status}</span>}
    </div>
  );
}

/** Every open report on the overview. Clicking one opens its workspace. */
export function OpenReports({ reports }: { reports: (StaffReport & { workspace: string })[] }) {
  if (!reports.length) return null;
  return (
    <div className="card list mb-5">
      {reports.map((r) => (
        <button key={r.id} type="button" className="row text-left" onClick={() => navigate(`/staff/${r.workspace_id}`)}>
          <ReportRow r={r} workspace={r.workspace || "Deleted workspace"} />
        </button>
      ))}
    </div>
  );
}

/** One workspace's website: whether it's up, the takedown buttons and its reports. */
export function StaffSitePanel({ sb, id, site, reports, onChanged }: { sb: SupabaseClient; id: string; site: StaffSite | null; reports: StaffReport[]; onChanged: () => void }) {
  const [reason, setReason] = useState("");
  const [asking, setAsking] = useState<"" | "takedown" | "restore">("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const act = async (action: "takedown" | "restore" | "close_report", body: Record<string, unknown>, ok: string) => {
    setBusy(action === "close_report" ? `close:${body.reportId}` : action);
    setAsking("");
    setError("");
    setDone("");
    try {
      await callApi(sb, `/api/staff/${action}`, { workspaceId: id, ...body });
      setDone(ok);
      onChanged();
    } catch (e) {
      setError(message(e));
    }
    setBusy("");
  };

  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-[14px] font-semibold">Website</h3>
      {done ? <Notice>{done}</Notice> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      {!site ? (
        <p className="hint-s">This workspace has no website on our builder.</p>
      ) : (
        <>
          <p className="text-[13.5px]">
            <b>{site.name}</b>
            {site.domain ? ` at ${site.domain}` : ", no domain connected"}. {siteState(site)}
          </p>
          {site.takenDownAt ? (
            <div className="flex flex-wrap items-center gap-2">
              {asking === "restore" ? (
                <>
                  <button type="button" className="btn sm primary" disabled={busy !== ""} onClick={() => act("restore", {}, "The website shows again.")}>
                    Yes, put it back
                  </button>
                  <button type="button" className="btn sm" onClick={() => setAsking("")}>
                    Cancel
                  </button>
                </>
              ) : (
                <button type="button" className="btn sm" disabled={busy !== ""} onClick={() => setAsking("restore")}>
                  {busy === "restore" ? "Saving..." : "Put the website back"}
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <input aria-label="Why it comes down" className={`${input} min-w-0 flex-1`} maxLength={REASON_MAX} placeholder="Why it comes down, like: asks for card numbers" value={reason} onChange={(e) => {
                  setReason(e.target.value);
                  setAsking("");
                }} />
              {asking === "takedown" ? (
                <>
                  <button type="button" className="btn sm danger" disabled={busy !== ""} onClick={() => act("takedown", { reason }, "The website is down. Visitors see that it isn't available.")}>
                    Yes, take it down
                  </button>
                  <button type="button" className="btn sm" onClick={() => setAsking("")}>
                    Cancel
                  </button>
                </>
              ) : (
                <button type="button" className="btn sm" disabled={busy !== "" || !reason.trim()} onClick={() => setAsking("takedown")}>
                  {busy === "takedown" ? "Saving..." : "Take it down"}
                </button>
              )}
            </div>
          )}
        </>
      )}
      <div className="card list">
        {reports.length ? (
          reports.map((r) => (
            <ReportRow
              key={r.id}
              r={r}
              action={
                r.status === "open" ? (
                  <button type="button" className="btn sm" disabled={busy !== ""} onClick={() => act("close_report", { reportId: r.id }, "Report closed.")}>
                    {busy === `close:${r.id}` ? "Closing..." : "Close"}
                  </button>
                ) : undefined
              }
            />
          ))
        ) : (
          <Empty title="No reports">Visitors haven&apos;t reported this website.</Empty>
        )}
      </div>
    </div>
  );
}
