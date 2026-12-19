"use client";

// Settings, Connected apps: the AI apps (Claude, ChatGPT, Cursor) this person connected to the workspace through
// /connect, and Remove. Each person sees only their own: the apps act as them (POST /api/oauth/connections).

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";
import type { Workspace } from "./Settings";
import { callApi, message } from "./nav";
import { ErrorText } from "./ui";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

type App = { id: string; name: string; connected_at: string; last_used_at: string | null };

export function ConnectedApps({ sb, ws }: { sb: SupabaseClient; ws: Workspace }) {
  const [apps, setApps] = useState<App[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [origin] = useState(() => window.location.origin);

  const load = useCallback(async () => {
    try {
      const d = await callApi<{ apps: App[] }>(sb, "/api/oauth/connections", { workspaceId: ws.id, action: "list" });
      setApps(d.apps);
    } catch (e) {
      setError(message(e));
    }
  }, [sb, ws.id]);
  useEffect(() => {
    // Loads once when the section opens; setState happens after the request, not during render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function remove(id: string) {
    setBusy(id);
    setError("");
    try {
      await callApi(sb, "/api/oauth/connections", { workspaceId: ws.id, action: "revoke", id });
      setApps((list) => (list ?? []).filter((a) => a.id !== id));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="card pad">
      <div className="sh">
        <h2>Connected apps</h2>
      </div>
      <p className="hint-s">
        Add Morning Telos to Claude, ChatGPT or Cursor as a custom connector with this address: <code className="font-mono text-[13px]">{origin}/api/mcp</code>. You sign in here and pick this workspace. The app then acts as you. Changes still wait in Approvals.
      </p>
      {apps === null && !error ? <p className="hint-s mt-4">Loading...</p> : null}
      {apps && !apps.length ? <p className="hint-s mt-4">No apps are connected to {ws.name} as you.</p> : null}
      {apps && apps.length ? (
        <ul className="mt-4 flex flex-col gap-3">
          {apps.map((a) => (
            <li key={a.id} className="flex items-center gap-3">
              <span className="min-w-0 flex-1">
                <b className="block text-[14px]">{a.name}</b>
                <small className="text-[12.5px] text-ink-4">
                  Connected {day(a.connected_at)}. {a.last_used_at ? `Last used ${day(a.last_used_at)}.` : "Not used yet."}
                </small>
              </span>
              <button type="button" className="btn sm" disabled={busy === a.id} onClick={() => void remove(a.id)}>
                {busy === a.id ? "Removing" : "Remove"}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </section>
  );
}
