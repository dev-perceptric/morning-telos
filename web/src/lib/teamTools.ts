// The AI team's tools on the server: every tool source, put together (toolRegistry.ts), and the database side of
// approvals (supabase/013_approvals.sql). Approvals run through runTeamApproval: Arrowsterr and Capybaroar changes
// through productTools.ts, changes in the customer's own apps through src/lib/composio/appAction.ts, changes on their own WordPress site through src/lib/wordpress/tools.ts. Used by POST /api/chat and POST /api/approvals/:id, and by anything else
// that runs a turn (routines).
//
// To add tools, write a ToolSource (a function from ToolContext to { tools, missing }) and add it to the list in
// teamTools() below. Each source decides which agents get its tools. composeTools runs them all at once, keeps the
// first tool of each name, leaves out a source that fails, and cuts every result to a safe size.
import { campaignToolSource, type CampaignToolDeps } from "./campaignTools.ts";
import { inboxOf } from "./campaignSendServer.ts";
import { leadToolSource, type LeadToolDeps } from "./leadTools.ts";
import { prospectToolSource, type ProspectDeps } from "./prospectTools.ts";
import { moltsets } from "./moltsets.ts";
import { themeOf, type Page, type Section } from "./sites/schema.ts";
import { hostEnv } from "./sites/host.ts";
import { MAX_PAGES } from "./sites/catalog.ts";
import { WEEKLY_ROUTINE } from "./sites/weekly.ts";
import { screenshotToolSource } from "./sites/screenshot.ts";
import { screenshotDeps } from "./sites/screenshotServer.ts";
import { effectivePlan, leadSearchLimit, sitePageLimit } from "./plans.ts";
import { isSiteApproval, publishToolSource, runSiteApproval, type PublishDeps } from "./sites/publish.ts";
import { siteToolSource, type SiteToolDeps } from "./sites/siteTools.ts";
import { photoToolSource } from "./sites/photoTools.ts";
import { importDeps, photoDeps } from "./sites/photosServer.ts";
import { importToolSource } from "./sites/importSite.ts";
import { LEAD_COLUMNS, type Lead } from "./leads.ts";
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ToolRegistry } from "./agentLoop.ts";
import type { Approval, DecideDeps, Decision, NewApproval, RunResult } from "./approvals.ts";
import { cardToolSource, type CardToolDeps } from "./cardTools.ts";
import type { Metric } from "./cards.ts";
import { appToolSource, isAppApproval, runApproval as runAppApproval, type AppToolDeps } from "./composio/appAction.ts";
import { composioOn, connectable } from "./composio/composio.ts";
import { TOOLKITS } from "./composio/catalog.ts";
import { integrationToolSource, type IntegrationToolDeps } from "./integrationTools.ts";
import { connectionsOf, markReconnect } from "./composio/store.ts";
import { activeGoal, approvalFace, pendingIn, planSteps, saveGoal, setStep } from "./goalStore.ts";
import { METRIC_SOURCE, pickMetric } from "./goals.ts";
import { knowledgeToolSource } from "./knowledgeTools.ts";
import { searchKnowledge } from "./knowledgeServer.ts";
import { mcpClient, type McpClient } from "./mcpClient.ts";
import type { Product } from "./partner.ts";
import { mcpUrls, productRead, productToolSource, runApproval as runProductApproval, type ActivityRow, type ProductToolDeps, type ServiceRow } from "./productTools.ts";
import { open } from "./sealing.ts";
import { composeTools, type ToolSource } from "./toolRegistry.ts";
import { MEETING_COLUMNS, type Meeting } from "./meetingNotes.ts";
import { meetingToolSource, type MeetingToolDeps } from "./meetingTools.ts";
import { wpNet } from "./wordpress/net.ts";
import { markWordpressBroken, wordpressLogin, wordpressSite } from "./wordpress/store.ts";
import { isWordpressApproval, runWordpressApproval, wordpressToolSource, type WpToolDeps } from "./wordpress/tools.ts";
import { passwordAad } from "./wordpress/wordpress.ts";
import { automationToolSource, isAutomationApproval, runAutomationApproval, type AutomationToolDeps } from "./automations/tools.ts";
import { automationsBase, sessionOf } from "./automations/server.ts";

// One MCP client for the process, so sessions and tool lists are shared between requests (kept per brand key).
let shared: McpClient | null = null;
const mcp = () => (shared ??= mcpClient({ fetch: (input, init) => fetch(input, init) }));

const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
};

/** Approvals and activity in the database, with the server's client (adminClient). */
export function approvalStore(db: SupabaseClient) {
  return {
    async save(a: NewApproval): Promise<{ id: number }> {
      const row = must(await db.from("approvals").insert(a).select("id").single(), "Approval wasn't saved") as { id: number };
      return { id: Number(row.id) };
    },
    async activity(row: ActivityRow): Promise<void> {
      must(await db.from("activity").insert(row), "Activity wasn't saved");
    },
    async load(workspaceId: string, id: number): Promise<Approval | null> {
      return must(await db.from("approvals").select("*").eq("id", id).eq("workspace_id", workspaceId).maybeSingle(), "Approval wasn't read") as Approval | null;
    },
    async claim(workspaceId: string, id: number, by: string, d: Decision): Promise<Approval | null> {
      const data = must(await db.rpc("decide_approval", { p_id: id, p_ws: workspaceId, p_by: by, p_action: d.action, p_input: d.action === "approve" ? d.input : null }), "Approval wasn't decided") as Approval[] | Approval | null;
      return (Array.isArray(data) ? data[0] : data) ?? null;
    },
    async finish(workspaceId: string, id: number, status: "done" | "failed", result: string): Promise<void> {
      must(await db.rpc("finish_approval", { p_id: id, p_ws: workspaceId, p_status: status, p_result: result }), "Approval result wasn't saved");
    },
    /** Fails decided calls that never finished. Returns how many. */
    async failStale(older: string): Promise<number> {
      return Number(must(await db.rpc("fail_stale_approvals", { p_older: older }), "Stale approvals weren't checked")) || 0;
    },
  };
}

/** What product tools need on the server: the services rows, the sealing key, the MCP client and approvals. */
export function productDeps(db: SupabaseClient, log?: (message: string) => void): ProductToolDeps {
  const store = approvalStore(db);
  return {
    services: async (workspaceId) => (must(await db.from("services").select("product, status, sealed_key").eq("workspace_id", workspaceId), "Services weren't read") ?? []) as ServiceRow[],
    openKey: (sealed: string, workspaceId: string, product: Product) => open(sealed, `${workspaceId}:${product}`),
    mcp: mcp(),
    urls: mcpUrls({ ARROWSTERR_MCP_URL: process.env.ARROWSTERR_MCP_URL, CAPYBAROAR_MCP_URL: process.env.CAPYBAROAR_MCP_URL }),
    saveApproval: store.save,
    activity: store.activity,
    log,
  };
}

/** What the app tools need on the server: the workspace's connections, Composio from the server's settings, approvals. */
export function appDeps(db: SupabaseClient, log?: (message: string) => void): AppToolDeps {
  const store = approvalStore(db);
  return {
    on: composioOn(),
    connections: (workspaceId) => connectionsOf(db, workspaceId),
    saveApproval: store.save,
    activity: store.activity,
    markReconnect: (workspaceId, toolkit, why) => markReconnect(db, workspaceId, toolkit, why),
    // Self-hosted WordPress counts as a connected site builder (src/lib/wordpress).
    direct: async (workspaceId) => ((await wordpressSite(db, workspaceId)) ? ["wordpress"] : []),
    log,
  };
}

/** What the WordPress tools need on the server: the site and its sealed login, the sealing key, approvals. */
export function wordpressDeps(db: SupabaseClient, log?: (message: string) => void): WpToolDeps {
  const store = approvalStore(db);
  return {
    site: (workspaceId) => wordpressLogin(db, workspaceId),
    openPassword: (sealed, workspaceId) => open(sealed, passwordAad(workspaceId)),
    saveApproval: store.save,
    activity: store.activity,
    markBroken: (workspaceId, why) => markWordpressBroken(db, workspaceId, why),
    net: wpNet(),
    log,
  };
}

/**
 * A goal's raw number from real data: followers or reach from the social results, AI visibility from the SEO data,
 * read with the workspace's own brand key. Null for a metric no product gives, or when it can't be read.
 */
export function goalReading(products: ProductToolDeps): (workspaceId: string, metric: Metric) => Promise<number | null> {
  return async (workspaceId, metric) => {
    const src = METRIC_SOURCE[metric];
    if (!src) return null;
    const answer = await productRead(workspaceId, src.product, src.tool, src.input, products);
    return answer === null ? null : pickMetric(answer, src.keys);
  };
}

/** What the card tools need on the server: approvals, goals and steps, and goal numbers from real data. */
export function cardDeps(db: SupabaseClient, log?: (message: string) => void): CardToolDeps {
  return {
    approval: (ws, id) => approvalFace(db, ws, id),
    activeGoal: (ws, thread) => activeGoal(db, ws, thread),
    planSteps: (ws, thread) => planSteps(db, ws, thread),
    setStep: (ws, id, status) => setStep(db, ws, id, status),
    saveGoal: (ws, id, patch) => saveGoal(db, ws, id, patch),
    reading: goalReading(productDeps(db, log)),
    pending: (ws, thread) => pendingIn(db, ws, thread),
    log,
  };
}

/** How often and how long test_flow checks a step's test run (each step of a test runs once). */
const TEST_POLL_MS = 1500;
const TEST_STEP_MAX_MS = 45_000;

/** What Archon's automation tools need on the server: the workspace's own Activepieces login, approvals. */
export function automationDeps(db: SupabaseClient, log?: (message: string) => void): AutomationToolDeps {
  const store = approvalStore(db);
  const base = automationsBase();
  return {
    on: base !== null,
    base: base ?? "",
    session: (ws, create) => sessionOf(db, ws, create),
    saveApproval: store.save,
    activity: store.activity,
    wait: { sleep: (ms) => new Promise((r) => setTimeout(r, ms)), pollMs: TEST_POLL_MS, maxMs: TEST_STEP_MAX_MS },
    log,
  };
}

/** Runs an approved change where it belongs: the customer's own app or WordPress site, or Arrowsterr and Capybaroar. */
export function runTeamApproval(db: SupabaseClient, log?: (message: string) => void): (ap: Approval) => Promise<RunResult> {
  const products = productDeps(db, log);
  const apps = appDeps(db, log);
  const wordpress = wordpressDeps(db, log);
  const sites = publishDeps(db, log);
  const automations = automationDeps(db, log);
  const runners: [(ap: Approval) => boolean, (ap: Approval) => Promise<RunResult>][] = [
    [isWordpressApproval, (ap) => runWordpressApproval(ap, wordpress)],
    [isAppApproval, (ap) => runAppApproval(ap, apps)],
    [isSiteApproval, (ap) => runSiteApproval(ap, sites)],
    [isAutomationApproval, (ap) => runAutomationApproval(ap, automations)],
  ];
  return (ap) => (runners.find(([is]) => is(ap))?.[1] ?? ((a: Approval) => runProductApproval(a, products)))(ap);
}

/**
 * What decide() (src/lib/approvals.ts) needs for one workspace: the approvals store, the run, and the short note back
 * in the chat. Shared by POST /api/approvals/:id and the Approve link in team emails (src/app/api/email/approve).
 */
export function decideDeps(db: SupabaseClient, ws: string, log: (message: string) => void): DecideDeps {
  const store = approvalStore(db);
  return {
    load: (i) => store.load(ws, i),
    claim: (i, by, d) => store.claim(ws, i, by, d),
    run: runTeamApproval(db, log),
    finish: (i, status, result) => store.finish(ws, i, status, result),
    note: async (ap, text, status) => {
      if (!ap.thread_id) return;
      const { error } = await db.from("messages").insert({ thread_id: ap.thread_id, workspace_id: ws, role: "note", agent: ap.agent, content: text, meta: { approval: ap.id, status } });
      if (error) throw new Error(error.message);
      await db.from("threads").update({ updated_at: new Date().toISOString() }).eq("id", ap.thread_id).eq("workspace_id", ws);
    },
    activity: (ap, text) => store.activity({ workspace_id: ws, agent: ap.agent, thread_id: ap.thread_id, approval_id: ap.id, text }),
    log,
  };
}

/** The leads table for Midas's tools (028_leads.sql), as the server. Every call is for one workspace. */
/** "2026-12-17" out of an ISO time. */
const ISO_DAY = 10;
/** MoltSets with the server's one shared key (MOLTSETS_API_KEY), and each plan's daily cap on searches. */
export function prospectDeps(db: SupabaseClient, log?: (message: string) => void, env: Record<string, string | undefined> = process.env): ProspectDeps {
  const key = env.MOLTSETS_API_KEY?.trim();
  const limit = async (ws: string) => {
    const { data, error } = await db.from("workspaces").select("plan, status, trial_ends_at").eq("id", ws).maybeSingle();
    if (error) throw new Error(error.message);
    return leadSearchLimit(effectivePlan(data ?? {}).plan);
  };
  return {
    client: key ? moltsets({ key }) : null,
    limit,
    async take(ws) {
      const max = await limit(ws);
      if (!max) return false;
      const { data, error } = await db.rpc("lead_search_take", { p_ws: ws, p_day: new Date().toISOString().slice(0, ISO_DAY), p_max: max });
      if (error) throw new Error(error.message);
      return data === true;
    },
    log,
  };
}

/** How many recent meetings find_meetings searches through for a query. */
const MEETINGS_SEARCHED = 200;

export function meetingDeps(db: SupabaseClient): MeetingToolDeps {
  return {
    async find(ws, q) {
      const t = (q.text ?? "").toLowerCase();
      const { data, error } = await db.from("meetings").select(MEETING_COLUMNS).eq("workspace_id", ws).order("created_at", { ascending: false }).limit(t ? MEETINGS_SEARCHED : q.limit);
      if (error) throw new Error(error.message);
      const rows = ((data ?? []) as Meeting[]).filter((m) => m.workspace_id === ws);
      // Searched here, not in the query, so a guest's name inside the attendees list matches too.
      const hits = t ? rows.filter((m) => [m.title, m.summary, ...m.attendees.flatMap((a) => [a.name, a.email ?? ""])].some((x) => x.toLowerCase().includes(t))) : rows;
      return hits.slice(0, q.limit);
    },
  };
}

export function leadDeps(db: SupabaseClient): LeadToolDeps {
  const num = (l: Lead) => ({ ...l, value: l.value === null ? null : Number(l.value) });
  const one = async (q: PromiseLike<{ data: unknown; error: { message: string } | null }>) => {
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return data ? num(data as Lead) : null;
  };
  return {
    async find(ws, q) {
      let query = db.from("leads").select(LEAD_COLUMNS).eq("workspace_id", ws);
      if (q.stage) query = query.eq("stage", q.stage);
      const t = (q.text ?? "").replace(/[%,()*\\]/g, " ").trim();
      if (t) query = query.or(`name.ilike.%${t}%,company.ilike.%${t}%,email.ilike.%${t}%`);
      const { data, error } = await query.order("updated_at", { ascending: false }).limit(q.limit);
      if (error) throw new Error(error.message);
      return ((data ?? []) as Lead[]).map(num);
    },
    byEmail: (ws, email) => one(db.from("leads").select(LEAD_COLUMNS).eq("workspace_id", ws).ilike("email", email.replace(/[%_\\]/g, (c) => `\\${c}`)).maybeSingle()) as Promise<Lead | null>,
    byId: (ws, id) => (/^[0-9a-f-]{36}$/i.test(id) ? (one(db.from("leads").select(LEAD_COLUMNS).eq("workspace_id", ws).eq("id", id).maybeSingle()) as Promise<Lead | null>) : Promise.resolve(null)),
    insert: async (ws, f) => (await one(db.from("leads").insert({ ...f, workspace_id: ws, created_by: null }).select(LEAD_COLUMNS).single())) as Lead,
    update: async (ws, id, f) => (await one(db.from("leads").update({ ...f, updated_at: new Date().toISOString() }).eq("workspace_id", ws).eq("id", id).select(LEAD_COLUMNS).single())) as Lead,
  };
}

/** Cyrus's campaigns and lists (029_campaigns.sql), as the server. Every call is for one workspace. */
export function campaignDeps(db: SupabaseClient): CampaignToolDeps {
  return {
    inbox: (ws) => inboxOf(db, ws),
    async byId(ws, id) {
      const { data, error } = await db.from("campaigns").select("id, status, subject").eq("workspace_id", ws).eq("id", id).maybeSingle();
      if (error) throw new Error(error.message);
      return data as Awaited<ReturnType<CampaignToolDeps["byId"]>>;
    },
    async insert(ws, c) {
      const { data, error } = await db.from("campaigns").insert({ ...c, workspace_id: ws, created_by: null }).select("id").single();
      if (error) throw new Error(error.message);
      return data as { id: string };
    },
    async update(ws, id, c) {
      const { error } = await db.from("campaigns").update({ ...c, updated_at: new Date().toISOString() }).eq("workspace_id", ws).eq("id", id).eq("status", "draft");
      if (error) throw new Error(error.message);
    },
    async lists(ws) {
      const { data, error } = await db.from("contacts").select("list").eq("workspace_id", ws).is("unsubscribed_at", null).limit(20000);
      if (error) throw new Error(error.message);
      const n = new Map<string, number>();
      for (const r of (data ?? []) as { list: string }[]) n.set(r.list, (n.get(r.list) ?? 0) + 1);
      return [...n].map(([list, people]) => ({ list, people })).sort((a, b) => b.people - a.people);
    },
  };
}

/** Archon's site on our builder (035_sites.sql), as the server. Every call is for one workspace. */
export function siteDeps(db: SupabaseClient): SiteToolDeps {
  const siteId = async (ws: string): Promise<string> => {
    const { data, error } = await db.from("sites").select("id").eq("workspace_id", ws).single();
    if (error) throw new Error(error.message);
    return (data as { id: string }).id;
  };
  const pageRow = (ws: string, site: string, p: Page, position: number) => ({ site_id: site, workspace_id: ws, path: p.path, title: p.title, description: p.description, sections: p.sections, position, updated_at: new Date().toISOString() });
  return {
    async load(ws) {
      const { data: site, error } = await db.from("sites").select("id, name, theme, header, footer").eq("workspace_id", ws).maybeSingle();
      if (error) throw new Error(error.message);
      if (!site) return null;
      const { data: pages, error: e2 } = await db.from("site_pages").select("path, title, description, sections").eq("workspace_id", ws).eq("site_id", site.id).order("position").order("path");
      if (e2) throw new Error(e2.message);
      return { site: { name: site.name, theme: themeOf(site.theme), header: site.header as Section, footer: site.footer as Section }, pages: (pages ?? []) as Page[] };
    },
    async create(ws, s) {
      const row = { workspace_id: ws, name: s.site.name, theme: s.site.theme, header: s.site.header, footer: s.site.footer, updated_at: new Date().toISOString() };
      const { data, error } = await db.from("sites").upsert(row, { onConflict: "workspace_id" }).select("id").single();
      if (error) throw new Error(error.message);
      const id = (data as { id: string }).id;
      must(await db.from("site_pages").delete().eq("workspace_id", ws).eq("site_id", id), "Old pages weren't removed");
      must(await db.from("site_pages").insert(s.pages.map((p, i) => pageRow(ws, id, p, i))), "Pages weren't saved");
    },
    async saveSite(ws, site) {
      must(await db.from("sites").update({ name: site.name, theme: site.theme, header: site.header, footer: site.footer, updated_at: new Date().toISOString() }).eq("workspace_id", ws), "The site wasn't saved");
    },
    async savePage(ws, p, position) {
      must(await db.from("site_pages").upsert(pageRow(ws, await siteId(ws), p, position), { onConflict: "site_id,path" }), "The page wasn't saved");
    },
    async removePage(ws, path) {
      must(await db.from("site_pages").delete().eq("workspace_id", ws).eq("path", path), "The page wasn't removed");
    },
  };
}

/** Versions site_status lists; the database keeps no more than this (036_site_publish.sql). */
const SITE_VERSIONS_KEPT = 30;
/** Slugs read when picking a free one for a new site. */
const SLUGS_READ = 1000;

/** Publishing Archon's site (036_site_publish.sql), as the server. Every call is for one workspace. */
export function publishDeps(db: SupabaseClient, log?: (message: string) => void): PublishDeps {
  const store = approvalStore(db);
  return {
    load: siteDeps(db).load,
    async state(ws) {
      const { data: site, error } = await db.from("sites").select("id, slug, live_version, taken_down_at").eq("workspace_id", ws).maybeSingle();
      if (error) throw new Error(error.message);
      if (!site) return null;
      const { data: rows, error: e2 } = await db.from("site_versions").select("version, created_at").eq("workspace_id", ws).eq("site_id", site.id).order("version", { ascending: false }).limit(SITE_VERSIONS_KEPT);
      if (e2) throw new Error(e2.message);
      return { slug: site.slug ?? null, liveVersion: site.live_version ?? null, takenDown: Boolean(site.taken_down_at), versions: ((rows ?? []) as { version: number; created_at: string }[]).map((r) => ({ version: r.version, at: r.created_at })) };
    },
    async takenSlugs(base) {
      const { data, error } = await db.from("sites").select("slug").like("slug", `${base}%`).limit(SLUGS_READ);
      if (error) throw new Error(error.message);
      return new Set(((data ?? []) as { slug: string }[]).map((r) => r.slug));
    },
    async publish(ws, doc, slug) {
      const { data, error } = await db.rpc("site_publish", { p_ws: ws, p_doc: doc, p_slug: slug });
      if (error) throw new Error(error.message);
      return Number(data);
    },
    async setLive(ws, version) {
      must(await db.from("sites").update({ live_version: version }).eq("workspace_id", ws), "The website wasn't changed");
    },
    saveApproval: (a) => store.save(a),
    activity: (row) => store.activity(row),
    sitesDomain: hostEnv(process.env).sitesDomain,
    async liveDomain(ws) {
      const { data, error } = await db.from("site_domains").select("hostname").eq("workspace_id", ws).eq("state", "live").maybeSingle();
      if (error) throw new Error(error.message);
      return (data?.hostname as string | undefined) ?? null;
    },
    async pageLimit(ws) {
      const { data, error } = await db.from("workspaces").select("plan, status, trial_ends_at").eq("id", ws).maybeSingle();
      if (error) throw new Error(error.message);
      return Math.min(MAX_PAGES, sitePageLimit(effectivePlan(data ?? {}).plan));
    },
    async weeklyRoutine(ws) {
      const r = WEEKLY_ROUTINE;
      const { data, error } = await db.rpc("site_weekly_routine", { p_ws: ws, p_title: r.title, p_instruction: r.instruction, p_day: r.day, p_at: r.at });
      if (error) throw new Error(error.message);
      return data === true;
    },
    log,
  };
}

/** What list_integrations reads: the app connections, the WordPress site and the social accounts. */
export function integrationDeps(db: SupabaseClient): IntegrationToolDeps {
  return {
    on: composioOn(),
    connectable: (toolkit) => connectable(TOOLKITS[toolkit]),
    connections: (ws) => connectionsOf(db, ws),
    wordpress: async (ws) => (await wordpressSite(db, ws))?.status ?? null,
    social: async (ws) => {
      const { count, error } = await db.from("social_channels").select("network", { count: "exact", head: true }).eq("workspace_id", ws).eq("status", "connected");
      if (error) throw new Error(`Social accounts weren't read: ${error.message}`);
      return count ?? 0;
    },
  };
}

/** Every tool source, in order. The first source's tool wins when two share a name. */
export function toolSources(db: SupabaseClient, log?: (message: string) => void): ToolSource[] {
  return [
    // Archon's automations on our own Activepieces, in the workspace's own project, with approvals.
    automationToolSource(automationDeps(db, log)),
    // Arrowsterr and Capybaroar through the workspace's brand keys, with approvals.
    productToolSource(productDeps(db, log)),
    // The customer's own apps through Composio (app_search_actions, app_action), with approvals.
    appToolSource(appDeps(db, log)),
    // The customer's own self-hosted WordPress site, called directly, with approvals.
    wordpressToolSource(wordpressDeps(db, log)),
    // search_knowledge for every working agent.
    knowledgeToolSource((ws, q, n) => searchKnowledge(ws, q, n, db)),
    // Which apps are connected and what each teammate can read in them (list_integrations), for every working agent.
    integrationToolSource(integrationDeps(db)),
    // Answer cards and goals for every working agent (show_card, set_goal, set_plan, update_step, log_progress).
    cardToolSource(cardDeps(db, log)),
    // Midas's leads list (save_lead, find_leads).
    leadToolSource(leadDeps(db)),
    // Meeting notes for Alexander, Cleo and Midas (find_meetings).
    meetingToolSource(meetingDeps(db)),
    // Midas finds new leads on MoltSets (find_people, find_companies), capped per plan a day.
    prospectToolSource(prospectDeps(db, log)),
    // Cyrus's campaign drafts and lists (save_campaign, mailing_lists).
    campaignToolSource(campaignDeps(db)),
    // Archon's website on our own builder (read_site, create_site, save_page, update_section and the rest).
    siteToolSource(siteDeps(db)),
    // Photos for Archon's website (list_photos, make_photo with fal).
    photoToolSource(photoDeps(db)),
    // Putting Archon's website live (site_status, publish_site, rollback_site, take_site_offline), with approvals.
    publishToolSource(publishDeps(db, log)),
    // Bringing the owner's current website over to our builder (import_site).
    importToolSource(importDeps(db, log)),
    // Phone and desktop pictures of a draft page for review-the-design (screenshot_site).
    screenshotToolSource(screenshotDeps(siteDeps(db).load, log)),
  ];
}

/** The registry the agent loop gets (TurnDeps.tools). */
export function teamTools(db: SupabaseClient, o: { log?: (message: string) => void; extra?: ToolSource[] } = {}): ToolRegistry {
  return composeTools([...toolSources(db, o.log), ...(o.extra ?? [])], { log: o.log });
}
