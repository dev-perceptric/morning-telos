// Spaces: one shared page per client (supabase/059_spaces.sql). The form's rules, which Space an email belongs to,
// and the page's timeline. Shared by the page and find_spaces. Pure, so tests check every rule.
import { cleanEmail, type Meeting } from "./meetingNotes.ts";

export type Space = { id: string; workspace_id: string; name: string; about: string; domain: string | null; emails: string[]; created_at: string; updated_at: string };
export const SPACE_COLUMNS = "id, workspace_id, name, about, domain, emails, created_at, updated_at";
export type SpaceItem = { id: string; space_id: string; kind: "note" | "todo" | "email"; title: string; body: string; who: string | null; done: boolean; at: string; created_by: string | null };
export const ITEM_COLUMNS = "id, space_id, kind, title, body, who, done, at, created_by";

/** Email services anyone can use. A client on one is matched by their full address only. */
const FREE_MAIL = new Set("gmail.com googlemail.com outlook.com hotmail.com live.com msn.com yahoo.com ymail.com icloud.com me.com mac.com aol.com proton.me protonmail.com pm.me gmx.com gmx.de web.de mail.com zoho.com yandex.com fastmail.com hey.com comcast.net verizon.net att.net sbcglobal.net cox.net naver.com qq.com 163.com orange.fr wanadoo.fr free.fr libero.it t-online.de".split(" "));
export const isFreeMail = (domain: string) => FREE_MAIL.has(domain);

const MAX_NAME = 120;
const MAX_ABOUT = 4000;
const MAX_EMAILS = 50;

/** The domain in what someone typed for a website. "https://www.Acme.com/about" is acme.com. Null when it isn't one. */
export function domainFrom(typed: string): string | null {
  const s = typed.trim().toLowerCase();
  try {
    const host = new URL(s.includes("://") ? s : `https://${s}`).hostname.replace(/^www\./, "");
    return host.includes(".") ? host : null;
  } catch {
    return null;
  }
}

/** Check the Space form. Returns the values to save, or a message to show. */
export function cleanSpace(f: { name: string; about: string; website: string; emails: string }): { ok: true; value: Pick<Space, "name" | "about" | "domain" | "emails"> } | { ok: false; error: string } {
  const name = f.name.trim();
  if (!name) return { ok: false, error: "Enter the client's name." };
  if (name.length > MAX_NAME) return { ok: false, error: `The name can be up to ${MAX_NAME} letters.` };
  if (f.about.length > MAX_ABOUT) return { ok: false, error: "Those notes are too long. Keep them under 4,000 letters." };
  const domain = f.website.trim() ? domainFrom(f.website) : null;
  if (f.website.trim() && !domain) return { ok: false, error: "Enter a website like acme.com." };
  if (domain && isFreeMail(domain)) return { ok: false, error: `Lots of people use ${domain}. Leave the website empty and add the client's full email address.` };
  const typed = f.emails.split(/[\s,;]+/).filter(Boolean);
  const bad = typed.find((e) => !cleanEmail(e));
  if (bad) return { ok: false, error: `"${bad.slice(0, 80)}" isn't an email address.` };
  const emails = [...new Set(typed.map((e) => cleanEmail(e)!))];
  if (emails.length > MAX_EMAILS) return { ok: false, error: `A Space can have up to ${MAX_EMAILS} email addresses.` };
  return { ok: true, value: { name, about: f.about.trim(), domain, emails } };
}

/** The Space an email address belongs to: its exact address first, then its domain. The same rule as space_has_email in SQL. */
export function spaceFor<T extends Pick<Space, "domain" | "emails">>(spaces: T[], email: string): T | null {
  const e = email.toLowerCase();
  return spaces.find((s) => s.emails.includes(e)) ?? spaces.find((s) => s.domain !== null && e.split("@")[1] === s.domain) ?? null;
}

export type TimelineEntry = { key: string; at: string } & ({ kind: "note" | "email"; item: SpaceItem } | { kind: "meeting"; meeting: Meeting });

/** Notes, shared emails and meetings together, newest first. To-dos have their own list. */
export function spaceTimeline(items: SpaceItem[], meetings: Meeting[]): TimelineEntry[] {
  return [
    ...items.flatMap((i): TimelineEntry[] => (i.kind === "todo" ? [] : [{ key: i.id, at: i.at, kind: i.kind, item: i }])),
    ...meetings.map((m): TimelineEntry => ({ key: m.id, at: m.started_at ?? m.created_at, kind: "meeting", meeting: m })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** Open to-dos first, oldest first, then the done ones. */
export const sortTodos = (items: SpaceItem[]) => items.filter((i) => i.kind === "todo").sort((a, b) => Number(a.done) - Number(b.done) || Date.parse(a.at) - Date.parse(b.at));

/** A meeting's to-dos that aren't on the Space's list yet. */
export const newTodos = (m: Pick<Meeting, "todos">, items: SpaceItem[]) => {
  const have = new Set(items.filter((i) => i.kind === "todo").map((i) => i.title.toLowerCase()));
  return m.todos.filter((t) => !have.has(t.text.slice(0, 300).toLowerCase())).map((t) => ({ title: t.text.slice(0, 300), who: t.who?.slice(0, 200) ?? null }));
};
