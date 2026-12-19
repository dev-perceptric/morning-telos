"use client";

// Alexander's connect_apps card (src/lib/cards.ts): a short list of apps to connect, each with why it helps. The person
// ticks the ones they want and taps Continue, which opens each one's sign-in in a new tab, one at a time, the same
// way the Integrations page does. The card waits for each app, and once the ticked ones are in, it sends one short
// note as the person ("Gmail is connected. Midas and Cyrus can use it now."), so the teammate carries on. Add another
// asks for one more. Connecting is the owner's own click: the teammate never connects anything.

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ConnectAppsCard } from "@/lib/cards";
import { connectName } from "@/lib/cardTools";
import { appLogo } from "@/lib/composio/catalog";
import { connectedNote, tileOf, tileState, type TileState } from "@/lib/integrations";
import { AGENTS, agentFace } from "@/lib/team";
import { can } from "@/lib/workspace";
import { Done, Shell, useEnv } from "./cardParts";
import { openConnectTab, stateOf, useAppsList } from "./connectOpen";
import { Icon } from "./icons";
import { message } from "./nav";
import { ErrorText } from "./ui";

/** How often the card looks for the app while its sign-in is open in another tab. */
const LOOK_MS = 4000;
/** How long the card waits for one sign-in. */
const WAIT_MINUTES = 15;
const MINUTE_MS = 60_000;
const WAIT_MS = WAIT_MINUTES * MINUTE_MS;
/** Teammate faces shown on a row. */
const MAX_FACES = 3;
/** What Add another sends. */
export const ADD_ANOTHER = "Help me connect another app.";

const PILL: Partial<Record<TileState, { tone: string; text: string }>> = {
  connected: { tone: "ok", text: "Connected" },
  reconnect: { tone: "error", text: "Sign in again" },
  needs_setup: { tone: "off", text: "Not ready yet" },
};

export function ConnectApps({ card, answered }: { card: ConnectAppsCard; answered: boolean }) {
  const env = useEnv();
  const { sb, ws, reply } = env;
  const { list, error: listError, load } = useAppsList(sb, ws.id);
  const state = useMemo(() => (list ? stateOf(list) : null), [list]);
  const stateFor = useCallback((app: string): TileState => {
    const t = tileOf(app);
    return t && state ? tileState(t, state) : "needs_setup";
  }, [state]);
  const allowed = (app: string) => can(ws.role, app === "social" ? "connectSocial" : "connectApps");
  const open = (app: string) => ["ready", "reconnect", "open"].includes(stateFor(app)) && allowed(app);

  const [unticked, setUnticked] = useState<string[]>([]);
  const [waiting, setWaiting] = useState("");
  const [done, setDone] = useState<string[]>([]);
  const [sent, setSent] = useState(false);
  const [site, setSite] = useState("");
  const [error, setError] = useState("");

  const ticked = card.apps.map((a) => a.app).filter((a) => !unticked.includes(a) && open(a) && !done.includes(a));
  const next = ticked[0] ?? "";

  const finish = useCallback(
    (apps: string[]) => {
      if (sent || !apps.length) return;
      setSent(true);
      reply(`${connectedNote(apps)} Please carry on.`, card.agent);
    },
    [sent, reply, card.agent],
  );

  // While a sign-in is open in another tab: look every few seconds, and as soon as this tab is back in view.
  useEffect(() => {
    if (!waiting) return;
    const until = Date.now() + WAIT_MS;
    let live = true;
    const look = async () => {
      if (!live) return;
      if (Date.now() > until) return setWaiting("");
      const l = await load();
      const t = tileOf(waiting);
      if (!live || !l || !t || tileState(t, stateOf(l)) !== "connected") return;
      const now = [...done, waiting];
      setDone(now);
      setWaiting("");
      // Every ticked app is in: tell the teammate once.
      const left = card.apps.map((a) => a.app).filter((a) => !unticked.includes(a) && !now.includes(a) && ["ready", "reconnect"].includes(tileState(tileOf(a) ?? t, stateOf(l))));
      if (!left.length) finish(now);
    };
    const timer = setInterval(look, LOOK_MS);
    const back = () => document.visibilityState === "visible" && look();
    document.addEventListener("visibilitychange", back);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
    };
  }, [waiting, load, done, unticked, card.apps, finish]);

  const connect = async (app: string) => {
    setError("");
    try {
      // Social accounts are picked on their own screen, in a new tab.
      if (app === "social") window.open("/settings/social", "_blank", "noopener");
      else await openConnectTab(sb, ws.id, app, site);
      setWaiting(app);
    } catch (e) {
      setError(message(e));
    }
  };

  if (sent && done.length) return <Done>{connectedNote(done)}</Done>;
  const anyAllowed = card.apps.some((a) => allowed(a.app));
  return (
    <Shell title={card.title ?? "Connect your apps"} note={card.note} accent label="Connect your apps">
      {card.text ? <p className="acard-hint wrap">{card.text}</p> : null}
      <ul className="capps">
        {card.apps.map((a) => {
          const st = done.includes(a.app) ? "connected" : stateFor(a.app);
          const pill = PILL[st];
          const canAct = open(a.app) && !answered && !done.includes(a.app);
          const users = tileOf(a.app)?.agents ?? [];
          return (
            <li key={a.app} className={`capp${waiting === a.app ? " on" : ""}`}>
              <input type="checkbox" aria-label={`Connect ${connectName(a.app)}`} checked={canAct && !unticked.includes(a.app)} disabled={!canAct || !!waiting} onChange={(e) => setUnticked((u) => (e.target.checked ? u.filter((x) => x !== a.app) : [...u, a.app]))} />
              {tileOf(a.app)?.kind === "own" ? (
                <span className="aconn-ic" aria-hidden>
                  <Icon name="team" small />
                </span>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={appLogo(a.app)} alt="" width={32} height={32} className="aconn-ic" />
              )}
              <span className="capp-m">
                <b>{connectName(a.app)}</b>
                <small className="wrap">{a.why}</small>
                {a.app === "wordpress" && canAct ? <input className="inp aconn-site" aria-label="Your WordPress site's address" placeholder="yoursite.com" value={site} onChange={(e) => setSite(e.target.value)} /> : null}
              </span>
              <span className="faces" aria-label={users.length ? `Used by ${users.map((k) => AGENTS[k].god).join(", ")}` : undefined}>
                {users.slice(0, MAX_FACES).map((k) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={k} src={agentFace(k)} alt="" width={20} height={20} title={AGENTS[k].god} />
                ))}
              </span>
              {pill ? <span className={`pillst ${pill.tone}`}>{pill.text}</span> : null}
              {canAct && !pill ? (
                <button type="button" className="btn sm" disabled={!!waiting || (a.app === "wordpress" && !site.trim())} onClick={() => connect(a.app)}>
                  Connect
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {!anyAllowed ? <p className="acard-hint">Ask an admin or the owner to connect these.</p> : null}
      {!answered && anyAllowed ? (
        <div className="acard-b">
          {next ? (
            <button type="button" className="btn primary sm" disabled={!!waiting || (next === "wordpress" && !site.trim())} onClick={() => connect(next)}>
              {done.length ? `Next: ${connectName(next)}` : "Continue"}
            </button>
          ) : null}
          <button type="button" className="btn sm ghost" disabled={!!waiting} onClick={() => reply(ADD_ANOTHER, card.agent)}>
            Add another
          </button>
          {done.length && next ? (
            <button type="button" className="btn sm ghost" disabled={!!waiting} onClick={() => finish(done)}>
              That&apos;s all for now
            </button>
          ) : null}
          {waiting ? <span className="acard-hint">Finish connecting {connectName(waiting)} in the new tab. We carry on when it&apos;s done.</span> : null}
        </div>
      ) : null}
      {done.length && !sent ? <Done>{connectedNote(done)}</Done> : null}
      {error || listError ? <ErrorText>{error || listError}</ErrorText> : null}
    </Shell>
  );
}
