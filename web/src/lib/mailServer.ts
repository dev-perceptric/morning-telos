// What the Gmail panel (src/lib/gmailPanelServer.ts) needs on the server to write a reply: whose mailbox it is
// (supabase/058_mailboxes.sql), Claude with the workspace's credits, and what Telos knows about the business.
import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { meterCall, topupBalance } from "./aiUsageDb.ts";
import { knowledgeForPrompt } from "./knowledgeServer.ts";
import { DRAFT_SCHEMA, draftPrompt, draftSystem, readDraft, type Mail } from "./mail.ts";
import { notesUsage } from "./meetingNotes.ts";
import { aiBlock, spendWindowStart, type MeterWorkspace } from "./meter.ts";
import { MODELS } from "./models.ts";
import type { AskClaude } from "./siteScan.ts";
import { askWith } from "./siteScanDb.ts";

const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
};

export type BoxRow = { id: string; workspace_id: string; user_id: string; voice: string | null };

const CLAUDE_TIMEOUT_MS = 90_000;
/** About 2,000 tokens of the business's notes with each draft, so one draft stays near a cent. */
const KNOWLEDGE_CHARS = 8000;
const DRAFT_TOKENS = 3000;

/** The workspace can't use AI right now: its plan ended, or it's out of credits. The message says which. */
export class MailPause extends Error {}

let made: { key: string; ask: AskClaude } | null = null;
function mailClaude(): AskClaude | null {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) return null;
  if (made?.key !== key) made = { key, ask: askWith(new Anthropic({ apiKey: key, maxRetries: 2, timeout: CLAUDE_TIMEOUT_MS })) };
  return made.ask;
}

/** Why the workspace can't use AI right now (its plan ended, or it's out of credits), or null. */
async function blocked(db: SupabaseClient, ws: string): Promise<string | null> {
  const w = must(await db.from("workspaces").select("plan, status, trial_ends_at, period_start, created_at").eq("id", ws).maybeSingle(), "Plan wasn't read") as MeterWorkspace | null;
  if (!w) throw new Error("The workspace is gone.");
  const spent = Number(must(await db.rpc("ai_spend", { p_ws: ws, p_since: spendWindowStart(w) }), "AI spend"));
  return aiBlock(w, spent, Date.now(), await topupBalance(db, ws))?.text ?? null;
}

export type MailDeps = { ask: AskClaude; about: () => Promise<{ writer: string; business: string; knowledge: string }> };

/** Claude and the business's facts, for one mailbox. */
export function mailDeps(db: SupabaseClient, box: BoxRow, o: { log: (m: string) => void; claude?: AskClaude }): MailDeps {
  const claude = o.claude ?? mailClaude();
  return {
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
  };
}

/** A person's own mailbox in one workspace, or null. */
export const boxOf = async (db: SupabaseClient, ws: string, userId: string) =>
  must(await db.from("mailboxes").select("id, workspace_id, user_id, voice").eq("workspace_id", ws).eq("user_id", userId).maybeSingle(), "Mailbox wasn't read") as BoxRow | null;

/** The words of a reply to the thread's newest message. Empty when Claude didn't write one. */
export async function composeReply(mails: Mail[], voice: string | null, d: MailDeps): Promise<string> {
  const today = new Date().toISOString().slice(0, 10);
  const a = await d.ask({ model: MODELS.sonnet, system: draftSystem({ ...(await d.about()), voice }), user: draftPrompt(mails, today), schema: DRAFT_SCHEMA, maxTokens: DRAFT_TOKENS });
  return a.stopReason === "refusal" ? "" : readDraft(a.text);
}
