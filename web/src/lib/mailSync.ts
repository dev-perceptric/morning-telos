// One read of a person's inbox (the worker's mailbox_sync job, every five minutes): new mail since the last read is
// sorted with one label per thread, and emails that need an answer get a reply draft in the thread. It adds labels and
// drafts and does nothing else: no sending, archiving or deleting (tests/mail.test.ts checks the actions it may run).
// Mail that didn't fit in one read (the gap), and labels and drafts that failed, are finished by the next reads
// (tests/mailSync.test.ts).
// Pure: the inbox, the database and Claude come in as deps (src/lib/mailServer.ts wires them).
// The wait after a failed read is Omniscient's syncBackoff.ts.
import { createHash } from "node:crypto";
import { AppSetupError, needsReconnect } from "./composio/actions.ts";
import {
  draftPrompt,
  DRAFT_SCHEMA,
  draftSystem,
  gmailMails,
  idOf,
  labelName,
  LABELS,
  messageIds,
  newestByThread,
  nextPage,
  outlookMails,
  readDraft,
  readSorted,
  readVoice,
  replyTarget,
  sortPrompt,
  SORT_SCHEMA,
  SORT_SYSTEM,
  VOICE_SCHEMA,
  VOICE_SYSTEM,
  voicePrompt,
  withCategory,
  type Label,
  type Mail,
  type MailApp,
  type MailThread,
  type Sorted,
} from "./mail.ts";
import { MODELS } from "./models.ts";
import type { AskClaude } from "./siteScan.ts";

/** Every action the sync may run. None of them sends, archives or deletes. */
export const MAIL_ACTIONS = {
  gmail: ["GMAIL_FETCH_EMAILS", "GMAIL_FETCH_MESSAGE_BY_THREAD_ID", "GMAIL_CREATE_LABEL", "GMAIL_MODIFY_THREAD_LABELS", "GMAIL_CREATE_EMAIL_DRAFT", "GMAIL_UPDATE_DRAFT"],
  outlook: ["OUTLOOK_LIST_MESSAGES", "OUTLOOK_GET_MESSAGE", "OUTLOOK_UPDATE_EMAIL", "OUTLOOK_CREATE_DRAFT_REPLY"],
} as const satisfies Record<MailApp, readonly string[]>;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** The first read goes back this far. Telos drafts replies to mail this new, and sorts older mail without one. */
export const LOOK_BACK_MS = 3 * DAY;
/** A read after a break (signed out, paused, a long outage) catches up on this much. */
export const CATCH_UP_MS = 30 * DAY;
/** Read a little before the last read too: an email can show up a few minutes after its own time. */
const OVERLAP_MS = 10 * MINUTE;
const PAGE = 50;
const MAX_PAGES = 3;
/** The trash is looked through once an hour, its newest emails first. */
const TRASH_EVERY_MS = 60 * MINUTE;
const TRASH_TOP = 500;
/** Sorted email is kept 90 days. */
export const KEEP_MS = 90 * DAY;
/** How many more reads try a label or a draft that failed. */
export const MAX_TRIES = 5;
/** Outlook's newest messages of one thread. */
const THREAD_TOP = 25;
const SORT_AT_ONCE = 20;
/** Drafts per read, so one full inbox doesn't hold up the others. */
export const DRAFTS_PER_SYNC = 5;
/** Replies one read may ask for. The next reads write what didn't fit, newest first. Past this, the page writes them on request. */
export const DRAFTS_QUEUED = 20;
export const VOICE_FRESH_MS = 30 * DAY;
const VOICE_MAILS = 15;
const SORT_TOKENS = 4000;
const DRAFT_TOKENS = 3000;
const FIRST_WAIT = 5 * MINUTE;
const LONGEST_WAIT = 6 * 60 * MINUTE;

/** When to try again after `failures` failed reads in a row: 5 minutes, then 10, 20 and so on, up to 6 hours. */
export const nextSyncAt = (failures: number, now: number) => new Date(now + Math.min(FIRST_WAIT * 2 ** Math.min(Math.max(1, failures) - 1, 20), LONGEST_WAIT)).toISOString();

export type Box = {
  id: string;
  workspace_id: string;
  user_id: string;
  toolkit: MailApp;
  address: string | null;
  organize: boolean;
  drafts: boolean;
  voice: string | null;
  voice_at: string | null;
  labels: Partial<Record<Label, string>>;
  synced_to: string | null;
  /** Mail between these times is still to be read: there was more than one read takes. */
  gap_from: string | null;
  gap_to: string | null;
  trash_checked_at: string | null;
};

/** The label that's on the thread in the inbox, and the message it's on. It can differ from ours when labeling failed. */
type InInbox = { inbox_label: Label | null; inbox_message: string | null };
/** What failed, for the next read. */
type Retry = { retry_label: boolean; retry_draft: boolean };
export type SavedThread = Omit<MailThread, "id" | "draft" | "draft_state"> & { message_id: string } & InInbox & Retry;
export type Known = { message_id: string; label: Label; last_at: string } & InInbox;
export type Due = Omit<Known, "last_at"> & Retry & { external_id: string; tries: number };
/** The draft Telos left in a thread: its Gmail id, and a mark that changes when anyone edits it. */
export type LeftDraft = { draft_id: string | null; draft_mark: string | null };

export type MailDeps = {
  /** Runs one of MAIL_ACTIONS on this person's own connection. */
  run: (slug: string, args: Record<string, unknown>) => Promise<unknown>;
  known: (threads: string[]) => Promise<Map<string, Known>>;
  save: (t: SavedThread) => Promise<void>;
  /** Also says the draft needs no other try, unless `retry_draft` is true. */
  saveDraft: (thread: string, d: { draft: string | null; draft_state: MailThread["draft_state"]; retry_draft?: boolean } & Partial<LeftDraft>) => Promise<void>;
  note: (thread: string, patch: Partial<InInbox & Retry & { tries: number }>) => Promise<void>;
  /** Threads whose label or draft failed, with tries left. */
  due: () => Promise<Due[]>;
  left: (thread: string) => Promise<LeftDraft | null>;
  /** Takes threads off the page's list. */
  drop: (threads: string[]) => Promise<void>;
  saveLabels: (labels: Box["labels"]) => Promise<void>;
  saveVoice: (voice: string) => Promise<void>;
  /** One metered Claude call. Throws MailPause when the workspace is out of AI credits. */
  ask: AskClaude;
  /** The person's and the business's names, and its Knowledge. Read only when a draft is written. */
  about: () => Promise<{ writer: string; business: string; knowledge: string }>;
  now: () => number;
  log: (m: string) => void;
};

/** The sync can't go on right now, for a reason the person can fix. Its message is shown on the Inbox page. */
export class MailPause extends Error {}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// ─────────────── reading ───────────────

const OUTLOOK_FIELDS = ["id", "conversationId", "from", "toRecipients", "subject", "bodyPreview", "receivedDateTime", "sentDateTime", "isDraft", "webLink", "categories", "replyTo"];

/** Some mail, newest first. `rest` is the time up to which there's more to read, or null when that was all. */
type Read = { mails: Mail[]; rest: number | null };

async function pages(read: (token: string) => Promise<unknown>, take: (d: unknown) => Mail[]): Promise<Read> {
  const mails: Mail[] = [];
  let token = "";
  for (let i = 0; i < MAX_PAGES; i++) {
    const d = await read(token);
    mails.push(...take(d));
    token = nextPage(d);
    if (!token) return { mails, rest: null };
  }
  const oldest = Math.min(...mails.map((m) => Date.parse(m.at)));
  if (!Number.isFinite(oldest)) throw new Error("The inbox listed email without any of it.");
  // Gmail searches by whole seconds, so the last one is read again.
  return { mails, rest: (Math.floor(oldest / 1000) + 1) * 1000 };
}

/** Composio leaves a message out of its answer when Gmail is too busy to give it. Those are read on their own here. */
async function leftOut(box: Pick<Box, "toolkit" | "address">, query: string, got: Mail[], run: MailDeps["run"]): Promise<Mail[]> {
  const ids = messageIds(await run("GMAIL_FETCH_EMAILS", { user_id: "me", query, max_results: PAGE * MAX_PAGES, ids_only: true }));
  const missing = ids.filter((x) => !got.some((m) => m.id === x.id));
  const out: Mail[] = [];
  for (const thread of new Set(missing.map((x) => x.thread))) {
    try {
      out.push(...(await readThread(box, thread, run)).filter((m) => missing.some((x) => x.id === m.id)));
    } catch (e) {
      // Deleted since. Anything else stops the read, so the next one starts from the same place.
      if (!(e instanceof AppSetupError) || needsReconnect(e)) throw e;
    }
  }
  return out;
}

/** Mail that came in or was sent since a time, and before another. */
async function readSince(box: Pick<Box, "toolkit" | "address">, sinceMs: number, untilMs: number | null, run: MailDeps["run"]): Promise<Read> {
  if (box.toolkit === "gmail") {
    const query = `after:${Math.floor(sinceMs / 1000)}${untilMs === null ? "" : ` before:${Math.ceil(untilMs / 1000)}`} -in:drafts -in:chats`;
    const got = await pages(
      (page_token) => run("GMAIL_FETCH_EMAILS", { user_id: "me", query, max_results: PAGE, verbose: true, include_payload: false, ...(page_token ? { page_token } : {}) }),
      (d) => gmailMails(d, box.address),
    );
    return { ...got, mails: [...got.mails, ...(await leftOut(box, query, got.mails, run))] };
  }
  const folder = (name: "inbox" | "sentitems") =>
    pages(
      (page_token) => run("OUTLOOK_LIST_MESSAGES", { user_id: "me", folder: name, received_date_time_ge: new Date(sinceMs).toISOString(), ...(untilMs === null ? {} : { received_date_time_le: new Date(untilMs).toISOString() }), orderby: ["receivedDateTime desc"], top: PAGE, select: OUTLOOK_FIELDS, ...(page_token ? { page_token } : {}) }),
      (d) => outlookMails(d, () => name === "sentitems"),
    );
  const [inbox, sent] = [await folder("inbox"), await folder("sentitems")];
  return { mails: [...inbox.mails, ...sent.mails], rest: inbox.rest === null && sent.rest === null ? null : Math.max(inbox.rest ?? 0, sent.rest ?? 0) };
}

/** One thread's messages, with their text. */
export async function readThread(box: Pick<Box, "toolkit" | "address">, thread: string, run: MailDeps["run"]): Promise<Mail[]> {
  if (box.toolkit === "gmail") return gmailMails(await run("GMAIL_FETCH_MESSAGE_BY_THREAD_ID", { user_id: "me", thread_id: thread }), box.address);
  // Outlook only sorts by a field that its filter names first, so the filter starts with a date every email passes.
  const filter = `receivedDateTime ge 1990-01-01T00:00:00Z and conversationId eq '${thread.replace(/'/g, "''")}'`;
  const d = await run("OUTLOOK_LIST_MESSAGES", { user_id: "me", folder: "allfolders", filter, orderby: ["receivedDateTime desc"], top: THREAD_TOP, select: [...OUTLOOK_FIELDS, "body"] });
  return outlookMails(d, (from) => box.address !== null && from === box.address.toLowerCase());
}

/** Takes threads whose newest email the person deleted off the list. Archived email stays. */
async function dropDeleted(box: Box, d: MailDeps): Promise<void> {
  const since = d.now() - KEEP_MS;
  const gone: { thread: string; id: string; at?: string }[] =
    box.toolkit === "gmail"
      ? messageIds(await d.run("GMAIL_FETCH_EMAILS", { user_id: "me", query: `in:trash after:${Math.floor(since / 1000)}`, max_results: TRASH_TOP, ids_only: true, include_spam_trash: true }))
      : outlookMails(await d.run("OUTLOOK_LIST_MESSAGES", { user_id: "me", folder: "deleteditems", received_date_time_ge: new Date(since).toISOString(), orderby: ["receivedDateTime desc"], top: TRASH_TOP, select: ["id", "conversationId", "receivedDateTime"] }), () => false);
  if (!gone.length) return;
  const known = await d.known([...new Set(gone.map((x) => x.thread))]);
  // Outlook gives a message another id when it moves, so there the time it came says which one it is.
  const same = (x: (typeof gone)[number], k: Known) => x.id === k.message_id || (x.at !== undefined && Date.parse(x.at) === Date.parse(k.last_at));
  const drop = [...known].filter(([thread, k]) => gone.some((x) => x.thread === thread && same(x, k))).map(([thread]) => thread);
  if (drop.length) await d.drop(drop);
}

// ─────────────── sorting ───────────────

async function sortMails(mails: Mail[], d: MailDeps): Promise<Sorted[]> {
  const a = await d.ask({ model: MODELS.haiku, system: SORT_SYSTEM, user: sortPrompt(mails), schema: SORT_SCHEMA, maxTokens: SORT_TOKENS });
  // An answer that can't be read gives every email its safe label, so one odd email never blocks the inbox.
  return readSorted(a.stopReason === "refusal" ? "" : a.text, mails);
}

/** Puts the thread's label on it in the inbox, and takes off the one we put there before. */
async function putLabel(box: Box, m: { thread: string; id: string; categories?: string[] }, label: Label, before: InInbox | undefined, d: MailDeps): Promise<void> {
  if (box.toolkit === "gmail") {
    if (!box.labels[label]) {
      const l = LABELS.find((x) => x.id === label)!;
      const id = idOf(await d.run("GMAIL_CREATE_LABEL", { user_id: "me", label_name: l.name, background_color: l.bg, text_color: l.fg, label_list_visibility: "labelShow", message_list_visibility: "show" }));
      if (!id) throw new Error(`Gmail didn't make the ${l.name} label.`);
      box.labels = { ...box.labels, [label]: id };
      await d.saveLabels(box.labels);
    }
    const old = before?.inbox_label && before.inbox_label !== label ? box.labels[before.inbox_label] : undefined;
    await d.run("GMAIL_MODIFY_THREAD_LABELS", { user_id: "me", thread_id: m.thread, add_label_ids: [box.labels[label]], ...(old ? { remove_label_ids: [old] } : {}) });
    return;
  }
  const categoriesOf = async (id: string) => {
    const got = (await d.run("OUTLOOK_GET_MESSAGE", { user_id: "me", message_id: id, select: ["id", "categories"] })) as { categories?: unknown; response_data?: { categories?: unknown } } | null;
    const now = got?.categories ?? got?.response_data?.categories;
    return Array.isArray(now) ? now.map(String) : [];
  };
  await d.run("OUTLOOK_UPDATE_EMAIL", { user_id: "me", message_id: m.id, categories: withCategory(m.categories ?? (await categoriesOf(m.id)), label) });
  // Outlook labels one message, and shows a conversation with every message's labels. So the last one's comes off.
  if (before?.inbox_label && before.inbox_message && before.inbox_label !== label && before.inbox_message !== m.id) {
    const now = await categoriesOf(before.inbox_message);
    if (now.includes(labelName(before.inbox_label))) await d.run("OUTLOOK_UPDATE_EMAIL", { user_id: "me", message_id: before.inbox_message, categories: withCategory(now, null) });
  }
}

// ─────────────── drafts ───────────────

/** How the person writes, learned again every month from what they sent. A draft can be written without it. */
async function voiceOf(box: Box, d: MailDeps): Promise<string | null> {
  if (box.voice_at && d.now() - Date.parse(box.voice_at) < VOICE_FRESH_MS) return box.voice;
  try {
    const sent =
      box.toolkit === "gmail"
        ? gmailMails(await d.run("GMAIL_FETCH_EMAILS", { user_id: "me", query: "in:sent", max_results: VOICE_MAILS, verbose: true, include_payload: false }), box.address)
        : outlookMails(await d.run("OUTLOOK_LIST_MESSAGES", { user_id: "me", folder: "sentitems", orderby: ["receivedDateTime desc"], top: VOICE_MAILS, select: [...OUTLOOK_FIELDS, "body"] }), () => true);
    if (!sent.length) return box.voice;
    const a = await d.ask({ model: MODELS.sonnet, system: VOICE_SYSTEM, user: voicePrompt(sent), schema: VOICE_SCHEMA, maxTokens: DRAFT_TOKENS });
    const voice = a.stopReason === "refusal" ? "" : readVoice(a.text);
    await d.saveVoice(voice);
    Object.assign(box, { voice, voice_at: new Date(d.now()).toISOString() });
    return voice;
  } catch (e) {
    if (e instanceof MailPause || needsReconnect(e)) throw e;
    d.log(`Learning how mailbox ${box.id}'s owner writes failed: ${e instanceof Error ? e.message : String(e)}`);
    return box.voice;
  }
}

/** The words of a reply to the thread's newest message. Empty when Claude didn't write one. */
export async function composeReply(mails: Mail[], voice: string | null, d: Pick<MailDeps, "about" | "ask" | "now">): Promise<string> {
  const a = await d.ask({ model: MODELS.sonnet, system: draftSystem({ ...(await d.about()), voice }), user: draftPrompt(mails, day(d.now())), schema: DRAFT_SCHEMA, maxTokens: DRAFT_TOKENS });
  return a.stopReason === "refusal" ? "" : readDraft(a.text);
}

/** A draft as it is now. Gmail gives an edited draft another id, and an edit in Outlook changes its text. */
const markOf = (m: Mail) => createHash("sha256").update(`${m.id}\n${m.text}`).digest("hex");
/** The thread's one draft, or null when there's none or more than one. */
const onlyDraft = (mails: Mail[]) => {
  const drafts = mails.filter((m) => m.draft);
  return drafts.length === 1 ? drafts[0] : null;
};

/**
 * Writes a reply to the thread's newest message and leaves it in the thread as a draft. A draft Telos left there
 * before is rewritten. One the person wrote, or changed, is left alone. Used by the sync, and by the page's "Write a
 * draft".
 */
export async function writeDraft(box: Box, thread: string, d: MailDeps): Promise<{ state: MailThread["draft_state"]; draft: string | null }> {
  const mails = await readThread(box, thread, d.run);
  const last = newestByThread(mails)[0];
  const target = replyTarget(mails);
  const done = async (state: MailThread["draft_state"], draft: string | null, left: Partial<LeftDraft> = {}) => {
    await d.saveDraft(thread, { draft, draft_state: state, ...left });
    return { state, draft };
  };
  const left = mails.some((m) => m.draft) ? await d.left(thread) : null;
  /** Telos's own draft, as long as nobody touched it. Outlook can't change who a draft goes to, so that must fit too. */
  const ours = (now: Mail[]) => {
    const m = onlyDraft(now);
    if (!m || !left?.draft_mark || markOf(m) !== left.draft_mark) return null;
    return (box.toolkit === "gmail" ? left.draft_id : m.toEmail === target?.to) ? m : null;
  };
  if (mails.some((m) => m.draft) && !ours(mails)) return done("yours", null);
  if (!last || last.mine || !target) return done("none", null);
  const body = await composeReply(mails, await voiceOf(box, d), d);
  if (!body) return done("failed", null);
  let id = left?.draft_id ?? null;
  if (mails.some((m) => m.draft)) {
    // Writing took a while, so look again: the person may have started on the draft.
    const mine = ours(await readThread(box, thread, d.run));
    if (!mine) return done("yours", null);
    if (box.toolkit === "gmail") await d.run("GMAIL_UPDATE_DRAFT", { user_id: "me", draft_id: id, thread_id: thread, recipient_email: target.to, body, is_html: false });
    else await d.run("OUTLOOK_UPDATE_EMAIL", { user_id: "me", message_id: mine.id, body: { contentType: "Text", content: body } });
  }
  // No subject: Gmail starts a new thread when a reply's draft has one.
  else if (box.toolkit === "gmail") id = idOf(await d.run("GMAIL_CREATE_EMAIL_DRAFT", { user_id: "me", thread_id: thread, recipient_email: target.to, body, is_html: false }));
  else await d.run("OUTLOOK_CREATE_DRAFT_REPLY", { user_id: "me", message_id: last.id, comment: body });
  return done("ready", body, { draft_id: id, draft_mark: await markNow(box, thread, d) });
}

/** The mark of the draft just left in a thread. Without one, it counts as the person's own from here on. */
async function markNow(box: Box, thread: string, d: MailDeps): Promise<string | null> {
  try {
    const m = onlyDraft(await readThread(box, thread, d.run));
    return m && markOf(m);
  } catch (e) {
    d.log(`Reading back a draft in mailbox ${box.id} failed: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

// ─────────────── one read ───────────────

type Synced = { sorted: number; drafted: number; syncedTo: string; gap: { from: string; to: string } | null; trashCheckedAt: string | null };

/** Reads the inbox once. Returns how many threads were sorted and drafted, and where the next read starts. */
export async function syncMailbox(box: Box, d: MailDeps): Promise<Synced> {
  const started = d.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  const since = box.synced_to ? Math.max(Date.parse(box.synced_to) - OVERLAP_MS, started - CATCH_UP_MS) : started - LOOK_BACK_MS;
  const { mails: read, rest } = await readSince(box, since, null, d.run);
  let gap = box.gap_from && box.gap_to ? { from: Date.parse(box.gap_from), to: Date.parse(box.gap_to) } : null;
  // More new mail than fits joins what was left before. Otherwise this read has room for some of that.
  if (rest !== null) gap = { from: Math.min(gap?.from ?? since, since), to: rest };
  else if (gap) {
    const older = await readSince(box, gap.from, gap.to, d.run);
    read.push(...older.mails);
    // Always a second further, even when one second holds more mail than a read takes.
    gap = older.rest === null ? null : { from: gap.from, to: Math.min(older.rest, gap.to - 1000) };
  }
  const mails = newestByThread(read);
  const known = mails.length ? await d.known(mails.map((m) => m.thread)) : new Map<string, Known>();
  const fresh = mails.filter((m) => {
    const k = known.get(m.thread);
    return !k || (k.message_id !== m.id && Date.parse(m.at) >= Date.parse(k.last_at));
  });
  let drafted = 0;
  // One thread the inbox won't label or draft (it was deleted meanwhile, say) doesn't stop the others.
  const attempt = async (what: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      return true;
    } catch (e) {
      if (e instanceof MailPause || needsReconnect(e)) throw e;
      d.log(`${what} in mailbox ${box.id} failed: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  };
  const draft = async (thread: string) => {
    const ok = await attempt("Drafting a reply", async () => {
      if ((await writeDraft(box, thread, d)).state === "ready") drafted++;
    });
    if (!ok) await d.saveDraft(thread, { draft: null, draft_state: "failed", retry_draft: true });
    return ok;
  };
  const toDraft: string[] = [];
  const one = async (m: Mail, { label, summary }: Sorted) => {
    const before = known.get(m.thread);
    const labeled = box.organize && (await attempt("Labeling an email", () => putLabel(box, m, label, before, d)));
    // writeDraft says who can take a reply: a website form's noreply address often has the customer in its Reply-To.
    const wanted = box.drafts && label === "reply" && toDraft.length < DRAFTS_QUEUED && started - Date.parse(m.at) <= LOOK_BACK_MS;
    await d.save({
      external_id: m.thread,
      message_id: m.id,
      person_name: m.mine ? m.toName : m.fromName,
      person_email: m.mine ? m.toEmail : m.fromEmail,
      subject: m.subject,
      summary,
      label,
      url: m.url,
      last_at: m.at,
      inbox_label: labeled ? label : (before?.inbox_label ?? null),
      inbox_message: labeled ? m.id : (before?.inbox_message ?? null),
      retry_label: box.organize && !labeled,
      // Until it's written, by this read or a later one. Running out of credits stops the read right there.
      retry_draft: wanted,
    });
    if (wanted) toDraft.push(m.thread);
  };
  // Each batch is saved before the next one is sorted, so a read that stops halfway keeps what it did.
  for (let i = 0; i < fresh.length; i += SORT_AT_ONCE) {
    const some = fresh.slice(i, i + SORT_AT_ONCE);
    const sorted = await sortMails(some, d);
    for (const [n, m] of some.entries()) await one(m, sorted[n]);
  }
  for (const thread of toDraft) if (drafted < DRAFTS_PER_SYNC) await draft(thread);
  for (const t of await d.due()) {
    if (fresh.some((m) => m.thread === t.external_id)) continue;
    const label = t.retry_label && box.organize;
    const labeled = label && (await attempt("Labeling an email", () => putLabel(box, { thread: t.external_id, id: t.message_id }, t.label, t, d)));
    if (labeled) await d.note(t.external_id, { inbox_label: t.label, inbox_message: t.message_id, retry_label: false });
    const write = t.retry_draft && box.drafts && drafted < DRAFTS_PER_SYNC;
    const written = write && (await draft(t.external_id));
    if ((label && !labeled) || (write && !written)) await d.note(t.external_id, { tries: t.tries + 1 });
  }
  let trashCheckedAt = box.trash_checked_at ?? iso(started);
  if (started - Date.parse(trashCheckedAt) >= TRASH_EVERY_MS && (await attempt("Looking for deleted email", () => dropDeleted(box, d)))) trashCheckedAt = iso(started);
  return { sorted: fresh.length, drafted, syncedTo: iso(started), gap: gap && { from: iso(gap.from), to: iso(gap.to) }, trashCheckedAt };
}
