// The app's menu: six places (five in the sidebar, where chats have their own list), each with the pages that belong to it. A place with more than one page shows them as
// tabs on top (src/components/App.tsx). Every page keeps its own address, so old links and emails still work.
// Spaces has no place in the menu for now. Staff still open it from search or its address.
import type { Route } from "./routes.ts";

type Page = Route["page"];
/** One page of a place. `count` shows how many approvals are waiting. */
export type MenuTab = { page: Page; label: string; path: string; icon: string; count?: boolean };
/**
 * One place in the menu. `icon` is a name from src/components/icons.tsx. `phoneOnly`: the sidebar leaves it out, because
 * what it opens is already there (recent chats, with a link to all of them).
 */
export type MenuItem = { id: string; label: string; path: string; icon: string; tabs: MenuTab[]; phoneOnly?: boolean };

/** Pages only staff see while we try them on real inboxes. POST /api/mailbox checks the same list on the server. */
export const STAFF_FIRST: ReadonlySet<string> = new Set(["/inbox", "/spaces"]);

const PLACES: MenuItem[] = [
  {
    id: "home",
    label: "Home",
    path: "/",
    icon: "home",
    tabs: [
      { page: "home", label: "Overview", path: "/", icon: "home" },
      { page: "useCases", label: "Use cases", path: "/use-cases", icon: "idea" },
      { page: "approvals", label: "Approvals", path: "/approvals", icon: "checkCircle", count: true },
    ],
  },
  { id: "chats", label: "Chats", path: "/chats", icon: "message", phoneOnly: true, tabs: [{ page: "chats", label: "Chats", path: "/chats", icon: "message" }] },
  {
    id: "jobs",
    label: "Jobs",
    path: "/jobs",
    icon: "clock",
    tabs: [{ page: "routines", label: "Jobs", path: "/jobs", icon: "clock" }],
  },
  {
    id: "inbox",
    label: "Inbox",
    path: "/inbox",
    icon: "mail",
    tabs: [
      { page: "inbox", label: "Email", path: "/inbox", icon: "mail" },
      { page: "meetings", label: "Meetings", path: "/meetings", icon: "mic" },
    ],
  },
  {
    id: "team",
    label: "Team",
    path: "/team",
    icon: "team",
    tabs: [
      { page: "team", label: "Teammates", path: "/team", icon: "team" },
      { page: "knowledge", label: "Knowledge", path: "/knowledge", icon: "book" },
      { page: "memory", label: "Memory", path: "/memory", icon: "memory" },
    ],
  },
  // Settings has its own list of sections, and Integrations is one of them.
  { id: "settings", label: "Settings", path: "/settings", icon: "gear", tabs: [{ page: "settings", label: "Settings", path: "/settings", icon: "gear" }] },
];

const STAFF_PLACE: MenuItem = { id: "staff", label: "Staff", path: "/staff", icon: "shield", tabs: [{ page: "staff", label: "Staff", path: "/staff", icon: "shield" }] };
/** Until customers get the email inbox, that place holds only their meetings, so it says Meetings. */
const MEETINGS_ONLY = { label: "Meetings", path: "/meetings", icon: "mic" };

/** The menu this person sees. */
export function menuFor(staff: boolean): MenuItem[] {
  if (staff) return [...PLACES, STAFF_PLACE];
  return PLACES.map((p) => {
    const tabs = p.tabs.filter((t) => !STAFF_FIRST.has(t.path));
    return p.id === "inbox" ? { ...p, ...MEETINGS_ONLY, tabs } : { ...p, tabs };
  });
}

/** The phone's bottom bar shows these, and More holds the rest. */
const PHONE_BAR = new Set(["home", "chats", "jobs", "team"]);
export function phoneMenu(items: MenuItem[]): { bar: MenuItem[]; more: MenuItem[] } {
  return { bar: items.filter((i) => PHONE_BAR.has(i.id)), more: items.filter((i) => !PHONE_BAR.has(i.id)) };
}

/** Pages that aren't tabs themselves, and the page they belong to. */
const PARENT: Partial<Record<Page, Page>> = { thread: "chats", automations: "routines", agent: "team", knowledgeStart: "knowledge", socialReturn: "settings", billing: "settings", integrations: "settings" };
/** One chat and one teammate are pages of their own, with no tabs on top. */
const NO_TABS: ReadonlySet<Page> = new Set<Page>(["thread", "agent"]);

/** Staff-first pages. Someone who isn't staff sees Home at their address. */
const STAFF_PAGES: ReadonlySet<Page> = new Set<Page>(["inbox", "spaces"]);

/** The place a page lights up, the tab it is on, and the tabs to show on top (none when there's only one). */
export function menuAt(items: MenuItem[], page: Page): { place: string | null; tab: Page; tabs: MenuTab[] } {
  const staff = items.includes(STAFF_PLACE);
  const seen = STAFF_PAGES.has(page) && !staff ? "home" : page;
  const tab = PARENT[seen] ?? seen;
  const place = items.find((i) => i.tabs.some((t) => t.page === tab));
  return { place: place?.id ?? null, tab, tabs: place && place.tabs.length > 1 && !NO_TABS.has(seen) ? place.tabs : [] };
}
