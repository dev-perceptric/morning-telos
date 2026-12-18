import "server-only";
// Reading LinkedIn inboxes (step 2 of LinkedIn outreach; supabase/044_linkedin_inbox.sql), ported from Omniscient's
// src/lib/linkedin/sync.ts. The worker calls linkedinSync on every tick (about once a minute). linkedin_sync_claim hands
// it the accounts due a read: live, in a workspace whose LinkedIn switch is on, read 5 minutes ago (60 when the account
// sent nothing in 14 days). For each, the messages since its last read less a 10-minute overlap (24 hours on a first
// read) are read through the account's own IP and saved with linkedin_record_messages: matched to the workspace's
// leads, saved once. An account LinkedIn signed out is marked reconnect (restricted for a security check), and its owner
// sees it in the bar on every page (src/components/LinkedInBanner.tsx). A read that fails leaves last_sync_at where it
// was, so the next read covers the gap.

import type { SupabaseClient } from "@supabase/supabase-js";
import { openAccount, type ClaimedAccount } from "./account.ts";
import { recentInboundMessages, type SyncMessage } from "./client.ts";
import { LinkedInError } from "./errors.ts";
import { profileKey } from "./ids.ts";
import type { Fetcher } from "./transport.ts";

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const HOUR_MS = MINUTES_PER_HOUR * MINUTE_MS;
const OVERLAP_MINUTES = 10;
const FIRST_READ_HOURS = 24;
/** A read starts this far before the last one ended, so a message LinkedIn showed late isn't missed. */
export const SYNC_OVERLAP_MS = OVERLAP_MINUTES * MINUTE_MS;
/** How far back an account's first read goes. */
export const FIRST_READ_MS = FIRST_READ_HOURS * HOUR_MS;
/** Accounts read per worker tick; each read is paced, so a few at a time. */
export const SYNC_ACCOUNTS = 2;
/** Messages per linkedin_record_messages call. */
export const RECORD_BATCH = 500;
const RETRIES = 3;
const RETRY_BASE_MS = 1_000;
const RETRY_GROWTH = 2;

export type SyncResult = { accounts: number; saved: number; unmatched: number; byHand: number; failed: number };
export type SyncOptions = { env?: NodeJS.ProcessEnv; fetcher?: Fetcher; now?: () => number; wait?: (ms: number) => Promise<void>; limit?: number };

type Rpc = { data: unknown; error: { message: string } | null };
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** An RPC tried again on an error with growing waits (1s, 2s, 4s). */
async function rpcRetrying(call: () => PromiseLike<Rpc>, wait: (ms: number) => Promise<void>, attempt = 0): Promise<Rpc> {
  const r = await call();
  if (!r.error || attempt >= RETRIES) return r;
  await wait(RETRY_BASE_MS * RETRY_GROWTH ** attempt);
  return rpcRetrying(call, wait, attempt + 1);
}

/** Where an account's read starts. */
export function readFrom(lastSyncAt: string | null, now: number): number {
  const last = lastSyncAt ? Date.parse(lastSyncAt) : NaN;
  return Number.isFinite(last) ? last - SYNC_OVERLAP_MS : now - FIRST_READ_MS;
}

/** A message as linkedin_record_messages takes it. The profile link goes in the shape leads keep (profileKey). */
export const toRecord = (m: SyncMessage) => ({
  id: m.id,
  conversation: m.conversationUrn,
  direction: m.fromSelf ? "out" : "in",
  member_id: m.memberId,
  profile_url: profileKey(m.profileUrl) ?? m.profileUrl ?? null,
  name: m.name ?? null,
  text: m.text,
  at: m.at,
});

const chunks = <T,>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

type Counts = Pick<SyncResult, "saved" | "unmatched" | "byHand">;
const NONE: Counts = { saved: 0, unmatched: 0, byHand: 0 };
const countsOf = (data: unknown): Counts => {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  return { saved: Number(d.saved) || 0, unmatched: Number(d.unmatched) || 0, byHand: Number(d.by_hand) || 0 };
};
const add = (a: Counts, b: Counts): Counts => ({ saved: a.saved + b.saved, unmatched: a.unmatched + b.unmatched, byHand: a.byHand + b.byHand });

/**
 * Saves the messages in batches; the last batch (or an empty one) moves last_sync_at to `syncedTo`. A batch that still
 * fails after retrying stops here, leaving last_sync_at, so the next read takes them again.
 */
async function record(db: SupabaseClient, accountId: string, messages: SyncMessage[], syncedTo: string, wait: (ms: number) => Promise<void>): Promise<Counts | null> {
  const batches = chunks(messages.map(toRecord), RECORD_BATCH);
  const all = batches.length ? batches : [[]];
  return all.reduce<Promise<Counts | null>>(async (prior, batch, i) => {
    const done = await prior;
    if (!done) return null;
    const last = i === all.length - 1;
    const r = await rpcRetrying(() => db.rpc("linkedin_record_messages", { p_account: accountId, p_msgs: batch, p_synced_to: last ? syncedTo : null }), wait);
    if (r.error) {
      console.error("LinkedIn messages weren't saved:", r.error.message);
      return null;
    }
    return add(done, countsOf(r.data));
  }, Promise.resolve(NONE));
}

/** What a failed read logs: the error's kind, never LinkedIn's answer. */
function errorName(e: unknown): string {
  if (e instanceof LinkedInError) return e.kind;
  return e instanceof Error ? e.name : "error";
}

/** Reads one account. Null when the read failed (nothing moved). */
async function syncAccount(db: SupabaseClient, row: ClaimedAccount, o: SyncOptions): Promise<Counts | null> {
  const now = (o.now ?? Date.now)();
  const acc = openAccount(db, row, { env: o.env, fetcher: o.fetcher });
  if (!acc) {
    console.error("LinkedIn account can't be read: no session or IP on this server", row.id);
    return null;
  }
  try {
    const { messages, truncated } = await recentInboundMessages(acc, readFrom(row.last_sync_at, now));
    if (truncated) console.warn("LinkedIn inbox read stopped at its page limit", row.id);
    return await record(db, row.id, messages, new Date(now).toISOString(), o.wait ?? sleep);
  } catch (e) {
    // A sign-out or a security check was marked by the transport's hook; marking again changes nothing.
    if (e instanceof LinkedInError && (e.kind === "reconnect" || e.kind === "restricted")) {
      await acc.hooks?.onExpired?.(e.kind);
    } else {
      console.error("LinkedIn inbox read failed:", errorName(e), row.id);
    }
    return null;
  }
}

/** One round: claims the accounts due a read and reads them one after another. */
export async function linkedinSync(db: SupabaseClient, o: SyncOptions = {}): Promise<SyncResult> {
  const claim = await db.rpc("linkedin_sync_claim", { p_limit: o.limit ?? SYNC_ACCOUNTS });
  if (claim.error) {
    console.error("LinkedIn sync claim failed:", claim.error.message);
    return { accounts: 0, ...NONE, failed: 0 };
  }
  const rows = (Array.isArray(claim.data) ? claim.data : []) as ClaimedAccount[];
  return rows.reduce<Promise<SyncResult>>(async (prior, row) => {
    const done = await prior;
    const got = await syncAccount(db, row, o);
    if (!got) return { ...done, accounts: done.accounts + 1, failed: done.failed + 1 };
    return { ...done, ...add(done, got), accounts: done.accounts + 1 };
  }, Promise.resolve({ accounts: 0, ...NONE, failed: 0 }));
}
