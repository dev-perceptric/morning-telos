// A LinkedIn account's limits and state, as Settings, LinkedIn shows them (Omniscient's docs/linkedin-plan.md, "Limits
// and pace"). The database holds each number to the same range (linkedin_set_limits, 043). Shared with the screens.

export type LimitKey = "invites_day" | "invites_week" | "messages_day" | "withdraw_days";
export type Limits = Record<LimitKey, number>;
export type LimitSpec = { key: LimitKey; label: string; min: number; max: number; unit?: string };

const INVITES_DAY_DEFAULT = 15;
const INVITES_DAY_MAX = 25;
const INVITES_WEEK_DEFAULT = 80;
const INVITES_WEEK_MAX = 100;
const MESSAGES_DAY_DEFAULT = 40;
const MESSAGES_DAY_MAX = 80;
const WITHDRAW_DEFAULT_DAYS = 28;
const WITHDRAW_MIN_DAYS = 14;
const WITHDRAW_MAX_DAYS = 60;
const INVITES_DAY = { def: INVITES_DAY_DEFAULT, max: INVITES_DAY_MAX };
const INVITES_WEEK = { def: INVITES_WEEK_DEFAULT, max: INVITES_WEEK_MAX };
const MESSAGES_DAY = { def: MESSAGES_DAY_DEFAULT, max: MESSAGES_DAY_MAX };
const WITHDRAW_DAYS = { def: WITHDRAW_DEFAULT_DAYS, min: WITHDRAW_MIN_DAYS, max: WITHDRAW_MAX_DAYS };

export const LIMIT_SPECS: LimitSpec[] = [
  { key: "invites_day", label: "Invites a day", min: 1, max: INVITES_DAY.max },
  { key: "invites_week", label: "Invites a week", min: 1, max: INVITES_WEEK.max },
  { key: "messages_day", label: "Messages a day", min: 1, max: MESSAGES_DAY.max },
  { key: "withdraw_days", label: "Withdraw invites after", min: WITHDRAW_DAYS.min, max: WITHDRAW_DAYS.max, unit: "days" },
];
export const DEFAULT_LIMITS: Limits = { invites_day: INVITES_DAY.def, invites_week: INVITES_WEEK.def, messages_day: MESSAGES_DAY.def, withdraw_days: WITHDRAW_DAYS.def };

/** Invites start at 5 a day and grow by 2 a day up to the cap (Omniscient's docs/linkedin-plan.md, "Warm-up"). */
export const WARM_START = 5;
export const WARM_STEP = 2;
const DAY_MS = 86_400_000;

/** Today's invite cap for an account that started warming up on `warmFrom` (YYYY-MM-DD), or the full cap. */
export function warmCap(cap: number, warmFrom: string | null, now = Date.now()): number {
  if (!warmFrom) return cap;
  const days = Math.max(0, Math.floor((now - Date.parse(`${warmFrom}T00:00:00Z`)) / DAY_MS));
  return Math.min(cap, WARM_START + WARM_STEP * days);
}

/** A number held to its range; a blank or broken value keeps the old one. */
export function clampLimit(spec: LimitSpec, raw: string, old: number): number {
  const n = Math.round(Number(raw));
  if (!raw.trim() || !Number.isFinite(n)) return old;
  return Math.min(spec.max, Math.max(spec.min, n));
}

export const limitsOf = (v: unknown): Limits => ({ ...DEFAULT_LIMITS, ...((v && typeof v === "object" ? v : {}) as Partial<Limits>) });

export type AccountStatus = "live" | "reconnect" | "paused" | "restricted" | "off";
/** The tag's color class in mt.css: green is fine, clay is warming up, amber is waiting, red needs the owner, plain is off. */
export type StatusTone = "green" | "clay" | "amber" | "red" | "";
export type StatusLook = { label: string; tone: StatusTone; paused?: string };

/** The tag for an account: Connected, Warming up, Invites paused, Connect again, Paused or Restricted. */
export function statusLook(a: { status: AccountStatus; warm_from: string | null; invites_paused_until: string | null; limits: unknown }, now = Date.now()): StatusLook {
  if (a.status === "reconnect") return { label: "Connect again", tone: "red" };
  if (a.status === "restricted") return { label: "Restricted", tone: "red" };
  if (a.status === "paused") return { label: "Paused", tone: "" };
  if (a.status === "off") return { label: "Not connected", tone: "" };
  if (a.invites_paused_until && Date.parse(a.invites_paused_until) > now) return { label: "Invites paused", tone: "amber", paused: a.invites_paused_until };
  const cap = limitsOf(a.limits).invites_day;
  return warmCap(cap, a.warm_from, now) < cap ? { label: "Warming up", tone: "clay" } : { label: "Connected", tone: "green" };
}

/** Pending invites past which Settings, LinkedIn warns: LinkedIn limits accounts with many unanswered invites. */
export const PENDING_WARN = 200;

/** The bar on every page for the person whose LinkedIn needs them (src/components/LinkedInBanner.tsx). Null when it doesn't. */
export function linkedinBannerText(status: string | null | undefined): string | null {
  if (status === "restricted") return "LinkedIn asked for a security check on your account. Open LinkedIn, finish the check, then connect it again in Settings.";
  if (status === "reconnect") return "LinkedIn signed you out. Connect it again in Settings so LinkedIn replies from your leads keep coming in.";
  return null;
}

/** One account's use, as linkedin_accounts_list (045) gives it. */
export type AccountUse = {
  limits: unknown;
  warm_from: string | null;
  invites_paused_until: string | null;
  invites_today: number;
  messages_today: number;
  invites_week: number;
  messages_week: number;
  pending_invites: number | null;
  invites_waiting: number;
  queued: number;
};

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const PAUSE_FORMAT: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };

/** The lines Settings, LinkedIn shows under an account: today, this week, what waits, warm-up and a pause. */
export function usageLines(a: AccountUse, now = Date.now()): string[] {
  const l = limitsOf(a.limits);
  const cap = warmCap(l.invites_day, a.warm_from, now);
  const lines = [
    `Today: ${a.invites_today} of ${cap} invites, ${a.messages_today} of ${l.messages_day} messages.`,
    `This week: ${a.invites_week} of ${l.invites_week} invites, ${plural(a.messages_week, "message", "messages")}.`,
  ];
  if (cap < l.invites_day) lines.push(`Warming up: ${cap} invites a day now, 2 more each day, up to ${l.invites_day}.`);
  if (a.invites_paused_until && Date.parse(a.invites_paused_until) > now) lines.push(`Invites paused until ${new Date(a.invites_paused_until).toLocaleString("en-US", PAUSE_FORMAT)}. LinkedIn refused too many. Messages still go.`);
  if (a.queued) lines.push(`${plural(a.queued, "send waits", "sends wait")} in the queue.`);
  if (a.invites_waiting) lines.push(`${plural(a.invites_waiting, "invite waits", "invites wait")} for an answer. Midas withdraws them after ${l.withdraw_days} days.`);
  if (a.pending_invites !== null && a.pending_invites > PENDING_WARN) lines.push(`${a.pending_invites} invites are pending on LinkedIn. LinkedIn may limit accounts with over ${PENDING_WARN}, so send fewer for a while.`);
  return lines;
}
