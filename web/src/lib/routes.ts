// Pages inside the one client app (src/app/[[...slug]]). The address bar holds the page, so links and Back work.
import { can, inviteTokenFromPath, type Action, type Role } from "./workspace.ts";

export type SettingsTab = "telos" | "knowledge" | "memory" | "general" | "account" | "notifications" | "brand" | "members" | "billing" | "social" | "apps" | "skills" | "email" | "extension" | "text" | "connected";
export type Route =
  | { page: "home" }
  | { page: "useCases" }
  // Every chat. One chat is "thread".
  | { page: "chats" }
  | { page: "thread"; id: string | null }
  | { page: "work"; work: WorkPage }
  | { page: "billing" }
  | { page: "knowledge" }
  // The first step after sign-up, and again from Home until Knowledge has a doc (src/components/KnowledgeStart.tsx).
  | { page: "knowledgeStart" }
  | { page: "automations" }
  | { page: "integrations" }
  | { page: "memory" }
  | { page: "meetings" }
  | { page: "inbox" }
  // Email Writer: replies ready to send, and what Telos knows about how you write.
  | { page: "writer" }
  | { page: "scheduling" }
  | { page: "spaces"; id: string | null }
  | { page: "approvals"; id: number | null }
  | { page: "settings"; tab: SettingsTab }
  | { page: "invite"; token: string }
  // Where a social network's (or SEO tool's) sign-in comes back to (src/lib/connectFlow.ts RETURN_PATH).
  | { page: "socialReturn" }
  // The staff console. Its routes answer 404 to anyone who isn't staff (src/lib/staff.ts).
  | { page: "staff"; id: string | null };

/** Other work Telos can do. These pages have no place in the menu or search. Cards in the chat open them. */
export const WORK = {
  goals: { title: "Goals", sub: "What you're working toward, and how it's going." },
  leads: { title: "Leads", sub: "People who might buy, and the next step with each one." },
  campaigns: { title: "Campaigns", sub: "Emails to your list. Telos writes them, and you press send." },
  posts: { title: "Posts", sub: "Your social calendar, with posts waiting for your approval." },
  visibility: { title: "Visibility", sub: "How people find you on Google and in AI answers." },
} as const;
export type WorkPage = keyof typeof WORK;
const isWork = (v: string): v is WorkPage => Object.hasOwn(WORK, v);
/**
 * Where the old teammate pages (/team/sales, /team/hermes) go now. Emails already sent and saved links still use them.
 * A name that isn't here opens Telos's settings.
 */
const OLD_TEAM: Record<string, Route> = Object.fromEntries(
  (
    [
      [{ page: "work", work: "goals" }, "chief", "alexander", "athena"],
      [{ page: "work", work: "leads" }, "sales", "midas", "hermes"],
      [{ page: "writer" }, "support", "irene", "hestia"],
      [{ page: "scheduling" }, "forms", "cleo", "hora"],
      [{ page: "work", work: "campaigns" }, "email", "cyrus", "iris"],
      [{ page: "work", work: "posts" }, "social", "leo", "aphrodite"],
      [{ page: "work", work: "visibility" }, "seo", "theseus", "artemis"],
    ] as [Route, ...string[]][]
  ).flatMap(([route, ...names]) => names.map((n) => [n, route])),
);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One Settings section: its address, its label, its icon and who sees it. */
export type SettingsItem = { id: SettingsTab; label: string; icon: string; sub: string; need?: Action; ownerOnly?: boolean };
/** Settings, grouped like Omniscient's: you, the workspace, then what it connects to. One panel at a time. */
export const SETTINGS_GROUPS: { label: string; items: SettingsItem[] }[] = [
  {
    label: "You",
    items: [
      { id: "account", label: "Account", icon: "user", sub: "Who you are signed in as." },
      { id: "notifications", label: "Notifications", icon: "bell", sub: "Which emails you get from us.", ownerOnly: true },
      { id: "text", label: "Text Telos", icon: "message", sub: "Reach Telos in Slack, by text or on Telegram.", need: "chat" },
    ],
  },
  {
    label: "Telos",
    items: [
      { id: "telos", label: "How Telos works", icon: "bolt", sub: "What Telos may do without asking you first." },
      { id: "knowledge", label: "Knowledge", icon: "book", sub: "What Telos knows about your business." },
      { id: "memory", label: "Memory", icon: "idea", sub: "Facts Telos picked up along the way." },
      { id: "skills", label: "Skills", icon: "file", sub: "How Telos does each job." },
    ],
  },
  {
    label: "Workspace",
    items: [
      { id: "general", label: "General", icon: "building", sub: "Your business name, website and time zone." },
      { id: "brand", label: "Brand", icon: "palette", sub: "The colors and fonts Telos writes in.", need: "editSettings" },
      { id: "members", label: "Members", icon: "team", sub: "The people in this workspace and what they can do." },
      { id: "billing", label: "Plans & billing", icon: "card", sub: "Your plan and your AI credits." },
    ],
  },
  {
    label: "Connections",
    items: [
      { id: "social", label: "Social accounts", icon: "message", sub: "The accounts Telos posts to." },
      { id: "apps", label: "Apps", icon: "grid", sub: "The tools Telos can read and work in." },
      { id: "email", label: "Email Telos", icon: "mail", sub: "An address that sends email straight to Telos." },
      { id: "extension", label: "Chrome extension", icon: "puzzle", sub: "Send any web page to Telos." },
      { id: "connected", label: "Connected apps", icon: "shield", sub: "AI apps like Claude and ChatGPT that reach Telos as you." },
    ],
  },
];

/** The sections this person can open. */
export const settingsGroups = (role: Role) =>
  SETTINGS_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => (i.ownerOnly ? role === "owner" : i.need ? can(role, i.need) : true)) })).filter((g) => g.items.length);

/** A section's address. Billing keeps /billing, where Stripe sends people back. Apps is the Integrations page. */
const TAB_PATHS: Partial<Record<SettingsTab, string>> = { general: "/settings", billing: "/billing", knowledge: "/knowledge", memory: "/memory", apps: "/integrations" };
export const settingsPath = (tab: SettingsTab) => TAB_PATHS[tab] ?? `/settings/${tab}`;

/** A section's label and short line. */
export const settingsItem = (tab: SettingsTab) => SETTINGS_GROUPS.flatMap((g) => g.items).find((i) => i.id === tab)!;

export function parseRoute(path: string): Route {
  const token = inviteTokenFromPath(path);
  if (token) return { page: "invite", token };
  const p = path.replace(/\/+$/, "") || "/";
  if (p === "/settings" || p === "/settings/general") return { page: "settings", tab: "general" };
  if (p === "/settings/members") return { page: "settings", tab: "members" };
  if (p === "/settings/social") return { page: "settings", tab: "social" };
  if (p === "/settings/social/return") return { page: "socialReturn" };
  // Settings, Apps is the Integrations page now. The old address still opens it.
  if (p === "/settings/apps" || p === "/integrations") return { page: "integrations" };
  if (p === "/settings/telos" || p === "/team") return { page: "settings", tab: "telos" };
  if (p === "/settings/knowledge") return { page: "knowledge" };
  if (p === "/settings/memory") return { page: "memory" };
  if (p === "/settings/skills") return { page: "settings", tab: "skills" };
  if (p === "/settings/extension") return { page: "settings", tab: "extension" };
  if (p === "/settings/connected") return { page: "settings", tab: "connected" };
  if (p === "/settings/account") return { page: "settings", tab: "account" };
  if (p === "/settings/notifications") return { page: "settings", tab: "notifications" };
  if (p === "/settings/brand") return { page: "settings", tab: "brand" };
  if (p === "/settings/email") return { page: "settings", tab: "email" };
  if (p === "/settings/text") return { page: "settings", tab: "text" };
  if (p === "/settings/billing") return { page: "billing" };
  if (p === "/use-cases") return { page: "useCases" };
  if (p === "/chats") return { page: "chats" };
  if (p === "/writer" || p === "/work/replies") return { page: "writer" };
  if (p === "/scheduling" || p === "/work/calendar") return { page: "scheduling" };
  const work = /^\/work\/([a-z]+)$/.exec(p);
  if (work && isWork(work[1])) return { page: "work", work: work[1] };
  const old = /^\/team\/([a-z]+)$/i.exec(p)?.[1].toLowerCase();
  if (old === "web" || old === "archon" || old === "hephaestus") return { page: "automations" };
  if (old) return Object.hasOwn(OLD_TEAM, old) ? OLD_TEAM[old] : { page: "settings", tab: "telos" };
  // Stripe Checkout and the billing portal come back here.
  if (p === "/billing") return { page: "billing" };
  // A new chat is /chat until its first reply names the thread, then /chat/<thread id>.
  if (p === "/chat") return { page: "thread", id: null };
  const chat = /^\/chat\/([^/]+)$/.exec(p);
  if (chat && UUID.test(chat[1])) return { page: "thread", id: chat[1].toLowerCase() };
  if (p === "/knowledge") return { page: "knowledge" };
  if (p === "/knowledge/start") return { page: "knowledgeStart" };
  // Routines are schedules on the Automations tab now.
  if (p === "/automations" || p === "/routines" || p === "/jobs") return { page: "automations" };
  if (p === "/memory") return { page: "memory" };
  if (p === "/meetings") return { page: "meetings" };
  if (p === "/inbox") return { page: "inbox" };
  if (p === "/spaces") return { page: "spaces", id: null };
  const space = /^\/spaces\/([^/]+)$/.exec(p);
  if (space && UUID.test(space[1])) return { page: "spaces", id: space[1].toLowerCase() };
  if (p === "/approvals") return { page: "approvals", id: null };
  const ap = /^\/approvals\/(\d{1,15})$/.exec(p);
  if (ap && Number(ap[1]) > 0) return { page: "approvals", id: Number(ap[1]) };
  if (p === "/staff") return { page: "staff", id: null };
  const staff = /^\/staff\/([^/]+)$/.exec(p);
  if (staff && UUID.test(staff[1])) return { page: "staff", id: staff[1].toLowerCase() };
  return { page: "home" };
}

export function routePath(r: Route): string {
  if (r.page === "settings") return settingsPath(r.tab);
  if (r.page === "invite") return `/invite/${r.token}`;
  if (r.page === "socialReturn") return "/settings/social/return";
  if (r.page === "thread") return r.id ? `/chat/${r.id}` : "/chat";
  if (r.page === "chats") return "/chats";
  if (r.page === "useCases") return "/use-cases";
  if (r.page === "work") return `/work/${r.work}`;
  if (r.page === "billing") return "/billing";
  if (r.page === "knowledge") return "/knowledge";
  if (r.page === "knowledgeStart") return "/knowledge/start";
  if (r.page === "automations") return "/automations";
  if (r.page === "integrations") return "/integrations";
  if (r.page === "memory") return "/memory";
  if (r.page === "meetings") return "/meetings";
  if (r.page === "inbox") return "/inbox";
  if (r.page === "writer") return "/writer";
  if (r.page === "scheduling") return "/scheduling";
  if (r.page === "spaces") return r.id ? `/spaces/${r.id}` : "/spaces";
  if (r.page === "approvals") return r.id ? `/approvals/${r.id}` : "/approvals";
  if (r.page === "staff") return r.id ? `/staff/${r.id}` : "/staff";
  return "/";
}

// The site's "Start free trial" button links to https://chat.morningtelos.com/#signup, as the old app did.
// The articles add tracking tags after it: #signup?utm_source=blog.
// /signup works too. Signed out, either opens the sign-up form. Signed in, it opens home.
const SIGNUP_HASH = /^#\/?signup\/?(\?.*)?$/i;
const SIGNUP_PATH = /^\/signup\/?$/i;

/** True when the address asks for the sign-up form: #signup, or the /signup page. */
export function wantsSignup(path: string, hash: string): boolean {
  return SIGNUP_HASH.test(hash) || SIGNUP_PATH.test(path);
}

/** The address without the sign-up link, once the person is signed in, or null when there is nothing to clean. */
export function withoutSignup(path: string, search: string, hash: string): string | null {
  if (!wantsSignup(path, hash)) return null;
  const p = SIGNUP_PATH.test(path) ? "/" : path;
  return p + search + (SIGNUP_HASH.test(hash) ? "" : hash);
}
