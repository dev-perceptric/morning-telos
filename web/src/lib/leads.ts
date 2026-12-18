// Midas's leads: the list he keeps for a business with no CRM (028_leads.sql). Shared by the Leads tab
// (src/components/Leads.tsx), his save_lead and find_leads tools (src/lib/leadTools.ts) and the tests.
import { emailWords } from "./cards.ts";
import { linkedinLinkOf, profileKey } from "./linkedin/ids.ts";

export type Stage = "open" | "won" | "lost";
export type Lead = {
  id: string;
  name: string;
  company: string;
  email: string | null;
  phone: string | null;
  /** Their LinkedIn profile link, in one shape (profileKey). The inbox sync matches LinkedIn messages to it (044). */
  linkedin: string | null;
  value: number | null;
  stage: Stage;
  next_step: string;
  next_date: string | null;
  last_contact: string | null;
  notes: string;
  /** "hermes" means Midas wrote it: the value is from before the team was renamed, and 028_leads.sql only allows it. */
  source: "person" | "hermes";
  created_at: string;
  updated_at: string;
};
export const LEAD_COLUMNS = "id, name, company, email, phone, linkedin, value, stage, next_step, next_date, last_contact, notes, source, created_at, updated_at";
export const STAGES: Stage[] = ["open", "won", "lost"];

/** The fields a person or Midas may set, checked. */
export type LeadFields = { name: string; company: string; email: string | null; phone: string | null; linkedin: string | null; value: number | null; stage: Stage; next_step: string; next_date: string | null; notes: string };

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const LINKEDIN_MAX = 300;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Checks what came in. `partial` (a change to a saved lead) keeps fields that weren't sent. */
export function cleanLead(v: Record<string, unknown>, partial = false): { ok: true; value: Partial<LeadFields> } | { ok: false; error: string } {
  const out: Partial<LeadFields> = {};
  if (!partial || "name" in v) {
    const name = str(v.name, 120);
    if (!name) return { ok: false, error: "Give the lead's name." };
    out.name = name;
  }
  if ("company" in v) out.company = str(v.company, 120);
  if ("email" in v) {
    const email = str(v.email, 200).toLowerCase();
    if (email && !EMAIL.test(email)) return { ok: false, error: "That email doesn't look right." };
    out.email = email || null;
  }
  if ("phone" in v) out.phone = str(v.phone, 40) || null;
  if ("linkedin" in v) {
    const raw = str(v.linkedin, LINKEDIN_MAX);
    const key = raw ? profileKey(raw) : null;
    if (raw && !key) return { ok: false, error: "That LinkedIn link doesn't look right. Use the link to their profile, like linkedin.com/in/their-name." };
    out.linkedin = key;
  }
  if ("value" in v) {
    const raw = typeof v.value === "string" ? v.value.replace(/[$,\s]/g, "") : v.value;
    if (raw === "" || raw === null || raw === undefined) out.value = null;
    else {
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0 || n > 100_000_000) return { ok: false, error: "Give the deal value as a number." };
      out.value = Math.round(n * 100) / 100;
    }
  }
  if ("stage" in v) {
    if (!STAGES.includes(v.stage as Stage)) return { ok: false, error: "The stage is open, won or lost." };
    out.stage = v.stage as Stage;
  }
  if ("next_step" in v) out.next_step = str(v.next_step, 200);
  if ("next_date" in v) {
    const d = str(v.next_date, 10);
    if (d && !DAY.test(d)) return { ok: false, error: "Give the next date as YYYY-MM-DD." };
    out.next_date = d || null;
  }
  if ("notes" in v) out.notes = str(v.notes, 4000);
  return { ok: true, value: out };
}

/** Midas's line at the top of the Leads tab. Null with no open leads and nothing waiting. */
export function leadsSummary(leads: readonly Pick<Lead, "stage" | "value">[], waiting: number): string | null {
  const open = leads.filter((l) => l.stage === "open");
  if (!open.length && !waiting) return null;
  const worth = open.reduce((s, l) => s + (l.value ?? 0), 0);
  const parts = [`${open.length === 1 ? "1 open deal" : `${open.length} open deals`}${worth ? ` worth $${worth.toLocaleString("en-US", { maximumFractionDigits: 0 })}` : ""}`];
  if (waiting) parts.push(`${waiting === 1 ? "1 follow-up waits" : `${waiting} follow-ups wait`} for your OK`);
  return `${parts.join(", and ")}.`;
}

/** Midas's emails waiting for the person's OK, by the address they go to. */
export function followupsByEmail(rows: readonly { id: number; product: string; input: Record<string, unknown> | null; status: string }[]): Map<string, { approvalId: number; to: string; subject: string | null; body: string | null; input: Record<string, unknown> }[]> {
  const out = new Map<string, { approvalId: number; to: string; subject: string | null; body: string | null; input: Record<string, unknown> }[]>();
  for (const r of rows) {
    if (r.status !== "pending" || !r.input || (r.product !== "gmail" && r.product !== "outlook")) continue;
    const w = emailWords(r.input);
    if (!w.to || !w.body) continue;
    for (const to of w.to.split(/\s*,\s*/).map((x) => x.toLowerCase()).filter(Boolean)) {
      out.set(to, [...(out.get(to) ?? []), { approvalId: r.id, to, subject: w.subject, body: w.body, input: r.input }]);
    }
  }
  return out;
}

// ─────────────── LinkedIn messages (044_linkedin_inbox.sql) ───────────────

/** One LinkedIn message with a lead, as lead_messages keeps it. "in" is the lead writing; "out" is the owner. */
export type LeadMessage = {
  id: string;
  lead_id: string;
  channel: "linkedin";
  direction: "in" | "out";
  /** An "out" message the owner typed in LinkedIn themselves, not one Midas sent. */
  by_hand: boolean;
  conversation: string | null;
  profile_url: string | null;
  name: string | null;
  body: string;
  sent_at: string;
};
export const LEAD_MESSAGE_COLUMNS = "id, lead_id, channel, direction, by_hand, conversation, profile_url, name, body, sent_at";

/** Where "Open on LinkedIn" goes for a message: its conversation, else the lead's profile. */
export const messageLink = (m: Pick<LeadMessage, "conversation" | "profile_url">, lead?: Pick<Lead, "linkedin"> | null) =>
  linkedinLinkOf({ conversation: m.conversation, profile_url: m.profile_url }) ?? lead?.linkedin ?? null;

const SNIPPET_MAX = 280;
const DAY_CHARS = "YYYY-MM-DD".length;
// Each run of spaces and line breaks: accepts " \n " (becomes one space); leaves "ab" alone.
// https://regex101.com/?regex=%5Cs%2B&testString=a%20%0A%20b
const SPACES = /\s+/g;
const squash = (t: string) => t.replace(SPACES, " ").trim();

/** Who wrote a LinkedIn message: the lead, the owner by hand, or Midas (an "out" message he sent, by_hand false). */
export function messageAuthor(m: Pick<LeadMessage, "direction"> & { by_hand?: boolean }, leadName: string, owner: string): string {
  if (m.direction === "in") return leadName;
  return m.by_hand === false ? "Midas" : owner;
}

/** One message as Midas reads it: who wrote, when, and the words, cut short. */
export function messageLine(m: Pick<LeadMessage, "direction" | "body" | "sent_at"> & { by_hand?: boolean }, leadName: string): string {
  const who = messageAuthor(m, leadName, "The owner");
  const words = squash(m.body);
  return `${m.sent_at.slice(0, DAY_CHARS)} on LinkedIn, ${who}: ${words.length > SNIPPET_MAX ? `${words.slice(0, SNIPPET_MAX)}...` : words}`;
}

/** The newest reply from each lead, newest lead first: what the Leads tab shows under "New on LinkedIn". */
export function latestReplies<T extends Pick<LeadMessage, "lead_id" | "direction" | "sent_at">>(messages: readonly T[]): T[] {
  const newest = new Map<string, T>();
  messages
    .filter((m) => m.direction === "in")
    .forEach((m) => {
      const had = newest.get(m.lead_id);
      if (!had || Date.parse(m.sent_at) > Date.parse(had.sent_at)) newest.set(m.lead_id, m);
    });
  return [...newest.values()].sort((a, b) => Date.parse(b.sent_at) - Date.parse(a.sent_at));
}

// ─────────────── Midas's LinkedIn sends (045_linkedin_send.sql) ───────────────

/** One LinkedIn invite or message Midas was cleared to send, as the Leads tab reads it. */
export type LinkedInSend = {
  id: string;
  lead_id: string;
  kind: "invite" | "message";
  body: string;
  status: "queued" | "sending" | "sent" | "done" | "skipped" | "failed" | "stopped" | "unknown";
  reason: string | null;
  dry: boolean;
  accepted_at: string | null;
  withdrawn_at: string | null;
  sent_at: string | null;
  created_at: string;
};
export const LINKEDIN_SEND_COLUMNS = "id, lead_id, kind, body, status, reason, dry, accepted_at, withdrawn_at, sent_at, created_at";

const SEND_STATUS: Record<LinkedInSend["status"], (kind: string) => string> = {
  queued: (k) => `${k} waiting to go`,
  sending: (k) => `${k} going out now`,
  sent: (k) => `${k} sent`,
  done: () => "Already connected, so no invite was needed",
  skipped: (k) => `${k} not sent`,
  failed: (k) => `${k} didn't go`,
  stopped: (k) => `${k} stopped`,
  unknown: (k) => `${k} may have gone. Check LinkedIn before you send again`,
};

/** A send's status in a few words: "Invite sent, accepted", "Message waiting to go: Today's ... used up". */
export function sendStatusText(s: Pick<LinkedInSend, "kind" | "status" | "reason" | "dry" | "accepted_at" | "withdrawn_at">): string {
  const kind = s.kind === "invite" ? "Invite" : "Message";
  const head = SEND_STATUS[s.status](kind);
  if (s.dry) return `Dry run. ${kind} not sent, because LinkedIn sending is off`;
  if (s.kind === "invite" && s.accepted_at && s.status === "sent") return `${head}, accepted`;
  if (s.kind === "invite" && s.withdrawn_at) return `${head}, withdrawn with no answer`;
  return s.reason && s.status !== "sent" && s.status !== "done" ? `${head}: ${s.reason}` : head;
}

/** The tag on a lead's row: its newest LinkedIn invite or message, in two or three words. Null with none. */
export function sendTag(sends: readonly Pick<LinkedInSend, "kind" | "status" | "accepted_at" | "created_at">[]): string | null {
  const newest = [...sends].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  if (!newest) return null;
  if (newest.kind === "invite" && (newest.accepted_at || newest.status === "done")) return "Connected on LinkedIn";
  if (newest.status === "queued" || newest.status === "sending") return newest.kind === "invite" ? "Invite queued" : "Message queued";
  if (newest.status === "sent") return newest.kind === "invite" ? "Invite sent" : "Messaged on LinkedIn";
  return null;
}
