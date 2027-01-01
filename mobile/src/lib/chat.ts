// The chat behind the Telos screen: reading saved messages a page at a time, and following a reply to its end.
import type { ChatEvent } from "@web/agentLoop.ts";
import { storedCards, type Card } from "@web/cards.ts";
import { readLines } from "@web/chat.ts";
import type { SupabaseClient } from "@supabase/supabase-js";

export type Item = { key: string; who: "me" | "telos" | "note"; text: string; cards: Card[]; bad?: boolean; stopped?: boolean };
/** What's on screen. more: there are earlier messages to show. */
export type Page = { items: Item[]; more: boolean };
type Saved = { id: number; role: string; content: string; meta: Record<string, unknown> | null };
export const PAGE = 100;

const toItem = (m: Saved): Item => ({ key: String(m.id), who: m.role === "user" ? "me" : m.role === "note" ? "note" : "telos", text: m.content, cards: storedCards(m.meta), bad: Boolean(m.meta?.error), stopped: m.meta?.stopped === true });

/** The newest messages of a chat, or the ones just before the message `before`. Oldest first. */
export async function readPage(sb: SupabaseClient, ws: string, thread: string, before?: string): Promise<Page> {
  let q = sb.from("messages").select("id, role, content, meta").eq("thread_id", thread).eq("workspace_id", ws);
  if (before) q = q.lt("id", Number(before));
  const { data, error } = await q.order("id", { ascending: false }).limit(PAGE);
  if (error) throw new Error("We couldn't load this chat. Try again.");
  const rows = (data ?? []) as Saved[];
  return { items: rows.reverse().map(toItem), more: rows.length === PAGE };
}

/** The newest page, under the earlier messages already on screen when the two meet. */
export function merge(shown: Item[], fresh: Page, more: boolean): Page {
  const first = Number(fresh.items[0]?.key);
  const older = shown.filter((m) => Number(m.key) < first);
  if (!older.length || !shown.some((m) => Number(m.key) >= first)) return fresh;
  return { items: [...older, ...fresh.items], more };
}

const lastSaid = (items: Item[]) => items.findLast((m) => m.who !== "note");

/** True when the last question has a whole reply. */
export function answered(items: Item[]): boolean {
  const last = lastSaid(items);
  return last?.who === "telos" && !last.stopped && !last.bad;
}

/** The saved chat, with the part of a reply this phone got when nothing of it was saved. */
export const withPart = (items: Item[], part: Item | null) => (part && lastSaid(items)?.who === "me" ? [...items, part] : items);

/** Words that didn't go, back in the box above anything typed since. */
export const putBack = (words: string, typed: string) => (typed ? `${words}\n${typed}` : words);

/** The line went away before the reply was done. The server already has the message. */
export class Dropped extends Error {
  constructor() {
    super("The connection dropped before Telos finished.");
  }
}

/** Reads a reply to its end, calling onEvent for each line. Throws Dropped when it stops before {type:"done"}. */
export async function readReply(reader: { read: () => Promise<{ value?: Uint8Array; done: boolean }> }, onEvent: (e: ChatEvent) => void, signal: AbortSignal) {
  const decoder = new TextDecoder();
  let buffer = "";
  let whole = false;
  const take = (text: string) => {
    const { events, rest } = readLines(buffer + text);
    buffer = rest;
    for (const e of events) {
      if (e.type === "done") whole = true;
      onEvent(e);
    }
  };
  for (;;) {
    const { value, done } = await reader.read().catch((e) => {
      if (signal.aborted) throw e;
      return { value: undefined, done: true };
    });
    if (done) break;
    take(decoder.decode(value, { stream: true }));
  }
  take("\n");
  if (!whole && !signal.aborted) throw new Dropped();
}
