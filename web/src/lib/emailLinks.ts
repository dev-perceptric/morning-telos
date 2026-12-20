// Links from the team emails (src/lib/teamEmails.ts) can carry ask=<message>. The app types that message into the box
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

/** The same address without ask=, so a reload or Back doesn't type it in again. Other parts, like utm tags, stay. */
export function withoutAsk(pathname: string, search: string): string {
  const q = new URLSearchParams(search);
  q.delete("ask");
  const rest = q.toString();
  return rest ? `${pathname}?${rest}` : pathname;
}
