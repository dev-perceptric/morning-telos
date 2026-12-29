// One chat's AI use, in credits (src/lib/plans.ts: one credit is $0.005 of AI), for the chat menu's "Credits used"
// and its "Ask why" breakdown. POST /api/chat/usage reads the sums from ai_thread_usage (supabase/054_chat_threads.sql).
// Pure and shared with the browser.

import { creditsOf, formatCredits } from "./plans.ts";
import { AGENTS, isAgentKey, LEAD } from "./team.ts";

/** One line of the breakdown: Telos, or the small calls behind the scenes. */
export type UsagePart = { key: string; label: string; credits: number; usd: number };
export type ThreadUsage = { credits: number; usd: number; parts: UsagePart[] };

/** Calls that aren't an answer: naming the chat. */
export const BEHIND_SCENES = "Naming the chat";

/** The rows from ai_thread_usage (agent, US dollars), as credits, the biggest first. Old chats have rows under several old keys: all of them are Telos, on one line. */
export function threadUsage(rows: { agent: string | null; usd: number | string | null }[]): ThreadUsage {
  const sum = { [LEAD]: 0, other: 0 };
  for (const r of rows) {
    const usd = Number(r.usd);
    if (Number.isFinite(usd) && usd > 0) sum[isAgentKey(r.agent) ? LEAD : "other"] += usd;
  }
  const parts: UsagePart[] = Object.entries(sum)
    .map(([key, usd]) => ({ key, label: key === LEAD ? AGENTS[LEAD].god : BEHIND_SCENES, credits: creditsOf(usd), usd }))
    .filter((p) => p.usd > 0)
    .sort((a, b) => b.usd - a.usd);
  const usd = parts.reduce((n, p) => n + p.usd, 0);
  return { credits: creditsOf(usd), usd, parts };
}

/** Credits as people read them: "52", or "Less than 1" for a little use that still cost something. */
export function creditsText(credits: number, usd: number): string {
  if (credits < 1 && usd > 0) return "Less than 1";
  return formatCredits(credits);
}
