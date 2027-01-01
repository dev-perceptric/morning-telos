// Messaging the team on Telegram on the server: src/lib/telegramInbound.ts's and src/lib/telegramRoutes.ts's deps
// over Supabase (service role) and the Bot API, and the worker's telegram_in and telegram_alerts jobs. Every query
// names the member or the workspace (CLAUDE.md: server code checks the workspace too).
import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { answerMarks, messageWaits } from "./answerMarks.ts";
import { runTurn, type LoopClient, type TeamStore } from "./agentLoop.ts";
import type { Role } from "./alerts.ts";
import { ALERT_PAGE, allAlertRows, markAlert, workspaceAlertDeps } from "./alertsServer.ts";
import { brainTools, teamContext } from "./brainServer.ts";
import type { Handler } from "./jobs.ts";
import type { AlertKey, Gate } from "./smsRoutes.ts";
import { sendTelegram, telegramConfig, type TelegramConfig } from "./telegramApi.ts";
import { processTelegram, runTelegramAlerts, type AlertChat, type AlertDeps, type ChatRow, type InboundDeps, type JobDeps, type LinkResult } from "./telegramInbound.ts";
import type { ChatSettings, LinkDeps } from "./telegramRoutes.ts";
import { capTrust } from "./teamEmail.ts";
import { loadWorkspace, teamStore } from "./teamStore.ts";
import { teamTools } from "./teamTools.ts";

type Env = Record<string, string | undefined>;

const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
};

const CHAT_COLUMNS = "user_id, workspace_id, chat_id, thread_id, thread_at";
// approvals_sent_at is read as approvals_texted_at, the name the shared alert runner (src/lib/alerts.ts) uses.
const ALERT_COLUMNS =
  "user_id, workspace_id, chat_id, time_zone, alert_approvals, alert_notes, alert_morning, approvals_seen_at, approvals_texted_at:approvals_sent_at, notes_seen_at, morning_sent_on";
const EDIT_ROLES = ["owner", "admin", "editor"];

const roleOf = async (db: SupabaseClient, ws: string, userId: string) =>
  ((must(await db.from("workspace_members").select("role").eq("workspace_id", ws).eq("user_id", userId).maybeSingle(), "Member wasn't read") as { role: Role } | null)?.role ?? null);

const unlinkUser = async (db: SupabaseClient, userId: string) => {
  must(await db.from("telegram_chats").delete().eq("user_id", userId), "Telegram chat wasn't removed");
};

/** What POST /api/telegram/inbound needs. */
export function inboundDeps(db: SupabaseClient, config: TelegramConfig | null, run: InboundDeps["run"]): InboundDeps {
  return {
    config,
    chatOf: async (chatId) => must(await db.from("telegram_chats").select("user_id, workspace_id").eq("chat_id", chatId).maybeSingle(), "Telegram chat wasn't read") as { user_id: string; workspace_id: string } | null,
    role: (ws, userId) => roleOf(db, ws, userId),
    seen: async (updateId) => Boolean(must(await db.rpc("telegram_seen", { p_update: updateId }), "Update wasn't saved")),
    queue: async (updateId, ws, userId, chatId, body) =>
      Boolean(must(await db.rpc("queue_telegram", { p_update: updateId, p_ws: ws, p_user: userId, p_chat: chatId, p_body: body }), "Message wasn't queued")),
    run,
    link: async (hash, chatId, username) => must(await db.rpc("telegram_link", { p_hash: hash, p_chat: chatId, p_username: username }), "Chat wasn't linked") as LinkResult,
    unlink: async (chatId) => {
      const rows = must(await db.from("telegram_chats").delete().eq("chat_id", chatId).select("user_id"), "Chat wasn't unlinked") as unknown[] | null;
      return Boolean(rows?.length);
    },
    workspaceName: async (ws) => ((must(await db.from("workspaces").select("name").eq("id", ws).maybeSingle(), "Workspace wasn't read") as { name: string } | null)?.name ?? null),
  };
}

/** What POST /api/telegram/link needs. */
export function linkDeps(db: SupabaseClient, gate: Gate, env: Env): LinkDeps {
  return {
    gate,
    config: telegramConfig(env),
    row: async (userId) =>
      must(await db.from("telegram_chats").select("workspace_id, username, alerts_via, alert_approvals, alert_notes, alert_morning").eq("user_id", userId).maybeSingle(), "Telegram chat wasn't read") as ChatSettings | null,
    hasPhone: async (userId) => Boolean(must(await db.from("sms_phones").select("user_id").eq("user_id", userId).maybeSingle(), "Phone wasn't read")),
    workspaces: async (userId) => {
      const rows = (must(await db.from("workspace_members").select("role, workspaces(id, name)").eq("user_id", userId), "Workspaces weren't read") ?? []) as unknown as { role: string; workspaces: { id: string; name: string } | null }[];
      return rows.filter((r) => EDIT_ROLES.includes(r.role) && r.workspaces).map((r) => ({ id: r.workspaces!.id, name: r.workspaces!.name }));
    },
    startCode: async (userId, ws, hash, zone, minutes) =>
      String(must(await db.rpc("telegram_code_start", { p_user: userId, p_ws: ws, p_hash: hash, p_zone: zone, p_minutes: minutes }), "Code wasn't saved")),
    setAlerts: async (userId, on, via) => {
      const now = new Date().toISOString();
      const cursor: Record<AlertKey, string | null> = { approvals: "approvals_seen_at", notes: "notes_seen_at", morning: null };
      // Turning an alert on starts from now, so nothing old is sent.
      const patch = Object.entries(on).reduce<Record<string, unknown>>(
        (p, [k, v]) => {
          const col = cursor[k as AlertKey];
          return { ...p, [`alert_${k}`]: v, ...(v && col ? { [col]: now } : {}) };
        },
        { updated_at: now, ...(via ? { alerts_via: via } : {}) },
      );
      must(await db.from("telegram_chats").update(patch).eq("user_id", userId), "Alerts weren't saved");
    },
    moveTo: async (userId, ws) => {
      const now = new Date().toISOString();
      must(await db.from("telegram_chats").update({ workspace_id: ws, thread_id: null, thread_at: null, approvals_seen_at: now, notes_seen_at: now, updated_at: now }).eq("user_id", userId), "Workspace wasn't saved");
    },
    remove: async (userId) => {
      await unlinkUser(db, userId);
      must(await db.from("telegram_link_codes").delete().eq("user_id", userId), "Code wasn't removed");
    },
  };
}

export type TelegramServerDeps = {
  client: () => LoopClient | null;
  log: (message: string) => void;
  env?: Env;
  fetch?: typeof fetch;
};

/** The worker's telegram_in and telegram_alerts jobs. */
export function telegramJobHandlers(db: SupabaseClient, deps: TelegramServerDeps, appUrl: string): Record<string, Handler> {
  const env = deps.env ?? process.env;
  const log = deps.log;
  const send = (config: TelegramConfig) => (chatId: number, text: string) => sendTelegram(config, chatId, text, { fetch: deps.fetch });
  return {
    telegram_in: async (job) => {
      const config = telegramConfig(env);
      if (!config) return { status: "failed", error: "TELEGRAM_* is not set, so Telegram is off." };
      const ws = job.workspace_id;
      const workspace = ws ? await loadWorkspace(db, ws) : null;
      if (!ws || !workspace) return { status: "done" };
      const d: JobDeps = {
        appUrl,
        now: () => Date.now(),
        chatOfUser: async (userId) => must(await db.from("telegram_chats").select(CHAT_COLUMNS).eq("user_id", userId).maybeSingle(), "Telegram chat wasn't read") as ChatRow | null,
        member: async (w, userId) =>
          must(await db.from("workspace_members").select("role, email").eq("workspace_id", w).eq("user_id", userId).maybeSingle(), "Member wasn't read") as { role: Role; email: string | null } | null,
        inboundSince: async (userId, since) => {
          const r = await db.from("telegram_updates").select("update_id", { count: "exact", head: true }).eq("user_id", userId).gte("received_at", since);
          if (r.error) throw new Error(`Recent messages weren't counted: ${r.error.message}`);
          return r.count ?? 0;
        },
        startThread: async (w, t) => {
          must(await db.from("threads").insert({ id: t.id, workspace_id: w, title: t.title, created_by: t.createdBy }), "Chat wasn't started");
        },
        setThread: async (userId, threadId, at) => {
          must(await db.from("telegram_chats").update({ thread_id: threadId, thread_at: at }).eq("user_id", userId).eq("workspace_id", ws), "Chat wasn't saved");
        },
        saveMessage: async (w, threadId, content, meta) => {
          must(await db.from("messages").insert({ thread_id: threadId, workspace_id: w, role: "user", agent: null, content, meta }), "Message wasn't saved");
        },
        runTurn: async (w, threadId, text, emit) => {
          const client = deps.client();
          const base = teamStore(db, w);
          // Like a text: every change waits for the owner's approval on a Telegram turn, even on autopilot.
          const store: TeamStore = { ...base, prefs: async () => capTrust(await base.prefs()) };
          await runTurn(
            { workspace, threadId, text },
            {
              client,
              store,
              emit,
              log,
              tools: teamTools(db, { log, extra: [brainTools(db, w)] }),
              context: teamContext(db, { text, log }),
            },
          );
        },
        send: send(config),
        unlinkUser: (userId) => unlinkUser(db, userId),
        marks: answerMarks<string[]>(db, "telegram_updates", { update_id: String(job.payload.update_id), workspace_id: ws }),
        ...messageWaits(db),
        newId: () => randomUUID(),
        log,
      };
      return processTelegram(job, d);
    },
    telegram_alerts: async () => {
      const config = telegramConfig(env);
      if (!config) return { status: "done" };
      const d: AlertDeps = {
        appUrl,
        now: () => Date.now(),
        chats: () =>
          allAlertRows(async (after) =>
            (must(
              await db.from("telegram_chats").select(ALERT_COLUMNS).neq("alerts_via", "sms").or("alert_approvals.eq.true,alert_notes.eq.true,alert_morning.eq.true").gt("user_id", after).order("user_id").limit(ALERT_PAGE),
              "Telegram chats weren't read",
            ) ?? []) as unknown as AlertChat[]),
        role: (w, userId) => roleOf(db, w, userId),
        ...workspaceAlertDeps(db),
        claimApprovals: async (userId) => Boolean(must(await db.rpc("telegram_claim_approvals_alert", { p_user: userId, p_gap: "1 hour" }), "Approvals message wasn't claimed")),
        mark: (userId, patch, was) => markAlert(db, "telegram_chats", userId, patch, was),
        send: send(config),
        unlinkUser: (userId) => unlinkUser(db, userId),
        log,
      };
      await runTelegramAlerts(d);
      return { status: "done" };
    },
  };
}
