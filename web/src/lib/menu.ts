// The app's menu: Chats, Inbox, Spaces and Automations, then Settings. A place with more than one page shows them as
// tabs on top (src/components/App.tsx). Every page keeps its own address, so old links and emails still work.
import type { Route } from "./routes.ts";

type Page = Route["page"];
/** One page of a place. `count` shows how many approvals are waiting. */
export type MenuTab = { page: Page; label: string; path: string; count?: boolean };
/** One place in the menu. `icon` is a name from src/components/icons.tsx. */
export type MenuItem = { id: string; label: string; path: string; icon: string; tabs: MenuTab[] };

const PLACES: MenuItem[] = [
  {
    id: "chats",
    label: "Chats",
    path: "/",
    icon: "message",
    tabs: [
      { page: "home", label: "New chat", path: "/" },
      { page: "chats", label: "All chats", path: "/chats" },
      { page: "approvals", label: "Needs your approval", path: "/approvals", count: true },
    ],
  },
  { id: "inbox", label: "Inbox", path: "/inbox", icon: "mail", tabs: [{ page: "inbox", label: "Inbox", path: "/inbox" }] },
  {
    id: "spaces",
    label: "Spaces",
    path: "/spaces",
    icon: "team",
    tabs: [
      { page: "spaces", label: "Spaces", path: "/spaces" },
      { page: "meetings", label: "Meetings", path: "/meetings" },
    ],
  },
  { id: "automations", label: "Automations", path: "/automations", icon: "bolt", tabs: [{ page: "automations", label: "Automations", path: "/automations" }] },
  // Settings has its own list of sections. Integrations, Knowledge, Memory and Billing are some of them.
  { id: "settings", label: "Settings", path: "/settings", icon: "gear", tabs: [{ page: "settings", label: "Settings", path: "/settings" }] },
];

const STAFF_PLACE: MenuItem = { id: "staff", label: "Staff", path: "/staff", icon: "shield", tabs: [{ page: "staff", label: "Staff", path: "/staff" }] };

/** The menu this person sees. */
export const menuFor = (staff: boolean): MenuItem[] => (staff ? [...PLACES, STAFF_PLACE] : PLACES);

/** The phone's bottom bar shows these, and More holds the rest. */
const PHONE_BAR = new Set(["chats", "inbox", "spaces", "automations"]);
export function phoneMenu(items: MenuItem[]): { bar: MenuItem[]; more: MenuItem[] } {
  return { bar: items.filter((i) => PHONE_BAR.has(i.id)), more: items.filter((i) => !PHONE_BAR.has(i.id)) };
}

/** Pages that aren't tabs themselves, and the page they belong to. */
const PARENT: Partial<Record<Page, Page>> = { thread: "chats", useCases: "home", work: "home", knowledge: "settings", memory: "settings", knowledgeStart: "settings", socialReturn: "settings", billing: "settings", integrations: "settings" };
/** One chat, one kind of work and the ideas page are pages of their own, with no tabs on top. */
const NO_TABS: ReadonlySet<Page> = new Set<Page>(["thread", "work"]);

/** The place a page lights up, the tab it is on, and the tabs to show on top (none when there's only one). */
export function menuAt(items: MenuItem[], page: Page): { place: string | null; tab: Page; tabs: MenuTab[] } {
  const tab = PARENT[page] ?? page;
  const place = items.find((i) => i.tabs.some((t) => t.page === tab));
  return { place: place?.id ?? null, tab, tabs: place && place.tabs.length > 1 && !NO_TABS.has(page) ? place.tabs : [] };
}
