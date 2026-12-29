// Messaging the team in Slack on the server: the deps of src/lib/slackInbound.ts and src/lib/slackRoutes.ts over
// Supabase (service role) and Slack's Web API, and the slack_in job. Every query names the workspace or the Slack team
// (CLAUDE.md: server code checks the workspace too).
import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runTurn, type LoopClient, type PromptContext, type TeamStore } from "./agentLoop.ts";
import type { Role } from "./alerts.ts";
import { brainTools, KNOWLEDGE_BUDGET, teamContext } from "./brainServer.ts";
import { runJob, type Alert, type Handler, type Job } from "./jobs.ts";
import { knowledgeSection } from "./knowledge.ts";
import { knowledgeForPrompt, searchKnowledge } from "./knowledgeServer.ts";
import { knowledgeToolSource } from "./knowledgeTools.ts";
import { aiBlock, costOf, spendWindowStart, tokensOf } from "./meter.ts";
import { claudeRouter, ROUTER_MODEL } from "./router.ts";
import { open, seal } from "./sealing.ts";
import { slackPlace } from "./slack.ts";
import { slackBot, tradeCode, type CallDeps, type SlackConfig } from "./slackApi.ts";
import { processSlack, type EventDeps, type JobDeps, type SlackPerson, type SlackTeam, type Thread } from "./slackInbound.ts";
import { isForTeam, LISTEN_LINES, LISTEN_TIMEOUT_MS, sideTalk, type Line } from "./slackListen.ts";
import type { InstallDeps, LinkDeps } from "./slackRoutes.ts";
import type { Gate } from "./smsRoutes.ts";
import { capTrust } from "./teamEmail.ts";
import { loadWorkspace, teamStore } from "./teamStore.ts";
import { teamTools } from "./teamTools.ts";
import { composeTools } from "./toolRegistry.ts";

type Log = (message: string) => void;
const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
};

/** Ties a sealed token to its Slack, so it can't be moved to another row. */
const tokenFor = (teamId: string) => `slack:${teamId}`;

const teamOf = async (db: SupabaseClient, teamId: string, call: CallDeps): Promise<SlackTeam | null> => {
  const r = must(await db.from("slack_teams").select("workspace_id, bot_user, token_sealed").eq("team_id", teamId).maybeSingle(), "Slack team wasn't read") as { workspace_id: string; bot_user: string; token_sealed: string } | null;
  if (!r) return null;
  const forget = async () => {
    must(await db.from("slack_teams").delete().eq("workspace_id", r.workspace_id).eq("token_sealed", r.token_sealed), "Slack team wasn't removed");
  };
  return { workspace_id: r.workspace_id, bot_user: r.bot_user, bot: slackBot(open(r.token_sealed, tokenFor(teamId)), call), forget };
};
const personOf = async (db: SupabaseClient, teamId: string, slackUser: string) =>
  must(await db.from("slack_people").select("user_id, thread_id, thread_at").eq("team_id", teamId).eq("slack_user", slackUser).maybeSingle(), "Slack person wasn't read") as SlackPerson | null;
const memberOf = async (db: SupabaseClient, ws: string, userId: string) =>
  must(await db.from("workspace_members").select("role, email").eq("workspace_id", ws).eq("user_id", userId).maybeSingle(), "Member wasn't read") as { role: Role; email: string | null } | null;

const channelThread = async (db: SupabaseClient, t: Thread) =>
  (must(await db.from("slack_threads").select("thread_id").eq("team_id", t.teamId).eq("workspace_id", t.workspaceId).eq("channel", t.channel).eq("root_ts", t.root).maybeSingle(), "Slack thread wasn't read") as { thread_id: string } | null)?.thread_id ?? null;

/** What people said to each other in the team's threads (src/lib/slackListen.ts). */
const asides = sideTalk();
const threadKey = (t: Thread) => `${t.teamId}:${t.channel}:${t.root}`;

/** Whether a reply in a thread is for the team. Never when the workspace can't run the team now: no plan, no AI credits. */
async function forTeam(db: SupabaseClient, t: Thread & { chat: string }, line: Line, client: LoopClient | null, log: Log): Promise<boolean> {
  const ws = client && (await loadWorkspace(db, t.workspaceId));
  if (!ws) return false;
  const store = teamStore(db, t.workspaceId);
  const [spent, topup] = await Promise.all([store.spendSince(spendWindowStart(ws)), store.topupUsd?.() ?? 0]);
  if (aiBlock(ws, spent, Date.now(), topup)) return false;
  // Only what was said in the channel. The same chat can go on in the app.
  const rows = must(
    await db.from("messages").select("role, content, meta, created_at").eq("thread_id", t.chat).eq("workspace_id", t.workspaceId).order("id", { ascending: false }).limit(LISTEN_LINES * 2),
    "Slack chat wasn't read",
  ) as { role: string; content: string; meta: Record<string, unknown> | null; created_at: string }[];
  const said = rows
    .filter((m) => m.role !== "note" && slackPlace(m.meta) === "channel")
    .map((m): Line => ({ at: Date.parse(m.created_at), by: m.role === "agent" ? "team" : typeof m.meta?.by === "string" ? m.meta.by : null, text: m.content }));
  return isForTeam({ root: t.root, chat: said, side: asides.read(threadKey(t), Date.now()) }, line, {
    ask: claudeRouter(client as Parameters<typeof claudeRouter>[0], LISTEN_TIMEOUT_MS),
    log,
    onReply: async (m) => {
      const n = tokensOf(m.usage);
      const model = m.model || ROUTER_MODEL;
      await store.recordUsage({ workspace_id: ws.id, thread_id: t.chat, agent: null, model, input_tokens: n.input, output_tokens: n.output, cache_read_tokens: n.cacheRead, cache_write_tokens: n.cacheWrite, cost_usd: costOf(model, n) });
    },
  });
}

/** What POST /api/slack/events needs. */
export function eventDeps(db: SupabaseClient, config: SlackConfig | null, run: (jobId: number) => Promise<void>, { client, log, call = {} }: SlackServerDeps): EventDeps {
  return {
    config,
    now: () => Date.now(),
    team: (teamId) => teamOf(db, teamId, call),
    person: (teamId, slackUser) => personOf(db, teamId, slackUser),
    role: async (ws, userId) => (await memberOf(db, ws, userId))?.role ?? null,
    channelThread: (t) => channelThread(db, t),
    forTeam: (t, line) => forTeam(db, t, line, client(), log),
    aside: (t, line) => asides.add(threadKey(t), line, Date.now()),
    seen: async (eventId) => Boolean(must(await db.rpc("slack_seen", { p_event: eventId }), "Event wasn't saved")),
    link: async (eventId, hash, teamId, slackUser) => String(must(await db.rpc("slack_link", { p_event: eventId, p_hash: hash, p_team: teamId, p_slack_user: slackUser }), "Slack account wasn't linked")),
    queue: async (ws, ts, j) =>
      must(
        await db.rpc("queue_slack", { p_event: j.event_id, p_team: j.team_id, p_ws: ws, p_user: j.user_id, p_slack_user: j.slack_user, p_channel: j.channel, p_ts: ts, p_thread: j.thread_ts, p_dm: j.dm, p_body: j.body }),
        "Message wasn't queued",
      ) as number | null,
    run,
    uninstalled: async (teamId, at) => {
      must(await db.from("slack_teams").delete().eq("team_id", teamId).lt("installed_at", at), "Slack team wasn't removed");
    },
  };
}

/** What POST /api/slack/link needs. */
export function linkDeps(db: SupabaseClient, gate: Gate, config: SlackConfig | null, redirectUri: string, log: Log, call: CallDeps = {}): LinkDeps {
  const team = async (ws: string) => must(await db.from("slack_teams").select("team_id, team_name, app_id").eq("workspace_id", ws).maybeSingle(), "Slack team wasn't read") as { team_id: string; team_name: string; app_id: string } | null;
  return {
    gate,
    config,
    redirectUri,
    team,
    isLinked: async (ws, userId) => Boolean(must(await db.from("slack_people").select("slack_user").eq("workspace_id", ws).eq("user_id", userId).maybeSingle(), "Slack person wasn't read")),
    startCode: async (kind, userId, ws, hash, minutes) =>
      String(must(await db.rpc("slack_code_start", { p_kind: kind, p_user: userId, p_ws: ws, p_hash: hash, p_minutes: minutes }), "Code wasn't saved")),
    unlink: async (ws, userId) => {
      must(await db.from("slack_people").delete().eq("workspace_id", ws).eq("user_id", userId), "Slack person wasn't removed");
    },
    disconnect: async (ws) => {
      const t = await team(ws);
      if (!t) return;
      const live = await teamOf(db, t.team_id, call).catch(() => null);
      must(await db.from("slack_teams").delete().eq("workspace_id", ws), "Slack team wasn't removed");
      await live?.bot.revoke().catch((e) => log(`A Slack token wasn't canceled for workspace ${ws}: ${String((e as Error)?.message ?? e).slice(0, 300)}`));
    },
  };
}

/** What GET /api/slack/callback needs. */
export function installDeps(db: SupabaseClient, config: SlackConfig | null, redirectUri: string, call: CallDeps = {}): InstallDeps {
  return {
    config,
    trade: (code) => tradeCode(config!, code, redirectUri, call),
    save: async (hash, i) =>
      String(
        must(
          await db.rpc("slack_install", { p_hash: hash, p_team: i.teamId, p_name: i.teamName, p_bot: i.botUser, p_app: i.appId, p_sealed: seal(i.token, tokenFor(i.teamId)), p_slack_user: i.slackUser }),
          "Slack wasn't saved",
        ),
      ),
  };
}

// ─────────────── the job ───────────────

/**
 * A channel's turn, whose answer everyone in the channel reads: Knowledge only, with no apps, inbox, clients, memory or
 * changes. It also reads only what was said in the channel, since the same chat can go on in the app, where answers
 * may hold private details.
 */
export function channelOnly(db: SupabaseClient, base: TeamStore, log: Log) {
  const store: TeamStore = {
    ...base,
    history: async (id) => (await base.history(id)).filter((m) => slackPlace(m.meta) === "channel"),
    addMessage: (m) => base.addMessage({ ...m, meta: { ...m.meta, slack: "channel" } }),
  };
  const context: PromptContext = async (key, w) => {
    try {
      return [knowledgeSection(w.name, await knowledgeForPrompt(w.id, key, KNOWLEDGE_BUDGET, db))].filter(Boolean);
    } catch (e) {
      log(`Knowledge for ${key} in workspace ${w.id} left out: ${String((e as Error)?.message ?? e).slice(0, 300)}`);
      return [];
    }
  };
  return { store, context, tools: composeTools([knowledgeToolSource((ws, q, n) => searchKnowledge(ws, q, n, db))], { log }) };
}

/** How long a job is held, the same as the worker's lease, and how often that is renewed. */
const LEASE_MS = 300_000;
const HOLD_EVERY_MS = 60_000;
const leaseEnd = () => new Date(Date.now() + LEASE_MS).toISOString();

export type SlackServerDeps = { client: () => LoopClient | null; log: Log; call?: CallDeps };

/** The slack_in job, for the worker and for runSlackJob. */
export function slackJobHandlers(db: SupabaseClient, deps: SlackServerDeps, appUrl: string): Record<string, Handler> {
  const { log, call = {} } = deps;
  return {
    slack_in: async (job) => {
      const ws = job.workspace_id;
      const workspace = ws ? await loadWorkspace(db, ws) : null;
      if (!ws || !workspace) return { status: "done" };
      const d: JobDeps = {
        appUrl,
        now: () => Date.now(),
        team: (teamId) => teamOf(db, teamId, call),
        person: (teamId, slackUser) => personOf(db, teamId, slackUser),
        member: (w, userId) => memberOf(db, w, userId),
        inboundSince: async (userId, since) => {
          const r = await db.from("slack_events").select("event_id", { count: "exact", head: true }).eq("user_id", userId).gte("received_at", since);
          if (r.error) throw new Error(`Recent messages weren't counted: ${r.error.message}`);
          return r.count ?? 0;
        },
        replyOf: async (eventId) => {
          const r = must(await db.from("slack_events").select("reply_ts, answered_at").eq("event_id", eventId).eq("workspace_id", ws).maybeSingle(), "Event wasn't read") as { reply_ts: string | null; answered_at: string | null } | null;
          return r?.reply_ts ? { ts: r.reply_ts, answered: Boolean(r.answered_at) } : null;
        },
        setReply: async (eventId, ts) => {
          must(await db.from("slack_events").update({ reply_ts: ts }).eq("event_id", eventId).eq("workspace_id", ws), "Reply wasn't saved");
        },
        setAnswered: async (eventId) => {
          must(await db.from("slack_events").update({ answered_at: new Date().toISOString() }).eq("event_id", eventId).eq("workspace_id", ws), "Answer wasn't saved");
        },
        waits: async (jobId) => Boolean(must(await db.rpc("slack_waits", { p_job: jobId }), "Earlier messages weren't read")),
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        channelThread: (t) => channelThread(db, t),
        setChannelThread: async (t, chat) => {
          const row = { team_id: t.teamId, workspace_id: t.workspaceId, channel: t.channel, root_ts: t.root, thread_id: chat };
          must(await db.from("slack_threads").upsert(row, { onConflict: "team_id,channel,root_ts", ignoreDuplicates: true }), "Slack thread wasn't saved");
        },
        setDmThread: async (teamId, slackUser, threadId, at) => {
          must(await db.from("slack_people").update({ thread_id: threadId, thread_at: at }).eq("team_id", teamId).eq("workspace_id", ws).eq("slack_user", slackUser), "Chat wasn't saved");
        },
        startThread: async (w, t) => {
          must(await db.from("threads").insert({ id: t.id, workspace_id: w, title: t.title, created_by: t.createdBy }), "Chat wasn't started");
        },
        saveMessage: async (w, threadId, content, meta) => {
          must(await db.from("messages").insert({ thread_id: threadId, workspace_id: w, role: "user", agent: null, content, meta }), "Message wasn't saved");
        },
        runTurn: async (place, w, threadId, text, emit) => {
          const client = deps.client();
          const own = teamStore(db, w);
          // Like a text: every change waits for the owner's approval, even on autopilot.
          const base: TeamStore = { ...own, prefs: async () => capTrust(await own.prefs()) };
          const reach = place === "channel" ? channelOnly(db, base, log) : { store: base, context: teamContext(db, { text, log }), tools: teamTools(db, { log, extra: [brainTools(db, w)] }) };
          await runTurn({ workspace, threadId, text }, { client, router: client ? claudeRouter(client as Parameters<typeof claudeRouter>[0]) : null, emit, log, ...reach });
        },
        newId: () => randomUUID(),
        log,
      };
      // Keeps the job ours while it waits or the turn is long. It stops when this server does, so the worker takes over.
      const hold = setInterval(() => void db.from("jobs").update({ locked_until: leaseEnd() }).eq("id", job.id).is("done_at", null).then(({ error }) => error && log(`Slack job ${job.id} wasn't held: ${error.message}`)), HOLD_EVERY_MS);
      return processSlack(job, d).finally(() => clearInterval(hold));
    },
  };
}

/**
 * Runs one new slack_in job right away. The worker only looks about once a minute, too slow for a chat. Does nothing
 * when the worker has the job already, and the worker picks it up when this server stops in the middle.
 */
export async function runSlackJob(db: SupabaseClient, jobId: number, deps: SlackServerDeps & { alert: Alert }, appUrl: string): Promise<void> {
  const claimed = await db
    .from("jobs")
    .update({ locked_until: leaseEnd(), attempts: 1 })
    .eq("id", jobId)
    .eq("kind", "slack_in")
    .eq("attempts", 0)
    .is("done_at", null)
    .select("id, kind, workspace_id, payload, attempts, max_attempts")
    .maybeSingle();
  const job = must(claimed, "Slack job wasn't claimed") as Job | null;
  if (!job) return;
  const out = await runJob(job, slackJobHandlers(db, deps, appUrl), { now: () => new Date(), alert: deps.alert });
  must(await db.from("jobs").update(out.patch).eq("id", job.id), "Slack job wasn't saved");
}
