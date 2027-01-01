// One read of a person's inbox (the worker's mailbox_sync job, every five minutes): new mail since the last read is
// sorted with one label per thread, and emails that need an answer get a reply draft in the thread. It adds labels and
// drafts and does nothing else: no sending, archiving or deleting (tests/mail.test.ts checks the actions it may run).
// Pure: the inbox, the database and Claude come in as deps (src/lib/mailServer.ts wires them).
// The wait after a failed read is Omniscient's syncBackoff.ts.
import { needsReconnect } from "./composio/actions.ts";
import {
  canReply,
  draftPrompt,
  DRAFT_SCHEMA,
  draftSystem,
  gmailMails,
  labelName,
  LABELS,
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
  gmail: ["GMAIL_FETCH_EMAILS", "GMAIL_FETCH_MESSAGE_BY_THREAD_ID", "GMAIL_CREATE_LABEL", "GMAIL_MODIFY_THREAD_LABELS", "GMAIL_CREATE_EMAIL_DRAFT"],
  outlook: ["OUTLOOK_LIST_MESSAGES", "OUTLOOK_GET_MESSAGE", "OUTLOOK_UPDATE_EMAIL", "OUTLOOK_CREATE_DRAFT_REPLY"],
} as const satisfies Record<MailApp, readonly string[]>;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** The first read, or one after a long break, goes back this far. */
export const LOOK_BACK_MS = 3 * DAY;
/** Read a little before the last read too: an email can show up a few minutes after its own time. */
const OVERLAP_MS = 10 * MINUTE;
const PAGE = 50;
/** New threads sorted in one read. The next read goes on with the rest. */
export const SORTS_PER_SYNC = 150;
/** No inbox gets this much email in three days, so a list that never ends stops here. */
const MAX_PAGES = 40;
/** Outlook's newest messages of one thread. */
const THREAD_TOP = 25;
const SORT_AT_ONCE = 20;
/** Drafts per read, so a full first inbox doesn't use the month's credits at once. The page writes the others on request. */
export const DRAFTS_PER_SYNC = 5;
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
};

export type SavedThread = Omit<MailThread, "id" | "draft" | "draft_state"> & { message_id: string };
export type Known = { message_id: string; label: Label; last_at: string; draft_state?: MailThread["draft_state"] };

export type MailDeps = {
  /** Runs one of MAIL_ACTIONS on this person's own connection. */
  run: (slug: string, args: Record<string, unknown>) => Promise<unknown>;
  known: (threads: string[]) => Promise<Map<string, Known>>;
  /** Saves a thread's newest message. `keepDraft`: its reply draft stays, marked outdated. Otherwise the draft goes. */
  save: (t: SavedThread, keepDraft: boolean) => Promise<void>;
  saveDraft: (thread: string, d: { draft: string | null; draft_state: MailThread["draft_state"] }) => Promise<void>;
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

/** `more`: older mail is waiting that this read didn't get to. */
type Read = { mails: Mail[]; more: boolean };

/** Newest first, page by page, until the list ends or there's enough for one read. */
async function pages(read: (token: string) => Promise<unknown>, take: (d: unknown) => Mail[], enough: (mails: Mail[]) => Promise<boolean>): Promise<Read> {
  const mails: Mail[] = [];
  let token = "";
  for (let i = 0; i < MAX_PAGES; i++) {
    const d = await read(token);
    mails.push(...take(d));
    token = nextPage(d);
    if (!token) break;
    if (await enough(mails)) return { mails, more: true };
  }
  return { mails, more: false };
}

/** Mail that came in or was sent since a time, newest first, until `enough` says so. */
export async function readSince(box: Pick<Box, "toolkit" | "address">, sinceMs: number, run: MailDeps["run"], enough: (mails: Mail[]) => Promise<boolean>): Promise<Read> {
  if (box.toolkit === "gmail") {
    const query = `after:${Math.floor(sinceMs / 1000)} -in:drafts -in:chats`;
    return pages(
      (page_token) => run("GMAIL_FETCH_EMAILS", { user_id: "me", query, max_results: PAGE, verbose: true, include_payload: false, ...(page_token ? { page_token } : {}) }),
      (d) => gmailMails(d, box.address),
      enough,
    );
  }
  const folder = (name: "inbox" | "sentitems") =>
    pages(
      (page_token) => run("OUTLOOK_LIST_MESSAGES", { user_id: "me", folder: name, received_date_time_ge: new Date(sinceMs).toISOString(), orderby: ["receivedDateTime desc"], top: PAGE, select: OUTLOOK_FIELDS, ...(page_token ? { page_token } : {}) }),
      (d) => outlookMails(d, () => name === "sentitems"),
      enough,
    );
  const [inbox, sent] = [await folder("inbox"), await folder("sentitems")];
  return { mails: [...inbox.mails, ...sent.mails], more: inbox.more || sent.more };
}

/** One thread's messages, with their text. */
export async function readThread(box: Pick<Box, "toolkit" | "address">, thread: string, run: MailDeps["run"]): Promise<Mail[]> {
  if (box.toolkit === "gmail") return gmailMails(await run("GMAIL_FETCH_MESSAGE_BY_THREAD_ID", { user_id: "me", thread_id: thread }), box.address);
  // Outlook only sorts by a field that its filter names first, so the filter starts with a date every email passes.
  const filter = `receivedDateTime ge 1990-01-01T00:00:00Z and conversationId eq '${thread.replace(/'/g, "''")}'`;
  const d = await run("OUTLOOK_LIST_MESSAGES", { user_id: "me", folder: "allfolders", filter, orderby: ["receivedDateTime desc"], top: THREAD_TOP, select: [...OUTLOOK_FIELDS, "body"] });
  return outlookMails(d, (from) => box.address !== null && from === box.address.toLowerCase());
}

// ─────────────── sorting ───────────────

async function sortMails(mails: Mail[], d: MailDeps): Promise<Sorted[]> {
  const out: Sorted[] = [];
  for (let i = 0; i < mails.length; i += SORT_AT_ONCE) {
    const some = mails.slice(i, i + SORT_AT_ONCE);
    const a = await d.ask({ model: MODELS.haiku, system: SORT_SYSTEM, user: sortPrompt(some), schema: SORT_SCHEMA, maxTokens: SORT_TOKENS });
    // An answer that can't be read gives every email its safe label, so one odd email never blocks the inbox.
    out.push(...readSorted(a.stopReason === "refusal" ? "" : a.text, some));
  }
  return out;
}

/** Puts the thread's label on it in the inbox, and takes off the one we put there before. */
async function putLabel(box: Box, m: Mail, label: Label, before: Known | undefined, d: MailDeps): Promise<void> {
  if (box.toolkit === "gmail") {
    if (!box.labels[label]) {
      const l = LABELS.find((x) => x.id === label)!;
      const made = (await d.run("GMAIL_CREATE_LABEL", { user_id: "me", label_name: l.name, background_color: l.bg, text_color: l.fg, label_list_visibility: "labelShow", message_list_visibility: "show" })) as { id?: unknown; response_data?: { id?: unknown } } | null;
      const id = made?.id ?? made?.response_data?.id;
      if (typeof id !== "string" || !id) throw new Error(`Gmail didn't make the ${l.name} label.`);
      box.labels = { ...box.labels, [label]: id };
      await d.saveLabels(box.labels);
    }
    const old = before && before.label !== label ? box.labels[before.label] : undefined;
    await d.run("GMAIL_MODIFY_THREAD_LABELS", { user_id: "me", thread_id: m.thread, add_label_ids: [box.labels[label]], ...(old ? { remove_label_ids: [old] } : {}) });
    return;
  }
  await d.run("OUTLOOK_UPDATE_EMAIL", { user_id: "me", message_id: m.id, categories: withCategory(m.categories, label) });
  // Outlook labels one message, and shows a conversation with every message's labels. So the last one's comes off.
  if (before && before.label !== label && before.message_id !== m.id) {
    const last = (await d.run("OUTLOOK_GET_MESSAGE", { user_id: "me", message_id: before.message_id, select: ["id", "categories"] })) as { categories?: unknown; response_data?: { categories?: unknown } } | null;
    const now = last?.categories ?? last?.response_data?.categories;
    if (Array.isArray(now) && now.includes(labelName(before.label))) await d.run("OUTLOOK_UPDATE_EMAIL", { user_id: "me", message_id: before.message_id, categories: withCategory(now.map(String), null) });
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

/**
 * Writes a reply to the thread's newest message and leaves it in the thread as a draft. A thread that already has a
 * draft is left alone. Used by the sync, and by the page's "Write a draft".
 */
export async function writeDraft(box: Box, thread: string, d: MailDeps): Promise<{ state: MailThread["draft_state"]; draft: string | null }> {
  const mails = await readThread(box, thread, d.run);
  const last = newestByThread(mails)[0];
  const target = replyTarget(mails);
  const done = async (state: MailThread["draft_state"], draft: string | null) => {
    await d.saveDraft(thread, { draft, draft_state: state });
    return { state, draft };
  };
  if (mails.some((m) => m.draft)) return done("yours", null);
  if (!last || last.mine || !target) return done("none", null);
  const body = await composeReply(mails, await voiceOf(box, d), d);
  if (!body) return done("failed", null);
  // No subject: Gmail starts a new thread when a reply's draft has one.
  if (box.toolkit === "gmail") await d.run("GMAIL_CREATE_EMAIL_DRAFT", { user_id: "me", thread_id: thread, recipient_email: target.to, body, is_html: false });
  else await d.run("OUTLOOK_CREATE_DRAFT_REPLY", { user_id: "me", message_id: last.id, comment: body });
  return done("ready", body);
}

// ─────────────── one read ───────────────

/**
 * Reads the inbox once. Returns how many threads were sorted and drafted, and where the next read starts: from now, or
 * from the same place as this one when there was more than one read can take (the saved threads are passed over).
 */
export async function syncMailbox(box: Box, d: MailDeps): Promise<{ sorted: number; drafted: number; syncedTo: string | null }> {
  const started = d.now();
  const last = box.synced_to ? Date.parse(box.synced_to) - OVERLAP_MS : 0;
  const known = new Map<string, Known>();
  const asked = new Set<string>();
  const freshOf = async (mails: Mail[]) => {
    const top = newestByThread(mails);
    const ask = top.map((m) => m.thread).filter((t) => !asked.has(t));
    if (ask.length) for (const [thread, k] of await d.known(ask)) known.set(thread, k);
    for (const t of ask) asked.add(t);
    return top.filter((m) => {
      const k = known.get(m.thread);
      return !k || (k.message_id !== m.id && Date.parse(m.at) >= Date.parse(k.last_at));
    });
  };
  const read = await readSince(box, Math.max(last, started - LOOK_BACK_MS), d.run, async (mails) => (await freshOf(mails)).length >= SORTS_PER_SYNC);
  const waiting = await freshOf(read.mails);
  const fresh = waiting.slice(0, SORTS_PER_SYNC);
  const more = read.more || waiting.length > fresh.length;
  const sorted = await sortMails(fresh, d);
  let drafted = 0;
  for (const [i, m] of fresh.entries()) {
    const { label, summary } = sorted[i];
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
    if (box.organize) await attempt("Labeling an email", () => putLabel(box, m, label, known.get(m.thread), d));
    // A reply we wrote stays while its draft is still in the thread. When the thread can't be read, it stays too.
    let keepDraft = !m.mine && ["ready", "outdated"].includes(known.get(m.thread)?.draft_state ?? "");
    if (keepDraft)
      await attempt("Looking for a draft", async () => {
        keepDraft = (await readThread(box, m.thread, d.run)).some((x) => x.draft);
      });
    await d.save(
      {
        external_id: m.thread,
        message_id: m.id,
        person_name: m.mine ? m.toName : m.fromName,
        person_email: m.mine ? m.toEmail : m.fromEmail,
        subject: m.subject,
        summary,
        label,
        url: m.url,
        last_at: m.at,
      },
      keepDraft,
    );
    if (keepDraft || !box.drafts || label !== "reply" || !canReply(m) || drafted >= DRAFTS_PER_SYNC) continue;
    const ok = await attempt("Drafting a reply", async () => {
      if ((await writeDraft(box, m.thread, d)).state === "ready") drafted++;
    });
    if (!ok) await d.saveDraft(m.thread, { draft: null, draft_state: "failed" });
  }
  return { sorted: fresh.length, drafted, syncedTo: more ? box.synced_to : new Date(started).toISOString() };
}
