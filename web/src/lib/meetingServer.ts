// Meeting notes on the server: src/lib/meetingNotes.ts and src/lib/meetingSync.ts over Supabase (service role),
// Composio and Claude, and the worker's meeting_sync job. Every query names the workspace (CLAUDE.md: server code
// checks the workspace too).
import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { inboxOf } from "./campaignSendServer.ts";
import { needsReconnect, runTool } from "./composio/actions.ts";
import { appAction, appName } from "./composio/catalog.ts";
import { composioOn, composioUser } from "./composio/composio.ts";
import { connectionsOf, markReconnect } from "./composio/store.ts";
import type { Handler } from "./jobs.ts";
import { FOLLOW_UP_AGENT, followUpArgs, SEND_ACTION, writeMeetingNotes, type NotesDeps, type NotesInput } from "./meetingNotes.ts";
import { syncMeetings, type Check, type MeetingApp } from "./meetingSync.ts";
import { effectivePlan, meetingNoteLimit } from "./plans.ts";
import { askWith } from "./siteScanDb.ts";
import { meterCall } from "./aiUsageDb.ts";

type Env = Record<string, string | undefined>;

const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
};

const CLAUDE_TIMEOUT_MS = 120_000;
const CLAUDE_RETRIES = 2;
const MONTH_CHARS = 7;
const MAX_APPROVAL_TITLE = 200;
/** A transcript file from Composio's download is text; anything bigger is not one. */
const MAX_TRANSCRIPT_BYTES = 5_000_000;
const DOWNLOAD_TIMEOUT_MS = 30_000;
const MEETING_APPS: readonly MeetingApp[] = ["googlemeet", "zoom"];

let made: { key: string; ask: ReturnType<typeof askWith> } | null = null;
/** One Claude client for notes, from ANTHROPIC_API_KEY. Null without it. */
function notesClaude(env: Env) {
  const key = env.ANTHROPIC_API_KEY?.trim();
  if (!key) return null;
  if (made?.key !== key) made = { key, ask: askWith(new Anthropic({ apiKey: key, maxRetries: CLAUDE_RETRIES, timeout: CLAUDE_TIMEOUT_MS })) };
  return made.ask;
}

/** The host of the business's website, so the team's own addresses there never get a follow-up. */
function domainOf(website: string | null | undefined): string | null {
  if (!website) return null;
  try {
    const host = new URL(website.includes("://") ? website : `https://${website}`).hostname.toLowerCase();
    return (host.startsWith("www.") ? host.slice("www.".length) : host) || null;
  } catch {
    return null;
  }
}

const monthOf = (now = new Date()) => `${now.toISOString().slice(0, MONTH_CHARS)}-01`;

/** The plan's monthly notes cap, from the workspace's plan. 0 once the plan has ended. */
async function noteLimit(db: SupabaseClient, ws: string): Promise<number> {
  const w = must(await db.from("workspaces").select("plan, status, trial_ends_at").eq("id", ws).maybeSingle(), "Plan wasn't read");
  return meetingNoteLimit(effectivePlan(w ?? {}).plan);
}

/** Whether the plan has notes left this month, without using one. The audio route asks before paying for Deepgram. */
export async function noteRoom(db: SupabaseClient, ws: string): Promise<{ ok: true } | { ok: false; limit: number }> {
  const limit = await noteLimit(db, ws);
  if (!limit) return { ok: false, limit: 0 };
  const row = must(await db.from("meeting_note_counts").select("notes").eq("workspace_id", ws).eq("month", monthOf()).maybeSingle(), "Meeting notes weren't counted") as { notes: number } | null;
  return (row?.notes ?? 0) < limit ? { ok: true } : { ok: false, limit };
}

/** What writeMeetingNotes needs on the server. */
export function notesDeps(db: SupabaseClient, log: (m: string) => void, env: Env = process.env): NotesDeps {
  return {
    claude: notesClaude(env),
    take: async (ws) => {
      const limit = await noteLimit(db, ws);
      if (!limit) return { ok: false, limit: 0 };
      const ok = must(await db.rpc("meeting_notes_take", { p_ws: ws, p_month: monthOf(), p_max: limit }), "Meeting notes weren't counted");
      return ok === true ? { ok: true } : { ok: false, limit };
    },
    seen: async (ws, source, externalId) => Boolean(must(await db.from("meetings").select("id").eq("workspace_id", ws).eq("source", source).eq("external_id", externalId).maybeSingle(), "Meetings weren't read")),
    team: async (ws) => {
      const [w, m] = await Promise.all([db.from("workspaces").select("name, website").eq("id", ws).maybeSingle(), db.from("workspace_members").select("email").eq("workspace_id", ws)]);
      const row = (w.data ?? {}) as { name?: string; website?: string | null };
      const emails = ((m.data ?? []) as { email: string | null }[]).map((x) => (x.email ?? "").toLowerCase()).filter(Boolean);
      return { name: row.name ?? "", emails, domain: domainOf(row.website) };
    },
    leadByEmails: async (ws, emails) => {
      if (!emails.length) return null;
      const rows = must(await db.from("leads").select("id, email").eq("workspace_id", ws).in("email", emails), "Leads weren't read") as { id: string; email: string }[] | null;
      return rows?.[0]?.id ?? null;
    },
    save: async (row) => must(await db.from("meetings").insert(row).select("id").single(), "Meeting notes weren't saved") as { id: string },
    inbox: (ws) => inboxOf(db, ws),
    approval: async (ws, app, title, f) => {
      const row = must(
        await db
          .from("approvals")
          .insert({
            workspace_id: ws,
            thread_id: null,
            agent: FOLLOW_UP_AGENT,
            product: app,
            tool: SEND_ACTION[app],
            input: followUpArgs(app, f),
            title: `Send the follow-up email for "${title}"`.slice(0, MAX_APPROVAL_TITLE),
            why: `This sends an email from your ${appName(app)} to the people on the call.`,
          })
          .select("id")
          .single(),
        "Follow-up wasn't saved",
      ) as { id: number };
      return Number(row.id);
    },
    setApproval: async (ws, id, approvalId) => {
      must(await db.from("meetings").update({ follow_up_approval: approvalId }).eq("workspace_id", ws).eq("id", id), "Meeting wasn't updated");
    },
    activity: async (ws, agent, text, approvalId) => {
      must(await db.from("activity").insert({ workspace_id: ws, agent, text, approval_id: approvalId }), "Activity wasn't saved");
    },
    meter: async (row) => {
      // Paid from the month's credits, then top-ups (supabase/053_ai_credits.sql).
      await meterCall(db, row).catch((e: Error) => {
        throw new Error(`AI usage wasn't saved: ${e.message}`);
      });
    },
    log,
  };
}

/** Notes for one workspace, on the server. */
export const meetingNotesFor = (db: SupabaseClient, log: (m: string) => void, env: Env = process.env) => (input: NotesInput) => writeMeetingNotes(input, notesDeps(db, log, env));

// https and nothing else: Composio's download link for a transcript file. Accepts "https://x.s3.amazonaws.com/a"; rejects "http://x".
// https://regex101.com/?flavor=javascript&regex=%5Ehttps%3A%5C%2F%5C%2F&testString=https%3A%2F%2Fx.s3.amazonaws.com%2Fa
const HTTPS = /^https:\/\//;

/** A transcript file from the link Composio gives. Text only, and never more than a few megabytes. */
export async function downloadTranscript(url: string, net: typeof fetch = fetch): Promise<string> {
  if (!HTTPS.test(url)) throw new Error("The transcript link isn't https.");
  const res = await net(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`The transcript download answered ${res.status}.`);
  const text = await res.text();
  if (text.length > MAX_TRANSCRIPT_BYTES) throw new Error("The transcript file is too big.");
  return text;
}

/** The worker's meeting_sync job: new transcripts in the workspace's Google Meet and Zoom become notes. */
export function meetingJobHandlers(db: SupabaseClient, o: { log: (m: string) => void; env?: Env; fetch?: typeof fetch }): Record<string, Handler> {
  return {
    meeting_sync: async (job) => {
      const ws = job.workspace_id;
      if (!ws) return { status: "failed", error: "A meeting_sync job needs a workspace." };
      if (!composioOn(o.env)) return { status: "done" };
      const conns = (await connectionsOf(db, ws)).filter((c) => c.status === "active" && (MEETING_APPS as readonly string[]).includes(c.toolkit));
      const user = composioUser(ws);
      const notes = meetingNotesFor(db, o.log, o.env);
      await syncMeetings({
        apps: async () => conns.map((c) => c.toolkit as MeetingApp),
        run: async (toolkit, slug, args) => {
          const conn = conns.find((c) => c.toolkit === toolkit);
          // Only the app's listed reads ever run here.
          if (!conn || appAction(toolkit, slug)?.kind !== "read") throw new Error(`${slug} isn't one of ${appName(toolkit)}'s listed reads.`);
          return runTool({ toolkit, account: conn.composio_account, user }, slug, args, { env: o.env, fetcher: o.fetch });
        },
        download: (url) => downloadTranscript(url, o.fetch),
        done: async (source, keys) => {
          const rows = must(await db.from("meetings").select("external_id").eq("workspace_id", ws).eq("source", source).in("external_id", keys), "Meetings weren't read") as { external_id: string }[] | null;
          return new Set((rows ?? []).map((r) => r.external_id));
        },
        checks: async (source, keys) => (must(await db.from("meeting_checks").select("source, external_id, attempts, checked_at").eq("workspace_id", ws).eq("source", source).in("external_id", keys), "Checks weren't read") ?? []) as Check[],
        saveCheck: async (source, key, attempts) => {
          must(await db.from("meeting_checks").upsert({ workspace_id: ws, source, external_id: key, attempts, checked_at: new Date().toISOString() }, { onConflict: "workspace_id,source,external_id" }), "Check wasn't saved");
        },
        notes: (input) => notes({ ...input, workspaceId: ws }),
        lostApp: async (app, e) => {
          if (!needsReconnect(e)) return false;
          await markReconnect(db, ws, app, String((e as Error)?.message ?? e), conns.find((c) => c.toolkit === app)!.composio_account).catch(() => {});
          return true;
        },
        log: o.log,
      });
      return { status: "done" };
    },
  };
}
