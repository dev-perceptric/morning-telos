// Links from the team emails (src/lib/teamEmails.ts) and the website's use case pages can carry ask=<message>. The app types that message into the box
// on Home, so one click from an email starts the job the email talked about. It's only typed in, never sent: the
// person reads it and presses send, so a link someone else made can't make the team do anything.

/** The longest message a link can type in. */
export const ASK_MAX = 500;

/** The message in an address's query, cleaned up, or null when there isn't one. */
export function askFromLink(search: string): string | null {
  const raw = new URLSearchParams(search).get("ask");
  if (!raw) return null;
  const plain = [...raw].map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? " " : c)).join("");
  const text = plain.replace(/\s+/g, " ").trim().slice(0, ASK_MAX);
  return text || null;
}

/** The same address without ask= and from=, so a reload or Back doesn't type it in again. Other parts, like utm tags, stay. */
export function withoutAsk(pathname: string, search: string): string {
  const q = new URLSearchParams(search);
  q.delete("ask");
  q.delete("from");
  const rest = q.toString();
  return rest ? `${pathname}?${rest}` : pathname;
}

// Someone new has to sign up first. Google and the confirmation email come back to a plain address, so the message
// waits in the browser until they are in (App.tsx keeps invites the same way).

/** How long a message waits for someone to finish signing up. */
export const ASK_WAIT_MS = 24 * 60 * 60 * 1000;
// A use case page's name, like "chase-overdue-invoices". Rejects "a b" and "../x".
// https://regex101.com/?flavor=javascript&regex=%5E%5Ba-z0-9-%5D%7B1%2C80%7D%24&testString=chase-overdue-invoices
const PAGE = /^[a-z0-9-]{1,80}$/;
export type WaitingAsk = { text: string; from: string | null };

/** What to keep in the browser for this address, or null when its link carries no message. */
export function askToKeep(search: string, now: number): string | null {
  const text = askFromLink(search);
  if (!text) return null;
  const from = new URLSearchParams(search).get("from") ?? "";
  return JSON.stringify({ text, from: PAGE.test(from) ? from : null, at: now });
}

/** The message kept by askToKeep, or null when there is none, it is too old, or it can't be read. */
export function keptAsk(raw: string | null, now: number): WaitingAsk | null {
  if (!raw) return null;
  try {
    const { text, from, at } = JSON.parse(raw) as Record<string, unknown>;
    if (typeof text !== "string" || !text || typeof at !== "number" || at > now || now - at > ASK_WAIT_MS) return null;
    return { text: text.slice(0, ASK_MAX), from: typeof from === "string" && PAGE.test(from) ? from : null };
  } catch {
    return null;
  }
}
