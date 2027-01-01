// A person's own inbox on the server: src/lib/mailSync.ts over Supabase (service role), Composio and Claude, the
// worker's mailbox_sync and mailbox_drop jobs, and the Inbox page's check, open thread and "Write a draft". Nothing
// here can send: that's src/app/api/mailbox/send alone. Every query names the mailbox, and the mailbox names its
// workspace and person.
import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { meterCall, topupBalance } from "./aiUsageDb.ts";
import { AppSetupError, needsReconnect, runTool } from "./composio/actions.ts";
import { composioOn, mailboxUser } from "./composio/composio.ts";
import { dropAccount } from "./composio/connect.ts";
import type { Handler } from "./jobs.ts";
import { knowledgeForPrompt } from "./knowledgeServer.ts";
import { canCheck, MAIL_MESSAGES, openThread, type MailApp } from "./mail.ts";
import { KEEP_MS, MAIL_ACTIONS, MailPause, MAX_TRIES, nextSyncAt, readThread, syncMailbox, writeDraft, type Box, type Due, type Known, type LeftDraft, type MailDeps } from "./mailSync.ts";
import { notesUsage } from "./meetingNotes.ts";
import { aiBlock, spendWindowStart, type MeterWorkspace } from "./meter.ts";
import { repliesAlert, sendPush, type ReadyReply } from "./push.ts";
import type { AskClaude } from "./siteScan.ts";
import { askWith } from "./siteScanDb.ts";

type Env = Record<string, string | undefined>;
export type MailServerOpts = { log: (m: string) => void; env?: Env; fetch?: typeof fetch; claude?: AskClaude };

const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
};

const BOX_COLUMNS = "id, workspace_id, user_id, toolkit, composio_account, address, status, organize, drafts, voice, voice_at, labels, synced_to, gap_from, gap_to, trash_checked_at, failures, synced_at, next_sync_at, updated_at, last_error";
export type BoxRow = Box & { composio_account: string; status: "active" | "reconnect"; failures: number; synced_at: string | null; next_sync_at: string; updated_at: string; last_error: string | null };

const CLAUDE_TIMEOUT_MS = 90_000;
/** About 2,000 tokens of the business's notes with each draft, so one draft stays near a cent. */
const KNOWLEDGE_CHARS = 8000;
const PAUSE_MS = 3_600_000;
const MAX_ERROR = 300;
/** Threads named in one question to the database. Outlook's ids are long, and they all go in the address. */
const THREADS_AT_ONCE = 50;
const KNOWN_COLUMNS = "external_id, message_id, label, last_at, inbox_label, inbox_message";

const chunks = <T>(all: T[]) => Array.from({ length: Math.ceil(all.length / THREADS_AT_ONCE) }, (_, i) => all.slice(i * THREADS_AT_ONCE, (i + 1) * THREADS_AT_ONCE));

/** Takes threads off the Inbox page's list. The email itself isn't touched. */
async function dropThreads(db: SupabaseClient, boxId: string, threads: string[]): Promise<void> {
  for (const some of chunks(threads)) must(await db.from("mail_threads").delete().eq("mailbox_id", boxId).in("external_id", some), "Deleted email wasn't cleared");
}

let made: { key: string; ask: AskClaude } | null = null;
function mailClaude(env: Env): AskClaude | null {
  const key = env.ANTHROPIC_API_KEY?.trim();
  if (!key) return null;
  if (made?.key !== key) made = { key, ask: askWith(new Anthropic({ apiKey: key, maxRetries: 2, timeout: CLAUDE_TIMEOUT_MS })) };
  return made.ask;
}

/** Why the workspace can't use AI right now (its plan ended, or it's out of credits), or null. */
async function blocked(db: SupabaseClient, ws: string): Promise<string | null> {
  const w = must(await db.from("workspaces").select("plan, status, trial_ends_at, period_start, created_at").eq("id", ws).maybeSingle(), "Plan wasn't read") as MeterWorkspace | null;
  if (!w) return MAIL_MESSAGES.off;
  const spent = Number(must(await db.rpc("ai_spend", { p_ws: ws, p_since: spendWindowStart(w) }), "AI spend"));
  return aiBlock(w, spent, Date.now(), await topupBalance(db, ws))?.text ?? null;
}

/** What syncMailbox and writeDraft need on the server, for one mailbox. */
export function mailDeps(db: SupabaseClient, box: BoxRow, o: MailServerOpts): MailDeps {
  const env = o.env ?? process.env;
  const claude = o.claude ?? mailClaude(env);
  const allowed: readonly string[] = MAIL_ACTIONS[box.toolkit];
  const conn = { toolkit: box.toolkit, account: box.composio_account, user: mailboxUser(box.workspace_id, box.user_id) };
  const change = async (patch: Record<string, unknown>) => {
    must(await db.from("mailboxes").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", box.id), "Mailbox wasn't saved");
  };
  const changeThread = async (thread: string, patch: Record<string, unknown>, what: string) => {
    must(await db.from("mail_threads").update({ ...patch, updated_at: new Date().toISOString() }).eq("mailbox_id", box.id).eq("external_id", thread), what);
  };
  return {
    run: (slug, args) => {
      if (!allowed.includes(slug)) throw new Error(`${slug} isn't something the inbox sync may do.`);
      return runTool(conn, slug, args, { env, fetcher: o.fetch });
    },
    known: async (threads) => {
      const out = new Map<string, Known>();
      for (const some of chunks(threads)) {
        const rows = must(await db.from("mail_threads").select(KNOWN_COLUMNS).eq("mailbox_id", box.id).in("external_id", some), "Email wasn't read") as (Known & { external_id: string })[] | null;
        for (const r of rows ?? []) out.set(r.external_id, r);
      }
      return out;
    },
    // A new message in the thread means the last draft no longer answers it.
    save: async (t) => {
      const row = { ...t, mailbox_id: box.id, workspace_id: box.workspace_id, user_id: box.user_id, draft: null, draft_state: "none", tries: 0, updated_at: new Date().toISOString() };
      must(await db.from("mail_threads").upsert(row, { onConflict: "mailbox_id,external_id" }), "Email wasn't saved");
    },
    saveDraft: (thread, d) => changeThread(thread, { retry_draft: false, ...d }, "Draft wasn't saved"),
    note: (thread, patch) => changeThread(thread, patch, "Email wasn't saved"),
    due: async () =>
      (must(
        await db.from("mail_threads").select(`${KNOWN_COLUMNS}, retry_label, retry_draft, tries`).eq("mailbox_id", box.id).or("retry_label.eq.true,retry_draft.eq.true").lt("tries", MAX_TRIES).order("last_at", { ascending: false }).limit(THREADS_AT_ONCE),
        "Email wasn't read",
      ) ?? []) as Due[],
    left: async (thread) => must(await db.from("mail_threads").select("draft_id, draft_mark").eq("mailbox_id", box.id).eq("external_id", thread).maybeSingle(), "Draft wasn't read") as LeftDraft | null,
    drop: (threads) => dropThreads(db, box.id, threads),
    saveLabels: (labels) => change({ labels }),
    saveVoice: (voice) => change({ voice, voice_at: new Date().toISOString() }),
    ask: async (req) => {
      const why = await blocked(db, box.workspace_id);
      if (why) throw new MailPause(why);
      if (!claude) throw new Error("Add ANTHROPIC_API_KEY to the server's settings.");
      const a = await claude(req);
      await meterCall(db, notesUsage(box.workspace_id, a)).catch((e: Error) => o.log(`AI usage for mailbox ${box.id} wasn't saved: ${e.message}`));
      return a;
    },
    about: async () => {
      const [w, u, knowledge] = await Promise.all([
        db.from("workspaces").select("name").eq("id", box.workspace_id).maybeSingle(),
        db.auth.admin.getUserById(box.user_id),
        knowledgeForPrompt(box.workspace_id, KNOWLEDGE_CHARS, db),
      ]);
      return { writer: String(u.data?.user?.user_metadata?.name ?? "").trim(), business: String((w.data as { name?: string } | null)?.name ?? ""), knowledge };
    },
    now: Date.now,
    log: o.log,
  };
}

const boxById = async (db: SupabaseClient, id: string) => must(await db.from("mailboxes").select(BOX_COLUMNS).eq("id", id).maybeSingle(), "Mailbox wasn't read") as BoxRow | null;

/** A person's own mailbox in one workspace, or null. */
export const boxOf = async (db: SupabaseClient, ws: string, userId: string) =>
  must(await db.from("mailboxes").select(BOX_COLUMNS).eq("workspace_id", ws).eq("user_id", userId).maybeSingle(), "Mailbox wasn't read") as BoxRow | null;

/** Tells the person's phones which replies this read made ready. An alert that fails is logged, and never stops the sync. */
async function alertReady(db: SupabaseClient, box: BoxRow, threads: string[], o: MailServerOpts): Promise<void> {
  if (!threads.length) return;
  try {
    const phones = must(await db.from("phones").select("token").eq("user_id", box.user_id), "Phones weren't read") as { token: string }[] | null;
    if (!phones?.length) return;
    const ready = must(
      await db.from("mail_threads").select("id, person_name, person_email, subject").eq("mailbox_id", box.id).eq("label", "reply").eq("draft_state", "ready").in("external_id", threads),
      "Email wasn't read",
    ) as ReadyReply[] | null;
    const alert = repliesAlert(ready ?? [], box.workspace_id);
    if (!alert) return;
    const gone = await sendPush(phones.map((p) => p.token), alert, o.fetch ?? fetch);
    if (gone.length) must(await db.from("phones").delete().in("token", gone), "Old phones weren't removed");
  } catch (e) {
    o.log(`Alerts for mailbox ${box.id} weren't sent: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * Reads one mailbox and saves how it went. Never throws for a problem with the inbox itself. `onReady` hears each
 * thread that got a reply draft.
 */
async function readBox(db: SupabaseClient, box: BoxRow, o: MailServerOpts, onReady?: (thread: string) => void): Promise<void> {
  const save = async (patch: Record<string, unknown>) => {
    must(await db.from("mailboxes").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", box.id), "Mailbox wasn't saved");
  };
  try {
    const deps = mailDeps(db, box, o);
    const out = await syncMailbox(box, {
      ...deps,
      saveDraft: async (thread, d) => {
        await deps.saveDraft(thread, d);
        if (d.draft_state === "ready") onReady?.(thread);
      },
    });
    await save({ synced_to: out.syncedTo, gap_from: out.gap?.from ?? null, gap_to: out.gap?.to ?? null, trash_checked_at: out.trashCheckedAt, synced_at: new Date().toISOString(), failures: 0, last_error: null });
    // Sorted email is kept 90 days. The email itself stays in the person's inbox.
    must(await db.from("mail_threads").delete().eq("mailbox_id", box.id).lt("last_at", new Date(Date.now() - KEEP_MS).toISOString()), "Old email wasn't cleared");
  } catch (e) {
    if (e instanceof MailPause) await save({ last_error: e.message.slice(0, MAX_ERROR), next_sync_at: new Date(Date.now() + PAUSE_MS).toISOString() });
    else if (needsReconnect(e)) await signedOut(db, box);
    else {
      const failures = box.failures + 1;
      await save({ failures, last_error: MAIL_MESSAGES.busy, next_sync_at: nextSyncAt(failures, Date.now()) });
      o.log(`Mailbox ${box.id} wasn't read: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

export function mailJobHandlers(db: SupabaseClient, o: MailServerOpts): Record<string, Handler> {
  return {
    mailbox_sync: async (job) => {
      const box = await boxById(db, String(job.payload.mailbox));
      // Disconnected, or signed out, since the job was queued.
      if (!box || box.status !== "active" || box.workspace_id !== job.workspace_id || !composioOn(o.env)) return { status: "done" };
      // The person isn't looking at the page here, so their phone says so. "Check now" stays silent.
      const ready: string[] = [];
      await readBox(db, box, o, (t) => ready.push(t));
      await alertReady(db, box, ready, o);
      return { status: "done" };
    },
    // A mailbox that's gone here is signed out at Composio too (the mailboxes_drop trigger queues it), and so is an app
    // whose account couldn't be removed right away (dropOrQueue, src/lib/composio/store.ts).
    mailbox_drop: async (job) => {
      if (!composioOn(o.env)) return { status: "done" };
      const ok = await dropAccount(String(job.payload.account), { env: o.env, fetcher: o.fetch });
      return ok ? { status: "done" } : { status: "retry", error: "Composio didn't remove a disconnected sign-in." };
    },
  };
}

/** Saves a person's new sign-in. Another account starts over: the last one's email and labels go. Returns the sign-in it replaced. */
export async function saveMailbox(db: SupabaseClient, o: { ws: string; userId: string; toolkit: MailApp; account: string; address: string | null }): Promise<{ old: string | null }> {
  const before = await boxOf(db, o.ws, o.userId);
  const now = new Date().toISOString();
  const signIn = { composio_account: o.account, address: o.address, status: "active", failures: 0, last_error: null, next_sync_at: now, updated_at: now };
  if (before && before.toolkit === o.toolkit && before.address === o.address) {
    const old = before.composio_account;
    must(await db.from("mailboxes").update(signIn).eq("id", before.id), "Mailbox wasn't saved");
    return { old: old === o.account ? null : old };
  }
  // Deleting it queues its sign-out at Composio.
  if (before) must(await db.from("mailboxes").delete().eq("id", before.id), "Mailbox wasn't replaced");
  must(await db.from("mailboxes").insert({ workspace_id: o.ws, user_id: o.userId, toolkit: o.toolkit, ...signIn }), "Mailbox wasn't saved");
  return { old: null };
}

type Answer = { status: number; body: Record<string, unknown> };
type Ask = { ws: string; userId: string; threadId: string };

/** The Inbox page's check for new email. `checked` is false when the inbox was read moments ago or is being read now. */
export async function checkNow(db: SupabaseClient, q: { ws: string; userId: string }, o: MailServerOpts): Promise<Answer> {
  const box = await boxOf(db, q.ws, q.userId);
  if (!box) return { status: 404, body: { error: MAIL_MESSAGES.gone } };
  if (box.status !== "active") return { status: 400, body: { error: MAIL_MESSAGES.reconnect } };
  const now = Date.now();
  if (!canCheck(box, now)) return { status: 200, body: { ok: true, checked: false } };
  // Only one of two checks at once (or a check and the worker) still finds the old next_sync_at.
  const next = { next_sync_at: new Date(now + 300_000).toISOString(), last_error: null };
  const mine = must(await db.from("mailboxes").update(next).eq("id", box.id).eq("next_sync_at", box.next_sync_at).select("id"), "Mailbox wasn't saved") as { id: string }[] | null;
  if (!mine?.length) return { status: 200, body: { ok: true, checked: false } };
  await readBox(db, { ...box, ...next }, o);
  return { status: 200, body: { ok: true, checked: true } };
}

/** One of the person's own threads and the mailbox it's in, or the answer that says why not. */
export async function ownThread(db: SupabaseClient, q: Ask): Promise<{ box: BoxRow; thread: string } | { no: Answer }> {
  const box = await boxOf(db, q.ws, q.userId);
  const row = box ? (must(await db.from("mail_threads").select("external_id").eq("id", q.threadId).eq("mailbox_id", box.id).maybeSingle(), "Email wasn't read") as { external_id: string } | null) : null;
  if (!box || !row) return { no: { status: 404, body: { error: MAIL_MESSAGES.gone } } };
  if (box.status !== "active") return { no: { status: 400, body: { error: MAIL_MESSAGES.reconnect } } };
  return { box, thread: row.external_id };
}

/** Marks a mailbox signed out (unless it was connected again meanwhile), and the answer that says so. */
export async function signedOut(db: SupabaseClient, box: BoxRow): Promise<Answer> {
  must(await db.from("mailboxes").update({ status: "reconnect", last_error: MAIL_MESSAGES.reconnect, updated_at: new Date().toISOString() }).eq("id", box.id).eq("composio_account", box.composio_account), "Mailbox wasn't saved");
  return { status: 400, body: { error: MAIL_MESSAGES.reconnect } };
}

/** The whole conversation for the Inbox page, read from the person's inbox now. Its text is never saved. */
export async function threadNow(db: SupabaseClient, q: Ask, o: MailServerOpts): Promise<Answer> {
  const own = await ownThread(db, q);
  if ("no" in own) return own.no;
  try {
    const open = openThread(await readThread(own.box, own.thread, mailDeps(db, own.box, o).run));
    if (open.messages.length) return { status: 200, body: { thread: open } };
    await dropThreads(db, own.box.id, [own.thread]);
    return { status: 404, body: { error: MAIL_MESSAGES.gone } };
  } catch (e) {
    if (needsReconnect(e)) return signedOut(db, own.box);
    // Gmail's words for a thread that was deleted for good.
    if (e instanceof AppSetupError && /requested entity was not found/i.test(e.message)) {
      await dropThreads(db, own.box.id, [own.thread]);
      return { status: 404, body: { error: MAIL_MESSAGES.gone } };
    }
    throw e;
  }
}

/** The Inbox page's "Write a draft", for one of the person's own threads. */
export async function draftNow(db: SupabaseClient, q: Ask, o: MailServerOpts): Promise<Answer> {
  const own = await ownThread(db, q);
  if ("no" in own) return own.no;
  try {
    const out = await writeDraft(own.box, own.thread, mailDeps(db, own.box, o));
    if (out.state === "failed") return { status: 502, body: { error: MAIL_MESSAGES.failed } };
    if (out.state === "none") return { status: 400, body: { error: MAIL_MESSAGES.noReply } };
    return { status: 200, body: { ok: true, state: out.state, draft: out.draft } };
  } catch (e) {
    if (e instanceof MailPause) return { status: 402, body: { error: e.message } };
    if (needsReconnect(e)) return signedOut(db, own.box);
    throw e;
  }
}
