// The website keeps growing (issue #120): import_site brings the owner's old site over (src/lib/sites/importSite.ts),
// screenshot_site shows Archon the draft (src/lib/sites/screenshot.ts), the Pages tab counts visits and form fills
// (src/lib/sites/stats.ts), the plans cap pages and photos (src/lib/plans.ts), and the weekly page routine
// (src/lib/sites/weekly.ts) is a routine the Routines page accepts. Fakes only: nothing reaches a website or a browser.
import assert from "node:assert/strict";
import test from "node:test";
import type { ToolContext, ToolDef } from "../src/lib/agentLoop.ts";
import { photoByteLimit, PLANS, sitePageLimit } from "../src/lib/plans.ts";
import { cleanRoutine } from "../src/lib/routines.ts";
import type { Page as Fetched } from "../src/lib/siteFetch.ts";
import { IMPORT_PHOTOS, importToolSource, photosOn, readOldSite, type ImportDeps } from "../src/lib/sites/importSite.ts";
import type { SitePhoto } from "../src/lib/sites/photos.ts";
import { cleanSite } from "../src/lib/sites/schema.ts";
import { screenshotToolSource, type Device, type ScreenshotDeps } from "../src/lib/sites/screenshot.ts";
import type { StoredSite } from "../src/lib/sites/siteTools.ts";
import { statsSince, statsText, sumViews } from "../src/lib/sites/stats.ts";
import { WEEKLY_ROUTINE } from "../src/lib/sites/weekly.ts";

const OK = 200;
const NOT_FOUND = 404;
const PHOTOS_ON_SITE = 4;
const WIDE = 1600;
const TALL = 900;
const MANY = 20;
const YEAR = 2027;
const DAY_A = 3;
const DAY_B = 1200;
const VIEWS_SUM = 1203;
const VISITS = 1204;
const FORMS = 9;
const BOOKINGS = 3;
const STATS = { visits: VISITS, forms: FORMS, bookings: BOOKINGS };
const MB = 1_048_576;
const has = (text: string, phrase: string) => assert.ok(text.includes(phrase), `"${phrase}" not in: ${text}`);
const WS = { id: "w1", name: "Lopez Plumbing", website: "lopezplumbing.com", plan: "internal" } as ToolContext["workspace"];
const ctx = (agent: ToolContext["agent"], workspace = WS): ToolContext => ({ workspace, agent, threadId: "t1", trust: 0, emit: () => {} });
const only = async (source: (c: ToolContext) => Promise<{ tools: unknown[] }>): Promise<ToolDef> => {
  assert.equal((await source(ctx("sales"))).tools.length, 0, "only Archon gets it");
  const [tool] = (await source(ctx("web"))).tools as ToolDef[];
  assert.ok(!tool.write, "it changes nothing outside the app");
  return tool;
};

// ─────────────── import_site ───────────────

const HOME = "https://lopezplumbing.com/";
const HOME_HTML = `<html><head><title>Lopez Plumbing</title><meta name="description" content="Same-day plumbing in Austin."><meta property="og:image" content="/img/share.jpg"></head><body>
<nav><a href="/services">Services</a><a href="/about-us">About us</a></nav>
<h1>Same-day plumbing in Austin</h1><p>Licensed and insured. Call (512) 555-0100.</p>
<img src="/img/icon-phone.png" alt="Phone"><img src="/img/logo.svg" alt="Logo">
<img src="/img/van-480.jpg" srcset="/img/van-480.jpg 480w, /img/van-1600.jpg 1600w, /img/van-800.jpg 800w" alt="Our van">
<img data-src="https://cdn.example.com/kitchen.webp" alt="  A new   kitchen sink ">
<img src="http://lopezplumbing.com/img/old.jpg" alt="Not https">
<img src="/img/share.jpg" alt="Twice">
</body></html>`;
const SERVICES_HTML = `<html><head><title>Services</title></head><body><h1>Water heaters</h1><p>We fix and replace water heaters, $150 to start.</p><img src="/img/heater.jpg" alt="A water heater"></body></html>`;

const fetched = (url: string, html: string): Fetched => ({ ok: true, url, status: OK, html, cut: false });
function site(pages: Record<string, string>): ImportDeps["fetchPage"] {
  return async (url) => (pages[url] ? fetched(url, pages[url]) : { ok: false, url, status: NOT_FOUND, error: "The website answered with an error (404).", retryable: false });
}

test("photosOn keeps real photos: the share image, the widest srcset size and lazy ones, never icons, drawings or http", () => {
  const found = photosOn(HOME_HTML, HOME);
  assert.deepEqual(
    found.map((p) => p.url),
    ["https://lopezplumbing.com/img/share.jpg", "https://lopezplumbing.com/img/van-1600.jpg", "https://cdn.example.com/kitchen.webp"],
  );
  assert.deepEqual(
    found.map((p) => p.alt),
    ["Lopez Plumbing", "Our van", "A new kitchen sink"],
  );
  assert.equal(photosOn(HOME_HTML, HOME, 1).length, 1);
  assert.deepEqual(photosOn("<p>No photos</p>", HOME), []);
});

test("readOldSite reads the home page and its own pages, and the photos on all of them once each", async () => {
  const r = await readOldSite(HOME, site({ [HOME]: HOME_HTML, "https://lopezplumbing.com/services": SERVICES_HTML }));
  assert.ok(r.ok);
  assert.deepEqual(
    r.pages.map((p) => p.url),
    [HOME, "https://lopezplumbing.com/services"],
  );
  has(r.pages[1].text, "$150 to start");
  assert.equal(r.photos.length, PHOTOS_ON_SITE);
  const down = await readOldSite(HOME, site({}));
  assert.ok(!down.ok);
  has(down.error, "Couldn't read");
});

function importer(o: { copied?: string[]; fail?: string } = {}) {
  const box = { saved: [] as string[] };
  const deps: ImportDeps = {
    fetchPage: site({ [HOME]: HOME_HTML, "https://lopezplumbing.com/services": SERVICES_HTML }),
    copied: async () => new Set(o.copied ?? []),
    savePhoto: async (ws, p) => {
      if (o.fail && p.url.includes(o.fail)) return { ok: false, error: "Your photos use 50 MB of the 50 MB your plan allows." };
      box.saved.push(`${ws} ${p.url} ${p.alt}`);
      const photo: SitePhoto = { id: `p${box.saved.length}`, src: `https://db.example.com/${box.saved.length}.webp`, alt: p.alt, width: WIDE, height: TALL, source: "site", created_at: "2027-01-01T00:00:00Z" };
      return { ok: true, photo };
    },
  };
  return { deps, box };
}

test("import_site reads only the website in Settings, gives Archon its words and copies its photos", async () => {
  const f = importer();
  const tool = await only(importToolSource(f.deps));
  const none = await tool.run({}, ctx("web", { ...WS, website: null }));
  assert.equal(none.isError, true);
  has(none.content, "Settings");
  const r = await tool.run({ url: "https://someone-else.com" }, ctx("web"));
  has(r.content, "Read 2 pages of https://lopezplumbing.com/");
  has(r.content, "We fix and replace water heaters");
  has(r.content, "Copied 4 photos");
  assert.equal(f.box.saved.length, PHOTOS_ON_SITE);
  assert.ok(f.box.saved.every((s) => s.startsWith("w1 https://") && !s.includes("someone-else")));
});

test("import_site skips photos copied before, stops at 8, and says when the plan's photo room is full", async () => {
  const before = importer({ copied: ["https://lopezplumbing.com/img/share.jpg"] });
  const tool = await only(importToolSource(before.deps));
  await tool.run({}, ctx("web"));
  assert.ok(!before.box.saved.some((s) => s.includes("share.jpg")));
  const full = importer({ fail: "kitchen" });
  const out = await (await only(importToolSource(full.deps))).run({}, ctx("web"));
  has(out.content, "50 MB your plan allows");
  const lots = `<html><body><h1>Gallery of our plumbing work</h1><p>Every job here was done by our own crew in Austin, from small leaks to new water heaters.</p>${Array.from({ length: MANY }, (_, i) => `<img src="/w/${i}.jpg" alt="Job ${i}">`).join("")}</body></html>`;
  const many = importer();
  many.deps.fetchPage = site({ [HOME]: lots });
  await (await only(importToolSource(many.deps))).run({}, ctx("web"));
  assert.equal(many.box.saved.length, IMPORT_PHOTOS);
});

// ─────────────── screenshot_site ───────────────

const DOC = ((c) => (c.ok ? c.value : assert.fail(c.error)))(
  cleanSite({ name: "Lopez Plumbing", theme: { preset: "warm" }, pages: [{ path: "/", title: "Home", sections: [{ type: "hero", variant: "centered", heading: "Same-day plumbing", button: { label: "Call", to: "tel:5125550100" } }] }] }),
) as StoredSite;

function shooter(o: { ready?: boolean; fail?: boolean } = {}) {
  const box = { shots: [] as string[], logs: [] as string[] };
  const deps: ScreenshotDeps = {
    load: async (ws) => (ws === WS.id ? DOC : null),
    ready: o.ready ?? true,
    capture: async (html: string, device: Device) => {
      if (o.fail) throw new Error("Cloudflare answered 500");
      box.shots.push(`${device} ${html.includes("Same-day plumbing")}`);
      return device === "phone" ? ["p1", "p2"] : ["d1"];
    },
    log: (m) => box.logs.push(m),
    year: YEAR,
  };
  return { deps, box };
}

test("screenshot_site draws the draft page and returns phone then desktop pictures for Claude to look at", async () => {
  const f = shooter();
  const tool = await only(screenshotToolSource(f.deps));
  const r = await tool.run({ path: "/" }, ctx("web"));
  assert.deepEqual(r.images, ["p1", "p2", "d1"]);
  has(r.content, "phone: 2 pictures");
  has(r.content, "desktop: 1 picture,");
  assert.deepEqual(f.box.shots, ["phone true", "desktop true"]);
  const phone = await tool.run({ path: "/", device: "phone" }, ctx("web"));
  assert.deepEqual(phone.images, ["p1", "p2"]);
});

test("screenshot_site says when it can't: no browser, no such page, or the browser failed", async () => {
  const off = await (await only(screenshotToolSource(shooter({ ready: false }).deps))).run({ path: "/" }, ctx("web"));
  has(off.content, "aren't set up");
  assert.equal(off.images, undefined);
  const f = shooter();
  const missing = await (await only(screenshotToolSource(f.deps))).run({ path: "/nope" }, ctx("web"));
  assert.equal(missing.isError, true);
  has(missing.content, "The pages are: /");
  const broken = shooter({ fail: true });
  const r = await (await only(screenshotToolSource(broken.deps))).run({ path: "/" }, ctx("web"));
  assert.equal(r.isError, true);
  has(broken.box.logs.join(" "), "Cloudflare answered 500");
});

// ─────────────── visits and form fills ───────────────

test("the Pages tab counts the last 30 days and says it in plain words", () => {
  const now = Date.parse("2027-03-31T15:00:00Z");
  assert.deepEqual(statsSince(now), { day: "2027-03-02", at: "2027-03-02T00:00:00.000Z" });
  assert.equal(sumViews([{ views: DAY_A }, { views: String(DAY_B) }, { views: null }]), VIEWS_SUM);
  assert.equal(statsText(STATS), "Last 30 days: 1,204 visits and 9 form fills, 3 of them booking requests.");
  assert.equal(statsText({ visits: 1, forms: 1, bookings: 1 }), "Last 30 days: 1 visit and 1 form fill, 1 of them a booking request.");
  assert.equal(statsText({ visits: 0, forms: 0, bookings: 0 }), "Last 30 days: 0 visits and 0 form fills.");
});

// ─────────────── plans and the weekly routine ───────────────

test("each plan caps the website's pages and photo storage, and an ended plan allows none", () => {
  assert.ok(PLANS.trial.sitePages < PLANS.starter.sitePages && PLANS.starter.sitePages <= PLANS.pro.sitePages);
  assert.ok(PLANS.trial.photoMb < PLANS.starter.photoMb && PLANS.starter.photoMb < PLANS.pro.photoMb);
  assert.equal(sitePageLimit("trial"), PLANS.trial.sitePages);
  assert.equal(sitePageLimit("expired"), 0);
  assert.equal(photoByteLimit("starter"), PLANS.starter.photoMb * MB);
  assert.equal(photoByteLimit("expired"), 0);
});

test("the weekly page routine is one the Routines page would accept, for Theseus, once a week", () => {
  const r = cleanRoutine({ agent: "seo", title: WEEKLY_ROUTINE.title, instruction: WEEKLY_ROUTINE.instruction, days: [WEEKLY_ROUTINE.day], at_time: WEEKLY_ROUTINE.at });
  assert.ok(r.ok, r.ok ? "" : r.error);
  assert.deepEqual(r.value.days, [1]);
  has(WEEKLY_ROUTINE.instruction, "weekly-site-page");
});
