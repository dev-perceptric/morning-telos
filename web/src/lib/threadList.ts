// The sidebar's chat list: which chats show (mine or everyone's), in what order (last activity or when they
// started), and the chats a person pinned on top. The choice is kept in the browser. Pure and shared with the browser.

/** A chat as the sidebar reads it from threads. */
export type ThreadRow = { id: string; title: string; updated_at: string; created_at?: string; created_by?: string | null };
export type ThreadWho = "mine" | "all";
export type ThreadSort = "activity" | "created";
export type ThreadView = { who: ThreadWho; sort: ThreadSort };

export const DEFAULT_VIEW: ThreadView = { who: "all", sort: "activity" };
/** Where the choice is kept in the browser. */
export const VIEW_KEY = "mt.threadView";
/** Chats the sidebar loads, and how many show under Recent. */
export const THREADS_LOADED = 30;
export const RECENT_SHOWN = 6;
/** Chats the Chats page shows at first, and how many more each time. */
export const CHATS_PAGE = 50;
/** Pinned chats shown on top. */
export const PINS_SHOWN = 10;

/** The words for each choice, in the filter menu. */
export const WHO_LABELS: Record<ThreadWho, string> = { mine: "Mine", all: "Everyone" };
export const SORT_LABELS: Record<ThreadSort, string> = { activity: "Last activity", created: "Date created" };
/** The threads column each sort reads. */
export const SORT_COLUMN: Record<ThreadSort, "updated_at" | "created_at"> = { activity: "updated_at", created: "created_at" };

/** The saved choice, or the default when nothing (or something broken) is saved. */
export function parseView(raw: string | null): ThreadView {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<ThreadView> | null;
    return {
      who: v?.who === "mine" ? "mine" : DEFAULT_VIEW.who,
      sort: v?.sort === "created" ? "created" : DEFAULT_VIEW.sort,
    };
  } catch {
    return DEFAULT_VIEW;
  }
}

/** Pinned chats in the order they were pinned (newest first), then the rest, without the pinned ones. */
export function arrangeThreads(threads: ThreadRow[], pinnedRows: ThreadRow[], pinIds: string[]): { pinned: ThreadRow[]; recent: ThreadRow[] } {
  const byId = new Map([...pinnedRows, ...threads].map((t) => [t.id, t]));
  const pinned = pinIds.map((id) => byId.get(id)).filter((t): t is ThreadRow => Boolean(t));
  const pins = new Set(pinIds);
  return { pinned, recent: threads.filter((t) => !pins.has(t.id)) };
}

// Slashes at the end of an address: matches "/" in "https://a.com/", nothing in "https://a.com".
// https://regex101.com/?regex=%2F%2B%24&testString=https%3A%2F%2Fa.com%2F
const END_SLASHES = /\/+$/;
// Any run of spaces, tabs or line breaks: matches "  \n " in "a  \n b", nothing in "ab".
// https://regex101.com/?regex=%5Cs%2B&flags=g&testString=a%20%20%0A%20b
const SPACES = /\s+/g;

/** The Chats page's search as a SQL "like" pattern: the words anywhere in the name, with %, _ and \\ meaning themselves. */
export const nameLike = (q: string) => `%${[...q].map((c) => ("%_\\".includes(c) ? `\\${c}` : c)).join("")}%`;

/** A link to the chat that works for anyone in the workspace. */
export const threadLink = (origin: string, id: string) => `${origin.replace(END_SLASHES, "")}/chat/${encodeURIComponent(id)}`;

/** The browser tab's name on a chat page: the chat's name, cut short. */
export const TAB_TITLE_MAX = 60;
export function tabTitle(title: string): string {
  const one = title.trim();
  if (!one) return "Chat";
  return one.length > TAB_TITLE_MAX ? `${one.slice(0, TAB_TITLE_MAX - 1).trim()}…` : one;
}

/** The longest name a person can give a chat (threads.title allows 200 letters). */
export const RENAME_MAX = 120;
/** A new name, trimmed, or null when it is empty or the same as before. */
export function renamed(next: string, before: string): string | null {
  const t = next.replace(SPACES, " ").trim().slice(0, RENAME_MAX);
  return t && t !== before.trim() ? t : null;
}

/** Sent on window when a chat is renamed, pinned or deleted, so the sidebar reads the list again. */
export const THREADS_CHANGED = "mt:threads";

/** When a new chat looks for its short name after the first reply: waits of 2, 3 and 5 seconds (about 2, 5, 10). */
const FIRST_CHECK_MS = 2000;
const SECOND_CHECK_MS = 3000;
const LAST_CHECK_MS = 5000;
export const TITLE_CHECKS_MS = [FIRST_CHECK_MS, SECOND_CHECK_MS, LAST_CHECK_MS];
