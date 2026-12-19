// Answer cards: small interactive pieces a teammate puts under a reply (questions with options, quick replies, a
// table, a chart, a Connect button, a post or email to approve, a goal, a plan, progress). Shaped like the approved
// demo (Outcome Chat). The model asks for one with the show_card tool (src/lib/cardTools.ts) and the goal tools; the
// server checks it here against a strict schema, sends it on the stream as a `card` event and saves it on the message
// (meta.cards), so it shows again after a reload. The screen draws it in src/components/Cards.tsx.
//
// Every card is plain data. Text is kept as text: no HTML, no Markdown, control and direction characters removed,
// and React escapes it on screen. Internal product names never reach the person (hideNames).
//
// Buttons on cards can only do three things: send a message as the person (choices, quick replies, row actions), open a
// page of the app (CARD_LINKS), or decide something a tool already saved for the owner: an approval (post, email,
// quote, doc, invite, ad change and page previews) through POST /api/approvals/:id like the Approvals page, or a
// campaign draft through its Campaigns tab route (campaignRequest). Nothing on a card posts, sends or changes anything
// by itself. A page preview frames only our own renderer's output or a site builder's preview host (previewUrl).
// Pure and shared with the browser.

import { setPath } from "./approvals.ts";
import { AGENTS, agentByGod, isAgentKey, type AgentKey } from "./team.ts";

// ─────────────── names the person never sees ───────────────

/** The services behind the team. Their names never show in cards, replies or prompts. */
export const INTERNAL_NAMES = ["Capybaroar", "Arrowsterr", "Composio", "MoltSets", "DataForSEO"] as const;

const SWAP: [RegExp, string][] = [
  [/capybaroar(?:'s)?/gi, "your social tools"],
  [/arrowsterr(?:'s)?/gi, "your SEO tools"],
  [/composio(?:'s)?/gi, "your apps"],
  [/moltsets(?:'s)?/gi, "lead search"],
  [/data\s?for\s?seo(?:'s)?/gi, "search data"],
];

/** The text with every internal product name swapped for what it does. */
export function hideNames(text: string): string {
  let s = String(text ?? "");
  for (const [re, word] of SWAP) s = s.replace(re, word);
  return s;
}

/** True when the text names one of the services behind the team. */
export const namesInternal = (text: string) => SWAP.some(([re]) => new RegExp(re.source, "i").test(String(text ?? "")));

// ─────────────── the cards ───────────────

/** Kinds that show one teammate's work: leads, a quote, a doc, open times, call notes, a campaign, ads, AI visibility, a page, the morning summary. */
export const WORK_KINDS = ["lead_list", "quote_preview", "doc_preview", "times", "meeting_notes", "campaign_preview", "ad_results", "visibility", "page_preview", "summary"] as const;
export const CARD_KINDS = ["choices", "quick_replies", "table", "chart", "connect", "connect_apps", "post_preview", "email_preview", "goal", "plan", "progress", ...WORK_KINDS] as const;
export type CardKind = (typeof CARD_KINDS)[number];
/**
 * Kinds the show_card tool makes. Goal, plan and progress come from set_goal, set_plan and log_progress. A campaign
 * preview comes only from save_campaign, so it always points at a real draft.
 */
export const SHOW_KINDS = ["choices", "quick_replies", "table", "chart", "connect", "connect_apps", "post_preview", "email_preview", ...WORK_KINDS.filter((k) => k !== "campaign_preview")] as const;
export type ShowKind = (typeof SHOW_KINDS)[number];

export const NETWORKS = ["linkedin", "instagram", "facebook", "x"] as const;
export type Network = (typeof NETWORKS)[number];
export const NETWORK_NAME: Record<Network, string> = { linkedin: "LinkedIn", instagram: "Instagram", facebook: "Facebook", x: "X" };
/** Longest post each look-alike frame takes, as each network allows. */
export const NETWORK_LIMIT: Record<Network, number> = { linkedin: 3000, instagram: 2200, facebook: 5000, x: 280 };

/** Goal metrics. Followers and reach are read from the social results, AI visibility from the SEO tools. */
export const METRICS = ["followers", "reach", "ai_visibility", "other"] as const;
export type Metric = (typeof METRICS)[number];

export type Question = { label: string; options: string[]; multi: boolean; picked: string[] };
export type TableCell = string | number;
export type SendAction = { label: string; message: string };
export type PostItem = { approval_id: number | null; network: Network; text: string; when: string | null; image_text: string | null; index: number };
export type PlanStep = { title: string; agent: AgentKey; note: string | null };
export type Point = { at: string; value: number };

type Base = { id: string; agent: AgentKey; title: string | null; note: string | null };
export type ChoicesCard = Base & { kind: "choices"; questions: Question[]; submit: string };
export type QuickRepliesCard = Base & { kind: "quick_replies"; replies: string[] };
export type TableCard = Base & { kind: "table"; columns: string[]; numeric: boolean[]; rows: { cells: TableCell[]; action: SendAction | null }[]; actions: SendAction[] };
export type ChartCard = Base & { kind: "chart"; type: "line" | "bar"; labels: string[]; values: number[]; unit: string | null };
export type ConnectCard = Base & { kind: "connect"; app: string; text: string };
/** One app on a connect_apps card, with why it helps. */
export type ConnectAppItem = { app: string; why: string };
/** Several apps to connect, each with a short reason, picked with checkboxes (Alexander's connect help). */
export type ConnectAppsCard = Base & { kind: "connect_apps"; apps: ConnectAppItem[]; text: string | null };
export type PostPreviewCard = Base & { kind: "post_preview"; brand: string; posts: PostItem[] };
export type EmailPreviewCard = Base & { kind: "email_preview"; approval_id: number | null; to: string; subject: string; body: string };
export type GoalCard = Base & { kind: "goal"; metric: Metric; lead: string; target: number; unit: string; due: string; step: number };
export type PlanCard = Base & { kind: "plan"; steps: PlanStep[]; go: string };
export type ProgressCard = Base & { kind: "progress"; goal_id: string; lead: string; target: number; unit: string; due: string; start: string; current: number; points: Point[]; status: GoalStatus };

/** Pages of the app a card may link to, by name. Cards never link anywhere else. */
export const CARD_LINKS = {
  approvals: "/approvals",
  meetings: "/meetings",
  leads: "/team/sales",
  campaigns: "/team/email",
  pages: "/team/web",
  visibility: "/team/seo",
  posts: "/team/social",
  calendar: "/team/forms",
  inbox: "/team/support",
  goals: "/team/chief",
} as const;
export type CardLink = keyof typeof CARD_LINKS;
export const LINK_NAMES = Object.keys(CARD_LINKS) as CardLink[];

export type LeadItem = { lead_id: string | null; name: string; role: string | null; company: string | null; why: string; next: string | null; approval_id: number | null };
export type QuoteLine = { item: string; qty: number; price: number; amount: number };
export type TodoItem = { text: string; who: string | null; due: string | null };
export type AdRow = { campaign: string; network: AdNetwork; spend: number; clicks: number; results: number; result_label: string | null; cost_per_result: number | null; trend: number[]; approval_id: number | null; actions: SendAction[] };
export type Competitor = { name: string; score: number };
export type SummaryRow = { label: string; value: string; detail: string | null; action: SendAction | null; link: CardLink | null; icon: SummaryIcon };

export const AD_NETWORKS = ["meta", "google"] as const;
export type AdNetwork = (typeof AD_NETWORKS)[number];
export const AD_NETWORK_NAME: Record<AdNetwork, string> = { meta: "Meta Ads", google: "Google Ads" };
export const DOC_PLACES = ["notion", "googledrive"] as const;
export type DocPlace = (typeof DOC_PLACES)[number];
export const DOC_PLACE_NAME: Record<DocPlace, string> = { notion: "Notion", googledrive: "Google Drive" };
export const BILL_KINDS = ["quote", "invoice"] as const;
/** The apps a card's logo can name, by kind of work. */
export const CALENDAR_APPS = ["googlecalendar", "calendly"] as const;
export const MEETING_APPS = ["googlemeet", "zoom"] as const;
export const MAIL_APPS = ["gmail", "outlook"] as const;
/** The small icon on a summary row. */
export const SUMMARY_ICONS = ["approvals", "leads", "meetings", "visits", "money", "posts", "email", "tasks", "visibility", "chart"] as const;
export type SummaryIcon = (typeof SUMMARY_ICONS)[number];
/** A summary row's icon when the teammate gives none: from its link, else a chart. */
const LINK_ICON: Partial<Record<CardLink, SummaryIcon>> = { approvals: "approvals", meetings: "meetings", leads: "leads", campaigns: "email", posts: "posts", visibility: "visibility", calendar: "meetings", inbox: "email", goals: "chart", pages: "visits" };
export type BillKind = (typeof BILL_KINDS)[number];

export type LeadListCard = Base & { kind: "lead_list"; leads: LeadItem[] };
export type QuotePreviewCard = Base & { kind: "quote_preview"; approval_id: number | null; doc: BillKind; customer: string; lines: QuoteLine[]; total: number; currency: string; due: string | null };
export type DocPreviewCard = Base & { kind: "doc_preview"; approval_id: number | null; doc_title: string; place: DocPlace; body: string };
export type TimesCard = Base & { kind: "times"; zone: string; slots: string[]; approval_id: number | null; app: (typeof CALENDAR_APPS)[number] | null };
export type MeetingNotesCard = Base & { kind: "meeting_notes"; call_title: string; date: string; summary: string; todos: TodoItem[]; app: (typeof MEETING_APPS)[number] | null };
export type CampaignPreviewCard = Base & { kind: "campaign_preview"; campaign_id: string; subject: string; preview_text: string | null; body: string; list: string | null; people: number | null; app: (typeof MAIL_APPS)[number] | null };
export type AdResultsCard = Base & { kind: "ad_results"; currency: string; rows: AdRow[] };
export type VisibilityCard = Base & { kind: "visibility"; score: number; change: number | null; period: string | null; trend: number[]; competitors: Competitor[] };
export type PagePreviewCard = Base & { kind: "page_preview"; approval_id: number | null; page_title: string; changed: string; path: string | null; url: string | null };
export type SummaryCard = Base & { kind: "summary"; rows: SummaryRow[] };
export type WorkCard = LeadListCard | QuotePreviewCard | DocPreviewCard | TimesCard | MeetingNotesCard | CampaignPreviewCard | AdResultsCard | VisibilityCard | PagePreviewCard | SummaryCard;
export type Card = ChoicesCard | QuickRepliesCard | TableCard | ChartCard | ConnectCard | ConnectAppsCard | PostPreviewCard | EmailPreviewCard | GoalCard | PlanCard | ProgressCard | WorkCard;

export type GoalStatus = "on_track" | "needs_you" | "done";
export const GOAL_STATUS_LABEL: Record<GoalStatus, string> = { on_track: "On track", needs_you: "Needs you", done: "Done" };

/** How big a card may get. The server refuses a card past these, saying which limit, so the teammate can fix it. */
export const LIMITS = {
  cardsPerReply: 6,
  title: 80,
  note: 60,
  questions: 4,
  options: 8,
  option: 60,
  label: 120,
  submit: 40,
  replies: [2, 4] as const,
  reply: 60,
  columns: 8,
  rows: 50,
  cell: 200,
  actions: 3,
  message: 500,
  points: [2, 60] as const,
  chartLabel: 24,
  connectText: 160,
  connectApps: 6,
  posts: 10,
  postText: 5000,
  imageText: 80,
  when: 40,
  to: 320,
  subject: 200,
  body: 10_000,
  steps: 8,
  stepTitle: 120,
  stepNote: 80,
  lead: 60,
  unit: 30,
  maxTarget: 1_000_000_000,
  leads: 10,
  why: 240,
  name: 120,
  quoteLines: 20,
  lineItem: 160,
  maxMoney: 100_000_000,
  maxQty: 1_000_000,
  docTitle: 160,
  docBody: 20_000,
  slots: 12,
  slot: 60,
  zone: 60,
  summary: 1500,
  todos: 15,
  todo: 200,
  who: 60,
  previewText: 160,
  campaignBody: 20_000,
  adRows: 10,
  adActions: 2,
  trend: 30,
  maxCount: 1_000_000_000,
  competitors: 5,
  period: 40,
  changed: 400,
  path: 200,
  url: 2000,
  summaryRows: 8,
  value: 40,
  detail: 120,
} as const;

/** A card id: "c_" and 12 letters or digits. Goals and plans keep it (supabase/024_goals.sql). */
export const CARD_ID = /^c_[a-z0-9]{8,32}$/;
export function newCardId(rand: () => string = () => globalThis.crypto.randomUUID()): string {
  return `c_${rand().replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 12).padEnd(12, "0")}`;
}

// ─────────────── checking ───────────────

class Bad extends Error {}
const bad = (path: string, why: string): never => {
  throw new Bad(`${path}: ${why}`);
};

// Control characters (but not new lines and tabs), direction overrides and zero-width characters.
const JUNK = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁠-⁩﻿]/g;

/** Plain text: junk characters out, new lines kept only where allowed, trimmed, internal names swapped. */
export function cleanText(v: string, lines = false): string {
  const s = String(v).replace(/\r\n?/g, "\n").replace(JUNK, "");
  const one = lines ? s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n") : s.replace(/\s+/g, " ");
  return hideNames(one.trim());
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function fields(v: unknown, path: string, allowed: readonly string[]): Record<string, unknown> {
  if (!isObj(v)) bad(path, "must be an object");
  const o = v as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => !allowed.includes(k) && o[k] !== undefined && o[k] !== null);
  if (extra.length) bad(path, `unknown field${extra.length > 1 ? "s" : ""} ${extra.join(", ")}. Allowed: ${allowed.join(", ")}`);
  return o;
}

function text(v: unknown, path: string, max: number, o: { lines?: boolean } = {}): string {
  if (typeof v !== "string" && typeof v !== "number") bad(path, "must be text");
  const s = cleanText(String(v), o.lines);
  if (!s) bad(path, "can't be empty");
  if (s.length > max) bad(path, `is ${s.length} characters, at most ${max}`);
  return s;
}
const maybeText = (v: unknown, path: string, max: number, o: { lines?: boolean } = {}) => (v === undefined || v === null || v === "" ? null : text(v, path, max, o));

function num(v: unknown, path: string, o: { min?: number; max?: number; int?: boolean } = {}): number {
  const n = typeof v === "number" ? v : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : NaN;
  if (!Number.isFinite(n)) bad(path, "must be a number");
  if (o.int && !Number.isInteger(n)) bad(path, "must be a whole number");
  if (o.min !== undefined && n < o.min) bad(path, `must be at least ${o.min}`);
  if (o.max !== undefined && n > o.max) bad(path, `must be at most ${o.max}`);
  return n;
}

function list(v: unknown, path: string, min: number, max: number): unknown[] {
  if (!Array.isArray(v)) bad(path, "must be a list");
  const a = v as unknown[];
  if (a.length < min) bad(path, `needs at least ${min}`);
  if (a.length > max) bad(path, `has ${a.length}, at most ${max}`);
  return a;
}

function oneOf<T extends string>(v: unknown, path: string, options: readonly T[]): T {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (!(options as readonly string[]).includes(s)) bad(path, `must be one of ${options.join(", ")}`);
  return s as T;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar day, "2027-01-31". */
export function isDay(v: unknown): v is string {
  if (typeof v !== "string" || !DAY.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
function day(v: unknown, path: string): string {
  if (!isDay(v)) bad(path, "must be a date like 2027-01-31");
  return v as string;
}

function teammate(v: unknown, path: string, fallback: AgentKey): AgentKey {
  if (v === undefined || v === null || v === "") return fallback;
  const k = isAgentKey(v) ? v : agentByGod(v);
  if (!k) bad(path, "must be a teammate's name, like Leo");
  return k as AgentKey;
}

const approvalRef = (v: unknown, path: string): number | null => (v === undefined || v === null || v === "" ? null : num(v, path, { min: 1, max: Number.MAX_SAFE_INTEGER, int: true }));

const uniq = (xs: string[], path: string) => {
  const seen = new Set<string>();
  for (const x of xs) {
    const k = x.toLowerCase();
    if (seen.has(k)) bad(path, `"${x}" is there twice`);
    seen.add(k);
  }
  return xs;
};

/** A table cell: numbers stay numbers. */
function cell(v: unknown, path: string): TableCell {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) bad(path, "must be a real number");
    return v;
  }
  if (v === null || v === undefined || v === "") return "";
  return text(v, path, LIMITS.cell);
}
/** "1,240", "12.5%", "$80" and "-3" read as numbers, so their column lines up on the right. */
export const looksNumeric = (c: TableCell) => typeof c === "number" || /^[+-]?[$€£]?\d[\d,]*(\.\d+)?\s?(%|k|m)?$/i.test(String(c).trim());

function sendAction(v: unknown, path: string): SendAction {
  const o = fields(v, path, ["label", "message"]);
  return { label: text(o.label, `${path}.label`, LIMITS.reply), message: text(o.message, `${path}.message`, LIMITS.message) };
}


// ─────────────── checks the work cards share ───────────────

/** Percent scores run from 0 to 100. */
const PERCENT = 100;
/** Money to the cent. */
const CENTS_PER_UNIT = 100;
const cents = (n: number) => Math.round(n * CENTS_PER_UNIT) / CENTS_PER_UNIT;
const money = (v: unknown, path: string) => num(v, path, { min: 0, max: LIMITS.maxMoney });
const count = (v: unknown, path: string) => num(v, path, { min: 0, max: LIMITS.maxCount, int: true });
const maybeNum = <T>(v: unknown, read: (x: unknown) => T): T | null => (v === undefined || v === null || v === "" ? null : read(v));
const maybeList = (v: unknown, path: string, max: number) => (v === undefined || v === null ? [] : list(v, path, 0, max));

// A currency code: three capital letters. Matches "USD" and "EUR"; not "us" or "USD1".
// https://regex101.com/?flavor=javascript&flags=&regex=%5E%5BA-Z%5D%7B3%7D%24&testString=USD
const CURRENCY = /^[A-Z]{3}$/;
function currency(v: unknown, path: string): string {
  if (v === undefined || v === null || v === "") return "USD";
  const c = typeof v === "string" ? v.trim().toUpperCase() : "";
  if (!CURRENCY.test(c)) bad(path, "must be a 3 letter currency code, like USD");
  return c;
}

// A database id. Matches "0b8e5c3a-1f2d-4e5f-8a9b-0c1d2e3f4a5b"; not "42" or "0b8e5c3a1f2d".
// https://regex101.com/?flavor=javascript&flags=i&regex=%5E%5B0-9a-f%5D%7B8%7D-%5B0-9a-f%5D%7B4%7D-%5B0-9a-f%5D%7B4%7D-%5B0-9a-f%5D%7B4%7D-%5B0-9a-f%5D%7B12%7D%24&testString=0b8e5c3a-1f2d-4e5f-8a9b-0c1d2e3f4a5b
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function uuid(v: unknown, path: string): string {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (!UUID_RE.test(s)) bad(path, "must be the id the tool returned");
  return s;
}
const maybeUuid = (v: unknown, path: string) => (v === undefined || v === null || v === "" ? null : uuid(v, path));

/** Site builders' own preview hosts. A page preview frames only these, or our own site renderer. */
export const PREVIEW_HOSTS = ["framer.app", "framer.website", "webflow.io", "myshopify.com", "wordpress.com"] as const;

/** The address when it is a site builder's https preview page, else null. No other host, port or sign-in. */
export function previewUrl(v: unknown): string | null {
  if (typeof v !== "string" || v.length > LIMITS.url) return null;
  let u: URL;
  try {
    u = new URL(v.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  return PREVIEW_HOSTS.some((h) => host.endsWith(`.${h}`)) ? u.toString() : null;
}

/** The site builder a preview link belongs to, by its host, for the card's logo. Null for any other address. */
const BUILDER_HOSTS: [string, string][] = [
  ["framer.app", "framer"],
  ["framer.website", "framer"],
  ["webflow.io", "webflow"],
  ["myshopify.com", "shopify"],
  ["wordpress.com", "wordpress_com"],
];
export function builderOf(url: string | null): string | null {
  const ok = previewUrl(url);
  if (!ok) return null;
  const host = new URL(ok).hostname;
  return BUILDER_HOSTS.find(([h]) => host.endsWith(`.${h}`))?.[1] ?? null;
}

// A page's path on our own site builder. Matches "/", "/about" and "/teeth-whitening"; not "about" or "/About".
// https://regex101.com/?flavor=javascript&flags=&regex=%5E%5C%2F%5Ba-z0-9%5C-%2F%5D%2A%24&testString=%2Fteeth-whitening
const SITE_PATH = /^\/[a-z0-9\-/]*$/;
function sitePath(v: unknown, path: string): string {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (!SITE_PATH.test(s) || s.length > LIMITS.path || s.includes("//")) bad(path, "must be a page's path on the site, like / or /about");
  return s;
}

const maybeOneOf = <T extends string>(v: unknown, path: string, options: readonly T[]): T | null => (v === undefined || v === null || v === "" ? null : oneOf(v, path, options));
const link = (v: unknown, path: string): CardLink | null => (v === undefined || v === null || v === "" ? null : oneOf(v, path, LINK_NAMES));

/** A short list of numbers for a small trend line. */
const trend = (v: unknown, path: string) => maybeList(v, path, LIMITS.trend).map((x, i) => num(x, `${path}[${i}]`, { min: -LIMITS.maxMoney, max: LIMITS.maxMoney }));

/** Cost per result: the one given, or spend over results when there are results. */
export const costPer = (spend: number, results: number, given: number | null) => given ?? (results > 0 ? cents(spend / results) : null);

/** A quote's line: amount is qty times price unless given. */
function quoteLine(v: unknown, path: string): QuoteLine {
  const f = fields(v, path, ["item", "qty", "price", "amount"]);
  const qty = f.qty === undefined || f.qty === null ? 1 : num(f.qty, `${path}.qty`, { min: 0, max: LIMITS.maxQty });
  const price = money(f.price ?? f.amount, `${path}.price`);
  const amount = f.amount === undefined || f.amount === null ? cents(qty * price) : money(f.amount, `${path}.amount`);
  return { item: text(f.item, `${path}.item`, LIMITS.lineItem), qty, price, amount };
}

// One reader per kind. Each gets the card's fields (without kind) and returns the card's own part.
type Reader = (o: Record<string, unknown>, agent: AgentKey) => Omit<Card, keyof Base>;
// agent is always the teammate showing it (readCard's own argument), and a table's numeric columns are worked out
// again, so a saved card reads back as it was.
const COMMON = ["kind", "id", "title", "note", "agent"];

const READERS: Record<CardKind, { fields: string[]; read: Reader }> = {
  choices: {
    fields: ["questions", "submit"],
    read: (o) => ({
      kind: "choices",
      questions: list(o.questions, "questions", 1, LIMITS.questions).map((q, i) => {
        const p = `questions[${i}]`;
        const f = fields(q, p, ["label", "options", "multi", "picked"]);
        const options = uniq(list(f.options, `${p}.options`, 2, LIMITS.options).map((x, j) => text(x, `${p}.options[${j}]`, LIMITS.option)), `${p}.options`);
        const multi = f.multi === true;
        const wanted = f.picked === undefined || f.picked === null ? [] : (Array.isArray(f.picked) ? f.picked : [f.picked]).map((x, j) => text(x, `${p}.picked[${j}]`, LIMITS.option));
        const picked = options.filter((x) => wanted.some((w) => w.toLowerCase() === x.toLowerCase())).slice(0, multi ? options.length : 1);
        return { label: text(f.label, `${p}.label`, LIMITS.label), options, multi, picked };
      }),
      submit: maybeText(o.submit, "submit", LIMITS.submit) ?? "Send",
    }),
  },
  quick_replies: {
    fields: ["replies"],
    read: (o) => ({ kind: "quick_replies", replies: uniq(list(o.replies, "replies", LIMITS.replies[0], LIMITS.replies[1]).map((x, i) => text(x, `replies[${i}]`, LIMITS.reply)), "replies") }),
  },
  table: {
    fields: ["columns", "rows", "actions", "numeric"],
    read: (o) => {
      const columns = list(o.columns, "columns", 1, LIMITS.columns).map((x, i) => text(x, `columns[${i}]`, LIMITS.option));
      const rows = list(o.rows, "rows", 1, LIMITS.rows).map((r, i) => {
        const p = `rows[${i}]`;
        const f = Array.isArray(r) ? { cells: r } : fields(r, p, ["cells", "action"]);
        const cells = list(f.cells, `${p}.cells`, columns.length, columns.length).map((c, j) => cell(c, `${p}.cells[${j}]`));
        return { cells, action: f.action ? sendAction(f.action, `${p}.action`) : null };
      });
      const numeric = columns.map((_, j) => rows.every((r) => r.cells[j] === "" || looksNumeric(r.cells[j])) && rows.some((r) => r.cells[j] !== ""));
      const actions = o.actions === undefined || o.actions === null ? [] : list(o.actions, "actions", 0, LIMITS.actions).map((a, i) => sendAction(a, `actions[${i}]`));
      return { kind: "table", columns, numeric, rows, actions };
    },
  },
  chart: {
    fields: ["type", "labels", "values", "unit"],
    read: (o) => {
      const labels = list(o.labels, "labels", LIMITS.points[0], LIMITS.points[1]).map((x, i) => text(x, `labels[${i}]`, LIMITS.chartLabel));
      const values = list(o.values, "values", labels.length, labels.length).map((x, i) => num(x, `values[${i}]`, { min: -1e12, max: 1e12 }));
      return { kind: "chart", type: o.type === undefined ? "line" : oneOf(o.type, "type", ["line", "bar"] as const), labels, values, unit: maybeText(o.unit, "unit", LIMITS.unit) };
    },
  },
  connect: {
    fields: ["app", "text"],
    read: (o) => {
      const app = typeof o.app === "string" ? o.app.trim().toLowerCase() : "";
      if (!app) bad("app", "must name the app");
      return { kind: "connect", app, text: text(o.text, "text", LIMITS.connectText) };
    },
  },
  connect_apps: {
    fields: ["apps", "text"],
    read: (o) => {
      const apps = list(o.apps, "apps", 1, LIMITS.connectApps).map((x, i) => {
        const p = `apps[${i}]`;
        const f = fields(x, p, ["app", "why"]);
        const app = typeof f.app === "string" ? f.app.trim().toLowerCase() : "";
        if (!app) bad(`${p}.app`, "must name the app");
        return { app, why: text(f.why, `${p}.why`, LIMITS.connectText) };
      });
      uniq(apps.map((a) => a.app), "apps");
      return { kind: "connect_apps", apps, text: maybeText(o.text, "text", LIMITS.connectText) };
    },
  },
  post_preview: {
    fields: ["brand", "posts"],
    read: (o) => ({
      kind: "post_preview",
      brand: maybeText(o.brand, "brand", LIMITS.title) ?? "",
      posts: list(o.posts, "posts", 1, LIMITS.posts).map((x, i) => {
        const p = `posts[${i}]`;
        const f = fields(x, p, ["approval_id", "network", "text", "when", "image_text", "index"]);
        const network = oneOf(f.network, `${p}.network`, NETWORKS);
        return {
          approval_id: approvalRef(f.approval_id, `${p}.approval_id`),
          network,
          text: text(f.text, `${p}.text`, Math.min(LIMITS.postText, NETWORK_LIMIT[network]), { lines: true }),
          when: maybeText(f.when, `${p}.when`, LIMITS.when),
          image_text: maybeText(f.image_text, `${p}.image_text`, LIMITS.imageText),
          index: f.index === undefined || f.index === null ? 0 : num(f.index, `${p}.index`, { min: 0, max: 24, int: true }),
        };
      }),
    }),
  },
  email_preview: {
    fields: ["approval_id", "to", "subject", "body"],
    read: (o) => ({
      kind: "email_preview",
      approval_id: approvalRef(o.approval_id, "approval_id"),
      to: text(o.to, "to", LIMITS.to),
      subject: text(o.subject, "subject", LIMITS.subject),
      body: text(o.body, "body", LIMITS.body, { lines: true }),
    }),
  },
  goal: {
    fields: ["metric", "lead", "target", "unit", "due", "step"],
    read: (o) => {
      const target = num(o.target, "target", { min: 0.01, max: LIMITS.maxTarget });
      return {
        kind: "goal",
        metric: o.metric === undefined ? "other" : oneOf(o.metric, "metric", METRICS),
        lead: text(o.lead, "lead", LIMITS.lead),
        target,
        unit: text(o.unit, "unit", LIMITS.unit),
        due: day(o.due, "due"),
        step: o.step === undefined || o.step === null ? stepFor(target) : num(o.step, "step", { min: 0.01, max: LIMITS.maxTarget }),
      };
    },
  },
  plan: {
    fields: ["steps", "go"],
    read: (o, agent) => ({
      kind: "plan",
      steps: list(o.steps, "steps", 1, LIMITS.steps).map((x, i) => {
        const p = `steps[${i}]`;
        const f = fields(x, p, ["title", "owner", "agent", "note"]);
        return { title: text(f.title, `${p}.title`, LIMITS.stepTitle), agent: teammate(f.owner ?? f.agent, `${p}.owner`, agent), note: maybeText(f.note, `${p}.note`, LIMITS.stepNote) };
      }),
      go: maybeText(o.go, "go", LIMITS.submit) ?? "Go",
    }),
  },
  progress: {
    fields: ["goal_id", "lead", "target", "unit", "due", "start", "current", "points", "status"],
    read: (o) => ({
      kind: "progress",
      goal_id: text(o.goal_id, "goal_id", 64),
      lead: text(o.lead, "lead", LIMITS.lead),
      target: num(o.target, "target", { min: 0.01, max: LIMITS.maxTarget }),
      unit: text(o.unit, "unit", LIMITS.unit),
      due: day(o.due, "due"),
      start: day(o.start, "start"),
      current: num(o.current, "current", { min: -LIMITS.maxTarget, max: LIMITS.maxTarget }),
      points: (o.points === undefined ? [] : list(o.points, "points", 0, 200)).map((x, i) => {
        const f = fields(x, `points[${i}]`, ["at", "value"]);
        return { at: day(f.at, `points[${i}].at`), value: num(f.value, `points[${i}].value`, { min: -LIMITS.maxTarget, max: LIMITS.maxTarget }) };
      }),
      status: o.status === undefined ? "on_track" : oneOf(o.status, "status", ["on_track", "needs_you", "done"] as const),
    }),
  },
  lead_list: {
    fields: ["leads"],
    read: (o) => ({
      kind: "lead_list",
      leads: list(o.leads, "leads", 1, LIMITS.leads).map((x, i) => {
        const p = `leads[${i}]`;
        const f = fields(x, p, ["lead_id", "name", "role", "company", "why", "next", "approval_id"]);
        return {
          lead_id: maybeUuid(f.lead_id, `${p}.lead_id`),
          name: text(f.name, `${p}.name`, LIMITS.name),
          role: maybeText(f.role, `${p}.role`, LIMITS.name),
          company: maybeText(f.company, `${p}.company`, LIMITS.name),
          why: text(f.why, `${p}.why`, LIMITS.why),
          next: maybeText(f.next, `${p}.next`, LIMITS.why),
          approval_id: approvalRef(f.approval_id, `${p}.approval_id`),
        };
      }),
    }),
  },
  quote_preview: {
    fields: ["approval_id", "doc", "customer", "lines", "total", "currency", "due"],
    read: (o) => {
      const lines = list(o.lines, "lines", 1, LIMITS.quoteLines).map((x, i) => quoteLine(x, `lines[${i}]`));
      const sum = cents(lines.reduce((t, l) => t + l.amount, 0));
      return {
        kind: "quote_preview",
        approval_id: approvalRef(o.approval_id, "approval_id"),
        doc: o.doc === undefined ? "quote" : oneOf(o.doc, "doc", BILL_KINDS),
        customer: text(o.customer, "customer", LIMITS.name),
        lines,
        total: o.total === undefined || o.total === null ? sum : money(o.total, "total"),
        currency: currency(o.currency, "currency"),
        due: o.due === undefined || o.due === null || o.due === "" ? null : day(o.due, "due"),
      };
    },
  },
  doc_preview: {
    fields: ["approval_id", "doc_title", "place", "body"],
    read: (o) => ({
      kind: "doc_preview",
      approval_id: approvalRef(o.approval_id, "approval_id"),
      doc_title: text(o.doc_title, "doc_title", LIMITS.docTitle),
      place: oneOf(o.place, "place", DOC_PLACES),
      body: text(o.body, "body", LIMITS.docBody, { lines: true }),
    }),
  },
  times: {
    fields: ["zone", "slots", "approval_id", "app"],
    read: (o) => ({
      kind: "times",
      zone: text(o.zone, "zone", LIMITS.zone),
      slots: uniq(list(o.slots, "slots", 1, LIMITS.slots).map((x, i) => text(x, `slots[${i}]`, LIMITS.slot)), "slots"),
      approval_id: approvalRef(o.approval_id, "approval_id"),
      app: maybeOneOf(o.app, "app", CALENDAR_APPS),
    }),
  },
  meeting_notes: {
    fields: ["call_title", "date", "summary", "todos", "app"],
    read: (o) => ({
      kind: "meeting_notes",
      call_title: text(o.call_title, "call_title", LIMITS.docTitle),
      date: day(o.date, "date"),
      summary: text(o.summary, "summary", LIMITS.summary, { lines: true }),
      todos: maybeList(o.todos, "todos", LIMITS.todos).map((x, i) => {
        const p = `todos[${i}]`;
        const f = fields(x, p, ["text", "who", "due"]);
        return { text: text(f.text, `${p}.text`, LIMITS.todo), who: maybeText(f.who, `${p}.who`, LIMITS.who), due: f.due === undefined || f.due === null || f.due === "" ? null : day(f.due, `${p}.due`) };
      }),
      app: maybeOneOf(o.app, "app", MEETING_APPS),
    }),
  },
  campaign_preview: {
    fields: ["campaign_id", "subject", "preview_text", "body", "list", "people", "app"],
    read: (o) => ({
      kind: "campaign_preview",
      campaign_id: uuid(o.campaign_id, "campaign_id"),
      subject: text(o.subject, "subject", LIMITS.subject),
      preview_text: maybeText(o.preview_text, "preview_text", LIMITS.previewText),
      body: text(o.body, "body", LIMITS.campaignBody, { lines: true }),
      list: maybeText(o.list, "list", LIMITS.name),
      people: maybeNum(o.people, (x) => count(x, "people")),
      app: maybeOneOf(o.app, "app", MAIL_APPS),
    }),
  },
  ad_results: {
    fields: ["currency", "rows"],
    read: (o) => ({
      kind: "ad_results",
      currency: currency(o.currency, "currency"),
      rows: list(o.rows, "rows", 1, LIMITS.adRows).map((x, i) => {
        const p = `rows[${i}]`;
        const f = fields(x, p, ["campaign", "network", "spend", "clicks", "results", "result_label", "cost_per_result", "trend", "approval_id", "actions"]);
        const spend = money(f.spend, `${p}.spend`);
        const results = count(f.results ?? 0, `${p}.results`);
        return {
          campaign: text(f.campaign, `${p}.campaign`, LIMITS.name),
          network: oneOf(f.network, `${p}.network`, AD_NETWORKS),
          spend,
          clicks: count(f.clicks ?? 0, `${p}.clicks`),
          results,
          result_label: maybeText(f.result_label, `${p}.result_label`, LIMITS.unit),
          cost_per_result: costPer(spend, results, maybeNum(f.cost_per_result, (v) => money(v, `${p}.cost_per_result`))),
          trend: trend(f.trend, `${p}.trend`),
          approval_id: approvalRef(f.approval_id, `${p}.approval_id`),
          actions: maybeList(f.actions, `${p}.actions`, LIMITS.adActions).map((a, j) => sendAction(a, `${p}.actions[${j}]`)),
        };
      }),
    }),
  },
  visibility: {
    fields: ["score", "change", "period", "trend", "competitors"],
    read: (o) => ({
      kind: "visibility",
      score: num(o.score, "score", { min: 0, max: PERCENT }),
      change: maybeNum(o.change, (v) => num(v, "change", { min: -PERCENT, max: PERCENT })),
      period: maybeText(o.period, "period", LIMITS.period),
      trend: trend(o.trend, "trend").map((v) => Math.max(0, Math.min(PERCENT, v))),
      competitors: maybeList(o.competitors, "competitors", LIMITS.competitors).map((x, i) => {
        const f = fields(x, `competitors[${i}]`, ["name", "score"]);
        return { name: text(f.name, `competitors[${i}].name`, LIMITS.name), score: num(f.score, `competitors[${i}].score`, { min: 0, max: PERCENT }) };
      }),
    }),
  },
  page_preview: {
    fields: ["approval_id", "page_title", "changed", "path", "url"],
    read: (o) => {
      const path = o.path === undefined || o.path === null || o.path === "" ? null : sitePath(o.path, "path");
      const given = o.url === undefined || o.url === null || o.url === "" ? null : o.url;
      const url = given === null ? null : previewUrl(given);
      if (given !== null && !url) bad("url", `must be an https preview link on ${PREVIEW_HOSTS.join(", ")}. For a page on our own site builder, give path instead`);
      if (path === null && url === null) bad("page_preview", "needs path (a page on our own site builder) or url (the site builder's preview link)");
      if (path !== null && url !== null) bad("page_preview", "give path or url, not both");
      return { kind: "page_preview", approval_id: approvalRef(o.approval_id, "approval_id"), page_title: text(o.page_title, "page_title", LIMITS.title), changed: text(o.changed, "changed", LIMITS.changed, { lines: true }), path, url };
    },
  },
  summary: {
    fields: ["rows"],
    read: (o) => ({
      kind: "summary",
      rows: list(o.rows, "rows", 1, LIMITS.summaryRows).map((x, i) => {
        const p = `rows[${i}]`;
        const f = fields(x, p, ["label", "value", "detail", "action", "link", "icon"]);
        const to = link(f.link, `${p}.link`);
        return {
          label: text(f.label, `${p}.label`, LIMITS.option),
          value: text(f.value, `${p}.value`, LIMITS.value),
          detail: maybeText(f.detail, `${p}.detail`, LIMITS.detail),
          action: f.action ? sendAction(f.action, `${p}.action`) : null,
          link: to,
          icon: maybeOneOf(f.icon, `${p}.icon`, SUMMARY_ICONS) ?? (to ? LINK_ICON[to] : undefined) ?? "chart",
        };
      }),
    }),
  },
};

/** The fields a kind takes, besides kind, id, title and note. */
export const kindFields = (k: CardKind) => READERS[k].fields;

export type CardCheck = { ok: true; card: Card } | { ok: false; error: string };

/**
 * Checks a card the model (or a goal tool) asked for and returns it ready to show: known kind, known fields only,
 * every limit kept, text cleaned. `agent` is the teammate showing it. A card without an id gets a new one.
 */
export function readCard(input: unknown, agent: AgentKey, o: { kinds?: readonly CardKind[]; id?: () => string } = {}): CardCheck {
  try {
    if (!isObj(input)) bad("card", "must be an object");
    const raw = input as Record<string, unknown>;
    const kind = oneOf(raw.kind, "kind", o.kinds ?? CARD_KINDS);
    const r = READERS[kind];
    const f = fields(raw, kind, [...COMMON, ...r.fields]);
    const id = typeof f.id === "string" && CARD_ID.test(f.id) ? f.id : newCardId(o.id);
    const card = { id, agent, title: maybeText(f.title, "title", LIMITS.title), note: maybeText(f.note, "note", LIMITS.note), ...r.read(f, agent) } as Card;
    if (JSON.stringify(card).length > 60_000) bad(kind, "is too big. Show fewer rows or shorter text");
    return { ok: true, card };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, error: e.message };
    throw e;
  }
}

/** The cards saved on a message (meta.cards), checked again on the way out. Bad ones are dropped. */
export function storedCards(meta: Record<string, unknown> | null | undefined): Card[] {
  const raw = Array.isArray(meta?.cards) ? (meta.cards as unknown[]) : [];
  const out: Card[] = [];
  for (const c of raw.slice(0, LIMITS.cardsPerReply)) {
    const agent = isObj(c) && isAgentKey(c.agent) ? c.agent : "chief";
    const r = readCard(c, agent);
    if (r.ok && isObj(c) && typeof c.id === "string" && r.card.id === c.id) out.push(r.card);
  }
  return out;
}

// ─────────────── what cards send ───────────────

const noMark = (s: string) => s.replace(/[?:.\s]+$/, "");

/** The person's answer to a choices card, as their next message: "Where should we post: LinkedIn. How often: 3 a week." */
export function choicesText(card: Pick<ChoicesCard, "questions">, picks: string[][]): string {
  return card.questions
    .map((q, i) => {
      const got = q.options.filter((x) => (picks[i] ?? []).includes(x));
      return got.length ? `${noMark(q.label)}: ${got.join(", ")}.` : "";
    })
    .filter(Boolean)
    .join(" ");
}

/** The picks in an answer choicesText wrote, so a reloaded card shows what was sent. Empty lists when it doesn't match. */
export function picksFrom(card: Pick<ChoicesCard, "questions">, answer: string): string[][] {
  return card.questions.map((q) => {
    const head = `${noMark(q.label)}: `;
    const at = answer.indexOf(head);
    if (at < 0) return [];
    const rest = answer.slice(at + head.length);
    // The picks run to the next question's start, or the end.
    const next = card.questions.map((x) => rest.indexOf(` ${noMark(x.label)}: `)).filter((n) => n >= 0);
    const part = rest.slice(0, next.length ? Math.min(...next) : undefined).replace(/\.\s*$/, "");
    const said = part.split(", ").map((s) => s.trim());
    return q.options.filter((x) => said.includes(x));
  });
}

/** True when every question has at least one pick, so the card can be sent. */
export const choicesReady = (card: Pick<ChoicesCard, "questions">, picks: string[][]) => card.questions.every((_, i) => (picks[i] ?? []).length > 0);

/** Picking an option: one per question, or several when the question allows it. */
export function togglePick(q: Pick<Question, "multi">, current: string[], option: string): string[] {
  if (!q.multi) return [option];
  return current.includes(option) ? current.filter((x) => x !== option) : [...current, option];
}

// ─────────────── approving from a card ───────────────

/** The request that decides an approval from a card. Always the approvals route, never the product itself. */
export function approvalRequest(workspaceId: string, approvalId: number, action: "approve" | "deny", input?: Record<string, unknown> | null): { path: string; body: Record<string, unknown> } {
  return { path: `/api/approvals/${approvalId}`, body: { workspaceId, action, ...(action === "approve" && input ? { input } : {}) } };
}

const isPostList = (v: unknown): v is Record<string, unknown>[] => Array.isArray(v) && v.every(isObj);

/** The approval's details with one post's words changed (create_posts: posts[index].text, and its own channel words). */
export function postInputWith(input: Record<string, unknown>, index: number, words: string): Record<string, unknown> {
  const posts = isPostList(input.posts) ? input.posts : null;
  if (!posts || !posts[index]) return setPath(input, ["text"], words);
  let next = setPath(input, ["posts", index, "text"], words);
  const own = posts[index].channel_text;
  if (isObj(own)) for (const k of Object.keys(own)) next = setPath(next, ["posts", index, "channel_text", k], words);
  return next;
}

/** The post's words as they will go out: posts[index].text, or a top-level text. */
export function postWords(input: Record<string, unknown> | null | undefined, index = 0): string | null {
  const posts = input && isPostList(input.posts) ? input.posts : null;
  const t = posts ? posts[index]?.text : input?.text;
  return typeof t === "string" ? t : null;
}

const TO_KEYS = ["recipient_email", "to", "to_email", "recipient", "email"];
const SUBJECT_KEYS = ["subject"];
const BODY_KEYS = ["body", "message_body", "message", "text", "content"];
const firstKey = (input: Record<string, unknown>, keys: string[]) => keys.find((k) => typeof input[k] === "string" || Array.isArray(input[k]));

/** An email approval's to, subject and body, from wherever the app's action keeps them. Missing ones are null. */
export function emailWords(input: Record<string, unknown> | null | undefined): { to: string | null; subject: string | null; body: string | null } {
  const get = (keys: string[]) => {
    const k = input ? firstKey(input, keys) : undefined;
    const v = k ? input![k] : null;
    return Array.isArray(v) ? v.filter((x) => typeof x === "string").join(", ") || null : typeof v === "string" && v.trim() ? v : null;
  };
  return { to: get(TO_KEYS), subject: get(SUBJECT_KEYS), body: get(BODY_KEYS) };
}

/** An email approval's details with the edited to, subject and body put where the app's action reads them. */
export function emailInputWith(input: Record<string, unknown>, e: { to: string; subject: string; body: string }): Record<string, unknown> {
  let next = { ...input };
  const to = firstKey(input, TO_KEYS);
  if (to) next = setPath(next, [to], Array.isArray(input[to]) ? e.to.split(/\s*,\s*/).filter(Boolean) : e.to);
  next = setPath(next, [firstKey(input, SUBJECT_KEYS) ?? "subject"], e.subject);
  next = setPath(next, [firstKey(input, BODY_KEYS) ?? "body"], e.body);
  return next;
}


// ─────────────── quotes and docs saved for approval ───────────────

const pick = (o: Record<string, unknown> | null | undefined, keys: string[]): unknown => (o ? keys.map((k) => o[k]).find((v) => v !== undefined && v !== null && v !== "") : undefined);
const asObj = (v: unknown): Record<string, unknown> | null => (isObj(v) ? v : null);
const asNum = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const asText = (v: unknown): string | null => {
  if (typeof v === "number") return String(v);
  return typeof v === "string" && v.trim() ? v.trim() : null;
};

/**
 * A QuickBooks quote or invoice approval's customer, lines, total and due date, from QuickBooks's own fields
 * (CustomerRef, Line with SalesItemLineDetail, DueDate) or plain ones (customer, line_items, due_date). Null without
 * lines, so the card keeps what the teammate gave.
 */
export function quoteWords(input: Record<string, unknown> | null | undefined): { customer: string | null; lines: QuoteLine[]; total: number | null; due: string | null; currency: string | null } | null {
  const raw = pick(input, ["Line", "line_items", "lines", "items"]);
  if (!Array.isArray(raw)) return null;
  const lines = raw.filter(isObj).flatMap((l): QuoteLine[] => {
    const detail = asObj(pick(l, ["SalesItemLineDetail", "sales_item_line_detail"]));
    const qty = asNum(pick(l, ["Qty", "qty", "quantity"])) ?? asNum(pick(detail, ["Qty", "qty"])) ?? 1;
    const price = asNum(pick(l, ["UnitPrice", "unit_price", "price", "rate"])) ?? asNum(pick(detail, ["UnitPrice", "unit_price"]));
    const amount = asNum(pick(l, ["Amount", "amount"])) ?? (price === null ? null : qty * price);
    const item = asText(pick(l, ["Description", "description", "item", "name"])) ?? asText(pick(asObj(pick(detail, ["ItemRef", "item_ref"])), ["name", "value"]));
    if (amount === null || !item) return [];
    return [{ item, qty, price: price ?? (qty ? amount / qty : amount), amount: cents(amount) }];
  });
  if (!lines.length) return null;
  const customerRef = asObj(pick(input, ["CustomerRef", "customer_ref"]));
  const due = asText(pick(input, ["DueDate", "due_date", "ExpirationDate", "expiration_date"]));
  return {
    customer: asText(pick(customerRef, ["name"])) ?? asText(pick(input, ["customer_name", "customer", "CustomerName"])),
    lines,
    total: asNum(pick(input, ["TotalAmt", "total", "total_amount"])),
    due: due && isDay(due.slice(0, DAY_CHARS)) ? due.slice(0, DAY_CHARS) : null,
    currency: asText(pick(asObj(pick(input, ["CurrencyRef", "currency_ref"])), ["value"])) ?? asText(pick(input, ["currency"])),
  };
}
/** "2027-01-31" out of a longer date and time. */
const DAY_CHARS = 10;

const DOC_TITLE_KEYS = ["title", "file_name", "name"];
const DOC_BODY_KEYS = ["markdown", "content", "text_content", "text", "body"];

/** The words of Notion's content blocks ({ content } or { text } each), one block a line, or null. */
const blockWords = (v: unknown): string | null => {
  if (!Array.isArray(v)) return null;
  const lines = v.filter(isObj).map((b) => asText(pick(b, ["content", "text"]))).filter((x): x is string => x !== null);
  return lines.length ? lines.join("\n") : null;
};

/**
 * A Notion page's or Google Drive document's title and words, from wherever the app's action keeps them (Notion's
 * content_blocks too). Missing ones are null.
 */
export function docWords(input: Record<string, unknown> | null | undefined): { title: string | null; body: string | null } {
  const at = (keys: string[]) => {
    const k = input ? keys.find((x) => typeof input[x] === "string" && (input[x] as string).trim()) : undefined;
    return k ? (input![k] as string) : null;
  };
  return { title: at(DOC_TITLE_KEYS), body: at(DOC_BODY_KEYS) ?? blockWords(input?.content_blocks) };
}

// ─────────────── campaigns ───────────────

/**
 * The request a campaign card makes: the same as the Campaigns tab's buttons. schedule approves the draft and sends it
 * now from the owner's inbox; test sends it only to the signed-in person.
 */
export function campaignRequest(workspaceId: string, campaignId: string, action: "schedule" | "test"): { path: string; body: Record<string, unknown> } {
  return { path: "/api/work/email", body: { workspaceId, action, campaignId } };
}

// ─────────────── what work cards send ───────────────

/** Tapping an open time. */
// Dots and spaces at the end. Matches the ". " in "Tue 10 AM. "; not the dot in "10.30".
// https://regex101.com/?flavor=javascript&flags=&regex=%5B.%5Cs%5D%2B%24&testString=Tue%2010%20AM.%20
const END_DOTS = /[.\s]+$/;
export const bookText = (slot: string, zone: string) => `Book ${slot.replace(END_DOTS, "")} (${zone}).`;
/** A lead's Write button. */
export const writeToText = (l: Pick<LeadItem, "name" | "company">) => `Write to ${l.name}${l.company ? ` at ${l.company}` : ""}.`;
/** Meeting notes' follow-up button. */
export const followUpText = (title: string) => `Draft the follow-up email for "${title}".`;
/** A page preview's Edit button. */
export const editPageText = (title: string) => `I want to change the ${title} page.`;

// ─────────────── goals ───────────────

/** A stepper's step for a target: about a sixth of it, on a round number (1, 5, 10, 25, 50, 100, 250, ...). */
export function stepFor(target: number): number {
  const want = Math.max(1, Math.abs(target) / 6);
  for (let k = 0; k < 10; k++) for (const m of k === 0 ? [1, 2, 5] : [1, 2.5, 5]) if (m * 10 ** k >= want) return m * 10 ** k;
  return 1e10;
}

/** A date moved by whole months. The end of a month stays the end of a month (Jan 31, Feb 28, Mar 31). */
export function shiftMonths(dayIso: string, months: number): string {
  const [y, m, d] = dayIso.split("-").map(Number);
  const last = (yy: number, mm: number) => new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  const wasLast = d === last(y, m - 1);
  const t = new Date(Date.UTC(y, m - 1 + months, 1));
  const ly = t.getUTCFullYear();
  const lm = t.getUTCMonth();
  const dd = wasLast ? last(ly, lm) : Math.min(d, last(ly, lm));
  return `${ly}-${String(lm + 1).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

/** "Jan 31", or "Jan 31, 2028" when it isn't this year or next January to June. */
export function dayLabel(dayIso: string, now = Date.now()): string {
  const d = new Date(`${dayIso}T12:00:00Z`);
  const months = (d.getTime() - now) / (30.4 * 864e5);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC", ...(months > 10 || months < -2 ? { year: "numeric" } : {}) });
}

/** A number as people read it: 1,240 or 12.5. */
export const numLabel = (n: number) => (Number.isInteger(n) ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { maximumFractionDigits: 1 }));

/** "Grow LinkedIn by 150 followers by Jan 31". */
export const goalSentence = (g: { lead: string; target: number; unit: string; due: string }, now = Date.now()) => `${g.lead} ${numLabel(g.target)} ${g.unit} by ${dayLabel(g.due, now)}`;

/** The person's answer to a goal card's Start. */
export const goalStartText = (g: { lead: string; target: number; unit: string; due: string }, now = Date.now()) => `Start the goal: ${goalSentence(g, now)}.`;

/** The person's answer to a plan's Go, naming the steps they kept, in order. */
export const planGoText = (steps: { title: string; agent: AgentKey }[]) =>
  `Go. Run the plan: ${steps.map((s, i) => `${i + 1}. ${s.title.replace(/[.\s]+$/, "")} (${AGENTS[s.agent].god}).`).join(" ")}`;

/** The meter's words: "12 of 150 followers". */
export const meterText = (current: number, target: number, unit: string) => `${numLabel(Math.max(0, current))} of ${numLabel(target)} ${unit}`;
/** How full the meter is, 0 to 100. */
export const meterPercent = (current: number, target: number) => (target > 0 ? Math.max(0, Math.min(100, (current / target) * 100)) : 0);

/**
 * Where a goal stands: Done once the number is reached (or someone marked it done), Needs you when work waits for the
 * owner (an approval in its chat) or it is well behind the straight line from start to due date, else On track.
 * The first week is never behind.
 */
export function goalStatus(g: { status: string; current: number; target: number; created_at: string; due_date: string }, o: { now?: number; pending?: number } = {}): GoalStatus {
  if (g.status === "done" || g.current >= g.target) return "done";
  if ((o.pending ?? 0) > 0) return "needs_you";
  const now = o.now ?? Date.now();
  const start = Date.parse(g.created_at);
  const end = Date.parse(`${g.due_date}T23:59:59Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || now - start < 7 * 864e5) return "on_track";
  const share = Math.min(1, Math.max(0, (now - start) / Math.max(1, end - start)));
  return g.current < g.target * share * 0.75 ? "needs_you" : "on_track";
}

// ─────────────── charts ───────────────

export type ChartBox = { w: number; h: number; left: number; right: number; top: number; bottom: number };
export const CHART_BOX: ChartBox = { w: 640, h: 180, left: 44, right: 12, top: 14, bottom: 26 };
/** The box for a narrow card (a phone): fewer units across, so the labels stay readable when the chart shrinks. */
export const NARROW_CHART_BOX: ChartBox = { w: 360, h: 190, left: 44, right: 12, top: 14, bottom: 26 };
/** Cards narrower than this many pixels use NARROW_CHART_BOX. */
export const NARROW_CHART_PX = 480;

/** The chart's box for a card this many pixels wide. */
export const chartBoxFor = (width: number): ChartBox => (width > 0 && width < NARROW_CHART_PX ? NARROW_CHART_BOX : CHART_BOX);

/** Show every nth label on the x axis, so they don't run into each other: about 8 across, 4 on a narrow box. */
export const labelEvery = (count: number, box: ChartBox) => Math.max(1, Math.ceil(count / (box.w < 500 ? 4 : 8)));

/** The highest and lowest the y axis shows: from 0 (or below, for negatives) to a little over the top value. */
export function chartRange(values: number[], extra: number[] = []): { min: number; max: number } {
  const all = [...values, ...extra].filter(Number.isFinite);
  const min = Math.min(0, ...all);
  const top = Math.max(...all, min + 1);
  return { min, max: top === min ? min + 1 : top };
}

/** Where each value sits in the chart's box, left to right. */
export function chartPoints(values: number[], range: { min: number; max: number }, box: ChartBox = CHART_BOX): { x: number; y: number }[] {
  const iw = box.w - box.left - box.right;
  const ih = box.h - box.top - box.bottom;
  const n = values.length;
  return values.map((v, i) => ({ x: box.left + (n < 2 ? iw / 2 : (iw * i) / (n - 1)), y: box.top + ih - ((v - range.min) / (range.max - range.min)) * ih }));
}

/** A short summary of a chart for screen readers: "Visits by month, from 12,710 in Jun to 2,493 in Nov." */
export function chartSummary(c: Pick<ChartCard, "labels" | "values" | "unit" | "title">): string {
  const u = c.unit ? ` ${c.unit}` : "";
  const first = `${numLabel(c.values[0])}${u} in ${c.labels[0]}`;
  const last = `${numLabel(c.values[c.values.length - 1])}${u} in ${c.labels[c.labels.length - 1]}`;
  return `${c.title ?? "Chart"}: from ${first} to ${last}.`;
}

// ─────────────── cards in words ───────────────

/** One line per card, for the teammate's own history: what the person saw under the reply. */
export function cardsNote(cards: Card[]): string {
  const one = (c: Card): string => {
    switch (c.kind) {
      case "choices":
        return `[Card: choices. ${c.questions.map((q) => `${q.label} (${q.options.join(", ")})`).join(" ")}]`;
      case "quick_replies":
        return `[Card: quick replies. ${c.replies.join(" | ")}]`;
      case "table":
        return `[Card: table${c.title ? ` "${c.title}"` : ""}, ${c.rows.length} rows: ${c.columns.join(", ")}]`;
      case "chart":
        return `[Card: ${c.type} chart${c.title ? ` "${c.title}"` : ""}. ${c.labels.map((l, i) => `${l} ${c.values[i]}`).join(", ")}]`;
      case "connect":
        return `[Card: connect ${c.app}]`;
      case "connect_apps":
        return `[Card: connect apps. ${c.apps.map((a) => a.app).join(", ")}]`;
      case "post_preview":
        return `[Card: post preview. ${c.posts.map((p) => `${NETWORK_NAME[p.network]} post${p.approval_id ? ` (approval #${p.approval_id})` : ""}`).join(", ")}]`;
      case "email_preview":
        return `[Card: email preview to ${c.to}, "${c.subject}"${c.approval_id ? ` (approval #${c.approval_id})` : ""}]`;
      case "goal":
        return `[Card: goal. ${goalSentence(c)}. Waits for Start.]`;
      case "plan":
        return `[Card: plan. ${c.steps.map((s, i) => `${i + 1}. ${s.title} (${AGENTS[s.agent].god})`).join(" ")} Waits for ${c.go}.]`;
      case "progress":
        return `[Card: progress. ${meterText(c.current, c.target, c.unit)}, ${GOAL_STATUS_LABEL[c.status]}.]`;
      case "lead_list":
        return `[Card: leads. ${c.leads.map((l) => `${l.name}${l.company ? ` (${l.company})` : ""}${l.approval_id ? ` email approval #${l.approval_id}` : ""}`).join(", ")}]`;
      case "quote_preview":
        return `[Card: ${c.doc} for ${c.customer}, ${c.currency} ${numLabel(c.total)}${c.approval_id ? ` (approval #${c.approval_id})` : ""}]`;
      case "doc_preview":
        return `[Card: ${DOC_PLACE_NAME[c.place]} page "${c.doc_title}"${c.approval_id ? ` (approval #${c.approval_id})` : ""}]`;
      case "times":
        return `[Card: open times (${c.zone}). ${c.slots.join(" | ")}]`;
      case "meeting_notes":
        return `[Card: notes for "${c.call_title}" on ${c.date}, ${c.todos.length} to-do${c.todos.length === 1 ? "" : "s"}]`;
      case "campaign_preview":
        return `[Card: campaign "${c.subject}" to ${c.list ?? "everyone"}${c.people !== null ? `, ${numLabel(c.people)} people` : ""} (campaign ${c.campaign_id})]`;
      case "ad_results":
        return `[Card: ad results. ${c.rows.map((r) => `${r.campaign} ${c.currency} ${numLabel(r.spend)} spent, ${numLabel(r.results)} results${r.approval_id ? ` (approval #${r.approval_id})` : ""}`).join("; ")}]`;
      case "visibility":
        return `[Card: AI visibility ${numLabel(c.score)}%${c.change !== null ? `, ${c.change >= 0 ? "+" : ""}${numLabel(c.change)} points` : ""}]`;
      case "page_preview":
        return `[Card: page preview "${c.page_title}"${c.approval_id ? ` (approval #${c.approval_id})` : ""}]`;
      case "summary":
        return `[Card: summary. ${c.rows.map((r) => `${r.label}: ${r.value}`).join("; ")}]`;
    }
  };
  return cards.map(one).join("\n");
}
