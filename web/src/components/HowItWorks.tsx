"use client";

// "How it works" strips for the Connections settings: numbered steps, each with a small picture of what the person
// will see (an address, an app, a phone, an inbox). The pictures are plain HTML and CSS, styled in mt.css (.flow, .hw-*),
// so they stay sharp and match the app. Each section's own controls sit under its strip.

import type { ReactNode } from "react";
import type { AgentKey } from "@/lib/team";
import { Face } from "./Chat";
import { Icon } from "./icons";

export type Step = { title: string; text: string; art: ReactNode };

/** The strip: a picture per step, a number, a short title and one line on why. */
export function HowItWorks({ steps, label = "How it works" }: { steps: Step[]; label?: string }) {
  return (
    <section className="card pad flow-card" aria-label={label}>
      <p className="flow-eyebrow">{label}</p>
      <ol className={`flow n${steps.length}`}>
        {steps.map((s, i) => (
          <li key={s.title}>
            <div className="flow-art" aria-hidden="true">
              {s.art}
            </div>
            <div className="flow-tx">
              <span className="flow-n">{i + 1}</span>
              <b>{s.title}</b>
              <p>{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ─────────────── the pictures ───────────────

/** A field holding an address, with a Copy chip. */
export function ArtAddress({ text }: { text: string }) {
  const cut = text.indexOf("/");
  return (
    <div className="hw-addr">
      <span className="hw-mono two">
        <span>{cut > 0 ? text.slice(0, cut) : text}</span>
        {cut > 0 ? <span>{text.slice(cut)}</span> : null}
      </span>
      <span className="hw-chip clay">Copy</span>
    </div>
  );
}

/** A small "add a connector" box in an AI app, with the address pasted in. */
export function ArtConnector() {
  return (
    <div className="hw-win">
      <div className="hw-apps">
        <span>Claude</span>
        <span>ChatGPT</span>
        <span>Cursor</span>
      </div>
      <div className="hw-field">
        <span className="hw-mono">…/api/mcp</span>
        <span className="hw-chip dark">Add</span>
      </div>
    </div>
  );
}

/** Signing in here and picking the workspace. */
export function ArtPicker({ name }: { name: string }) {
  return (
    <div className="hw-win">
      <p className="hw-k">Pick a workspace</p>
      <div className="hw-opt on">
        <span className="hw-mark" />
        <b>{name}</b>
        <Icon name="tick" small />
      </div>
      <div className="hw-opt">
        <span className="hw-mark dim" />
        <span className="hw-bar w60" />
      </div>
    </div>
  );
}

/** A request in another app turning into an approval here. */
export function ArtAsk({ ask, agent, result }: { ask: string; agent: AgentKey; result: string }) {
  return (
    <div className="hw-stack">
      <div className="hw-bub me">{ask}</div>
      <div className="hw-ap">
        <Face agent={agent} size={18} />
        <span>{result}</span>
        <span className="hw-chip clay">Approve</span>
      </div>
    </div>
  );
}

/** Chrome's toolbar with the Morning Telos button. */
export function ArtToolbar() {
  return (
    <div className="hw-browser">
      <div className="hw-tabs">
        <i />
        <i />
        <i />
        <span className="hw-url" />
        <span className="hw-ext">
          <span className="hw-logo" />
        </span>
      </div>
      <div className="hw-page">
        <span className="hw-bar w80" />
        <span className="hw-bar w60" />
        <span className="hw-bar w70" />
      </div>
    </div>
  );
}

/** A single button, the way it looks on this page. */
export function ArtButton({ label, hint }: { label: string; hint?: string }) {
  return (
    <div className="hw-stack center">
      <span className="hw-btn">{label}</span>
      {hint ? <small className="hw-hint">{hint}</small> : null}
    </div>
  );
}

/** A web page with the side panel open beside it. */
export function ArtSidePanel({ agents }: { agents: AgentKey[] }) {
  return (
    <div className="hw-browser">
      <div className="hw-split">
        <div className="hw-page">
          <span className="hw-bar w80" />
          <span className="hw-bar w60" />
          <span className="hw-bar w70" />
          <span className="hw-bar w50" />
        </div>
        <div className="hw-panel">
          <div className="hw-faces">
            {agents.map((a) => (
              <Face key={a} agent={a} size={16} />
            ))}
          </div>
          <span className="hw-pill">This page</span>
          <span className="hw-bar w80" />
        </div>
      </div>
    </div>
  );
}

/** An email on its way to the team's address. */
export function ArtEmail({ to, subject }: { to: string; subject: string }) {
  return (
    <div className="hw-win">
      <div className="hw-row">
        <span className="hw-k">To</span>
        <span className="hw-mono small">{to}</span>
      </div>
      <div className="hw-row">
        <span className="hw-k">Subject</span>
        <span className="small">{subject}</span>
      </div>
      <span className="hw-bar w80" />
      <span className="hw-bar w60" />
    </div>
  );
}

/** The team passing a message to the teammate who fits. */
export function ArtHandoff({ from, to, label }: { from: AgentKey; to: AgentKey; label: string }) {
  return (
    <div className="hw-stack center">
      <div className="hw-hand">
        <Face agent={from} size={34} />
        <span className="hw-arrow" />
        <Face agent={to} size={34} />
      </div>
      <small className="hw-hint">{label}</small>
    </div>
  );
}

/** A short exchange of messages, on a phone, in an inbox or in a channel. */
export function ArtChat({ lines, phone, channel }: { lines: { me?: boolean; agent?: AgentKey; text: string }[]; phone?: boolean; channel?: string }) {
  return (
    <div className={phone ? "hw-phone" : "hw-stack"}>
      {channel ? <small className="hw-hint"># {channel}</small> : null}
      {lines.map((l, i) => (
        <div key={i} className={`hw-msg${l.me ? " me" : ""}`}>
          {l.agent ? <Face agent={l.agent} size={16} /> : null}
          <span className={`hw-bub${l.me ? " me" : ""}`}>{l.text}</span>
        </div>
      ))}
    </div>
  );
}

/** A six-digit code, as it arrives by text. */
export function ArtCode() {
  return (
    <div className="hw-stack center">
      <div className="hw-field wide">
        <span className="small">(415) 555-0123</span>
      </div>
      <div className="hw-code">
        {["4", "8", "1", "", "", ""].map((d, i) => (
          <span key={i} className={d ? "" : "dim"}>
            {d}
          </span>
        ))}
      </div>
    </div>
  );
}
