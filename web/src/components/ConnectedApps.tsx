"use client";

// Settings, Connected apps: the AI apps (Claude, ChatGPT, Cursor) this person connected to the workspace through
// /connect, and Remove. Each person sees only their own: the apps act as them (POST /api/oauth/connections).

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";
import type { Workspace } from "./Settings";
import { callApi, message } from "./nav";
import { ArtAddress, ArtAsk, ArtConnector, ArtPicker, HowItWorks } from "./HowItWorks";
import { Icon } from "./icons";
import { Empty, ErrorText } from "./ui";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

type App = { id: string; name: string; connected_at: string; last_used_at: string | null };

export function ConnectedApps({ sb, ws }: { sb: SupabaseClient; ws: Workspace }) {
  const [apps, setApps] = useState<App[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [origin] = useState(() => window.location.origin);
  const [copied, setCopied] = useState(false);
  const address = `${origin}/api/mcp`;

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
    <>
      <HowItWorks
        steps={[
          {
            title: "Copy your address",
            text: "It's the link your AI app uses to reach your team.",
            art: <ArtAddress text={address.replace(/^https?:\/\//, "")} />,
          },
          {
            title: "Add it to your AI app",
            text: "In Claude, ChatGPT or Cursor, add a custom connector and paste the address.",
            art: <ArtConnector />,
          },
          {
            title: "Sign in and pick a workspace",
            text: `You sign in here, so the app sees only what you can see in ${ws.name}.`,
            art: <ArtPicker name={ws.name} />,
          },
          {
            title: "Ask there, approve here",
            text: "Your team does the work. Anything that sends or changes something waits for your OK.",
            art: <ArtAsk ask="Follow up with this week's leads" agent="sales" result="3 emails ready" />,
          },
        ]}
      />
      <section className="card pad">
        <div className="sh">
          <h2>Your connector address</h2>
        </div>
        <div className="conn-addr">
          <code>{address}</code>
          <button
            type="button"
            className="btn sm primary"
            onClick={() =>
              navigator.clipboard?.writeText(address).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              })
            }
          >
            <Icon name={copied ? "tick" : "copy"} small />
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        <p className="hint-s mt-2">The app acts as you. Changes it asks for still wait in Approvals.</p>
      </section>
      <section className="card mt-4">
        <div className="sh pad pb-0">
          <h2>Apps connected as you</h2>
        </div>
        {apps === null && !error ? <p className="hint-s px-5 pb-5 loading">Loading...</p> : null}
        {apps && !apps.length ? (
          <Empty icon="puzzle" title="No apps yet">
            Once you add the address in an AI app and sign in, it shows up here.
          </Empty>
        ) : null}
        {apps && apps.length ? (
          <ul className="conn-list">
            {apps.map((a) => (
              <li key={a.id} className="row">
                <span className="conn-badge" aria-hidden="true">
                  {a.name.trim().charAt(0).toUpperCase() || "A"}
                </span>
                <span className="main">
                  <b>{a.name}</b>
                  <small>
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
        {error ? (
          <div className="px-5 pb-5">
            <ErrorText>{error}</ErrorText>
          </div>
        ) : null}
      </section>
    </>
  );
}
