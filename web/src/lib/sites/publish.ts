// Putting Archon's site live, and taking it back: publish_site saves the draft as a new version and makes it the one
// visitors see, rollback_site puts an older version back, and take_site_offline stops showing it. Each waits for the
// owner's approval unless Archon is on autopilot, and runSiteApproval checks everything again before it runs.
// site_status only reads. Only Archon gets these tools. Pure: the database comes in as deps (src/lib/teamTools.ts).
import type { ToolContext, ToolDef, ToolResult, Trust } from "../agentLoop.ts";
import { APPROVAL_MESSAGES, type Approval, type NewApproval, type RunResult } from "../approvals.ts";
import type { ActivityRow } from "../productTools.ts";
import { CARD_RESULTS } from "../cardTools.ts";
import { readCard, type Card } from "../cards.ts";
import type { AgentKey } from "../team.ts";
import type { ToolSource } from "../toolRegistry.ts";
import { slugFor } from "./host.ts";
import { secretAsk } from "./safety.ts";
import { cleanSite } from "./schema.ts";
import type { StoredSite } from "./siteTools.ts";

/** Approvals saved here carry this as their product. */
export const SITE_PRODUCT = "site";
export const isSiteApproval = (ap: Pick<Approval, "product">) => ap.product === SITE_PRODUCT;

/** takenDown: our team took the site down (the Staff console), so it can't be published until they restore it. */
export type SiteState = { slug: string | null; liveVersion: number | null; takenDown: boolean; versions: { version: number; at: string }[] };

export type PublishDeps = {
  /** The draft: the site and its pages, or null. */
  load: (workspaceId: string) => Promise<StoredSite | null>;
  /** Where the site is live and its saved versions, newest first, or null with no site. */
  state: (workspaceId: string) => Promise<SiteState | null>;
  /** The slugs other sites already use that start with this one. */
  takenSlugs: (base: string) => Promise<Set<string>>;
  /** Saves the draft as the next version and makes it live, with this slug when the site has none. Returns the version. */
  publish: (workspaceId: string, doc: StoredSite, slug: string) => Promise<number>;
  /** Makes this version the live one, or takes the site offline with null. */
  setLive: (workspaceId: string, version: number | null) => Promise<void>;
  saveApproval: (a: NewApproval) => Promise<{ id: number }>;
  activity: (row: ActivityRow) => Promise<void>;
  /** SITES_DOMAIN. Empty when publishing isn't set up on this server. */
  sitesDomain: string;
  /** The owner's own domain once it's live, like www.lopezplumbing.com, or null. Sites show only there. */
  liveDomain: (workspaceId: string) => Promise<string | null>;
  /** The most pages the workspace's plan allows now (plans.ts). */
  pageLimit: (workspaceId: string) => Promise<number>;
  /** Adds Theseus's weekly page routine the first time a site goes live. False when it was added before. */
  weeklyRoutine: (workspaceId: string) => Promise<boolean>;
  log?: (message: string) => void;
};

const AGENT = "web";
const AUTOPILOT: Trust = 2;
const NOT_SET_UP = "Publishing isn't set up on this server yet. The site stays a draft on your Pages tab.";
const NO_SITE = "There's no site yet. Make one with create_site.";
const TAKEN_DOWN = "Our team took this website down because it broke the rules for sites we host. The owner can reply to our email or write to support to talk about it.";
/** What Archon tells the owner when the weekly page routine is added. */
export const WEEKLY_NOTE = "From now on, every Monday Theseus picks a search people make that no page answers yet, and Archon adds a page for it. Each one waits for your OK. Change or stop it on the Routines page.";

/** Error text kept in logs and activity. */
const ERR_MAX = 300;
/** "2027-01-08" out of an ISO time. */
const DATE_LEN = 10;
const errText = (e: unknown) => String((e as Error)?.message ?? e).slice(0, ERR_MAX);
const versionIn = (v: unknown): number | null => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : null);

type Change = { title: string; why: string };
type Checked = { ok: true; change: Change; input: Record<string, unknown> } | { ok: false; error: string };

/** The checks a change must pass both when Archon asks and when the owner approves. */
const CHECKS: Record<string, (input: Record<string, unknown>, ws: string, deps: PublishDeps) => Promise<Checked>> = {
  publish_site: async (_input, ws, deps) => {
    if (!deps.sitesDomain) return { ok: false, error: NOT_SET_UP };
    const draft = await deps.load(ws);
    if (!draft) return { ok: false, error: NO_SITE };
    if ((await deps.state(ws))?.takenDown) return { ok: false, error: TAKEN_DOWN };
    const c = cleanSite({ ...draft.site, pages: draft.pages });
    if (!c.ok) return { ok: false, error: `The draft has a problem to fix first: ${c.error}` };
    const limit = await deps.pageLimit(ws);
    if (draft.pages.length > limit) return { ok: false, error: `The draft has ${draft.pages.length} pages, and the plan allows ${limit}. Remove some pages, or the owner can move to a bigger plan on the Billing page.` };
    const secret = secretAsk(draft);
    if (secret) return { ok: false, error: secret };
    return { ok: true, input: {}, change: { title: "Publish the website", why: "Puts the draft on your Pages tab live for anyone to visit." } };
  },
  rollback_site: async (input, ws, deps) => {
    const version = versionIn(input.version);
    if (!version) return { ok: false, error: "Give the version number to put back, from site_status." };
    const st = await deps.state(ws);
    if (!st) return { ok: false, error: NO_SITE };
    if (st.takenDown) return { ok: false, error: TAKEN_DOWN };
    if (!st.versions.some((v) => v.version === version)) return { ok: false, error: `There's no version ${version}. Call site_status to see them.` };
    if (st.liveVersion === version) return { ok: false, error: `Version ${version} is already live.` };
    return { ok: true, input: { version }, change: { title: `Put version ${version} of the website back`, why: "Visitors see that version again. The draft doesn't change." } };
  },
  take_site_offline: async (_input, ws, deps) => {
    const st = await deps.state(ws);
    if (!st) return { ok: false, error: NO_SITE };
    if (st.liveVersion === null) return { ok: false, error: "The site isn't live." };
    return { ok: true, input: {}, change: { title: "Take the website offline", why: "Visitors see a page saying the site is offline. You can publish it again any time." } };
  },
};

/** Runs a checked change. */
async function apply(tool: string, input: Record<string, unknown>, ws: string, deps: PublishDeps): Promise<string> {
  if (tool === "rollback_site") {
    await deps.setLive(ws, input.version as number);
    return `Version ${input.version} of the website is live again.`;
  }
  if (tool === "take_site_offline") {
    await deps.setLive(ws, null);
    return "The website is offline. Publish it again any time.";
  }
  const draft = (await deps.load(ws)) as StoredSite;
  const st = await deps.state(ws);
  const slug = st?.slug ?? slugFor(draft.site.name, await deps.takenSlugs(slugFor(draft.site.name, new Set())));
  const version = await deps.publish(ws, draft, slug);
  const domain = await deps.liveDomain(ws);
  const weekly = await deps.weeklyRoutine(ws).catch((e) => {
    deps.log?.(`The weekly page routine wasn't added for ${ws}: ${errText(e)}`);
    return false;
  });
  const line = domain
    ? `The website is live at https://${domain} (version ${version}). Changes show within a minute.`
    : `Version ${version} of the website is published. Visitors see it once the owner connects their own domain under the preview on your Pages tab.`;
  return weekly ? `${line} ${WEEKLY_NOTE}` : line;
}

const DEFS: Record<string, { description: string; input_schema: Record<string, unknown>; label: string }> = {
  publish_site: {
    description: "Put the draft website live, as a new version. It waits for the owner's approval unless you are on autopilot. Run review-the-design first.",
    input_schema: { type: "object", properties: {} },
    label: "Publishing the website",
  },
  rollback_site: {
    description: "Put an older version of the website back live. It waits for the owner's approval unless you are on autopilot.",
    input_schema: { type: "object", properties: { version: { type: "integer", minimum: 1, description: "The version number, from site_status." } }, required: ["version"] },
    label: "Putting an older version back",
  },
  take_site_offline: {
    description: "Stop showing the website to visitors. It waits for the owner's approval unless you are on autopilot.",
    input_schema: { type: "object", properties: {} },
    label: "Taking the website offline",
  },
};

/** The home page of the draft as a page preview card, with Publish tied to the approval just saved. */
async function publishCard(approvalId: number, ws: string, agent: AgentKey, deps: PublishDeps): Promise<Card | null> {
  const draft = await deps.load(ws).catch(() => null);
  const home = draft?.pages.find((p) => p.path === "/") ?? draft?.pages[0];
  if (!home) return null;
  const r = readCard({ kind: "page_preview", approval_id: approvalId, page_title: home.title || draft!.site.name, changed: PUBLISH_CHANGE, path: home.path }, agent);
  return r.ok ? r.card : null;
}
const PUBLISH_CHANGE = "Puts your draft website live as a new version. Approve to publish it.";

function writeTool(name: string, deps: PublishDeps): ToolDef {
  const def = DEFS[name];
  return {
    definition: { name, description: def.description, input_schema: def.input_schema as ToolDef["definition"]["input_schema"] },
    label: def.label,
    write: true,
    async run(input, c: ToolContext): Promise<ToolResult> {
      const ws = c.workspace.id;
      const checked = await CHECKS[name](input ?? {}, ws, deps);
      if (!checked.ok) return { content: checked.error, isError: true };
      if (c.trust < AUTOPILOT) {
        const ap = await deps.saveApproval({ workspace_id: ws, thread_id: c.threadId, agent: c.agent, product: SITE_PRODUCT, tool: name, input: checked.input, title: checked.change.title, why: checked.change.why });
        await deps.activity({ workspace_id: ws, agent: c.agent, thread_id: c.threadId, approval_id: ap.id, text: `prepared "${checked.change.title}" for your approval` }).catch((e) => deps.log?.(`Activity wasn't saved: ${errText(e)}`));
        const card = name === "publish_site" ? await publishCard(ap.id, ws, c.agent, deps) : null;
        return { content: card ? `${APPROVAL_MESSAGES.saved(ap.id)} ${CARD_RESULTS.page_preview}` : APPROVAL_MESSAGES.saved(ap.id), approval: { id: ap.id, title: checked.change.title }, ...(card ? { cards: [card] } : {}) };
      }
      const line = await apply(name, checked.input, ws, deps);
      await deps.activity({ workspace_id: ws, agent: c.agent, thread_id: c.threadId, approval_id: null, text: `ran "${checked.change.title}" on autopilot` }).catch((e) => deps.log?.(`Activity wasn't saved: ${errText(e)}`));
      return { content: line };
    },
  };
}

function statusTool(deps: PublishDeps): ToolDef {
  return {
    definition: { name: "site_status", description: "Whether the website is published, the owner's domain it shows on, and its saved versions.", input_schema: { type: "object", properties: {} } },
    label: "Checking the website",
    async run(_input, c) {
      const st = await deps.state(c.workspace.id);
      if (!st) return { content: NO_SITE };
      const domain = st.liveVersion !== null ? await deps.liveDomain(c.workspace.id) : null;
      if (st.takenDown) return { content: TAKEN_DOWN };
      const published = st.liveVersion === null ? "Not live. It's a draft on your Pages tab." : `Version ${st.liveVersion} is published, but no one can see it until the owner connects their own domain under the preview on your Pages tab.`;
      const where = domain && st.liveVersion !== null ? `Live at https://${domain}, version ${st.liveVersion}.` : published;
      const list = st.versions.map((v) => `version ${v.version}, published ${v.at.slice(0, DATE_LEN)}${v.version === st.liveVersion ? " (live)" : ""}`);
      return { content: [where, ...(list.length ? ["Versions:", ...list] : [])].join("\n") };
    },
  };
}

/** site_status, publish_site, rollback_site and take_site_offline, for Archon only. */
export function publishToolSource(deps: PublishDeps): ToolSource {
  const tools = [statusTool(deps), ...Object.keys(DEFS).map((n) => writeTool(n, deps))];
  return async (ctx) => ({ tools: ctx.agent === AGENT ? tools : [], missing: [] });
}

/** Runs an approved site change after checking it again: Archon's own, a known change, and still possible. */
export async function runSiteApproval(ap: Pick<Approval, "workspace_id" | "agent" | "product" | "tool" | "input">, deps: PublishDeps): Promise<RunResult> {
  if (ap.product !== SITE_PRODUCT || ap.agent !== AGENT || !Object.hasOwn(CHECKS, ap.tool)) return { ok: false, text: "This change isn't allowed." };
  const checked = await CHECKS[ap.tool](ap.input ?? {}, ap.workspace_id, deps);
  if (!checked.ok) return { ok: false, text: checked.error };
  try {
    return { ok: true, text: await apply(ap.tool, checked.input, ap.workspace_id, deps) };
  } catch (e) {
    deps.log?.(`Approved ${ap.tool} for workspace ${ap.workspace_id} failed: ${errText(e)}`);
    return { ok: false, text: "The website couldn't be changed. Try again." };
  }
}
