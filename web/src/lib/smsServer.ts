// Texting the team on the server: src/lib/smsInbound.ts's and src/lib/smsRoutes.ts's deps over Supabase (service
// role) and Telnyx, and the worker's sms_in and sms_alerts jobs. Every query names the member or the workspace
// (CLAUDE.md: server code checks the workspace too).
import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runTurn, type LoopClient, type TeamStore } from "./agentLoop.ts";
import { brainTools, teamContext } from "./brainServer.ts";
import type { Handler } from "./jobs.ts";
import { effectivePlan, textSegmentLimit, type PlanFields } from "./plans.ts";
import { claudeRouter } from "./router.ts";
import {
  CODE_MINUTES,
  CODE_TRIES,
  CODES_PER_HOUR,
  CODES_PER_NUMBER_DAY,
  HELP_TEXT,
  maskPhone,
  MEMBER_SEGMENTS_PER_DAY,
  telnyxConfig,
  welcomeText,
  type SmsDropReason,
  type TelnyxConfig,
} from "./sms.ts";
import { deliver, processSms, runSmsAlerts, type AlertDeps, type AlertPhone, type DeliverDeps, type InboundDeps, type JobDeps, type PhoneRow, type Recipient, type Role } from "./smsInbound.ts";
import type { AlertKey, Gate, PhoneDeps, PhoneRow as SettingsRow } from "./smsRoutes.ts";
import { capTrust } from "./teamEmail.ts";
import { loadWorkspace, teamStore } from "./teamStore.ts";
import { teamTools } from "./teamTools.ts";
import { isStopError, sendSms } from "./telnyx.ts";

type Env = Record<string, string | undefined>;

const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
};

const PHONE_COLUMNS = "user_id, workspace_id, phone, time_zone, welcomed_at, thread_id, thread_at";
const ALERT_COLUMNS = `${PHONE_COLUMNS}, alert_approvals, alert_notes, alert_morning, approvals_seen_at, approvals_texted_at, notes_seen_at, morning_sent_on`;
const MAX_ALERT_PHONES = 1000;
const MAX_NOTES = 20;
const EDIT_ROLES = ["owner", "admin", "editor"];

async function countDrop(db: SupabaseClient, reason: SmsDropReason, log: (m: string) => void) {
  const { error } = await db.rpc("count_sms_drop", { p_reason: reason });
  if (error) log(`Text drop (${reason}) wasn't counted: ${error.message}`);
}

const isStopped = async (db: SupabaseClient, phone: string) => Boolean(must(await db.from("sms_stops").select("phone").eq("phone", phone).maybeSingle(), "Stop list wasn't read"));
const stop = async (db: SupabaseClient, phone: string) => {
  must(await db.rpc("sms_stop", { p_phone: phone }), "STOP wasn't saved");
};
const roleOf = async (db: SupabaseClient, ws: string, userId: string) =>
  ((must(await db.from("workspace_members").select("role").eq("workspace_id", ws).eq("user_id", userId).maybeSingle(), "Member wasn't read") as { role: Role } | null)?.role ?? null);

/** What POST /api/sms/inbound needs. */
export function inboundDeps(db: SupabaseClient, config: TelnyxConfig | null, log: (m: string) => void): InboundDeps {
  return {
    config,
    now: () => Date.now(),
    findPhone: async (phone) => must(await db.from("sms_phones").select("user_id, workspace_id").eq("phone", phone).maybeSingle(), "Phone wasn't read") as { user_id: string; workspace_id: string } | null,
    isStopped: (phone) => isStopped(db, phone),
    stop: (phone) => stop(db, phone),
    start: async (phone) => {
      must(await db.rpc("sms_start", { p_phone: phone }), "START wasn't saved");
    },
    // The answer to HELP, outside the daily caps like a code. A number that replied STOP gets nothing.
    help: async (phone) => {
      if (!config) return;
      try {
        await sendSms(config, phone, HELP_TEXT);
      } catch (e) {
        if (isStopError(e)) await stop(db, phone).catch(() => {});
        else log(`HELP text to ${maskPhone(phone)} failed: ${String((e as Error)?.message ?? e)}`);
      }
    },
    role: (ws, userId) => roleOf(db, ws, userId),
    queue: async (sid, ws, userId, body) => Boolean(must(await db.rpc("queue_sms", { p_sid: sid, p_ws: ws, p_user: userId, p_body: body }), "Text wasn't queued")),
    drop: (reason) => countDrop(db, reason, log),
  };
}

/** Sending through Telnyx under the caps: the member's daily cap and the workspace plan's (src/lib/plans.ts). */
export function deliverDeps(db: SupabaseClient, config: TelnyxConfig, o: { fetch?: typeof fetch } = {}): DeliverDeps {
  return {
    isStopped: (phone) => isStopped(db, phone),
    take: async (ws, userId, segments) => {
      const plan = must(await db.from("workspaces").select("plan, status, trial_ends_at").eq("id", ws).maybeSingle(), "Plan wasn't read") as PlanFields | null;
      const max = plan ? textSegmentLimit(effectivePlan(plan).plan) : 0;
      const day = new Date().toISOString().slice(0, "YYYY-MM-DD".length);
      return Boolean(must(await db.rpc("sms_take", { p_ws: ws, p_user: userId, p_day: day, p_units: segments, p_member_max: MEMBER_SEGMENTS_PER_DAY, p_ws_max: max }), "Text cap wasn't checked"));
    },
    send: async (phone, body) => {
      await sendSms(config, phone, body, { fetch: o.fetch });
    },
    stop: (phone) => stop(db, phone),
    welcomed: async (userId) => {
      must(await db.from("sms_phones").update({ welcomed_at: new Date().toISOString() }).eq("user_id", userId), "Welcome wasn't saved");
    },
  };
}

/** What POST /api/sms/phone needs. */
export function phoneDeps(db: SupabaseClient, gate: Gate, env: Env, log: (m: string) => void): PhoneDeps {
  const config = telnyxConfig(env);
  const row = async (userId: string) =>
    must(await db.from("sms_phones").select("phone, workspace_id, time_zone, alert_approvals, alert_notes, alert_morning").eq("user_id", userId).maybeSingle(), "Phone wasn't read") as SettingsRow | null;
  return {
    gate,
    config,
    row,
    workspaces: async (userId) => {
      const rows = (must(await db.from("workspace_members").select("role, workspaces(id, name)").eq("user_id", userId), "Workspaces weren't read") ?? []) as unknown as { role: string; workspaces: { id: string; name: string } | null }[];
      return rows.filter((r) => EDIT_ROLES.includes(r.role) && r.workspaces).map((r) => ({ id: r.workspaces!.id, name: r.workspaces!.name }));
    },
    isStopped: (phone) => isStopped(db, phone),
    stop: (phone) => stop(db, phone),
    startCode: async (userId, ws, phone, hash, zone) =>
      String(must(await db.rpc("sms_code_start", { p_user: userId, p_ws: ws, p_phone: phone, p_hash: hash, p_zone: zone, p_minutes: CODE_MINUTES, p_per_hour: CODES_PER_HOUR, p_per_day: CODES_PER_NUMBER_DAY }), "Code wasn't saved")),
    pendingPhone: async (userId) => ((must(await db.from("sms_codes").select("phone").eq("user_id", userId).maybeSingle(), "Code wasn't read") as { phone: string } | null)?.phone ?? null),
    checkCode: async (userId, hash) => String(must(await db.rpc("sms_code_check", { p_user: userId, p_hash: hash, p_tries: CODE_TRIES }), "Code wasn't checked")),
    sendCode: async (phone, body) => {
      if (!config) throw new Error("Texting isn't set up.");
      await sendSms(config, phone, body);
    },
    welcome: async (userId) => {
      const mine = await row(userId);
      if (!config || !mine) return;
      const ws = must(await db.from("workspaces").select("name").eq("id", mine.workspace_id).maybeSingle(), "Workspace wasn't read") as { name: string } | null;
      const to: Recipient = { workspaceId: mine.workspace_id, userId, phone: mine.phone, welcomed: false };
      const out = await deliver(deliverDeps(db, config), to, welcomeText(ws?.name ?? "your workspace", config.from));
      if (out !== "sent") log(`Welcome text to ${maskPhone(mine.phone)} wasn't sent: ${out}.`);
    },
    setAlerts: async (userId, on) => {
      const now = new Date().toISOString();
      const cursor: Record<AlertKey, string | null> = { approvals: "approvals_seen_at", notes: "notes_seen_at", morning: null };
      // Turning an alert on starts from now, so nothing old is texted.
      const patch = Object.entries(on).reduce<Record<string, unknown>>((p, [k, v]) => {
        const col = cursor[k as AlertKey];
        return { ...p, [`alert_${k}`]: v, ...(v && col ? { [col]: now } : {}) };
      }, { updated_at: now });
      must(await db.from("sms_phones").update(patch).eq("user_id", userId), "Alerts weren't saved");
    },
    moveTo: async (userId, ws) => {
      const now = new Date().toISOString();
      must(await db.from("sms_phones").update({ workspace_id: ws, thread_id: null, thread_at: null, approvals_seen_at: now, notes_seen_at: now, updated_at: now }).eq("user_id", userId), "Workspace wasn't saved");
    },
    remove: async (userId) => {
      must(await db.from("sms_phones").delete().eq("user_id", userId), "Phone wasn't removed");
      must(await db.from("sms_codes").delete().eq("user_id", userId), "Code wasn't removed");
    },
    log,
  };
}

export type SmsServerDeps = {
  client: () => LoopClient | null;
  log: (message: string) => void;
  env?: Env;
  fetch?: typeof fetch;
};

/** The worker's sms_in and sms_alerts jobs. */
export function smsJobHandlers(db: SupabaseClient, deps: SmsServerDeps, appUrl: string): Record<string, Handler> {
  const env = deps.env ?? process.env;
  const log = deps.log;
  return {
    sms_in: async (job) => {
      const config = telnyxConfig(env);
      if (!config) return { status: "failed", error: "TELNYX_* is not set, so texting is off." };
      const ws = job.workspace_id;
      const workspace = ws ? await loadWorkspace(db, ws) : null;
      if (!ws || !workspace) return { status: "done" };
      const send = deliverDeps(db, config, { fetch: deps.fetch });
      const d: JobDeps = {
        appUrl,
        now: () => Date.now(),
        phoneOf: async (userId) => must(await db.from("sms_phones").select(PHONE_COLUMNS).eq("user_id", userId).maybeSingle(), "Phone wasn't read") as PhoneRow | null,
        isStopped: (phone) => isStopped(db, phone),
        member: async (w, userId) =>
          must(await db.from("workspace_members").select("role, email").eq("workspace_id", w).eq("user_id", userId).maybeSingle(), "Member wasn't read") as { role: Role; email: string | null } | null,
        inboundSince: async (userId, since) => {
          const r = await db.from("sms_inbound").select("message_sid", { count: "exact", head: true }).eq("user_id", userId).gte("received_at", since);
          if (r.error) throw new Error(`Recent texts weren't counted: ${r.error.message}`);
          return r.count ?? 0;
        },
        drop: (reason) => countDrop(db, reason, log),
        startThread: async (w, t) => {
          must(await db.from("threads").insert({ id: t.id, workspace_id: w, title: t.title, created_by: t.createdBy }), "Chat wasn't started");
        },
        setThread: async (userId, threadId, at) => {
          must(await db.from("sms_phones").update({ thread_id: threadId, thread_at: at }).eq("user_id", userId).eq("workspace_id", ws), "Chat wasn't saved");
        },
        saveMessage: async (w, threadId, content, meta) => {
          must(await db.from("messages").insert({ thread_id: threadId, workspace_id: w, role: "user", agent: null, content, meta }), "Message wasn't saved");
        },
        runTurn: async (w, threadId, text, emit) => {
          const client = deps.client();
          const base = teamStore(db, w);
          // A text's sender can be faked, so on a text turn every change waits for the owner's approval, even on autopilot.
          const store: TeamStore = { ...base, prefs: async () => capTrust(await base.prefs()) };
          await runTurn(
            { workspace, threadId, text },
            {
              client,
              router: client ? claudeRouter(client as Parameters<typeof claudeRouter>[0]) : null,
              store,
              emit,
              log,
              tools: teamTools(db, { log, extra: [brainTools(db, w)] }),
              context: teamContext(db, { text, log }),
            },
          );
        },
        deliver: (to, body) => deliver(send, to, body),
        newId: () => randomUUID(),
        log,
      };
      return processSms(job, d);
    },
    sms_alerts: async () => {
      const config = telnyxConfig(env);
      if (!config) return { status: "done" };
      const send = deliverDeps(db, config, { fetch: deps.fetch });
      const count = async (q: PromiseLike<{ count: number | null; error: { message: string } | null }>, what: string) => {
        const r = await q;
        if (r.error) throw new Error(`${what}: ${r.error.message}`);
        return r.count ?? 0;
      };
      const d: AlertDeps = {
        appUrl,
        now: () => Date.now(),
        phones: async () =>
          (must(await db.from("sms_phones").select(ALERT_COLUMNS).or("alert_approvals.eq.true,alert_notes.eq.true,alert_morning.eq.true").limit(MAX_ALERT_PHONES), "Phones weren't read") ?? []) as AlertPhone[],
        isStopped: (phone) => isStopped(db, phone),
        role: (w, userId) => roleOf(db, w, userId),
        pending: async (w, since) => {
          const head = { count: "exact" as const, head: true };
          const [total, fresh] = await Promise.all([
            count(db.from("approvals").select("id", head).eq("workspace_id", w).eq("status", "pending"), "Approvals weren't counted"),
            count(db.from("approvals").select("id", head).eq("workspace_id", w).eq("status", "pending").gt("created_at", since), "Approvals weren't counted"),
          ]);
          return { total, fresh };
        },
        notesSince: async (w, since) => {
          const rows = (must(await db.from("meetings").select("title, todos, created_at").eq("workspace_id", w).gt("created_at", since).order("created_at", { ascending: true }).limit(MAX_NOTES), "Meetings weren't read") ?? []) as { title: string; todos: unknown; created_at: string }[];
          return rows.map((r) => ({ title: r.title, todos: Array.isArray(r.todos) ? r.todos.length : 0, created_at: r.created_at }));
        },
        dayCounts: async (w, since) => {
          const head = { count: "exact" as const, head: true };
          const [done, notes] = await Promise.all([
            count(db.from("activity").select("id", head).eq("workspace_id", w).gte("created_at", since), "Activity wasn't counted"),
            count(db.from("meetings").select("id", head).eq("workspace_id", w).gte("created_at", since), "Meetings weren't counted"),
          ]);
          return { done, notes };
        },
        claimApprovals: async (userId) => Boolean(must(await db.rpc("sms_claim_approvals_alert", { p_user: userId, p_gap: "1 hour" }), "Approvals text wasn't claimed")),
        mark: async (userId, patch) => {
          must(await db.from("sms_phones").update(patch).eq("user_id", userId), "Alert wasn't saved");
        },
        deliver: (to, body) => deliver(send, to, body),
        log,
      };
      await runSmsAlerts(d);
      return { status: "done" };
    },
  };
}
