// The Integrations page (src/components/Integrations.tsx) and Telos's connect_apps card: every tool the business
// can connect, as tiles. The apps through Composio (composio/catalog.ts ALL_APPS) and Morning Telos's own ways in (social accounts, team email, texting, the Chrome extension and
// connected AI apps), which link to their own setup screens. Also what list_integrations tells the team.
// Pure and shared with the browser: the page and the tool pass in what the server said.

import { ALL_APPS, GROUPS, TOOLKITS, type AppGroup } from "./composio/catalog.ts";
import { AGENTS, LEAD, type AgentKey } from "./team.ts";

/** Morning Telos's own connections. Each opens its own screen in Settings. */
export type OwnId = "social" | "team_email" | "text" | "extension" | "mcp";
/** The page's own groups, besides the catalog's. */
export type TileGroup = AppGroup | "social" | "reach";
/** How a tile connects: Composio's sign-in, or a screen of its own. */
export type TileKind = "composio" | "own";

export type Tile = {
  id: string;
  name: string;
  blurb: string;
  group: TileGroup;
  kind: TileKind;
  /** Nobody on our side has tried it yet (composio/beta.ts). */
  beta?: boolean;
  /** The teammates who use it. Empty means the whole team. */
  agents: AgentKey[];
  /** Own tiles: the screen that sets it up. */
  path?: string;
  /** Own tiles: the line icon to show, since they have no logo. */
  icon?: "team" | "mail" | "message" | "puzzle" | "shield";
};

/** The page's filter: every group, in the page's order. */
export const TILE_GROUPS: { id: TileGroup; label: string }[] = [...GROUPS.map((g) => ({ id: g.id as TileGroup, label: g.label })), { id: "social", label: "Social media" }, { id: "reach", label: "Reach Telos" }];

export const OWN_TILES: (Tile & { id: OwnId })[] = [
  { id: "social", name: "Social accounts", blurb: "Instagram, Facebook, LinkedIn and more, so Telos can post for you.", group: "social", kind: "own", agents: ["social"], path: "/settings/social", icon: "team" },
  { id: "team_email", name: "Email Telos", blurb: "An address that sends email straight to Telos.", group: "reach", kind: "own", agents: [], path: "/settings/email", icon: "mail" },
  { id: "text", name: "Slack, text and Telegram", blurb: "Message Telos where you already talk, and get the answer there.", group: "reach", kind: "own", agents: [], path: "/settings/text", icon: "message" },
  { id: "extension", name: "Chrome extension", blurb: "Send any web page to Telos in one click.", group: "reach", kind: "own", agents: [], path: "/settings/extension", icon: "puzzle" },
  { id: "mcp", name: "Claude and ChatGPT", blurb: "Reach Telos from the AI apps you already use.", group: "reach", kind: "own", agents: [], path: "/settings/connected", icon: "shield" },
];

/** Every tile, in catalog order, then our own ways in. */
export const TILES: Tile[] = [
  ...ALL_APPS.map((a): Tile => ({ id: a.toolkit, name: a.name, blurb: a.blurb, group: a.group, kind: "composio", agents: [...a.forAgents], ...(a.beta ? { beta: true } : {}) })),
  ...OWN_TILES,
];
const BY_ID: Readonly<Record<string, Tile>> = Object.fromEntries(TILES.map((t) => [t.id, t]));
export const tileOf = (id: string): Tile | undefined => (Object.hasOwn(BY_ID, id) ? BY_ID[id] : undefined);

/** The apps most small businesses start with, in this order. tests/integrations.test.ts checks each is in the catalog. */
export const POPULAR: readonly string[] = ["gmail", "outlook", "googlecalendar", "calendly", "hubspot", "googlesheets", "googledrive", "notion", "slack", "quickbooks", "zoom"];

/** What the server says about the workspace's connections (POST /api/apps/list), plus its social accounts. */
export type IntegrationState = {
  /** The server has a Composio key. */
  on: boolean;
  /** Composio apps this server can connect now. */
  connectable: readonly string[];
  connections: readonly { toolkit: string; status: "active" | "reconnect" }[];
  /** Connected social accounts. */
  social: number;
};

/**
 * One tile's state. connected or reconnect: there is a connection. ready: it can be connected now. needs_setup: the
 * server can't connect it yet (no Composio key, or no auth config of ours for that app). open: one of our own ways in,
 * set up on its own screen.
 */
export type TileState = "connected" | "reconnect" | "ready" | "needs_setup" | "open";

export function tileState(t: Tile, s: IntegrationState): TileState {
  if (t.kind === "own") return t.id === "social" && s.social > 0 ? "connected" : "open";
  const c = s.connections.find((x) => x.toolkit === t.id);
  if (c) return c.status === "active" ? "connected" : "reconnect";
  return s.on && s.connectable.includes(t.id) ? "ready" : "needs_setup";
}

/** True when the tile has a connection, working or waiting for a new sign-in. */
export const hasConnection = (st: TileState) => st === "connected" || st === "reconnect";

/** The tiles that match the search words (name, blurb or group) and the group picked ("all" for every group). Names that start with the search come first. */
export function filterTiles(tiles: readonly Tile[], query: string, group: TileGroup | "all"): Tile[] {
  const words = query.toLowerCase().split(" ").filter(Boolean);
  const label = (g: TileGroup) => TILE_GROUPS.find((x) => x.id === g)?.label ?? "";
  const hits = tiles.filter((t) => (group === "all" || t.group === group) && words.every((w) => `${t.name} ${t.blurb} ${label(t.group)}`.toLowerCase().includes(w)));
  const starts = (t: Tile) => words.length > 0 && t.name.toLowerCase().startsWith(words.join(" "));
  return [...hits.filter(starts), ...hits.filter((t) => !starts(t))];
}

/**
 * The page's three rows: connected first, then the popular apps not yet connected, then every other one. While a
 * search or a group is picked, everything that isn't connected is in one list (rest), so nothing shows twice.
 */
export function tileSections(tiles: readonly Tile[], s: IntegrationState, filtering: boolean): { connected: Tile[]; popular: Tile[]; rest: Tile[] } {
  const connected = tiles.filter((t) => hasConnection(tileState(t, s)));
  const open = tiles.filter((t) => !connected.includes(t));
  if (filtering) return { connected, popular: [], rest: open };
  const popular = POPULAR.map((id) => open.find((t) => t.id === id)).filter((t): t is Tile => !!t);
  return { connected, popular, rest: open.filter((t) => !popular.includes(t)) };
}

const PAIR = 2;
/** "A", "A and B", "A, B and C". */
export function andList(names: readonly string[]): string {
  if (names.length < PAIR) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The short note once apps are connected: "Gmail is connected. Telos can use it now." */
export function connectedNote(ids: readonly string[]): string {
  const names = ids.map((id) => tileOf(id)?.name ?? id);
  if (!names.length) return "";
  const many = names.length > 1;
  return `${andList(names)} ${many ? "are" : "is"} connected. ${AGENTS[LEAD].god} can use ${many ? "them" : "it"} now.`;
}

// ─────────────── what list_integrations says ───────────────

/** What one teammate may do in an app: read it, read and change it, or nothing. */
export type Use = "read" | "read and change" | "none";

export type IntegrationLine = { app: string; name: string; group: string; status: string; you_can: Use };

const STATUS_WORDS: Record<Exclude<TileState, "open">, string> = {
  connected: "connected",
  reconnect: "needs the owner to sign in again",
  ready: "not connected",
  needs_setup: "can't be connected yet (not set up on the server)",
};

/**
 * The apps and their state, for one teammate (list_integrations). `use` says what this teammate may do in each app.
 * Our own ways in (team email, texting) are left out: the team can't read from them. Social accounts stay in.
 * The many apps of more.ts are in only once connected, so the answer stays short; moreToConnect names the rest.
 */
export function integrationLines(s: IntegrationState, use: (app: string) => Use): IntegrationLine[] {
  const listed = (t: Tile) => (t.kind === "own" ? t.id === "social" : !TOOLKITS[t.id].more || hasConnection(tileState(t, s)));
  return TILES.filter(listed).map((t) => {
    const st = tileState(t, s);
    const status = st === "open" ? "not connected" : STATUS_WORDS[st];
    const group = TILE_GROUPS.find((g) => g.id === t.group)?.label ?? t.group;
    return { app: t.id, name: t.name, group, status, you_can: use(t.id) };
  });
}

/** The ids of the more.ts apps this workspace could connect now, for the agent to look through. The beta ones are too many to list: findApps looks those up. */
export const moreToConnect = (s: IntegrationState): string[] => TILES.filter((t) => t.kind !== "own" && TOOLKITS[t.id].more && !t.beta && tileState(t, s) === "ready").map((t) => t.id);

/** The most apps one search answers with. */
const FOUND = 12;
/** Apps by name, beta ones too, with their state (list_integrations with a name). */
export function findApps(s: IntegrationState, name: string, use: (app: string) => Use): (IntegrationLine & { beta?: true })[] {
  const flat = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, "");
  const want = flat(name);
  if (!want) return [];
  const hits = TILES.filter((t) => t.kind === "composio" && (flat(t.name).includes(want) || flat(t.id).includes(want)));
  hits.sort((a, b) => Number(flat(b.name) === want) - Number(flat(a.name) === want));
  return hits.slice(0, FOUND).map((t) => {
    const st = tileState(t, s);
    return { app: t.id, name: t.name, group: TILE_GROUPS.find((g) => g.id === t.group)?.label ?? t.group, status: st === "open" ? "not connected" : STATUS_WORDS[st], you_can: use(t.id), ...(t.beta ? { beta: true as const } : {}) };
  });
}
