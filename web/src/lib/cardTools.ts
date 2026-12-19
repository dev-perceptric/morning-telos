// The card tools every teammate has (src/lib/cards.ts): show_card, and the goal tools set_goal, set_plan,
// update_step and log_progress (src/lib/goals.ts). They only shape the answer or the workspace's own goals, never
// anything outside the app, so they need no approval:
//   show_card    checks the card and shows it. A preview (post, email, quote, doc, invite, ad change, page) must point
//                at an approval this chat already saved for that kind of work, and shows the approval's own words where
//                it has them, so Approve on the card approves exactly what is shown. AI visibility is read again from
//                the SEO data. approvalCard builds a quote or doc preview straight from a new app approval.
//   set_goal     a goal card the person starts (the browser saves the goal as them, through row level security).
//   set_plan     a plan card the person starts with Go (the browser saves the steps).
//   update_step  moves a step to running or done, live on the plan card.
//   log_progress the goal's number: from real data where a product gives it (followers, reach, AI visibility),
//                else the number the teammate gives. Shows a progress card.
// Pure: the database and the products come in as deps (src/lib/teamTools.ts wires the real ones).

import type Anthropic from "@anthropic-ai/sdk";
import type { AgentTool, ToolContext, ToolResult } from "./agentLoop.ts";
import type { Approval } from "./approvals.ts";
import { AD_NETWORKS, BILL_KINDS, CALENDAR_APPS, DOC_PLACES, docWords, emailWords, goalSentence, isDay, LINK_NAMES, METRICS, NETWORKS, postWords, quoteWords, readCard, SHOW_KINDS, SUMMARY_ICONS, type Card, type CardKind, type DocPlace, type Metric } from "./cards.ts";
import { appName, groupOf, isDirect, isToolkit } from "./composio/catalog.ts";
import { applyReading, goalLine, METRIC_SOURCE, progressCard, type GoalRow, type StepRow } from "./goals.ts";
import type { ToolSource } from "./toolRegistry.ts";
import { AGENTS, workingAgents, type AgentKey } from "./team.ts";

export type ApprovalFace = Pick<Approval, "id" | "thread_id" | "product" | "tool" | "status" | "input">;
export type GoalPatch = Pick<GoalRow, "current" | "baseline" | "history" | "checked_at" | "status">;

export type CardToolDeps = {
  /** The approval with this id, only if it is in this workspace. */
  approval: (workspaceId: string, id: number) => Promise<ApprovalFace | null>;
  /** The chat's newest active goal, or null. */
  activeGoal: (workspaceId: string, threadId: string) => Promise<GoalRow | null>;
  /** The steps of the chat's newest started plan, in order. Empty before anyone taps Go. */
  planSteps: (workspaceId: string, threadId: string) => Promise<StepRow[]>;
  setStep: (workspaceId: string, stepId: string, status: StepRow["status"]) => Promise<void>;
  saveGoal: (workspaceId: string, goalId: string, patch: GoalPatch) => Promise<void>;
  /** The goal's raw number from real data (total followers, reach, AI visibility), or null when no product gives it. */
  reading: (workspaceId: string, metric: Metric) => Promise<number | null>;
  /** Pending approvals in a chat, for the goal's status. */
  pending?: (workspaceId: string, threadId: string) => Promise<number>;
  now?: () => number;
  log?: (message: string) => void;
};

export const CARD_TOOL_NAMES = ["show_card", "set_goal", "set_plan", "update_step", "log_progress"] as const;

/** What the tools tell the teammate, by kind: stop and wait for the person, or carry on. */
export const CARD_RESULTS: Record<CardKind, string> = {
  choices: "The choices card is on screen. Stop here and wait. The person's picks come as their next message.",
  quick_replies: "The quick replies are under your answer. Don't write your answer again. If you haven't answered in words yet, do it now in a sentence or two.",
  table: "The table is on screen below your words. Don't repeat its rows; sum it up in a sentence instead.",
  chart: "The chart is on screen below your words. Don't list its numbers; say in a sentence what it shows.",
  connect: "The connect card is on screen. Stop here and wait. When the app is connected, the person's next message says so. Then carry on.",
  connect_apps: "The connect card is on screen. Stop here and wait. The person picks the apps and connects them there. Their next message says which ones are connected. Then carry on.",
  post_preview: "The post preview is on screen. The owner can edit and approve each post there. Stop here and wait.",
  email_preview: "The email preview is on screen. The owner can edit and approve it there. Stop here and wait.",
  goal: "The goal card is on screen. Stop here and wait for Start. The person can change the number and the date first.",
  plan: "The plan card is on screen. Stop here and wait for Go. The person's next message lists the steps they kept. Then start on step 1 and mark it with update_step.",
  progress: "The progress card is on screen.",
  lead_list: "The leads are on screen. Don't list them again in words.",
  quote_preview: "The quote preview is on screen. The owner approves or skips it there. Stop here and wait.",
  doc_preview: "The doc preview is on screen. The owner can edit and approve it there. Stop here and wait.",
  times: "The open times are on screen. Stop here and wait. The person's pick comes as their next message.",
  meeting_notes: "The call notes are on screen. Don't repeat the to-dos in words.",
  campaign_preview: "The campaign preview is on screen. The person can send a test and approve it there or on your Campaigns tab. Stop here and wait.",
  ad_results: "The ad results are on screen. Don't list the numbers again; say what stands out in a sentence.",
  visibility: "The AI visibility card is on screen. Say in a sentence what changed and what to do next.",
  page_preview: "The page preview is on screen. The owner can publish it there. Stop here and wait.",
  summary: "The summary is on screen. Don't repeat its rows; say the one thing that needs the owner most.",
};

/**
 * Approval products of Archon's own site (sites/publish.ts SITE_PRODUCT) and the owner's WordPress site
 * (wordpress/tools.ts WP_PRODUCT). Named here so the browser doesn't load those server files; tests check they match.
 */
export const PAGE_PRODUCTS = { site: "site", wordpress: "wordpress" } as const;

const PERCENT = 100;
/** AI visibility shows to one decimal place. */
const TENTHS = 10;

/** Which approvals each preview may point at, by the app and action that saved them. */
export const FITS = {
  email: (ap: ApprovalFace) => groupOf(ap.product) === "mail",
  quote: (ap: ApprovalFace) => ap.product === "quickbooks" && QUOTE_TOOLS.includes(ap.tool),
  doc: (ap: ApprovalFace) => (DOC_TOOLS as Record<string, readonly string[]>)[ap.product]?.includes(ap.tool) === true,
  invite: (ap: ApprovalFace) => groupOf(ap.product) === "calendar" || groupOf(ap.product) === "mail",
  ad: (ap: ApprovalFace) => ap.product === "metaads" || ap.product === "googleads",
  page: (ap: ApprovalFace) => (ap.product === PAGE_PRODUCTS.site && ap.tool === "publish_site") || ap.product === PAGE_PRODUCTS.wordpress || groupOf(ap.product) === "website",
} as const;
const QUOTE_TOOLS: readonly string[] = ["QUICKBOOKS_CREATE_ESTIMATE", "QUICKBOOKS_CREATE_INVOICE"];
/** The doc approvals a doc preview shows, by app. */
export const DOC_TOOLS = { notion: ["NOTION_CREATE_NOTION_PAGE", "NOTION_ADD_MULTIPLE_PAGE_CONTENT"], googledrive: ["GOOGLEDRIVE_CREATE_FILE_FROM_TEXT"] } as const;

const fail = (content: string): ToolResult => ({ content, isError: true });
const why = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 300);

/** Apps a connect card can name: an app on Settings, Apps, social accounts, or a self-hosted WordPress site. */
export const connectable = (app: string) => app === "social" || isToolkit(app) || isDirect(app);
/** The app's name on the card. */
export const connectName = (app: string) => (app === "social" ? "Social accounts" : appName(app));

const s = (description: string) => ({ type: "string", description });
const strings = (description: string) => ({ type: "array", items: { type: "string" }, description });
const sendAction = { type: "object", properties: { label: s("The button's words."), message: s("What it sends as the person's message.") }, required: ["label", "message"] };

export const SHOW_CARD_TOOL: Anthropic.Beta.BetaTool = {
  name: "show_card",
  description:
    "Show an interactive card under your answer. Kinds: choices (questions with options to tap; their picks come back as the person's next message), quick_replies (2 to 4 short replies to tap), table (a list of items, up to 50 rows, with optional buttons that send a message), chart (numbers over time as a line or bars), connect (a Connect button for an app that isn't connected), connect_apps (1 to 6 apps to connect, each with a short reason; the person ticks the ones they want and connects them one at a time), post_preview (social posts as the network shows them, linked to their approvals), email_preview (an email linked to its approval), lead_list (leads with why each fits and the next step), quote_preview (a QuickBooks quote or invoice linked to its approval), doc_preview (a Notion or Google Drive page linked to its approval), times (open times to tap), meeting_notes (a call's summary and to-dos), ad_results (ad campaigns' spend and results), visibility (AI visibility from your SEO data), page_preview (a live view of a page before it is published), summary (the morning summary, a row per item). Only fill the fields the kind uses. Text is plain words, no Markdown or HTML.",
  input_schema: {
    type: "object",
    properties: {
      kind: { type: "string", enum: [...SHOW_KINDS], description: "Which card." },
      title: s("Optional. A short heading at the top of the card, like 'Leads' or 'Traffic'."),
      note: s("Optional. A few words at the top right, like '25 found' or 'US, estimate'."),
      questions: {
        type: "array",
        description: "choices: 1 to 4 questions.",
        items: {
          type: "object",
          properties: {
            label: s("The question, like 'Where should we post?'"),
            options: strings("2 to 8 short options."),
            multi: { type: "boolean", description: "True when the person may pick more than one." },
            picked: strings("Optional. Options picked to start with, your best guess."),
          },
          required: ["label", "options"],
        },
      },
      submit: s("choices: the button's words, like 'Make the plan'."),
      replies: strings("quick_replies: 2 to 4 short replies, each one a message the person can send."),
      columns: strings("table: the column names, up to 8."),
      rows: {
        type: "array",
        description:
          "table: up to 50 rows, each with cells (one per column, numbers as numbers) and an optional action. ad_results: up to 10 campaigns, each with campaign, network, spend, clicks, results, optional result_label, cost_per_result, trend, approval_id (a saved pause or budget change) and actions. summary: up to 8 rows, each with label, value, optional detail, and an action (sends a message) or a link (a page of the app).",
        items: {
          type: "object",
          properties: {
            cells: { type: "array", items: { type: ["string", "number"] } },
            action: { ...sendAction, description: "table and summary: optional. A button on the row that sends a message, like 'Draft email'." },
            campaign: s("ad_results: the campaign's name."),
            network: { type: "string", enum: [...AD_NETWORKS], description: "ad_results: meta or google." },
            spend: { type: "number", description: "ad_results: money spent in the period." },
            clicks: { type: "integer" },
            results: { type: "integer", description: "ad_results: leads, sales or other results." },
            result_label: s("ad_results: optional, what a result is, like 'leads'."),
            cost_per_result: { type: "number", description: "ad_results: optional. Worked out from spend and results when left out." },
            trend: { type: "array", items: { type: "number" }, description: "ad_results: optional, results per day or week, oldest first." },
            approval_id: { type: "integer", description: "ad_results: optional. The approval of a pause or budget change you saved for this campaign." },
            actions: { type: "array", items: sendAction, description: "ad_results: optional, up to 2 buttons that send a message, like 'Pause it'." },
            label: s("summary: the row's name, like 'Approvals waiting'."),
            value: s("summary: the number or short answer, like '3'."),
            detail: s("summary: optional, a few words more."),
            link: { type: "string", enum: [...LINK_NAMES], description: "summary: optional, a page of the app to open." },
            icon: { type: "string", enum: [...SUMMARY_ICONS], description: "summary: optional, the row's small icon. Defaults from the link." },
          },
        },
      },
      actions: { type: "array", items: sendAction, description: "table: optional, up to 3 buttons under the table. Each sends a message." },
      type: { type: "string", enum: ["line", "bar"], description: "chart: line (default) or bar." },
      labels: strings("chart: 2 to 60 labels along the bottom, like months."),
      values: { type: "array", items: { type: "number" }, description: "chart: one number per label." },
      unit: s("chart: optional unit, like 'visits'."),
      app: s("connect: the app id. times: optional, googlecalendar or calendly. meeting_notes: optional, googlemeet or zoom, the app the call was on. The connect app id is like gmail, outlook, googlecalendar, calendly, hubspot, pipedrive, salesforce, slack, zendesk, help_scout, notion, googledrive, googlesheets, asana, trello, linear, quickbooks, metaads, googleads, facebook, framer, webflow, wordpress_com or shopify; 'social' for the social accounts; 'wordpress' for a self-hosted WordPress site."),
      text: s("connect: one line on why, like 'Connect your LinkedIn page so I can post it. You only do this once.' connect_apps: optional, one line at the top."),
      apps: {
        type: "array",
        description: "connect_apps: 1 to 6 apps that aren't connected yet, best first. Check list_integrations first.",
        items: { type: "object", properties: { app: s("The app id, the same ids as connect's app."), why: s("Why it helps, in one short line, like 'So Midas can answer leads from your inbox.'") }, required: ["app", "why"] },
      },
      brand: s("post_preview: the name the posts appear under. Defaults to the business."),
      posts: {
        type: "array",
        description: "post_preview: up to 10 posts, each saved for approval first (one post per approval).",
        items: {
          type: "object",
          properties: {
            approval_id: { type: "integer", description: "The approval number the save returned." },
            network: { type: "string", enum: [...NETWORKS] },
            text: s("The post's words."),
            when: s("Optional. When it goes out, like 'Tue 9:10 AM'."),
            image_text: s("Optional. A short headline for the image, when the post has one."),
          },
          required: ["network", "text"],
        },
      },
      approval_id: { type: "integer", description: "email_preview, quote_preview, doc_preview, times (the invite) and page_preview: the approval number the save returned." },
      to: s("email_preview: who it goes to."),
      subject: s("email_preview: the subject line."),
      body: s("email_preview: the email's words. doc_preview: the page's words, plain text."),
      leads: {
        type: "array",
        description: "lead_list: up to 10 leads.",
        items: {
          type: "object",
          properties: {
            lead_id: s("Optional. The lead's id from save_lead or find_leads."),
            name: s("The person's name."),
            role: s("Optional. Their job, like 'Owner'."),
            company: s("Optional. Their business."),
            why: s("Why they fit, in one sentence."),
            next: s("Optional. The next step, like 'Email Tuesday'."),
            approval_id: { type: "integer", description: "Optional. The approval of the email to them you saved." },
          },
          required: ["name", "why"],
        },
      },
      doc: { type: "string", enum: [...BILL_KINDS], description: "quote_preview: quote or invoice." },
      customer: s("quote_preview: who it is for."),
      lines: {
        type: "array",
        description: "quote_preview: up to 20 line items.",
        items: { type: "object", properties: { item: s("What it is."), qty: { type: "number" }, price: { type: "number", description: "Price for one." }, amount: { type: "number", description: "Optional. qty times price." } }, required: ["item", "price"] },
      },
      total: { type: "number", description: "quote_preview: optional. Worked out from the lines when left out." },
      currency: s("quote_preview and ad_results: optional, like USD."),
      due: s("quote_preview: optional due or expiry date, YYYY-MM-DD."),
      doc_title: s("doc_preview: the page's title."),
      place: { type: "string", enum: [...DOC_PLACES], description: "doc_preview: where it goes, notion or googledrive." },
      zone: s("times: the time zone the times are in, like 'America/Chicago' or 'Central Time'."),
      slots: strings("times: 1 to 12 open times, like 'Tue Jan 12, 10:00 AM'. Tapping one sends 'Book <time>'."),
      call_title: s("meeting_notes: the call's title."),
      date: s("meeting_notes: the call's date, YYYY-MM-DD."),
      summary: s("meeting_notes: a short summary, plain text."),
      todos: {
        type: "array",
        description: "meeting_notes: up to 15 to-dos, only ones said on the call.",
        items: { type: "object", properties: { text: s("The to-do."), who: s("Optional. Who does it."), due: s("Optional. YYYY-MM-DD.") }, required: ["text"] },
      },
      score: { type: "number", description: "visibility: the share of AI answers that name the business, 0 to 100. It is read again from your SEO data." },
      change: { type: "number", description: "visibility: optional, points up or down since the last period." },
      period: s("visibility: optional, like 'last 30 days'."),
      trend: { type: "array", items: { type: "number" }, description: "visibility: optional, the score over time, oldest first." },
      competitors: { type: "array", description: "visibility: optional, up to 5.", items: { type: "object", properties: { name: s("The competitor."), score: { type: "number" } }, required: ["name", "score"] } },
      page_title: s("page_preview: the page's title."),
      changed: s("page_preview: what changed, in a sentence or two."),
      path: s("page_preview: for a site on our own site builder, the page's path, like / or /about."),
      url: s("page_preview: for Framer, Webflow, Shopify or WordPress.com, the preview link the site builder returned."),
    },
    required: ["kind"],
  },
};

export const SET_GOAL_TOOL: Anthropic.Beta.BetaTool = {
  name: "set_goal",
  description:
    "Propose a goal when the person states a result they want (more followers, more bookings, more reviews). Shows a goal card: '<lead> <target> <unit> by <due>', where the person can change the number and the date, then taps Start. One goal per chat.",
  input_schema: {
    type: "object",
    properties: {
      metric: { type: "string", enum: [...METRICS], description: "followers or reach (read from the social results), ai_visibility (a percent, read from the SEO data), or other (you log the number)." },
      lead: s("The words before the number, like 'Grow LinkedIn by' or 'Get AI visibility to'."),
      target: { type: "number", description: "The number to reach, like 150." },
      unit: s("The unit after the number, like 'followers', '% of AI answers' or 'bookings'."),
      due: s("The due date, YYYY-MM-DD. Pick a realistic one, often the end of a month."),
      owner: s("Optional. The teammate who owns it, by name. Defaults to you."),
    },
    required: ["metric", "lead", "target", "unit", "due"],
  },
};

export const SET_PLAN_TOOL: Anthropic.Beta.BetaTool = {
  name: "set_plan",
  description: "Propose a plan of steps, each with the teammate who does it. Shows a plan card where the person can remove steps, then taps Go. Use it after a goal starts, or for any job with a few clear steps.",
  input_schema: {
    type: "object",
    properties: {
      steps: {
        type: "array",
        description: "1 to 8 steps, in order.",
        items: { type: "object", properties: { title: s("The step, like 'Write 3 posts for next week'."), owner: s("The teammate who does it, by name."), note: s("Optional. A few words under it, like 'you approve each'.") }, required: ["title", "owner"] },
      },
      go: s("Optional. The button's words. Defaults to 'Go'."),
    },
    required: ["steps"],
  },
};

export const UPDATE_STEP_TOOL: Anthropic.Beta.BetaTool = {
  name: "update_step",
  description: "Mark a step of the plan the person started as running or done. It changes on the plan card right away.",
  input_schema: {
    type: "object",
    properties: { step: { type: "integer", description: "The step's number in the plan the person started, from 1." }, status: { type: "string", enum: ["running", "done"] } },
    required: ["step", "status"],
  },
};

export const LOG_PROGRESS_TOOL: Anthropic.Beta.BetaTool = {
  name: "log_progress",
  description:
    "Record where this chat's goal stands and show a progress card. Followers, reach and AI visibility are read from real data on their own; for other goals give the current number in value (for a goal that counts up, the amount gained so far).",
  input_schema: {
    type: "object",
    properties: { value: { type: "number", description: "The current number, when it can't be read from real data." } },
  },
};

/** Card tools for every teammate who can take work. */
export function cardToolSource(deps: CardToolDeps): ToolSource {
  return async (ctx) => {
    if (!workingAgents().includes(ctx.agent)) return { tools: [], missing: [] };
    return { tools: cardTools(ctx, deps), missing: [] };
  };
}

/** The five tools for one teammate in one workspace. */
export function cardTools(ctx: ToolContext, deps: CardToolDeps): AgentTool[] {
  const now = () => deps.now?.() ?? Date.now();
  // A registry is made for one workspace and agent. Never let a tool run for another.
  const guard = (run: (input: Record<string, unknown>, c: ToolContext) => Promise<ToolResult>) => async (input: Record<string, unknown>, c: ToolContext) => {
    if (c.workspace.id !== ctx.workspace.id || c.agent !== ctx.agent) return fail("That tool isn't available.");
    try {
      return await run(input, c);
    } catch (e) {
      deps.log?.(`Card tool for ${c.agent} in workspace ${c.workspace.id} failed: ${why(e)}`);
      return fail("That didn't work. Try again, or answer in words.");
    }
  };
  const shown = (card: Card, extra = ""): ToolResult => ({ content: [CARD_RESULTS[card.kind], extra].filter(Boolean).join(" "), cards: [card] });

  /** The approval, when it was saved in this chat and is the right kind; else why not. */
  const own = async (id: number, c: ToolContext, path: string, fits: (ap: ApprovalFace) => boolean, what: string): Promise<ApprovalFace | string> => {
    const ap = await deps.approval(c.workspace.id, id);
    if (!ap || ap.thread_id !== c.threadId) return `${path}approval #${id} isn't one saved in this chat.`;
    return fits(ap) ? ap : `${path}approval #${id} isn't ${what}.`;
  };
  /** Every approval in the list is one saved in this chat for this kind of work; else why not. */
  const allOwn = async (ids: (number | null)[], c: ToolContext, fits: (ap: ApprovalFace) => boolean, what: string, at: (i: number) => string) => {
    const found = await Promise.all(ids.map((id, i) => (id === null ? null : own(id, c, at(i), fits, what))));
    return found.find((x): x is string => typeof x === "string") ?? null;
  };
  type Check<K extends Card["kind"]> = (card: Extract<Card, { kind: K }>, c: ToolContext) => Promise<Card | string>;
  /**
   * The work cards' approvals and numbers: each approval must be one saved in this chat for that kind of work, and a
   * quote or doc shows the approval's own words, so Approve approves what is shown. AI visibility is read again from
   * the SEO data. Each returns the card to show, or why it can't be shown.
   */
  const WORK_CHECKS: { [K in Card["kind"]]?: Check<K> } = {
    lead_list: async (card, c) => (await allOwn(card.leads.map((l) => l.approval_id), c, FITS.email, "an email", (i) => `leads[${i}]: `)) ?? card,
    ad_results: async (card, c) => (await allOwn(card.rows.map((r) => r.approval_id), c, FITS.ad, "a change to an ad campaign", (i) => `rows[${i}]: `)) ?? card,
    times: async (card, c) => {
      if (card.approval_id === null) return card;
      const ap = await own(card.approval_id, c, "", FITS.invite, "an invite");
      if (typeof ap === "string") return ap;
      return { ...card, app: CALENDAR_APPS.find((a) => a === ap.product) ?? card.app };
    },
    page_preview: async (card, c) => (await allOwn([card.approval_id], c, FITS.page, "a change to the website", () => "")) ?? card,
    quote_preview: async (card, c) => {
      if (card.approval_id === null) return card;
      const ap = await own(card.approval_id, c, "", FITS.quote, "a QuickBooks quote or invoice");
      if (typeof ap === "string") return ap;
      const doc = ap.tool === "QUICKBOOKS_CREATE_INVOICE" ? "invoice" : "quote";
      const w = quoteWords(ap.input);
      if (!w) return { ...card, doc };
      return { ...card, doc, customer: w.customer ?? card.customer, lines: w.lines, total: w.total ?? w.lines.reduce((t, l) => t + l.amount, 0), due: w.due ?? card.due, currency: w.currency ?? card.currency };
    },
    doc_preview: async (card, c) => {
      if (card.approval_id === null) return card;
      const ap = await own(card.approval_id, c, "", FITS.doc, "a Notion or Google Drive page");
      if (typeof ap === "string") return ap;
      const w = docWords(ap.input);
      return { ...card, place: ap.product as DocPlace, doc_title: w.title ?? card.doc_title, body: w.body ?? card.body };
    },
    visibility: async (card, c) => {
      const read = await deps.reading(c.workspace.id, "ai_visibility").catch(() => null);
      if (read === null) return "AI visibility couldn't be read from your SEO data right now. Answer in words, with only numbers your SEO tools gave.";
      return { ...card, score: Math.round(Math.max(0, Math.min(PERCENT, read)) * TENTHS) / TENTHS };
    },
  };
  const checkWork = (card: Card, c: ToolContext): Promise<Card | string> => {
    const check = WORK_CHECKS[card.kind] as Check<Card["kind"]> | undefined;
    return check ? check(card as never, c) : Promise.resolve(card);
  };

  const tool = (definition: Anthropic.Beta.BetaTool, label: string, run: (input: Record<string, unknown>, c: ToolContext) => Promise<ToolResult>): AgentTool => ({ definition, label, quiet: true, run: guard(run) });

  return [
    tool(SHOW_CARD_TOOL, "Showing a card", async (input, c) => {
      const checked = readCard(input, c.agent, { kinds: SHOW_KINDS });
      if (!checked.ok) return fail(`The card wasn't shown. ${checked.error}.`);
      const card = checked.card;
      if (card.kind === "connect" && !connectable(card.app)) return fail(`The card wasn't shown. "${card.app}" isn't an app the business can connect here.`);
      const unknown = card.kind === "connect_apps" ? card.apps.find((a) => !connectable(a.app)) : undefined;
      if (unknown) return fail(`The card wasn't shown. "${unknown.app}" isn't an app the business can connect here. Use list_integrations for the app ids.`);
      if (card.kind === "post_preview") {
        for (const [i, p] of card.posts.entries()) {
          if (p.approval_id === null) continue;
          const ap = await deps.approval(c.workspace.id, p.approval_id);
          if (!ap || ap.thread_id !== c.threadId) return fail(`The card wasn't shown. posts[${i}]: approval #${p.approval_id} isn't one saved in this chat.`);
          if (ap.product !== "capybaroar" || ap.tool !== "create_posts") return fail(`The card wasn't shown. posts[${i}]: approval #${p.approval_id} isn't a social post.`);
          // What the owner approves is what the card shows: the approval's own words.
          const words = postWords(ap.input, p.index);
          if (words === null) return fail(`The card wasn't shown. posts[${i}]: approval #${p.approval_id} has no post at that place.`);
          card.posts[i] = { ...p, text: words };
        }
      }
      if (card.kind === "email_preview" && card.approval_id !== null) {
        const ap = await deps.approval(c.workspace.id, card.approval_id);
        if (!ap || ap.thread_id !== c.threadId) return fail(`The card wasn't shown. Approval #${card.approval_id} isn't one saved in this chat.`);
        if (groupOf(ap.product) !== "mail") return fail(`The card wasn't shown. Approval #${card.approval_id} isn't an email.`);
        // What the owner approves is what the card shows: the approval's own words where it has them.
        const w = emailWords(ap.input);
        Object.assign(card, { to: w.to ?? card.to, subject: w.subject ?? card.subject, body: w.body ?? card.body });
      }
      const work = await checkWork(card, c);
      if (typeof work === "string") return fail(`The card wasn't shown. ${work}`);
      // Checked again, so text taken from an approval keeps every rule a card's text follows.
      const again = readCard(work, c.agent);
      return again.ok ? shown(again.card) : fail(`The card wasn't shown. ${again.error}.`);
    }),

    tool(SET_GOAL_TOOL, "Setting a goal", async (input, c) => {
      const owner = input.owner;
      const checked = readCard({ kind: "goal", title: "Goal", note: "Change the number or the date", metric: input.metric, lead: input.lead, target: input.target, unit: input.unit, due: input.due }, c.agent);
      if (!checked.ok || checked.card.kind !== "goal") return fail(`The goal wasn't shown. ${checked.ok ? "" : checked.error}.`);
      const card = checked.card;
      const k = typeof owner === "string" && owner.trim() ? workingAgents().find((a) => AGENTS[a].god.toLowerCase() === owner.trim().toLowerCase()) : c.agent;
      if (!k) return fail(`The goal wasn't shown. owner must be a teammate who can take work, like ${AGENTS[c.agent].god}.`);
      card.agent = k;
      const today = new Date(now()).toISOString().slice(0, 10);
      const twoYears = new Date(now() + 730 * 864e5).toISOString().slice(0, 10);
      if (!isDay(card.due) || card.due <= today || card.due > twoYears) return fail("The goal wasn't shown. due must be after today and within two years.");
      const open = await deps.activeGoal(c.workspace.id, c.threadId);
      if (open) return fail(`This chat already has a goal: ${goalLine(open, now())}. Use log_progress for it, or start a new chat for another goal.`);
      return shown(card);
    }),

    tool(SET_PLAN_TOOL, "Making a plan", async (input, c) => {
      const checked = readCard({ kind: "plan", title: "Plan", note: undefined, steps: input.steps, go: input.go }, c.agent);
      if (!checked.ok || checked.card.kind !== "plan") return fail(`The plan wasn't shown. ${checked.ok ? "" : checked.error}.`);
      const card = checked.card;
      const off = card.steps.find((st) => !workingAgents().includes(st.agent));
      if (off) return fail(`The plan wasn't shown. ${AGENTS[off.agent].god} can't take work right now. Give that step to someone else.`);
      card.note = `${card.steps.length} step${card.steps.length === 1 ? "" : "s"}`;
      return shown(card);
    }),

    tool(UPDATE_STEP_TOOL, "Updating the plan", async (input, c) => {
      const n = Number(input.step);
      const status = input.status === "running" || input.status === "done" ? input.status : null;
      if (!status) return fail("status must be running or done.");
      const steps = await deps.planSteps(c.workspace.id, c.threadId);
      if (!steps.length) return fail("No plan has started in this chat yet. The person taps Go on the plan card first.");
      const st = steps.find((x) => x.position === n);
      if (!st) return fail(`step must be a number from 1 to ${steps.length}.`);
      await deps.setStep(c.workspace.id, st.id, status);
      c.emit({ type: "step", plan: st.plan_id, position: st.position, status });
      return { content: `Step ${st.position} (${st.title}) is ${status}.` };
    }),

    tool(LOG_PROGRESS_TOOL, "Checking progress", async (input, c) => {
      const g = await deps.activeGoal(c.workspace.id, c.threadId);
      if (!g) return fail("There is no goal in this chat. Propose one with set_goal first.");
      const source = METRIC_SOURCE[g.metric];
      const reading = source ? await deps.reading(c.workspace.id, g.metric).catch(() => null) : null;
      const given = typeof input.value === "number" && Number.isFinite(input.value) ? input.value : null;
      if (reading === null && given === null) return fail(source ? "The number couldn't be read from real data right now. Give the current number in value." : "Give the current number in value.");
      const patch = reading !== null ? applyReading(g, reading, { now: now() }) : applyReading(g, given!, { now: now(), raw: false });
      await deps.saveGoal(c.workspace.id, g.id, patch);
      const saved: GoalRow = { ...g, ...patch };
      c.emit({ type: "goal", id: g.id, current: saved.current, status: saved.status });
      const pending = (await deps.pending?.(c.workspace.id, c.threadId).catch(() => 0)) ?? 0;
      const checked = readCard(progressCard(saved, { now: now(), pending }), g.agent);
      const line = `Progress saved: ${goalSentence({ lead: g.title, target: g.target, unit: g.unit, due: g.due_date }, now())}, now at ${saved.current}${reading !== null ? ", read from real data" : ""}.${saved.status === "done" ? " The goal is reached." : ""}`;
      return checked.ok ? { content: `${line} ${CARD_RESULTS.progress}`, cards: [checked.card] } : { content: line };
    }),
  ];
}


/**
 * The preview card for an app approval that has one: a QuickBooks quote or invoice, or a Notion or Google Drive page,
 * built from the approval's own details, so app_action shows it right away with a real approval number. Null for any
 * other action, or when the details don't read as one.
 */
export function approvalCard(ap: Pick<ApprovalFace, "id" | "product" | "tool" | "input">, agent: AgentKey): Card | null {
  const face = { ...ap, thread_id: null, status: "pending" } as ApprovalFace;
  if (FITS.quote(face)) {
    const w = quoteWords(ap.input);
    if (!w) return null;
    const r = readCard({ kind: "quote_preview", approval_id: ap.id, doc: ap.tool === "QUICKBOOKS_CREATE_INVOICE" ? "invoice" : "quote", customer: w.customer ?? "Your customer", lines: w.lines, total: w.total ?? undefined, currency: w.currency ?? undefined, due: w.due ?? undefined }, agent);
    return r.ok ? r.card : null;
  }
  if (FITS.doc(face)) {
    const w = docWords(ap.input);
    if (!w.title || !w.body) return null;
    const r = readCard({ kind: "doc_preview", approval_id: ap.id, doc_title: w.title, place: ap.product, body: w.body }, agent);
    return r.ok ? r.card : null;
  }
  return null;
}
