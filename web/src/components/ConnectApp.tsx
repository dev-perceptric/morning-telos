"use client";

// The consent page an AI app (Claude, ChatGPT, Cursor) sends a person to: /connect?response_type=code&client_id=...
// Like Omniscient's ConnectView (AiAppConnect): it names the app, lets the person pick a workspace when they have more
// than one, says in plain words what the app can do there, and sends them back with a one-time code (Allow) or
// access_denied (Cancel) through POST /api/oauth/approve.

import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useMemo, useState } from "react";
import { CONNECT_KEY, CONNECT_WORDS as W, connectCan, readConnect } from "@/lib/mcpConnect";
import { roleLabel, type Role } from "@/lib/workspace";
import { callApi, message, readLocal, writeLocal } from "./nav";
import { btnPrimary, btnSecondary, ErrorText, Frame, label } from "./ui";

type Ws = { id: string; name: string; role: Role };
const WS_KEY = "mt.workspace";

export function ConnectApp({ sb, session, search, onDone }: { sb: SupabaseClient; session: Session; search: string; onDone: () => void }) {
  const req = useMemo(() => readConnect(search), [search]);
  const [app, setApp] = useState<{ name: string; host: string } | null>(null);
  const [list, setList] = useState<Ws[] | null>(null);
  const [pick, setPick] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "allow" | "deny">("");

  useEffect(() => {
    if (!req.ok) return;
    const q = new URLSearchParams({ client_id: req.value.clientId, redirect_uri: req.value.redirectUri });
    let live = true;
    (async () => {
      try {
        const r = await fetch(`/api/oauth/client?${q}`, { cache: "no-store" });
        const d = (await r.json()) as { name?: string; host?: string; error?: string };
        if (!r.ok || !d.name || !d.host) throw new Error(d.error ?? "This app isn't registered. Start again from the app.");
        if (live) setApp({ name: d.name, host: d.host });
      } catch (e) {
        if (live) setError(message(e));
      }
    })();
    return () => {
      live = false;
    };
  }, [req]);

  useEffect(() => {
    let live = true;
    (async () => {
      const { data, error: e } = await sb.from("workspace_members").select("role, workspace:workspaces(id, name)").eq("user_id", session.user.id).order("created_at");
      if (!live) return;
      if (e) return setError(e.message);
      const rows = ((data ?? []) as unknown as { role: Role; workspace: { id: string; name: string } | null }[]).filter((r) => r.workspace).map((r) => ({ id: r.workspace!.id, name: r.workspace!.name, role: r.role }));
      setList(rows);
      const saved = readLocal(WS_KEY);
      setPick(rows.find((w) => w.id === saved)?.id ?? rows[0]?.id ?? "");
    })();
    return () => {
      live = false;
    };
  }, [sb, session.user.id]);

  const ws = list?.find((w) => w.id === pick) ?? null;

  async function answer(deny: boolean) {
    if (!req.ok || !ws) return;
    setBusy(deny ? "deny" : "allow");
    setError("");
    try {
      const q = req.value;
      const d = await callApi<{ redirect: string }>(sb, "/api/oauth/approve", {
        workspaceId: ws.id,
        client_id: q.clientId,
        redirect_uri: q.redirectUri,
        code_challenge: q.challenge,
        code_challenge_method: "S256",
        state: q.state,
        deny,
      });
      // Back to the app. The pending connect is done, so a later visit opens Morning Telos as usual.
      writeLocal(CONNECT_KEY, null);
      window.location.assign(d.redirect);
    } catch (e) {
      setError(message(e));
      setBusy("");
    }
  }

  if (!req.ok) {
    return (
      <Frame>
        <h1 className="font-serif text-[26px] leading-tight">This link didn&apos;t work</h1>
        <ErrorText>{req.error}</ErrorText>
        <button type="button" className={btnSecondary} onClick={onDone}>
          Go to Morning Telos
        </button>
      </Frame>
    );
  }
  if (error && !app) {
    return (
      <Frame>
        <h1 className="font-serif text-[26px] leading-tight">This link didn&apos;t work</h1>
        <ErrorText>{error}</ErrorText>
        <button type="button" className={btnSecondary} onClick={onDone}>
          Go to Morning Telos
        </button>
      </Frame>
    );
  }
  if (!app || !list) {
    return (
      <div className="boot" aria-busy="true">
        Loading...
      </div>
    );
  }
  return (
    <Frame>
      <h1 className="font-serif text-[26px] leading-tight">{W.title(app.name)}</h1>
      <p className="text-[14px] text-ink-3">Signed in as {session.user.email}.</p>
      {!list.length ? (
        <>
          <p className="text-[15px]">{W.noWorkspace}</p>
          <button type="button" className={btnSecondary} onClick={onDone}>
            Set up my business
          </button>
        </>
      ) : (
        <>
          {list.length > 1 ? (
            <div className="flex flex-col gap-1">
              <label className={label} htmlFor="connect-ws">
                {W.pick}
              </label>
              <select id="connect-ws" className="sel" value={pick} onChange={(e) => setPick(e.target.value)}>
                {list.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({roleLabel(w.role)})
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {ws ? (
            <div className="flex flex-col gap-2 text-[14px]">
              <p>{W.acts(app.name, ws.name)}</p>
              <ul className="list-disc pl-5">
                {connectCan(ws.role).map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
              <p className="text-ink-3">{W.never}</p>
              <p className="text-ink-3">{W.remove}</p>
              <p className="text-[13px] text-ink-4">{W.back(app.host)}</p>
            </div>
          ) : null}
          {error ? <ErrorText>{error}</ErrorText> : null}
          <div className="flex flex-col gap-3">
            <button type="button" className={btnPrimary} disabled={Boolean(busy) || !ws} onClick={() => void answer(false)}>
              {busy === "allow" ? "Connecting" : "Allow"}
            </button>
            <button type="button" className={btnSecondary} disabled={Boolean(busy) || !ws} onClick={() => void answer(true)}>
              {busy === "deny" ? "Going back" : "Cancel"}
            </button>
          </div>
        </>
      )}
    </Frame>
  );
}
