// The client's Space in the Chrome extension's side panel (extension/src/space.js), next to an open Gmail email. The
// panel sends who the email is with and its subject, never its words. Reads and writes go through the caller's own
// Supabase client, so row level security decides, as on the Spaces page.
import type { SupabaseClient } from "@supabase/supabase-js";
import { labelName, type Label } from "./mail.ts";
import { cleanEmail } from "./meetingNotes.ts";
import { sortTodos, spaceFor, type SpaceItem } from "./spaces.ts";
import type { SpaceToolDeps } from "./spaceTools.ts";

const MAX_PEOPLE = 20;
const MAX_NAME = 200;
const MAX_TITLE = 300;
const MAX_ID = 100;
const TODOS = 8;

type Person = { name: string; email: string };
type Mail = { people: Person[]; subject: string; thread: string };
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** The email the panel sent, checked. */
export function readMail(body: Record<string, unknown>): Mail {
  const people = (Array.isArray(body.people) ? body.people.slice(0, MAX_PEOPLE) : []).flatMap((p): Person[] => {
    const email = cleanEmail(str((p as Partial<Person> | null)?.email, MAX_NAME));
    return email ? [{ name: str((p as Partial<Person>).name, MAX_NAME), email }] : [];
  });
  return { people, subject: str(body.subject, MAX_TITLE), thread: str(body.thread, MAX_ID) };
}

export type SpaceDo = "open" | "share" | "todo";
export type ExtensionSpace = {
  person: Person;
  label: string;
  summary: string;
  space: { id: string; name: string; about: string } | null;
  todos: { id: string; title: string; who: string | null }[];
  meeting: { at: string; text: string } | null;
  lead: { name: string; next: string } | null;
  shared: boolean;
  canEdit: boolean;
};

const must = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

/** Does the button (if any), then says what the panel shows. Null when the email names nobody but the person. */
export async function extensionSpace(db: SupabaseClient, spaces: SpaceToolDeps, o: { ws: string; userId: string; canEdit: boolean; do: SpaceDo; todo: string; mail: Mail; now: Date }): Promise<ExtensionSpace | null> {
  const { ws } = o;
  const [list, found] = await Promise.all([spaces.list(ws), db.from("mailboxes").select("id, address").eq("workspace_id", ws).eq("user_id", o.userId).maybeSingle()]);
  const box = must(found) as { id: string; address: string | null } | null;
  const people = o.mail.people.filter((p) => p.email !== box?.address);
  const person = people.find((p) => spaceFor(list, p.email)) ?? people[0];
  if (!person) return null;
  // What the Inbox page already knows about this thread, when this Gmail is connected.
  const sorted = box && o.mail.thread ? (must(await db.from("mail_threads").select("label, summary, last_at").eq("mailbox_id", box.id).eq("external_id", o.mail.thread).maybeSingle()) as { label: Label; summary: string; last_at: string } | null) : null;
  const space = spaceFor(list, person.email);
  const base = { person, label: sorted ? labelName(sorted.label) : "", summary: sorted?.summary ?? "", canEdit: o.canEdit };
  if (!space) return { ...base, space: null, todos: [], meeting: null, lead: null, shared: false };

  const title = o.mail.subject || "(No subject)";
  const who = person.name || person.email;
  const isShared = (items: SpaceItem[]) => items.some((i) => i.kind === "email" && i.title === title && i.who === who && (!sorted || Date.parse(i.at) === Date.parse(sorted.last_at)));
  if (o.do === "todo") must(await db.from("space_items").update({ done: true }).eq("id", o.todo).eq("workspace_id", ws).eq("space_id", space.id).eq("kind", "todo"));
  if (o.do === "share" && !isShared((await spaces.open(ws, space.id)).items))
    must(await db.from("space_items").insert({ workspace_id: ws, space_id: space.id, kind: "email", title, body: base.summary, who, at: sorted?.last_at ?? o.now.toISOString() }));

  const { items, meetings, leads } = await spaces.open(ws, space.id);
  const [met] = meetings;
  return {
    ...base,
    space: { id: space.id, name: space.name, about: space.about },
    todos: sortTodos(items)
      .filter((t) => !t.done)
      .slice(0, TODOS)
      .map(({ id, title: t, who: w }) => ({ id, title: t, who: w })),
    meeting: met ? { at: met.started_at ?? met.created_at, text: met.summary || met.title } : null,
    lead: leads[0] ? { name: leads[0].name, next: leads[0].next_step } : null,
    shared: isShared(items),
  };
}
