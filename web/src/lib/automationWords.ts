// How automations read on screen (src/components/AutomationPanel.tsx and Automations.tsx). Pure, so tests check the words.

import { appName, isAppId } from "./composio/catalog.ts";
import { ago } from "./home.ts";

const RUN_WORDS: Record<string, string> = { SUCCEEDED: "Worked", FAILED: "Failed", RUNNING: "Running", QUEUED: "Waiting to run", TIMEOUT: "Took too long", PAUSED: "Paused" };
/** A run's status in a word or two. */
export const runWord = (s: string) => RUN_WORDS[s] ?? s.charAt(0) + s.slice(1).toLowerCase().replaceAll("_", " ");

/** An app's name. One we have no name for shows its id as words: "google-forms" is "Google Forms". */
export const appWord = (app: string) => (isAppId(app) ? appName(app) : app.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" "));

/** When something happened, to end a sentence with: "just now", "5m ago", "on Nov 18". */
export function whenAgo(iso: string, now = Date.now()): string {
  const t = ago(iso, now);
  return t === "now" ? "just now" : /^\d+[mh]$/.test(t) ? `${t} ago` : t ? `on ${t}` : "";
}

const MAX_REASON = 160;
/** What a test did at one step: it worked, or the reason it didn't. */
export function stepWord(r: { status: string; output: string }): string {
  if (r.status === "SUCCEEDED") return "Worked";
  const why = r.output && r.output !== "null" ? r.output.slice(0, MAX_REASON) : "No reason was given.";
  return `${runWord(r.status)}: ${why}`;
}

export type AutomationView = "all" | "on" | "off";
/** The list on the Automations tab for the picked view, the ones that are on first. */
export function shownIn<T extends { on: boolean }>(rows: readonly T[], view: AutomationView): T[] {
  return rows.filter((r) => view === "all" || r.on === (view === "on")).sort((a, b) => Number(b.on) - Number(a.on));
}
