"use client";

// Jobs: everything the team does without being asked, on one page. Work on a schedule (Routines.tsx) and work that
// starts when something happens in an app (Automations.tsx) are two lists here, and New job asks which one it is.

import type { SupabaseClient } from "@supabase/supabase-js";
import { useState } from "react";
import type { Routine } from "@/lib/routines";
import type { AgentKey } from "@/lib/team";
import { can } from "@/lib/workspace";
import { AUTOMATION_ASK, AutomationJobs } from "./Automations";
import { Icon } from "./icons";
import { RoutineForm, RoutineJobs } from "./Routines";
import type { Workspace } from "./Settings";
import { Drawer, PageHead } from "./ui";

export function JobsPage({ sb, ws, onRun, onAsk }: { sb: SupabaseClient; ws: Workspace; onRun: (r: Routine) => void; onAsk: (agent: AgentKey, text?: string) => void }) {
  const mayAsk = can(ws.role, "chat");
  const maySchedule = can(ws.role, "editRoutines");
  // The side sheet: which kind of job, then the form for one on a schedule.
  const [adding, setAdding] = useState<"" | "pick" | "schedule">("");
  // Changes after a save, so the list loads again.
  const [saved, setSaved] = useState(0);
  const askArchon = () => onAsk("web", AUTOMATION_ASK);

  return (
    <>
      <PageHead title="Jobs" sub="Work your team does without you asking each time.">
        {maySchedule ? (
          <button type="button" className="btn" onClick={() => setAdding("pick")}>
            <Icon name="plus" small />
            New job
          </button>
        ) : null}
      </PageHead>
      <div className="jobs">
        <RoutineJobs sb={sb} ws={ws} reloadKey={saved} onRun={onRun} onAdd={maySchedule ? () => setAdding("schedule") : undefined} />
        <AutomationJobs sb={sb} ws={ws} onAsk={mayAsk ? askArchon : undefined} />
      </div>
      <Drawer open={adding !== ""} title={adding === "schedule" ? "New job on a schedule" : "When should it start?"} onClose={() => setAdding("")}>
        {adding === "schedule" ? (
          <RoutineForm
            sb={sb}
            ws={ws}
            onSaved={() => {
              setAdding("");
              setSaved((n) => n + 1);
            }}
          />
        ) : (
          <div className="card list">
            <button type="button" className="row" onClick={() => setAdding("schedule")}>
              <Icon name="clock" />
              <span className="main">
                <b>On a schedule</b>
                <small className="wrap">Like every Monday at 8:00. You pick the days, the time and who does it.</small>
              </span>
              <Icon name="next" small />
            </button>
            {mayAsk ? (
              <button type="button" className="row" onClick={askArchon}>
                <Icon name="bolt" />
                <span className="main">
                  <b>When something happens</b>
                  <small className="wrap">Like when a form comes in. Tell Archon in a chat, and he sets it up.</small>
                </span>
                <Icon name="next" small />
              </button>
            ) : null}
          </div>
        )}
      </Drawer>
    </>
  );
}
