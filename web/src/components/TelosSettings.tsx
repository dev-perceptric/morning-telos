"use client";

// Settings, Telos: turn it on or off, how it makes changes (ask first or on autopilot), when it may book meetings and
// how campaigns go out. Saved in agent_prefs as the signed-in person, so row level security decides who may change it.

import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { LEAD } from "@/lib/team";
import { can } from "@/lib/workspace";
import { MailingSettings } from "./Campaigns";
import { Face } from "./Chat";
import { BookingRules } from "./Meetings";
import type { Workspace } from "./Settings";
import { ErrorText, Section, Switch } from "./ui";

const AUTOPILOT = 2;
const TRUST = [
  { v: 0, t: "Ask me first", s: "Emails, posts and other changes wait for your approval. Reading and research run right away." },
  { v: AUTOPILOT, t: "Autopilot", s: "Changes run right away and show up in your chats. It's best once you trust how Telos works." },
];

export function TelosSettings({ sb, ws }: { sb: SupabaseClient; ws: Workspace }) {
  const admin = can(ws.role, "changeTeam");
  const editor = can(ws.role, "chat");
  // No saved row means on, and ask first (src/lib/agentLoop.ts).
  const [pref, setPref] = useState<{ enabled: boolean; trust: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    sb.from("agent_prefs")
      .select("enabled, trust")
      .eq("workspace_id", ws.id)
      .eq("agent", LEAD)
      .maybeSingle()
      .then(({ data, error: e }) => {
        if (!live) return;
        if (e) return setError("We couldn't load these settings. Try again.");
        setPref((data as { enabled: boolean; trust: number } | null) ?? { enabled: true, trust: 0 });
      });
    return () => {
      live = false;
    };
  }, [sb, ws.id]);

  async function save(patch: Partial<{ enabled: boolean; trust: number }>) {
    const before = pref;
    if (!before) return;
    setBusy(true);
    setError("");
    setPref({ ...before, ...patch });
    const { error: e } = await sb.from("agent_prefs").upsert({ workspace_id: ws.id, agent: LEAD, ...patch, updated_at: new Date().toISOString() }, { onConflict: "workspace_id,agent" });
    setBusy(false);
    if (!e) return;
    setPref(before);
    setError("That didn't save. Try again.");
  }

  return (
    <>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <div className="card list">
        <div className="row">
          <Face size={36} />
          <span className="main">
            <b>{pref?.enabled === false ? "Telos is paused" : "Telos is on"}</b>
            <small className="wrap">While it&apos;s paused, Telos doesn&apos;t answer chats or run schedules. Automations between your apps have their own switch.</small>
          </span>
          {admin ? <Switch on={pref?.enabled !== false} disabled={busy || !pref} label="Telos on or off" onChange={(enabled) => void save({ enabled })} /> : null}
        </div>
      </div>
      <Section title="How Telos makes changes">
        <div className="card list" role="radiogroup" aria-label="How Telos makes changes">
          {TRUST.map((o) => (
            <button key={o.t} type="button" className="radio" role="radio" aria-checked={pref !== null && pref.trust >= AUTOPILOT === (o.v >= AUTOPILOT)} disabled={!admin || busy || !pref} onClick={() => void save({ trust: o.v })}>
              <span className="rd" />
              <span>
                <b>{o.t}</b>
                <small>{o.s}</small>
              </span>
            </button>
          ))}
        </div>
        {admin ? null : <p className="hint-s">Owners and admins can change this.</p>}
      </Section>
      <BookingRules sb={sb} ws={ws} admin={admin} />
      <MailingSettings sb={sb} ws={ws} admin={admin} editor={editor} />
    </>
  );
}
