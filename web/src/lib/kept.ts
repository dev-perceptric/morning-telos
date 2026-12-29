// What each page last showed, kept in this tab's memory, so opening a page again draws it at once while it checks for
// changes. Never written to the browser's storage. It belongs to one signed-in person: signing out, or signing in as
// someone else, clears it (keepFor), and every key names the business, so nothing crosses over.

/** Things kept at most. The one used longest ago goes first. */
export const KEPT_MAX = 200;

const kept = new Map<string, unknown>();
let owner: string | null = null;

/** Says who is signed in. Anyone but the person before means starting empty. */
export function keepFor(userId: string | null): void {
  if (userId === owner) return;
  owner = userId;
  kept.clear();
}

/** Keeps what a page shows. Nothing is kept while nobody is signed in, or before the page has loaded (null). */
export function keep(key: string, value: unknown): void {
  if (owner === null || value === null || value === undefined) return;
  kept.delete(key);
  kept.set(key, value);
  if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value as string);
}

/** What the page showed last time, or null. */
export function recall<T>(key: string): T | null {
  return (kept.get(key) as T | undefined) ?? null;
}
