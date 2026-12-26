"use client";

// The ways to reach the team from outside the app (Settings > Text your team): one card each for Slack, texts and
// Telegram, all with the same top line. One that isn't set up yet is a quiet line under the ones that work.

import type { ReactNode } from "react";
import { Icon, type IconName } from "./icons";

/** Slack's own mark, drawn here so it never waits on another site. */
const SlackLogo = () => (
  <svg viewBox="0 0 122.8 122.8" width="20" height="20" aria-hidden="true">
    <path fill="#e01e5a" d="M25.8 77.6a12.9 12.9 0 1 1-12.9-12.9h12.9zm6.5 0a12.9 12.9 0 0 1 25.8 0v32.3a12.9 12.9 0 0 1-25.8 0z" />
    <path fill="#36c5f0" d="M45.2 25.8a12.9 12.9 0 1 1 12.9-12.9v12.9zm0 6.5a12.9 12.9 0 0 1 0 25.8H12.9a12.9 12.9 0 0 1 0-25.8z" />
    <path fill="#2eb67d" d="M97 45.2a12.9 12.9 0 1 1 12.9 12.9H97zm-6.5 0a12.9 12.9 0 0 1-25.8 0V12.9a12.9 12.9 0 0 1 25.8 0z" />
    <path fill="#ecb22e" d="M77.6 97a12.9 12.9 0 1 1-12.9 12.9V97zm0-6.5a12.9 12.9 0 0 1 0-25.8h32.3a12.9 12.9 0 0 1 0 25.8z" />
  </svg>
);

export type ChannelName = "Slack" | "Text messages" | "Telegram";
const ICON: Record<Exclude<ChannelName, "Slack">, IconName> = { "Text messages": "message", Telegram: "send" };
const Mark = ({ name }: { name: ChannelName }) => <span className="chan-ic">{name === "Slack" ? <SlackLogo /> : <Icon name={ICON[name]} />}</span>;

/** The top of a card: the mark, the name, a green dot once it's connected, one line, and the buttons on the right. */
export function ChannelHead({ name, on, sub, children }: { name: ChannelName; on?: boolean; sub: ReactNode; children?: ReactNode }) {
  return (
    <div className="chan-h">
      <Mark name={name} />
      <div className="chan-tx">
        <h2>
          {name}
          {on ? <span className="intg-dot" role="img" aria-label="Connected" /> : null}
        </h2>
        <p>{sub}</p>
      </div>
      {children ? <div className="chan-act">{children}</div> : null}
    </div>
  );
}

/** One the server can't offer yet. */
export function ChannelSoon({ name }: { name: ChannelName }) {
  return (
    <section className="chan-soon">
      <Mark name={name} />
      <h2>{name}</h2>
      <span className="tag">Coming soon</span>
    </section>
  );
}
