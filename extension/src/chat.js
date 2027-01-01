// The chat stream from POST /api/chat (NDJSON, one event per line) and how replies are shown. Copied from the app's
// web/src/lib/chat.ts.

/** Splits what has arrived so far into whole lines. The rest waits for the next chunk. Bad lines are skipped. */
export function readLines(buffer) {
  const parts = String(buffer).split("\n");
  const rest = parts.pop() ?? "";
  const events = [];
  for (const line of parts) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (e && typeof e === "object" && typeof e.type === "string") events.push(e);
    } catch {
      // A broken line is skipped. The next one still shows.
    }
  }
  return { events, rest };
}

/** The connection went away before the app said the reply was done. The app already has the message. */
export class Dropped extends Error {}

/** Reads a reply to its end, calling onEvent for each line. Throws Dropped when it stops before {type:"done"}. */
export async function readReply(reader, onEvent) {
  const decoder = new TextDecoder();
  let buffer = "";
  let whole = false;
  const take = (text) => {
    const { events, rest } = readLines(buffer + text);
    buffer = rest;
    for (const e of events) {
      if (e.type === "done") whole = true;
      onEvent(e);
    }
  };
  for (;;) {
    const { value, done } = await reader.read().catch(() => ({ done: true }));
    if (done) break;
    take(decoder.decode(value, { stream: true }));
  }
  take("\n");
  if (!whole) throw new Dropped();
}

/** Pieces of a reply: plain text and **bold**. Everything is text, so nothing in a reply runs as HTML. */
export function inlineParts(text) {
  const out = [];
  const re = /\*\*([^*\n]+)\*\*/g;
  let at = 0;
  for (const m of String(text).matchAll(re)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index), bold: false });
    out.push({ text: m[1], bold: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), bold: false });
  return out;
}

/** A reply as plain text for a Gmail reply box: no **bold** marks and no blank lines at the ends. */
export const plainReply = (text) => String(text).replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/\r\n?/g, "\n").trim();

/** The body of POST /api/chat. The page and its screenshot go only when there is one. again: answer the last message again. */
export function chatBody({ workspaceId, text, threadId, page, screenshot, again }) {
  const body = { workspaceId, text, threadId: threadId || null };
  if (again) body.again = true;
  if (page) body.page = { kind: page.kind, url: page.url, title: page.title, text: page.text, selection: page.selection ?? "" };
  if (page && screenshot) body.screenshot = screenshot;
  return body;
}

// A blank a draft left to fill in. Accepts "[price]" and "[your phone number]"; rejects "[]" and "a [ b".
// https://regex101.com/?flavor=javascript&regex=%28%5C%5B%5B%5E%5B%5C%5D%5Cn%5D%2B%5C%5D%29&testString=A%20cake%20is%20%5Bprice%5D.
const BLANK = /(\[[^[\]\n]+\])/;

/** A draft in pieces, with each [blank] on its own so the panel can mark it. */
export const splitBlanks = (text) =>
  String(text)
    .split(BLANK)
    .map((t, i) => ({ text: t, blank: i % 2 === 1 }))
    .filter((p) => p.text);
