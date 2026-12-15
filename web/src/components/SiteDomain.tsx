"use client";

// The website's own domain, under the preview on Archon's Pages tab. The owner types their domain, adds the two
// records we show at their registrar, and we check until Cloudflare says the domain is live
// (src/lib/sites/domains.ts, src/app/api/sites/domain). Admins connect and disconnect. Everyone else sees where it is.
import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { REGISTRARS, type DomainState, type DomainView } from "@/lib/sites/domains";
import { callApi, getApi, message } from "./nav";
import type { Workspace } from "./Settings";
import { ErrorText, input as inputClass } from "./ui";

const COPIED_MS = 1600;
/** While a domain is being checked, the panel asks again this often. */
const POLL_MS = 30_000;

const STATE_TAG: Record<DomainState, { label: string; tone: string }> = {
  waiting: { label: "Waiting for your records", tone: "amber" },
  checking: { label: "Checking", tone: "clay" },
  fix: { label: "Fix this", tone: "red" },
  live: { label: "Live", tone: "green" },
};

const STATE_LINE: Record<DomainState, string> = {
  waiting: "We don't see your records yet. Changes can take a few minutes, and sometimes up to a day. You can leave this page. Archon tells you when it's live.",
  checking: "Your domain points to your site. Cloudflare is checking that it's yours and setting up the secure lock. This takes a few minutes.",
  fix: "",
  live: "",
};

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), COPIED_MS);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button
      type="button"
      className="btn sm"
      aria-label={`Copy ${label}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
        } catch {
          // Copying isn't allowed here. The text is on screen to select by hand.
        }
      }}
    >
      {done ? "Copied" : "Copy"}
    </button>
  );
}

export function SiteDomain({ sb, ws, admin, live }: { sb: SupabaseClient; ws: Workspace; admin: boolean; live: boolean }) {
  const [view, setView] = useState<DomainView | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [input, setInput] = useState("");
  const [registrar, setRegistrar] = useState(REGISTRARS[0].key);
  const [confirming, setConfirming] = useState(false);

  const [tick, setTick] = useState(0);

  useEffect(() => {
    let on = true;
    (async () => {
      try {
        const v = await getApi<DomainView>(sb, `/api/sites/domain?workspaceId=${encodeURIComponent(ws.id)}`);
        if (on) setView(v);
      } catch (e) {
        if (on) setError(message(e));
      }
    })();
    return () => {
      on = false;
    };
  }, [sb, ws.id, tick]);

  // While a domain is being checked, ask again now and then, so the panel moves on by itself.
  const state = view?.domain?.state;
  useEffect(() => {
    if (!state || state === "live") return;
    const t = setInterval(() => setTick((n) => n + 1), POLL_MS);
    return () => clearInterval(t);
  }, [state]);

  const act = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    try {
      setView(await callApi<DomainView>(sb, "/api/sites/domain", { workspaceId: ws.id, ...body }));
      setConfirming(false);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  if (!view?.setUp) return error ? <ErrorText>{error}</ErrorText> : null;
  const d = view.domain;
  const steps = REGISTRARS.find((r) => r.key === registrar) ?? REGISTRARS[0];

  return (
    <section className="site-domain card" aria-label="Your domain">
      <div className="po-bar">
        <b className="site-name">Your own domain</b>
        {d ? <span className={`tag ${STATE_TAG[d.state].tone}`}>{STATE_TAG[d.state].label}</span> : null}
      </div>

      {!d ? (
        <form
          className="site-domain-form"
          onSubmit={(e) => {
            e.preventDefault();
            act({ hostname: input });
          }}
        >
          <p className="hint-s">
            Your site shows only on your own domain, so people can&apos;t see it until you connect one. Use the domain you already own, like the one on your business cards. No domain yet? Buy one at GoDaddy, Namecheap or any domain company for about $10 to $20 a year, then come back here.{live ? "" : " Publish your site too, so people see it there."}
          </p>
          {admin ? (
            <div className="site-domain-row">
              <label className="sr" htmlFor="site-domain-input">
                Your domain
              </label>
              <input id="site-domain-input" className={inputClass} value={input} onChange={(e) => setInput(e.target.value)} placeholder="www.yourbusiness.com" autoComplete="off" spellCheck={false} />
              <button type="submit" className="btn primary sm" disabled={busy || !input.trim()}>
                {busy ? "Connecting..." : "Connect"}
              </button>
            </div>
          ) : (
            <p className="hint-s">Ask an admin to connect one.</p>
          )}
        </form>
      ) : null}
      {d && d.state === "live" ? (
        <div className="site-domain-live">
          {live ? (
            <p>
              Your site is live at{" "}
              <a href={`https://${d.hostname}`} target="_blank" rel="noopener noreferrer">
                https://{d.hostname}
              </a>{" "}
              with a secure lock. The lock renews on its own.
            </p>
          ) : (
            <p>
              <b>{d.hostname}</b> is connected. Publish your site so people see it there.
            </p>
          )}
          {admin && !confirming ? (
            <button type="button" className="btn sm" onClick={() => setConfirming(true)}>
              Disconnect domain
            </button>
          ) : null}
        </div>
      ) : null}
      {d && d.state !== "live" ? (
        <div className="site-domain-steps">
          <p>
            Add these two records where you bought <b>{d.hostname}</b>. Pick your domain company for the steps.
          </p>
          <div className="seg" role="radiogroup" aria-label="Your domain company">
            {REGISTRARS.map((r) => (
              <button key={r.key} type="button" role="radio" aria-checked={registrar === r.key} onClick={() => setRegistrar(r.key)}>
                {r.name}
              </button>
            ))}
          </div>
          <ol className="site-domain-how">
            {steps.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          <div className="site-domain-table">
            <table>
              <thead>
                <tr>
                  <th scope="col">Type</th>
                  <th scope="col">Name (or Host)</th>
                  <th scope="col">Value (or Points to)</th>
                </tr>
              </thead>
              <tbody>
                {d.records.map((r) => (
                  <tr key={r.type}>
                    <td>
                      <b>{r.type}</b>
                    </td>
                    <td>
                      <code>{r.host}</code> <CopyButton text={r.host} label={`${r.type} name`} />
                    </td>
                    <td>
                      <code>{r.value}</code> <CopyButton text={r.value} label={`${r.type} value`} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="hint-s">If your domain company asks for the full name, use {d.records.map((r) => r.name).join(" and ")}. Also turn on forwarding from the bare domain to {d.hostname}, so both addresses work.</p>
          <p className={d.state === "fix" ? "site-domain-fix" : "hint-s"} role="status">
            {d.state === "fix" ? d.problem : STATE_LINE[d.state]}
          </p>
          {admin ? (
            <div className="site-domain-row">
              <button type="button" className="btn primary sm" disabled={busy} onClick={() => act({ action: "check" })}>
                {busy ? "Checking..." : "Check again"}
              </button>
              {!confirming ? (
                <button type="button" className="btn sm" onClick={() => setConfirming(true)}>
                  Use a different domain
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {d && confirming ? (
        <div className="site-domain-confirm" role="alertdialog" aria-label="Disconnect domain">
          <p>Disconnect {d.hostname}? Your site goes back to its free address. Your domain stays yours.</p>
          <div className="site-domain-row">
            <button type="button" className="btn primary sm" disabled={busy} onClick={() => act({ action: "disconnect" })}>
              Disconnect
            </button>
            <button type="button" className="btn sm" onClick={() => setConfirming(false)}>
              Keep it
            </button>
          </div>
        </div>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </section>
  );
}
