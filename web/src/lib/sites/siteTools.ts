// Archon's site tools: he builds the business a website on our own builder by picking sections from the catalog
// (catalog.ts) and filling them in. Every change is checked by schema.ts before it is saved, so nothing he sends can
// break the page or slip in code. Drafts only change the app's own data, so they need no approval; publishing comes
// later and goes through approvals. Only Archon gets these tools. Pure: the database comes in as deps
// (src/lib/teamTools.ts wires the real one).
import type { ToolDef, ToolResult } from "../agentLoop.ts";
import { effectivePlan, PLANS, sitePageLimit, type EffectivePlan } from "../plans.ts";
import type { ToolSource } from "../toolRegistry.ts";
import { CHROME, MAX_PAGES, catalogText, type SectionType } from "./catalog.ts";
import { cleanChrome, cleanName, cleanPage, cleanSection, cleanSite, cleanTheme, type Page, type Section, type SiteDoc } from "./schema.ts";

export type StoredSite = { site: SiteDoc; pages: Page[] };

export type SiteToolDeps = {
  /** The workspace's site with its pages in order, or null when it has none. */
  load: (workspaceId: string) => Promise<StoredSite | null>;
  /** Saves a whole new site, taking the place of the old one and all its pages. */
  create: (workspaceId: string, s: StoredSite) => Promise<void>;
  /** Saves the site's name, theme, header and footer. */
  saveSite: (workspaceId: string, site: SiteDoc) => Promise<void>;
  /** Adds the page, or changes the one with its path. `position` is its place in the list. */
  savePage: (workspaceId: string, page: Page, position: number) => Promise<void>;
  removePage: (workspaceId: string, path: string) => Promise<void>;
};

/** read_site's answer stops here, so a big site can't fill the chat. */
const READ_MAX = 60000;
const HOME = "/";
const TOP = "top";

const err = (content: string): ToolResult => ({ content, isError: true });
const NO_SITE = "There's no site yet. Make one with create_site.";
const SEEN = "The owner sees it on your Pages tab.";

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const pathIn = (v: unknown): string => str(v).toLowerCase() || HOME;
const isChrome = (v: unknown): v is { type: "header" | "footer" } =>
  typeof v === "object" && v !== null && CHROME.includes((v as { type?: unknown }).type as SectionType);

/** The most pages this workspace's plan allows. */
export const pageLimit = (ws: ToolContextWorkspace): number => Math.min(MAX_PAGES, sitePageLimit(effectivePlan(ws).plan));
type ToolContextWorkspace = Parameters<typeof effectivePlan>[0];
const planName = (p: EffectivePlan) => (p === "expired" ? "ended plan" : `${PLANS[p].name} plan`);
/** What Archon says when the plan's page limit is reached. */
export const pagesFull = (ws: ToolContextWorkspace): string => {
  const plan = effectivePlan(ws).plan;
  return `The ${planName(plan)} allows ${pageLimit(ws)} pages. Remove a page first, or the owner can move to a bigger plan on the Billing page.`;
};

const outline = (p: Page): string => `${p.path} "${p.title}": ${p.sections.map((s) => `${s.id} (${s.type} ${s.variant}${s.motion ? `, ${s.motion}` : ""})`).join(", ")}`;

/** A page with its sections in a new order, checked again as a whole (ids, the one-showy-effect rule). */
function recheck(page: Page, sections: Section[]): ReturnType<typeof cleanPage> {
  return cleanPage({ ...page, sections });
}

/** Where to put a section: at the top, after the section with this id, or at the end when `after` is left out. */
function placeAt(sections: readonly Section[], s: Section, after: string): Section[] | string {
  if (!after) return [...sections, s];
  if (after === TOP) return [s, ...sections];
  const i = sections.findIndex((x) => x.id === after);
  if (i < 0) return `There's no section "${after}" on this page. Use "${TOP}" or one of: ${sections.map((x) => x.id).join(", ")}.`;
  return [...sections.slice(0, i + 1), s, ...sections.slice(i + 1)];
}

const SECTION_INPUT = {
  type: "object",
  description: "One section: {type, variant, motion, id, ...its fields}, as create_site lists them. Give the id of a section on the page to change it; leave the id out to add a new one.",
};
const PAGE_PROPS = {
  path: { type: "string", description: "The page's path: / for the home page, or like /services." },
  title: { type: "string", description: "The browser tab and search title, up to 60 characters. Name the service and the place." },
  description: { type: "string", description: "The search description, up to 160 characters." },
};

export function siteTools(deps: SiteToolDeps): ToolDef[] {
  /** Runs `fn` with the workspace's site, or says there's none. */
  const withSite = async (ws: string, fn: (s: StoredSite) => Promise<ToolResult>): Promise<ToolResult> => {
    const s = await deps.load(ws);
    return s ? fn(s) : err(NO_SITE);
  };
  /** Runs `fn` with one page of the site, or says which pages there are. */
  const withPage = (ws: string, path: string, fn: (s: StoredSite, page: Page, position: number) => Promise<ToolResult>) =>
    withSite(ws, async (s) => {
      const i = s.pages.findIndex((p) => p.path === path);
      return i < 0 ? err(`There's no page ${path}. The pages are: ${s.pages.map((p) => p.path).join(", ")}.`) : fn(s, s.pages[i], i);
    });

  const read: ToolDef = {
    definition: {
      name: "read_site",
      description: "Read the business's website on our builder: its theme, header, footer and every page with its sections as JSON. Read it before you change anything.",
      input_schema: { type: "object", properties: {} },
    },
    label: "Reading the website",
    async run(_input, ctx) {
      return withSite(ctx.workspace.id, async (s) => {
        const json = JSON.stringify({ name: s.site.name, theme: s.site.theme, header: s.site.header, footer: s.site.footer, pages: s.pages });
        const outlines = s.pages.map(outline).join("\n");
        const body = json.length > READ_MAX ? `${json.slice(0, READ_MAX)}... (cut here, the site is big)` : json;
        return { content: `Pages:\n${outlines}\n\n${body}` };
      });
    },
  };

  const create: ToolDef = {
    definition: {
      name: "create_site",
      description: `Build the business a whole website on our own builder, as a draft. You pick sections from this list and fill them in; you never write code, and the builder does the design and motion.\n\n${catalogText()}`,
      input_schema: {
        type: "object",
        properties: {
          name: { type: "string", description: "The business's name." },
          theme: { type: "object", description: "{preset, motion, colors: {primary, text, background, soft}, fonts: {heading, body}, logo: {src, alt}}. Only preset is needed." },
          header: { type: "object", description: "The header section's fields, without type." },
          footer: { type: "object", description: "The footer section's fields, without type." },
          pages: { type: "array", description: "The pages: {path, title, description, sections}. The home page has the path /.", items: { type: "object" } },
          replace: { type: "boolean", description: "True to throw away the site there is now and start over. Ask the owner first." },
        },
        required: ["name", "pages"],
      },
    },
    label: "Building the website",
    async run(input, ctx) {
      const ws = ctx.workspace.id;
      const old = await deps.load(ws);
      if (old && input.replace !== true)
        return err("This business already has a site. Change it with update_section, save_page and set_theme, or pass replace: true to start over once the owner says so.");
      const c = cleanSite(input);
      if (!c.ok) return err(c.error);
      if (c.value.pages.length > pageLimit(ctx.workspace)) return err(pagesFull(ctx.workspace));
      await deps.create(ws, c.value);
      return { content: `Built the draft site "${c.value.site.name}" with ${c.value.pages.length} page${c.value.pages.length === 1 ? "" : "s"}:\n${c.value.pages.map(outline).join("\n")}\n${SEEN}` };
    },
  };

  const savePage: ToolDef = {
    definition: {
      name: "save_page",
      description: "Add a page to the website, or replace a whole page (by its path). To change one part of a page, use update_section.",
      input_schema: { type: "object", properties: { ...PAGE_PROPS, sections: { type: "array", items: { type: "object" }, description: "The page's sections, top to bottom." } }, required: ["path", "title", "sections"] },
    },
    label: "Saving a page",
    async run(input, ctx) {
      const ws = ctx.workspace.id;
      return withSite(ws, async (s) => {
        const c = cleanPage(input);
        if (!c.ok) return err(c.error);
        const i = s.pages.findIndex((p) => p.path === c.value.path);
        if (i < 0 && s.pages.length >= pageLimit(ctx.workspace)) return err(pagesFull(ctx.workspace));
        await deps.savePage(ws, c.value, i < 0 ? s.pages.length : i);
        return { content: `${i < 0 ? "Added" : "Replaced"} the page ${outline(c.value)}. ${SEEN}` };
      });
    },
  };

  const removePage: ToolDef = {
    definition: {
      name: "remove_page",
      description: "Remove a page from the website. The home page / stays.",
      input_schema: { type: "object", properties: { path: PAGE_PROPS.path }, required: ["path"] },
    },
    label: "Removing a page",
    async run(input, ctx) {
      const ws = ctx.workspace.id;
      const path = pathIn(input.path);
      if (path === HOME) return err("The home page can't be removed. Change it with save_page or update_section.");
      return withPage(ws, path, async () => {
        await deps.removePage(ws, path);
        return { content: `Removed the page ${path}.` };
      });
    },
  };

  const updateSection: ToolDef = {
    definition: {
      name: "update_section",
      description:
        "Change one section of a page, or add a new one. Give the section's id to change it in place; leave the id out to add it after the section named in after. A header or footer section changes it on every page.",
      input_schema: {
        type: "object",
        properties: {
          path: { ...PAGE_PROPS.path, description: "The page. Leave out for the header or footer." },
          section: SECTION_INPUT,
          after: { type: "string", description: `For a new section: the id it goes after, or "${TOP}". Leave out to add it at the end.` },
        },
        required: ["section"],
      },
    },
    label: "Changing a section",
    async run(input, ctx) {
      const ws = ctx.workspace.id;
      const sent = input.section;
      if (isChrome(sent))
        return withSite(ws, async (s) => {
          const c = cleanChrome(sent, sent.type);
          if (!c.ok) return err(c.error);
          await deps.saveSite(ws, { ...s.site, [sent.type]: c.value });
          return { content: `Changed the ${sent.type} on every page. ${SEEN}` };
        });
      return withPage(ws, pathIn(input.path), async (_s, page, position) => {
        const id = typeof sent === "object" && sent !== null ? str((sent as { id?: unknown }).id) : "";
        const at = page.sections.findIndex((x) => x.id === id);
        const others = new Set(page.sections.filter((x) => x.id !== id).map((x) => x.id));
        const c = cleanSection(sent, others);
        if (!c.ok) return err(c.error);
        const placed = at < 0 ? placeAt(page.sections, c.value, str(input.after)) : page.sections.map((x, i) => (i === at ? c.value : x));
        if (typeof placed === "string") return err(placed);
        const next = recheck(page, placed);
        if (!next.ok) return err(next.error);
        await deps.savePage(ws, next.value, position);
        return { content: `${at < 0 ? "Added" : "Changed"} the section ${c.value.id}. The page is now ${outline(next.value)}. ${SEEN}` };
      });
    },
  };

  const removeSection: ToolDef = {
    definition: {
      name: "remove_section",
      description: "Remove one section from a page.",
      input_schema: { type: "object", properties: { path: PAGE_PROPS.path, id: { type: "string", description: "The section's id, from read_site." } }, required: ["path", "id"] },
    },
    label: "Removing a section",
    async run(input, ctx) {
      const ws = ctx.workspace.id;
      const id = str(input.id);
      return withPage(ws, pathIn(input.path), async (_s, page, position) => {
        if (!page.sections.some((x) => x.id === id)) return err(`There's no section "${id}" on ${page.path}.`);
        if (page.sections.length === 1) return err(`${page.path} needs at least one section. Change it with update_section, or remove the page.`);
        const next = recheck(page, page.sections.filter((x) => x.id !== id));
        if (!next.ok) return err(next.error);
        await deps.savePage(ws, next.value, position);
        return { content: `Removed ${id}. The page is now ${outline(next.value)}.` };
      });
    },
  };

  const moveSection: ToolDef = {
    definition: {
      name: "move_section",
      description: "Move a section to another place on its page.",
      input_schema: {
        type: "object",
        properties: { path: PAGE_PROPS.path, id: { type: "string", description: "The section to move." }, after: { type: "string", description: `The id it goes after, or "${TOP}".` } },
        required: ["path", "id", "after"],
      },
    },
    label: "Moving a section",
    async run(input, ctx) {
      const ws = ctx.workspace.id;
      const id = str(input.id);
      const after = str(input.after) || TOP;
      return withPage(ws, pathIn(input.path), async (_s, page, position) => {
        const s = page.sections.find((x) => x.id === id);
        if (!s) return err(`There's no section "${id}" on ${page.path}.`);
        if (after === id) return err("A section can't go after itself.");
        const placed = placeAt(page.sections.filter((x) => x.id !== id), s, after);
        if (typeof placed === "string") return err(placed);
        const next = recheck(page, placed);
        if (!next.ok) return err(next.error);
        await deps.savePage(ws, next.value, position);
        return { content: `Moved ${id}. The page is now ${outline(next.value)}.` };
      });
    },
  };

  const setTheme: ToolDef = {
    definition: {
      name: "set_theme",
      description:
        "Change the site's look: the preset, how much it moves (off, subtle or lively), colors, fonts or logo. Send only what changes. Colors must be easy to read, and the tool says when they aren't. A new preset starts from that preset's colors and fonts.",
      input_schema: {
        type: "object",
        properties: {
          name: { type: "string", description: "A new name for the site." },
          preset: { type: "string" },
          motion: { type: "string", enum: ["off", "subtle", "lively"] },
          colors: { type: "object", description: "{primary, text, background, soft} as #rrggbb." },
          fonts: { type: "object", description: "{heading, body} from the font list in create_site." },
          logo: { description: "{src, alt} with an https link, or null to take it off." },
        },
      },
    },
    label: "Changing the website's look",
    async run(input, ctx) {
      const ws = ctx.workspace.id;
      return withSite(ws, async (s) => {
        const t = cleanTheme(input, s.site.theme);
        if (!t.ok) return err(t.error);
        const name = cleanName(input.name === undefined ? s.site.name : input.name);
        if (!name.ok) return err(name.error);
        const site = { ...s.site, name: name.value, theme: t.value };
        await deps.saveSite(ws, site);
        const th = t.value;
        return { content: `The site now uses ${th.preset} with ${th.motion} motion, ${th.fonts.heading} and ${th.fonts.body}, main color ${th.colors.primary}. ${SEEN}` };
      });
    },
  };

  return [read, create, savePage, removePage, updateSection, removeSection, moveSection, setTheme];
}

/** The pages of the website, so Theseus can pick a keyword no page answers yet. Only reads. */
export function sitePagesTool(deps: Pick<SiteToolDeps, "load">): ToolDef {
  return {
    definition: {
      name: "list_site_pages",
      description: "List the pages of the website Archon built on our builder: each page's path, title and search description. Use it before you suggest a new page, so you never pick one it already has.",
      input_schema: { type: "object", properties: {} },
    },
    label: "Reading the website's pages",
    async run(_input, ctx) {
      const s = await deps.load(ctx.workspace.id);
      if (!s) return { content: "There's no website on our builder yet." };
      const lines = s.pages.map((p) => `${p.path} "${p.title}"${p.description ? `: ${p.description}` : ""}`);
      return { content: `${s.pages.length} of ${pageLimit(ctx.workspace)} pages the plan allows:\n${lines.join("\n")}` };
    },
  };
}

/** The site tools for Archon, and the page list for Theseus. */
export function siteToolSource(deps: SiteToolDeps): ToolSource {
  const tools = siteTools(deps);
  const pages = sitePagesTool(deps);
  const byAgent: Partial<Record<string, ToolDef[]>> = { web: tools, seo: [pages] };
  return async (ctx) => ({ tools: byAgent[ctx.agent] ?? [], missing: [] });
}
