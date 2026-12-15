// Archon's site tools (src/lib/sites/siteTools.ts) against a fake database.
import assert from "node:assert/strict";
import test from "node:test";
import type { ToolContext, ToolDef } from "../src/lib/agentLoop.ts";
import { siteToolSource, type SiteToolDeps, type StoredSite } from "../src/lib/sites/siteTools.ts";

const WS = { id: "w1", name: "B", website: null, plan: "internal" } as ToolContext["workspace"];
/** A workspace in its free trial, which allows 5 pages (src/lib/plans.ts). */
const TRIAL = { ...WS, plan: "trial", trial_ends_at: "2999-01-01T00:00:00Z" } as ToolContext["workspace"];
const ctx = (agent: ToolContext["agent"], workspace = WS): ToolContext => ({ workspace, agent, threadId: "t1", trust: 0, emit: () => {} });

const HERO = { type: "hero", variant: "centered", heading: "Same-day plumbing in Austin", button: { label: "Book now", to: "#book" } };
const FAQ = { type: "faq", items: [{ q: "Weekends?", a: "Yes." }] };
const CONTACT = { type: "contact", id: "book", heading: "Book a visit", phone: "(512) 555-0100" };
const SITE = { name: "Lopez Plumbing", theme: { preset: "warm" }, header: { button: { label: "Book now", to: "#book" } }, pages: [{ path: "/", title: "Lopez Plumbing | Austin", sections: [HERO, FAQ, CONTACT] }] };

/** A fake site store that keeps one workspace's site in memory and logs each write. */
function fake() {
  const box: { s: StoredSite | null; writes: string[] } = { s: null, writes: [] };
  const deps: SiteToolDeps = {
    load: async (ws) => (ws === WS.id ? box.s : null),
    create: async (ws, s) => {
      box.writes.push(`create ${ws}`);
      box.s = structuredClone(s);
    },
    saveSite: async (ws, site) => {
      box.writes.push(`site ${ws}`);
      box.s = { ...box.s!, site: structuredClone(site) };
    },
    savePage: async (ws, page, position) => {
      box.writes.push(`page ${ws} ${page.path} ${position}`);
      const pages = box.s!.pages.filter((p) => p.path !== page.path);
      box.s = { ...box.s!, pages: [...pages.slice(0, position), structuredClone(page), ...pages.slice(position)] };
    },
    removePage: async (ws, path) => {
      box.writes.push(`remove ${ws} ${path}`);
      box.s = { ...box.s!, pages: box.s!.pages.filter((p) => p.path !== path) };
    },
  };
  return { deps, box };
}

async function tools(f = fake(), workspace = WS) {
  const list = (await siteToolSource(f.deps)(ctx("web"))).tools as ToolDef[];
  const by = Object.fromEntries(list.map((t) => [t.definition.name, t]));
  const run = (name: string, input: Record<string, unknown>) => by[name].run(input, ctx("web", workspace));
  return { run, box: f.box, names: list.map((t) => t.definition.name) };
}

/** The text contains this phrase. */
const has = (text: string, phrase: string) => assert.ok(text.includes(phrase), `"${phrase}" not in: ${text}`);

const ids = (s: StoredSite | null, path = "/") => s?.pages.find((p) => p.path === path)?.sections.map((x) => x.id);

test("only Archon gets the site tools, and they make no outside changes", async () => {
  const f = fake();
  assert.equal((await siteToolSource(f.deps)(ctx("sales"))).tools.length, 0);
  assert.deepEqual((await siteToolSource(f.deps)(ctx("seo"))).tools.map((t) => t.definition.name), ["list_site_pages"]);
  const { names } = await tools(f);
  assert.deepEqual(names, ["read_site", "create_site", "save_page", "remove_page", "update_section", "remove_section", "move_section", "set_theme"]);
  const list = (await siteToolSource(f.deps)(ctx("web"))).tools;
  assert.ok(list.every((t) => !t.write), "drafts need no approval");
  has(list[1].definition.description ?? "", "hero");
});

test("create_site builds a checked draft, and won't replace a site unless asked", async () => {
  const { run, box } = await tools();
  has((await run("read_site", {})).content, "no site yet");
  const bad = await run("create_site", { ...SITE, pages: [{ path: "/", title: "Home", sections: [{ type: "hero", heading: "x", button: { label: "Go", to: "javascript:alert(1)" } }] }] });
  assert.equal(bad.isError, true);
  assert.equal(box.s, null);
  const made = await run("create_site", SITE);
  assert.equal(made.isError, undefined);
  has(made.content, "Pages tab");
  assert.deepEqual(ids(box.s), ["hero", "faq", "book"]);
  assert.equal(box.s?.site.theme.preset, "warm");
  assert.equal(box.s?.site.header.id, "header");
  const again = await run("create_site", SITE);
  assert.equal(again.isError, true);
  has(again.content, "already has a site");
  assert.equal((await run("create_site", { ...SITE, name: "New Name", replace: true })).isError, undefined);
  assert.equal(box.s?.site.name, "New Name");
  has((await run("read_site", {})).content, '"New Name"');
});

test("update_section changes a section by id, adds one after another, and checks the page again", async () => {
  const { run, box } = await tools();
  await run("create_site", SITE);
  const changed = await run("update_section", { path: "/", section: { ...FAQ, id: "faq", variant: "two-column" } });
  assert.equal(changed.isError, undefined, changed.content);
  assert.equal(box.s?.pages[0].sections[1].variant, "two-column");
  assert.equal((await run("update_section", { path: "/", section: { type: "cta", heading: "Need a plumber?", button: { label: "Book", to: "#book" } }, after: "hero" })).isError, undefined);
  assert.deepEqual(ids(box.s), ["hero", "cta", "faq", "book"]);
  await run("update_section", { path: "/", section: { ...FAQ, heading: "More" }, after: "top" });
  assert.deepEqual(ids(box.s), ["faq-2", "hero", "cta", "faq", "book"]);
  has((await run("update_section", { path: "/", section: FAQ, after: "nope" })).content, 'no section "nope"');
  has((await run("update_section", { path: "/nope", section: FAQ })).content, "no page /nope");
  // Two showy effects on one page are refused.
  await run("update_section", { path: "/", section: { ...HERO, id: "hero", motion: "parallax" } });
  const second = await run("update_section", { path: "/", section: { type: "reviews", items: [{ quote: "Great", name: "Ana" }], motion: "marquee" } });
  assert.equal(second.isError, true);
  has(second.content, "only one");
});

test("update_section with a header or footer changes it on every page", async () => {
  const { run, box } = await tools();
  await run("create_site", SITE);
  assert.equal((await run("update_section", { section: { type: "footer", variant: "columns", phone: "(512) 555-0100" } })).isError, undefined);
  assert.equal(box.s?.site.footer.variant, "columns");
  assert.equal(box.s?.site.footer.id, "footer");
  assert.equal((await run("update_section", { section: { type: "header", variant: "sideways" } })).isError, true);
});

test("move_section and remove_section keep at least one section", async () => {
  const { run, box } = await tools();
  await run("create_site", SITE);
  await run("move_section", { path: "/", id: "book", after: "top" });
  assert.deepEqual(ids(box.s), ["book", "hero", "faq"]);
  await run("move_section", { path: "/", id: "book", after: "faq" });
  assert.deepEqual(ids(box.s), ["hero", "faq", "book"]);
  assert.equal((await run("move_section", { path: "/", id: "book", after: "book" })).isError, true);
  await run("remove_section", { path: "/", id: "faq" });
  await run("remove_section", { path: "/", id: "book" });
  assert.deepEqual(ids(box.s), ["hero"]);
  has((await run("remove_section", { path: "/", id: "hero" })).content, "at least one section");
});

test("save_page adds and replaces pages, and remove_page keeps the home page", async () => {
  const { run, box } = await tools();
  await run("create_site", SITE);
  assert.equal((await run("save_page", { path: "/services", title: "Services", sections: [FAQ] })).isError, undefined);
  assert.deepEqual(box.s?.pages.map((p) => p.path), ["/", "/services"]);
  await run("save_page", { path: "/services", title: "Our services", sections: [FAQ] });
  assert.equal(box.s?.pages[1].title, "Our services");
  assert.ok(box.writes.includes("page w1 /services 1"));
  assert.equal((await run("save_page", { path: "/About Us", title: "About", sections: [FAQ] })).isError, true);
  assert.equal((await run("save_page", { path: "/x", title: "X", sections: [{ type: "header" }] })).isError, true);
  has((await run("remove_page", { path: "/" })).content, "can't be removed");
  await run("remove_page", { path: "/services" });
  assert.deepEqual(box.s?.pages.map((p) => p.path), ["/"]);
});

test("set_theme changes only what is sent and refuses colors that are hard to read", async () => {
  const { run, box } = await tools();
  await run("create_site", SITE);
  const fonts = box.s?.site.theme.fonts;
  assert.equal((await run("set_theme", { motion: "off", colors: { primary: "#0f766e" } })).isError, undefined);
  assert.equal(box.s?.site.theme.motion, "off");
  assert.equal(box.s?.site.theme.colors.primary, "#0f766e");
  assert.deepEqual(box.s?.site.theme.fonts, fonts);
  const hard = await run("set_theme", { colors: { text: "#eeeeee" } });
  assert.equal(hard.isError, true);
  has(hard.content, "hard to read");
  assert.equal((await run("set_theme", { name: "" })).isError, true);
  assert.equal((await run("set_theme", { name: "Lopez & Sons" })).isError, undefined);
  assert.equal(box.s?.site.name, "Lopez & Sons");
});

const TRIAL_PAGES = 5;
const page = (n: number) => ({ path: `/p${n}`, title: `Page ${n}`, sections: [FAQ] });

test("the plan caps the pages: create_site and save_page say when the site is full", async () => {
  const many = { ...SITE, pages: [...SITE.pages, ...Array.from({ length: TRIAL_PAGES }, (_, i) => page(i))] };
  const t = await tools(fake(), TRIAL);
  const r = await t.run("create_site", many);
  assert.equal(r.isError, true);
  has(r.content, "Free trial plan allows 5 pages");
  assert.equal(t.box.writes.length, 0);
  await t.run("create_site", { ...SITE, pages: many.pages.slice(0, TRIAL_PAGES) });
  const full = await t.run("save_page", page(TRIAL_PAGES));
  assert.equal(full.isError, true);
  has(full.content, "Billing page");
  const same = await t.run("save_page", { ...page(0), title: "Still fine" });
  assert.equal(same.isError, undefined, "replacing a page is always fine");
});

test("list_site_pages shows Theseus every page and the plan's limit, and only reads", async () => {
  const f = fake();
  const [list] = (await siteToolSource(f.deps)(ctx("seo"))).tools as ToolDef[];
  has((await list.run({}, ctx("seo"))).content, "no website");
  await (await tools(f)).run("create_site", { ...SITE, pages: [{ ...SITE.pages[0], description: "Same-day plumbing." }, page(1)] });
  const out = (await list.run({}, ctx("seo", TRIAL))).content;
  has(out, "2 of 5 pages");
  has(out, '/ "Lopez Plumbing | Austin": Same-day plumbing.');
  has(out, '/p1 "Page 1"');
  assert.ok(!list.write);
});
