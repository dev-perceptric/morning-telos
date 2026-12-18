// Summary emails from notetaker apps (Otter, Fireflies, Fathom, tl;dv, Read.ai, Zoom AI Companion, Notes by Gemini):
// which emails they are and the meeting's name. Copied from Omniscient's src/lib/notetaker.ts and trimmed: there the
// email's sections, dates and attendees are read by hand; here the AI reads the summary the way it reads a transcript
// (src/lib/meetingNotes.ts), so only spotting the email and its title are left. Pure, so it's tested.
//
// They reach the team through the team address (src/lib/teamEmailInbound.ts): a member forwards one, or the
// owner's mailbox forwards them on its own with a filter. Either way, it becomes meeting notes instead of a chat turn.

import { addressOf } from "./teamEmail.ts";

export type Vendor = "otter" | "fireflies" | "fathom" | "tldv" | "readai" | "zoom" | "gemini";
export const VENDOR_NAME: Record<Vendor, string> = { otter: "Otter", fireflies: "Fireflies", fathom: "Fathom", tldv: "tl;dv", readai: "Read.ai", zoom: "Zoom AI Companion", gemini: "Gemini" };

/** Apps that only ever send meeting notes and account mail, by the domain they send from. */
const DOMAINS: readonly [string, Vendor][] = [
  ["otter.ai", "otter"],
  ["fireflies.ai", "fireflies"],
  ["fathom.video", "fathom"],
  ["tldv.io", "tldv"],
  ["read.ai", "readai"],
];

// Zoom sends other mail too, so for Zoom the subject decides. Accepts "Meeting summary for Weekly sync"; rejects "Your invoice".
// https://regex101.com/?flavor=javascript&flags=i&regex=meeting%20summary%7Csummary%20for%7Csummary%20of&testString=Meeting%20summary%20for%20Weekly%20sync
const ZOOM_SUMMARY = /meeting summary|summary for|summary of/i;
// Google sends other mail too: Gemini's notes come from gemini-notes@google.com or say so. Accepts "Notes by Gemini"; rejects "Security alert".
// https://regex101.com/?flavor=javascript&flags=i&regex=notes%20by%20gemini&testString=Notes%20by%20Gemini%3A%20Weekly%20sync
const GEMINI_SUBJECT = /notes by gemini/i;
// Mail from these apps that isn't a meeting summary. Accepts "Your trial ends soon"; rejects "Weekly sync notes".
// https://regex101.com/?flavor=javascript&flags=i&regex=%5Cb(newsletter%7Cdigest%7Cinvoice%7Creceipt%7Cverify%20your%7Cverification%20code%7Creset%20your%20password%7Cyour%20(free%20)%3Ftrial%7Cupgrade%20to%7Cwebinar%7Cwelcome%20to)%5Cb&testString=Your%20trial%20ends%20soon
const NOT_SUMMARY = /\b(newsletter|digest|invoice|receipt|verify your|verification code|reset your password|your (free )?trial|upgrade to|webinar|welcome to)\b/i;
// Words that say it is a summary after all. Accepts "Weekly digest: meeting recap"; rejects "Weekly digest".
// https://regex101.com/?flavor=javascript&flags=i&regex=summary%7Crecap%7Cnotes%7Creport&testString=Weekly%20digest%3A%20meeting%20recap
const SUMMARY_WORDS = /summary|recap|notes|report/i;

const endsWith = (domain: string, d: string) => domain === d || domain.endsWith(`.${d}`);

/** The notetaker an email comes from, or null. Mail that isn't a meeting summary (a receipt, a trial notice) is null. */
export function notetakerOf(from: string | null | undefined, subject?: string | null): Vendor | null {
  const email = addressOf(from ?? "");
  if (!email) return null;
  const at = email.lastIndexOf("@");
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const s = subject ?? "";
  if (NOT_SUMMARY.test(s) && !SUMMARY_WORDS.test(s)) return null;
  const known = DOMAINS.find(([d]) => endsWith(domain, d));
  if (known) return known[1];
  if (endsWith(domain, "zoom.us") && ZOOM_SUMMARY.test(s)) return "zoom";
  if (domain === "google.com" && (local === "gemini-notes" || GEMINI_SUBJECT.test(s))) return "gemini";
  return null;
}

// The "From:" line of a forwarded email, as Gmail, Outlook and Apple Mail write it. Accepts "From: Otter <no-reply@otter.ai>"; rejects "Sent from my phone".
// https://regex101.com/?flavor=javascript&flags=im&regex=%5E%5Cs*%5C*%3F(%3F%3Afrom%7Cvon%7Cde)%5C*%3F%3A%5C*%3F%5Cs*(.%2B)%24&testString=From%3A%20Otter%20%3Cno-reply%40otter.ai%3E
const FORWARDED_FROM = /^\s*\*?(?:from|von|de)\*?:\*?\s*(.+)$/im;
// The "Subject:" line of a forwarded email. Accepts "Subject: Weekly sync notes"; rejects "Sub: x".
// https://regex101.com/?flavor=javascript&flags=im&regex=%5E%5Cs*%5C*%3F(%3F%3Asubject%7Cbetreff%7Cobjet)%5C*%3F%3A%5C*%3F%5Cs*(.%2B)%24&testString=Subject%3A%20Weekly%20sync%20notes
const FORWARDED_SUBJECT = /^\s*\*?(?:subject|betreff|objet)\*?:\*?\s*(.+)$/im;

/** Who sent a forwarded email, and its subject, from the forward's header lines. Null when there are none. */
export function forwardedHeader(text: string): { from: string; subject: string | null } | null {
  const from = text.match(FORWARDED_FROM)?.[1]?.trim();
  if (!from) return null;
  return { from, subject: text.match(FORWARDED_SUBJECT)?.[1]?.trim() ?? null };
}

/**
 * The notetaker summary in an email to the team address: one the app sent itself (or a mailbox filter passed on with
 * its sender kept), or one a person forwarded. Null for any other email.
 */
export function notetakerEmail(e: { from: string | null; subject: string | null; text: string; forward: boolean }): { vendor: Vendor; subject: string | null; direct: boolean } | null {
  const direct = notetakerOf(e.from, e.subject);
  if (direct) return { vendor: direct, subject: e.subject, direct: true };
  if (!e.forward) return null;
  const inner = forwardedHeader(e.text);
  const vendor = inner ? notetakerOf(inner.from, inner.subject ?? e.subject) : null;
  return vendor ? { vendor, subject: inner?.subject ?? e.subject, direct: false } : null;
}

// "Re:" and "Fwd:" in front. Accepts "Fwd: Re: Notes"; rejects "Notes".
// https://regex101.com/?flavor=javascript&flags=i&regex=%5E%5Cs*((re%7Cfwd%3F)%5Cs*%3A%5Cs*)%2B&testString=Fwd%3A%20Re%3A%20Notes
const REPLY_PREFIX = /^\s*((re|fwd?)\s*:\s*)+/i;
// Spaces and line breaks in a row. Accepts "a   b"; rejects "ab".
// https://regex101.com/?flavor=javascript&flags=g&regex=%5Cs%2B&testString=a%20%20%20b
const SPACES = /\s+/g;
// A name in quotes. Accepts "Notes for \"Weekly sync\""; rejects "Weekly sync".
// https://regex101.com/?flavor=javascript&regex=%22(%5B%5E%22%5D%7B2%2C200%7D)%22%7C%E2%80%9C(%5B%5E%E2%80%9D%5D%7B2%2C200%7D)%E2%80%9D&testString=Notes%20for%20%22Weekly%20sync%22
const QUOTED = /"([^"]{2,200})"|“([^”]{2,200})”/;
// The app's own words around the meeting's name. Accepts "Your meeting notes for "; rejects "Weekly sync".
// https://regex101.com/?flavor=javascript&flags=i&regex=%5E(your%5Cs%2B)%3F(meeting%5Cs%2B)%3F(notes%7Crecap%7Csummary%7Creport%7Cminutes)%5Cs*(are%5Cs%2Bready%5Cs*)%3F(for%7Cfrom%7Cof%7Con%7C%3A%7C-)%5Cs*&testString=Your%20meeting%20notes%20for%20Weekly%20sync
const LEAD_WORDS = /^(your\s+)?(meeting\s+)?(notes|recap|summary|report|minutes)\s*(are\s+ready\s*)?(for|from|of|on|:|-)\s*/i;
// The same words, or the app's name, at the end. Accepts "Weekly sync - Recap"; rejects "Weekly sync".
// https://regex101.com/?flavor=javascript&flags=i&regex=%5Cs*(%5B-%7C%3A%5D%5Cs*)%3F(meeting%5Cs%2B)%3F(recap%7Cnotes%7Csummary%7Creport%7Cminutes%7Cby%20otter(%5C.ai)%3F%7Cby%20fireflies(%5C.ai)%3F%7Cby%20fathom%7Cby%20gemini)%5Cs*%24&testString=Weekly%20sync%20-%20Recap
const TRAIL_WORDS = /\s*([-|:]\s*)?(meeting\s+)?(recap|notes|summary|report|minutes|by otter(\.ai)?|by fireflies(\.ai)?|by fathom|by gemini)\s*$/i;
const MAX_TITLE = 200;

/** The meeting's name from the email's subject, without the app's own words around it. Null when nothing is left. */
export function notetakerTitle(subject: string | null | undefined): string | null {
  const s = (subject ?? "").replace(REPLY_PREFIX, "").replace(SPACES, " ").trim();
  if (!s) return null;
  const quoted = s.match(QUOTED);
  if (quoted) return (quoted[1] ?? quoted[2]).trim().slice(0, MAX_TITLE);
  const t = s.replace(LEAD_WORDS, "").replace(TRAIL_WORDS, "").trim();
  return t ? t.slice(0, MAX_TITLE) : null;
}
