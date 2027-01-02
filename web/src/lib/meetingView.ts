// What the Meetings page and a lead's drawer show for one meeting (src/components/MeetingNotes.tsx). Pure, so tested.
import { SOURCE_WORD, type Meeting, type Todo } from "./meetingNotes.ts";

const DAY_CHARS = 10;
const SNIPPET = 160;

/** A to-do as one line: "Send the price list (Ana, by 2026-12-20)". */
export function todoLine(t: Todo): string {
  const extra = [t.who, t.due ? `by ${t.due}` : null].filter(Boolean).join(", ");
  return extra ? `${t.text} (${extra})` : t.text;
}

/** The small line under a meeting's title: its day, where it came from and its to-dos. */
export function meetingMeta(m: Pick<Meeting, "started_at" | "created_at" | "source" | "todos">): string {
  const n = m.todos.length;
  const day = new Date((m.started_at ?? m.created_at).slice(0, DAY_CHARS)).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  return [day, SOURCE_WORD[m.source], n === 1 ? "1 to-do" : `${n} to-dos`].join(" · ");
}

/** The summary's start, for the list. */
export const summarySnippet = (s: string) => (s.length > SNIPPET ? `${s.slice(0, SNIPPET - 1).trimEnd()}…` : s);

export type FollowUpState = "none" | "draft" | "waiting" | "sent" | "not_sent";

/** Where the follow-up email is, from the meeting and its approval's status. */
export function followUpState(m: Pick<Meeting, "follow_up" | "follow_up_approval">, approvalStatus: string | null | undefined): FollowUpState {
  if (!m.follow_up) return "none";
  if (!m.follow_up_approval) return "draft";
  const byStatus: Record<string, FollowUpState> = { pending: "waiting", approved: "waiting", running: "waiting", done: "sent", denied: "not_sent", failed: "not_sent" };
  return byStatus[approvalStatus ?? ""] ?? "not_sent";
}

export const FOLLOW_UP_WORDS: Record<FollowUpState, string> = {
  none: "No follow-up email for this call.",
  draft: "Telos drafted a follow-up. Connect Gmail or Outlook in Settings, Apps to send it.",
  waiting: "Telos's follow-up email is waiting for your approval.",
  sent: "The follow-up email was sent.",
  not_sent: "The follow-up email wasn't sent.",
};

// A file name's extension. Accepts ".mp3" in "call.mp3"; rejects "notes" (no dot).
// https://regex101.com/?flavor=javascript&regex=%5C.%5Ba-z0-9%5D%2B%24&flags=i&testString=call.mp3%0Anotes
const EXTENSION = /\.[a-z0-9]+$/i;

/** A file's name without its extension, as a meeting's name. */
export const baseName = (file: string) => file.replace(EXTENSION, "");
