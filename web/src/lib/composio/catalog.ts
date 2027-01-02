// The apps a customer can connect on Settings, Apps, and which teammate may use each one. Data only: the Apps page,
// the app tools (src/lib/appTools.ts), the routes and the tests read it. Shared with the browser.
// Copied from Omniscient's src/lib/composio/catalog.ts and trimmed to the apps Telos needs. Each toolkit was
// checked on its Composio page (composio.dev/toolkits/<slug>.md) on 2026-11-18: slug, auth and whether Composio has
// its own app for it (managed). Apps that list their actions (`actions`) were checked on Composio's API
// (GET /api/v3.1/toolkits/<slug> and /api/v3.1/tools?toolkit_slug=<slug>); every other action of theirs is blocked.
// The website builders (Framer, Webflow, WordPress.com, Shopify, 019_website_builders.sql) were removed with website
// building. The notes, files, bookkeeping, ads and project apps (Notion, Google Drive, Google Sheets, QuickBooks, Meta Ads,
// Google Ads, Facebook, Asana, Trello, Linear) were checked the same way on 2026-12-18, saved in
// tests/fixtures/composio-more-apps.json. Composio has its own app for each (Trello signs in with OAuth 1). Each lists
// the few actions its teammates use; nothing in them deletes, and ad changes can only pause, restart or edit.
// The meeting apps (Google Meet and Zoom) were checked the same way on 2026-12-18, saved in
// tests/fixtures/composio-meetings.json. They only read: the worker turns a finished call's transcript into meeting
// notes (src/lib/meetingSync.ts). Composio's own Google Meet app only asks to see meetings it made itself
// (meetings.space.created), so Google Meet needs our own auth config with meetings.space.readonly. Microsoft Teams is
// left out: Composio's Teams app doesn't ask for OnlineMeetingTranscript.Read.All, and its organizer transcript list
// needs an app permission a Microsoft admin must grant.
// The self-hosted WordPress connection (020_wordpress.sql) was removed with website building too.

import type { AgentKey } from "../team.ts";
import type { ComposioTool } from "./composio.ts";
import { MORE } from "./more.ts";
import { BETA } from "./beta.ts";

export type AppGroup = "mail" | "calendar" | "meetings" | "crm" | "chat" | "support" | "files" | "projects" | "books" | "sell" | "marketing" | "ads" | "data" | "code" | "design" | "forms" | "people" | "ai" | "other";

/**
 * The Apps page's groups, in its order. `extra`: apps a teammate uses when the owner has them, never needed for the
 * job, so the teammate isn't told to connect one (notConnected in appAction.ts).
 */
export const GROUPS: { id: AppGroup; label: string; extra?: true }[] = [
  { id: "mail", label: "Email" },
  { id: "calendar", label: "Calendar and booking" },
  { id: "meetings", label: "Meeting notes", extra: true },
  { id: "crm", label: "CRM" },
  { id: "chat", label: "Team chat" },
  { id: "support", label: "Customer support" },
  { id: "files", label: "Notes and files", extra: true },
  { id: "projects", label: "Projects and tasks", extra: true },
  { id: "books", label: "Bookkeeping", extra: true },
  { id: "sell", label: "Payments and stores", extra: true },
  { id: "marketing", label: "Marketing", extra: true },
  { id: "ads", label: "Ads and Facebook", extra: true },
  { id: "data", label: "Reports and data", extra: true },
  { id: "code", label: "Engineering", extra: true },
  { id: "design", label: "Design and content", extra: true },
  { id: "forms", label: "Forms and booking", extra: true },
  { id: "people", label: "Hiring and time", extra: true },
  { id: "ai", label: "AI tools", extra: true },
  { id: "other", label: "More apps", extra: true },
];

/**
 * One action a teammate may run in an app that lists its actions. `kind`: whether it only reads or changes something.
 * A change waits for the owner's approval below autopilot, under `title` on the approval card. `long`: its answer may be
 * longer than most.
 */
export type AppAction =
  | { kind: "read"; long?: boolean }
  | {
      kind: "write";
      title: string;
      /**
       * It makes something new unpublished, whatever the inputs say (appArgs), so the owner looks before it goes live.
       * An app's own time to post (Facebook's scheduled_publish_time) still works, and the approval card says so.
       */
      draft?: true;
      /** The approval card's title when the inputs put it live (published true, or a time to go live). */
      publish?: string;
      /** Inputs that may only take these values. Any other value is dropped before it runs (appArgs). */
      allow?: Readonly<Record<string, readonly string[]>>;
      /** A batch of `operations` that may only update: a create or remove in it is dropped before it runs (appArgs). */
      updatesOnly?: true;
    };

export type AppEntry = ComposioTool & {
  name: string;
  group: AppGroup;
  /** One short line on the Apps page: what the team does with it. */
  blurb: string;
  /** The kinds of work this app is for (JOBS in team.ts), so a list can be shown by job. */
  forAgents: AgentKey[];
  /** From more.ts: its actions follow the stricter rules in kindOf, and nobody is told to connect it. */
  more?: true;
  /** From beta.ts: nobody on our side tried it yet, so a change waits for the owner even on autopilot. Chat only. */
  beta?: true;
  /** From more.ts: automations keep their own login for it. */
  keyed?: true;
  /**
   * Only these of the app's actions, by Composio slug. Every other one is blocked. Without it, every action of the app
   * is sorted by its name (kindOf in actions.ts).
   */
  actions?: Readonly<Record<string, AppAction>>;
};

const oauth = (toolkit: string) => ({ toolkit, scheme: "OAUTH2" as const, managed: true });
// Trello still signs in with OAuth 1. Composio has its own app for it too.
const oauth1 = (toolkit: string) => ({ toolkit, scheme: "OAUTH1" as const, managed: true });
// OAuth with no app of Composio's: connectable once COMPOSIO_AUTH_CONFIG_<TOOLKIT> names our own app's auth config.
// Both also take an API key on Composio, but these apps stay one-click. Apps in beta.ts may ask for a key.
const ownApp = (toolkit: string) => ({ toolkit, scheme: "OAUTH2" as const, managed: false });

const read = { kind: "read" } as const;
const write = (title: string) => ({ kind: "write", title }) as const;

/** Notion: find and read pages and databases; add a page, add to one, add a database row or comment. No archiving. */
export const NOTION_ACTIONS: Readonly<Record<string, AppAction>> = {
  NOTION_SEARCH_NOTION_PAGE: read,
  NOTION_RETRIEVE_PAGE: read,
  NOTION_GET_PAGE_MARKDOWN: read,
  NOTION_FETCH_DATABASE: read,
  NOTION_QUERY_DATABASE: read,
  NOTION_FETCH_COMMENTS: read,
  NOTION_CREATE_NOTION_PAGE: write("Add a page to Notion"),
  NOTION_ADD_MULTIPLE_PAGE_CONTENT: write("Add to a page in Notion"),
  NOTION_INSERT_ROW_DATABASE: write("Add a row to a Notion database"),
  NOTION_CREATE_COMMENT: write("Comment on a page in Notion"),
};

/** Google Drive: find and read files; add a new document. No sharing, moving or trashing. */
export const GOOGLEDRIVE_ACTIONS: Readonly<Record<string, AppAction>> = {
  GOOGLEDRIVE_FIND_FILE: read,
  GOOGLEDRIVE_FIND_FOLDER: read,
  GOOGLEDRIVE_GET_FILE_METADATA: read,
  GOOGLEDRIVE_EXPORT_GOOGLE_WORKSPACE_FILE: read,
  GOOGLEDRIVE_DOWNLOAD_FILE: read,
  GOOGLEDRIVE_CREATE_FILE_FROM_TEXT: write("Add a document to Google Drive"),
};

/** Google Sheets: find and read sheets; add rows, change cells or start a new sheet. No clearing or deleting. */
export const GOOGLESHEETS_ACTIONS: Readonly<Record<string, AppAction>> = {
  GOOGLESHEETS_SEARCH_SPREADSHEETS: read,
  GOOGLESHEETS_GET_SPREADSHEET_INFO: read,
  GOOGLESHEETS_GET_SHEET_NAMES: read,
  GOOGLESHEETS_VALUES_GET: read,
  GOOGLESHEETS_BATCH_GET: read,
  GOOGLESHEETS_LOOKUP_SPREADSHEET_ROW: read,
  GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND: write("Add rows to a Google Sheet"),
  GOOGLESHEETS_VALUES_UPDATE: write("Change cells in a Google Sheet"),
  GOOGLESHEETS_CREATE_GOOGLE_SHEET1: write("Start a new Google Sheet"),
};

/**
 * QuickBooks: customers, invoices, quotes, payments and the main reports. A new quote or invoice is made in QuickBooks
 * but not sent from it. Sending, payments, refunds, bills and journal entries are left out.
 */
export const QUICKBOOKS_ACTIONS: Readonly<Record<string, AppAction>> = {
  QUICKBOOKS_GET_COMPANY_INFO: read,
  QUICKBOOKS_QUERY_CUSTOMERS: read,
  QUICKBOOKS_READ_CUSTOMER: read,
  QUICKBOOKS_QUERY_INVOICES: read,
  QUICKBOOKS_READ_INVOICE: read,
  QUICKBOOKS_QUERY_ESTIMATES: read,
  QUICKBOOKS_QUERY_PAYMENTS: read,
  QUICKBOOKS_GET_PROFIT_AND_LOSS_REPORT: read,
  QUICKBOOKS_GET_AGED_RECEIVABLES_REPORT: read,
  QUICKBOOKS_GET_REPORT_CASH_FLOW: read,
  QUICKBOOKS_CREATE_CUSTOMER: write("Add a customer to QuickBooks"),
  QUICKBOOKS_CREATE_ESTIMATE: write("Make a quote in QuickBooks"),
  QUICKBOOKS_CREATE_INVOICE: write("Make an invoice in QuickBooks"),
};

/** Only a pause or a restart: Meta also takes DELETED and ARCHIVED here, which are dropped (appArgs). */
const META_STATUS = { status: ["ACTIVE", "PAUSED"] } as const;

/**
 * Meta Ads: accounts, campaigns, ad sets, ads and their results. Changes are a pause or restart and a campaign's
 * budget or name. New campaigns, ads, audiences and deleting are left out.
 */
export const METAADS_ACTIONS: Readonly<Record<string, AppAction>> = {
  METAADS_GET_AD_ACCOUNTS: read,
  METAADS_LIST_CAMPAIGNS: read,
  METAADS_READ_ADSETS: read,
  METAADS_LIST_ADS: read,
  METAADS_GET_OBJECT: read,
  METAADS_GET_INSIGHTS: read,
  METAADS_LIST_AD_CREATIVES: read,
  METAADS_LIST_AD_ACCOUNT_RECOMMENDATIONS: read,
  METAADS_SET_AD_OBJECT_STATUS: { kind: "write", title: "Pause or restart a Meta ad or campaign", allow: META_STATUS },
  METAADS_UPDATE_CAMPAIGN: { kind: "write", title: "Change a Meta campaign's budget or name", allow: META_STATUS },
};

/**
 * Google Ads: accounts, campaigns and reports (Google's own query language, read only). Changes only update a campaign
 * or its budget (pause, restart, budget); a new campaign or a removal in the same batch is dropped.
 */
export const GOOGLEADS_ACTIONS: Readonly<Record<string, AppAction>> = {
  GOOGLEADS_LIST_ACCESSIBLE_CUSTOMERS: read,
  GOOGLEADS_LIST_SUB_ACCOUNTS: read,
  GOOGLEADS_GET_CAMPAIGN_BY_ID: read,
  GOOGLEADS_GET_CAMPAIGN_BY_NAME: read,
  GOOGLEADS_SEARCH_GAQL: read,
  GOOGLEADS_SEARCH_GOOGLE_ADS_FIELDS: read,
  GOOGLEADS_MUTATE_CAMPAIGNS: { kind: "write", title: "Pause, restart or change a Google Ads campaign", updatesOnly: true },
  GOOGLEADS_MUTATE_CAMPAIGN_BUDGETS: { kind: "write", title: "Change a Google Ads budget", updatesOnly: true },
};

/**
 * Facebook Pages: the page, its posts, comments and results. A new post is a draft or scheduled, never live at once.
 * Messages, replies, likes and deleting are left out.
 */
export const FACEBOOK_ACTIONS: Readonly<Record<string, AppAction>> = {
  FACEBOOK_LIST_MANAGED_PAGES: read,
  FACEBOOK_GET_PAGE_DETAILS: read,
  FACEBOOK_GET_PAGE_POSTS: read,
  FACEBOOK_GET_POST: read,
  FACEBOOK_GET_SCHEDULED_POSTS: read,
  FACEBOOK_GET_COMMENTS: read,
  FACEBOOK_GET_PAGE_INSIGHTS: read,
  FACEBOOK_GET_POST_INSIGHTS: read,
  FACEBOOK_CREATE_POST: { kind: "write", title: "Add a draft or scheduled post to Facebook", draft: true },
};

/** Asana: workspaces, projects and tasks; add a task, comment on one or update it. No deleting. */
export const ASANA_ACTIONS: Readonly<Record<string, AppAction>> = {
  ASANA_GET_MULTIPLE_WORKSPACES: read,
  ASANA_GET_WORKSPACE_PROJECTS: read,
  ASANA_GET_SECTIONS_IN_PROJECT: read,
  ASANA_GET_TASKS_FROM_A_PROJECT: read,
  ASANA_SEARCH_TASKS_IN_WORKSPACE: read,
  ASANA_GET_A_TASK: read,
  ASANA_GET_STORIES_FOR_TASK: read,
  ASANA_GET_USERS_FOR_WORKSPACE: read,
  ASANA_CREATE_A_TASK: write("Add a task in Asana"),
  ASANA_CREATE_TASK_COMMENT: write("Comment on a task in Asana"),
  ASANA_UPDATE_A_TASK: write("Update a task in Asana"),
};

/** Trello: boards, lists and cards; add a card, comment, move it to another list or change its due date. No archiving. */
export const TRELLO_ACTIONS: Readonly<Record<string, AppAction>> = {
  TRELLO_GET_MEMBERS_ME: read,
  TRELLO_GET_MEMBERS_BOARDS_BY_ID_MEMBER: read,
  TRELLO_GET_BOARDS_LISTS_BY_ID_BOARD: read,
  TRELLO_GET_BOARDS_CARDS_BY_ID_BOARD: read,
  TRELLO_GET_CARDS_BY_ID_CARD: read,
  TRELLO_GET_SEARCH: read,
  TRELLO_ADD_CARDS: write("Add a card in Trello"),
  TRELLO_ADD_CARDS_ACTIONS_COMMENTS_BY_ID_CARD: write("Comment on a card in Trello"),
  TRELLO_UPDATE_CARDS_ID_LIST_BY_ID_CARD: write("Move a card to another list in Trello"),
  TRELLO_UPDATE_CARDS_DUE_BY_ID_CARD: write("Change a card's due date in Trello"),
};

/** Linear: teams, projects and issues; add an issue, comment on one or update it. No archiving or deleting. */
export const LINEAR_ACTIONS: Readonly<Record<string, AppAction>> = {
  LINEAR_LIST_LINEAR_TEAMS: read,
  LINEAR_LIST_LINEAR_PROJECTS: read,
  LINEAR_LIST_LINEAR_STATES: read,
  LINEAR_LIST_LINEAR_USERS: read,
  LINEAR_LIST_LINEAR_ISSUES: read,
  LINEAR_SEARCH_ISSUES: read,
  LINEAR_GET_LINEAR_ISSUE: read,
  LINEAR_CREATE_LINEAR_ISSUE: write("Add an issue in Linear"),
  LINEAR_CREATE_LINEAR_COMMENT: write("Comment on an issue in Linear"),
  LINEAR_UPDATE_ISSUE: write("Update an issue in Linear"),
};

/**
 * Google Meet: finished calls and their transcripts, read only. Meet writes a transcript when someone on the call turns
 * transcription on (Google Workspace plans).
 */
export const GOOGLEMEET_ACTIONS: Readonly<Record<string, AppAction>> = {
  GOOGLEMEET_LIST_CONFERENCE_RECORDS: read,
  GOOGLEMEET_GET_CONFERENCE_RECORD_BY_NAME: read,
  GOOGLEMEET_GET_TRANSCRIPTS_BY_CONFERENCE_RECORD_ID: read,
  GOOGLEMEET_LIST_TRANSCRIPT_ENTRIES: read,
  GOOGLEMEET_LIST_PARTICIPANTS: read,
};

/** Zoom: cloud recordings and their transcripts, read only. Zoom writes one when cloud recording and audio transcripts are on. */
export const ZOOM_ACTIONS: Readonly<Record<string, AppAction>> = {
  ZOOM_LIST_ALL_RECORDINGS: read,
  ZOOM_GET_MEETING_RECORDINGS: read,
  ZOOM_GET_MEETING_TRANSCRIPT: read,
  ZOOM_GET_PAST_MEETING_PARTICIPANTS: read,
  ZOOM_GET_A_MEETING: read,
};

export const APPS: AppEntry[] = [
  { ...oauth("gmail"), name: "Gmail", group: "mail", blurb: "Read and answer your email, and send what you approve.", forAgents: ["sales", "support", "forms", "email"] },
  { ...oauth("outlook"), name: "Outlook", group: "mail", blurb: "Read and answer your email, and send what you approve.", forAgents: ["sales", "support", "forms", "email"] },
  { ...oauth("googlecalendar"), name: "Google Calendar", group: "calendar", blurb: "See when you're free and add the meetings you approve.", forAgents: ["forms", "sales"] },
  { ...oauth("calendly"), name: "Calendly", group: "calendar", blurb: "See your bookings and share your booking links.", forAgents: ["forms", "sales"] },
  { ...ownApp("googlemeet"), name: "Google Meet", group: "meetings", blurb: "Turn your call transcripts into notes, to-dos and a follow-up email.", forAgents: ["forms"], actions: GOOGLEMEET_ACTIONS },
  { ...oauth("zoom"), name: "Zoom", group: "meetings", blurb: "Turn your recorded calls into notes, to-dos and a follow-up email.", forAgents: ["forms"], actions: ZOOM_ACTIONS },
  { ...oauth("hubspot"), name: "HubSpot", group: "crm", blurb: "Look up contacts and deals, and keep them up to date.", forAgents: ["sales"] },
  { ...oauth("pipedrive"), name: "Pipedrive", group: "crm", blurb: "Look up contacts and deals, and keep them up to date.", forAgents: ["sales"] },
  { ...oauth("salesforce"), name: "Salesforce", group: "crm", blurb: "Look up leads and opportunities, and keep them up to date.", forAgents: ["sales"] },
  { ...oauth("slack"), name: "Slack", group: "chat", blurb: "Read your channels and post the updates you approve.", forAgents: ["support"] },
  { ...oauth("zendesk"), name: "Zendesk", group: "support", blurb: "Read your tickets and send the replies you approve.", forAgents: ["support"] },
  { ...ownApp("help_scout"), name: "Help Scout", group: "support", blurb: "Read your conversations and send the replies you approve.", forAgents: ["support"] },
  { ...oauth("notion"), name: "Notion", group: "files", blurb: "Read your notes and docs, and add the pages you approve.", forAgents: ["support"], actions: NOTION_ACTIONS },
  { ...oauth("googledrive"), name: "Google Drive", group: "files", blurb: "Find and read your files, and add the documents you approve.", forAgents: ["support"], actions: GOOGLEDRIVE_ACTIONS },
  { ...oauth("googlesheets"), name: "Google Sheets", group: "files", blurb: "Read your sheets, and add the rows you approve.", forAgents: ["sales"], actions: GOOGLESHEETS_ACTIONS },
  { ...oauth("asana"), name: "Asana", group: "projects", blurb: "See your projects and tasks, and add the tasks you approve.", forAgents: ["forms"], actions: ASANA_ACTIONS },
  { ...oauth1("trello"), name: "Trello", group: "projects", blurb: "See your boards and cards, and add the cards you approve.", forAgents: ["forms"], actions: TRELLO_ACTIONS },
  { ...oauth("linear"), name: "Linear", group: "projects", blurb: "See your issues, and add the issues you approve.", forAgents: ["forms"], actions: LINEAR_ACTIONS },
  { ...oauth("quickbooks"), name: "QuickBooks", group: "books", blurb: "Read your invoices and reports, and make the quotes and invoices you approve.", forAgents: ["sales"], actions: QUICKBOOKS_ACTIONS },
  { ...oauth("metaads"), name: "Meta Ads", group: "ads", blurb: "Read how your ads are doing, and pause or change the ones you approve.", forAgents: ["social"], actions: METAADS_ACTIONS },
  { ...oauth("googleads"), name: "Google Ads", group: "ads", blurb: "Read how your ads are doing, and pause or change the ones you approve.", forAgents: ["social"], actions: GOOGLEADS_ACTIONS },
  { ...oauth("facebook"), name: "Facebook", group: "ads", blurb: "Read your Page and its results, and add the posts you approve.", forAgents: ["social"], actions: FACEBOOK_ACTIONS },
];

/** What the team does with an app of beta.ts, by its group. */
const BETA_BLURB: Readonly<Record<AppGroup, string>> = {
  mail: "Look up messages and contacts, and prepare new ones.",
  calendar: "Check bookings and times, and add the ones you approve.",
  meetings: "Find calls and what was said on them.",
  crm: "Look up customers and deals, and keep them up to date.",
  chat: "Read messages and calls, and prepare replies.",
  support: "Read tickets, and prepare replies and updates.",
  files: "Find files and notes, and add new ones.",
  projects: "Follow tasks, and add or update them.",
  books: "Look up invoices and expenses, and prepare new ones.",
  sell: "Look up orders, products and customers.",
  marketing: "Read results, and prepare what goes out next.",
  ads: "Read how your ads are doing.",
  data: "Look up numbers and records, and report on them.",
  code: "Look things up and ask for changes.",
  design: "Find designs and content, and prepare new ones.",
  forms: "Read answers and sign-ups.",
  people: "Look up people, jobs and hours.",
  ai: "Put this tool to work from your chat.",
  other: "Look things up, and make the changes you approve.",
};

/** Every app a customer can connect: the ones above, Composio's one-click apps (more.ts), then all the rest (beta.ts). */
export const ALL_APPS: AppEntry[] = [
  ...APPS,
  ...MORE.map((a): AppEntry => ({ ...oauth(a.toolkit), ...a, forAgents: [], more: true })),
  ...BETA.map((a): AppEntry => ({ ...a, blurb: BETA_BLURB[a.group], forAgents: [], more: true, beta: true })),
];

export const TOOLKITS: Readonly<Record<string, AppEntry>> = Object.fromEntries(ALL_APPS.map((a) => [a.toolkit, a]));
export const isToolkit = (v: unknown): boolean => typeof v === "string" && Object.hasOwn(TOOLKITS, v);
/** An app on the Apps page. */
export const isAppId = (v: unknown): boolean => isToolkit(v);
export const appName = (toolkit: string) => (Object.hasOwn(TOOLKITS, toolkit) ? TOOLKITS[toolkit].name : toolkit);
/** True for an app in an `extra` group: a teammate uses it when it's there and is never told to connect it. */
export const isExtra = (id: string): boolean => GROUPS.some((g) => g.extra && g.id === groupOf(id));
/** The app's group on the Apps page. */
export const groupOf = (id: string): AppGroup | undefined => (Object.hasOwn(TOOLKITS, id) ? TOOLKITS[id].group : undefined);
/** The listed action, for an app that lists its actions. Undefined for one that doesn't, or an action it leaves out. */
export function appAction(toolkit: string, slug: string): AppAction | undefined {
  const list = TOOLKITS[toolkit]?.actions;
  return list && Object.hasOwn(list, slug) ? list[slug] : undefined;
}
/** True when an action's inputs put something live: published true, or a time to go live. */
export const publishes = (args: Record<string, unknown>) => args.published === true || (typeof args.published_at === "string" && args.published_at.trim() !== "");

/**
 * The approval card's title for a change: the app's own words for it (its publish words when the inputs put it
 * live), or the action's name and the app.
 */
export function changeTitle(toolkit: string, slug: string, name: string, args: Record<string, unknown> = {}): string {
  const a = appAction(toolkit, slug);
  if (a?.kind !== "write") return `${name} (${appName(toolkit)})`.slice(0, 200);
  return (a.publish && publishes(args) ? a.publish : a.title).slice(0, 200);
}

/**
 * The inputs an action really runs with. A `draft` action makes something new unpublished: published is false and
 * there is no time to go live, whatever the model or an edited approval asked. Run when the change is saved for
 * approval and again right before it runs.
 */
export function appArgs(toolkit: string, slug: string, args: Record<string, unknown>): Record<string, unknown> {
  const a = appAction(toolkit, slug);
  if (a?.kind !== "write" || (!a.draft && !a.allow && !a.updatesOnly)) return args;
  const kept = allowedOnly(args, a.allow);
  const out = a.updatesOnly ? updatesOnly(kept) : kept;
  if (!a.draft) return out;
  const { published_at: _when, ...rest } = out;
  void _when;
  return { ...rest, published: false };
}

/** The inputs without any whose value isn't one the action allows (a Meta status of DELETED). */
function allowedOnly(args: Record<string, unknown>, allow: Readonly<Record<string, readonly string[]>> | undefined): Record<string, unknown> {
  if (!allow) return args;
  return Object.fromEntries(Object.entries(args).filter(([k, v]) => !Object.hasOwn(allow, k) || allow[k].includes(String(v))));
}

/** A batch with only its updates: each operation keeps its update and nothing that creates or removes. */
function updatesOnly(args: Record<string, unknown>): Record<string, unknown> {
  const ops = Array.isArray(args.operations) ? args.operations : [];
  const kept = ops
    .filter((o): o is Record<string, unknown> => !!o && typeof o === "object" && (o as Record<string, unknown>).operation_type === "update" && !!(o as Record<string, unknown>).update)
    .map(({ operation_type, update, update_mask }) => ({ operation_type, update, ...(update_mask === undefined ? {} : { update_mask }) }));
  return { ...args, operations: kept };
}
/** Composio's picture of a toolkit. */
export const appLogo = (toolkit: string) => `https://logos.composio.dev/api/${encodeURIComponent(toolkit)}`;

// ─────────────── words ───────────────

export const APP_MESSAGES = {
  off: "Apps aren't set up on the server yet.",
  notYet: (name: string) => `${name} isn't set up on the server yet.`,
  unknown: "That app can't be connected here.",
  adminsOnly: "Only owners and admins can connect and disconnect apps.",
  gone: "That app is already disconnected.",
  expired: "The sign-in link ran out. Try again.",
  denied: (name: string) => `${name} wasn't connected. You can try again any time.`,
  failed: "We couldn't connect that app. Try again.",
  connected: (name: string) => `${name} is connected.`,
} as const;
