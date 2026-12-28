import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { meterCall } from "./aiUsageDb.ts";
import { firstExchange, needsTitle, parseTitle, TITLE_MODEL, titleRequest, type TitleMessage, type TitleState } from "./chatTitle.ts";
import type { TitleClient } from "./claude.ts";
import { costOf, tokensOf } from "./meter.ts";

// Names a chat after its first answer (src/lib/chatTitle.ts), with the server's client. POST /api/chat starts it once
// the reply is sent and doesn't wait for it. Any trouble keeps the name the chat has. The call's cost goes on the
// workspace's AI meter like every other Claude call, with the chat's id and no teammate.

/** The naming call gets this long. */
export const TITLE_TIMEOUT_MS = 8000;
/** Messages read from the start of the chat to find the first exchange. */
const FIRST_ROWS = 20;
/** A busy or dropped call is tried again this many times. A chat that still has no name is tried again after its next reply. */
const TITLE_RETRIES = 2;

/** Names still being made, so tests can wait for them. */
const running = new Set<Promise<void>>();
/** Resolves once every name being made is done. */
export async function titlesSettled(): Promise<void> {
  await Promise.all([...running]);
}
/** Error text kept in the log, in letters. */
const LOG_CLIP = 300;

type Deps = { db: SupabaseClient; client: TitleClient; workspaceId: string; threadId: string; log: (message: string) => void };

/** Names the chat if it still needs a name. Never throws. */
export async function nameThread(d: Deps): Promise<string | null> {
  try {
    const t = await d.db.from("threads").select("title, title_set_by_user, title_smart_at").eq("id", d.threadId).eq("workspace_id", d.workspaceId).maybeSingle();
    if (t.error || !needsTitle(t.data as TitleState | null)) return null;
    const rows = await d.db.from("messages").select("role, content, meta").eq("thread_id", d.threadId).eq("workspace_id", d.workspaceId).order("id").limit(FIRST_ROWS);
    if (rows.error) return null;
    const first = firstExchange((rows.data ?? []) as TitleMessage[]);
    if (!first) return null;
    const reply = await d.client.messages.create(titleRequest(first), { timeout: TITLE_TIMEOUT_MS, maxRetries: TITLE_RETRIES });
    const t2 = tokensOf(reply.usage);
    await meterCall(d.db, {
      workspace_id: d.workspaceId,
      thread_id: d.threadId,
      agent: null,
      model: reply.model || TITLE_MODEL,
      input_tokens: t2.input,
      output_tokens: t2.output,
      cache_read_tokens: t2.cacheRead,
      cache_write_tokens: t2.cacheWrite,
      cost_usd: costOf(reply.model || TITLE_MODEL, t2),
    }).catch((e: Error) => d.log(`AI usage for a chat name in workspace ${d.workspaceId} wasn't saved: ${e.message}`));
    if (reply.stop_reason === "refusal") return null;
    const text = reply.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    const title = parseTitle(text);
    if (!title) return null;
    // Only while nobody renamed it in the meantime.
    const saved = await d.db
      .from("threads")
      .update({ title, title_smart_at: new Date().toISOString() })
      .eq("id", d.threadId)
      .eq("workspace_id", d.workspaceId)
      .eq("title_set_by_user", false)
      .select("id");
    if (saved.error) throw new Error(saved.error.message);
    return (saved.data ?? []).length ? title : null;
  } catch (e) {
    d.log(`A chat in workspace ${d.workspaceId} wasn't named: ${String((e as Error)?.message ?? e).slice(0, LOG_CLIP)}`);
    return null;
  }
}

/** Starts naming the chat in the background. */
export function nameThreadLater(d: Deps): void {
  const task = { done: Promise.resolve() };
  task.done = (async () => {
    await nameThread(d);
    running.delete(task.done);
  })();
  running.add(task.done);
}
