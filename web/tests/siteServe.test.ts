// Live sites (src/lib/sites/serve.ts): pages, robots and sitemap, the contact and booking forms, and the security
// headers.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { MOTION_JS } from "../src/lib/sites/render.ts";
import { cleanSite } from "../src/lib/sites/schema.ts";
import { cleanForm, FORM_PATH, pathOf, robotsTxt, serveSite, SITE_CSP, sitemapXml, type FormLead, type Found, type Openings, type ServeDeps, type ServeRequest } from "../src/lib/sites/serve.ts";
import type { StoredSite } from "../src/lib/sites/siteTools.ts";

const SHOWN = 400;
const has = (text: string, phrase: string) => assert.ok(text.includes(phrase), `"${phrase}" not in: ${text.slice(0, SHOWN)}`);
const lacks = (text: string, phrase: string) => assert.ok(!text.includes(phrase), `"${phrase}" should not be in the page`);

const OK = 200;
const MOVED = 301;
const BAD = 400;
const NOT_FOUND = 404;
const NOT_ALLOWED = 405;
const CONFLICT = 409;
const TOO_MANY = 429;
const OFFLINE = 503;
const YEAR = 2027;

const SITE = {
  name: "Lopez & Sons",
  theme: { preset: "warm" },
  pages: [
    { path: "/", title: "Lopez Plumbing | Austin", description: "Same-day plumbing in Austin.", sections: [{ type: "hero", variant: "centered", heading: "Same-day plumbing", button: { label: "Book now", to: "#book" } }, { type: "contact", id: "book", heading: "Book a visit", phone: "(512) 555-0100" }] },
    { path: "/services", title: "Services", sections: [{ type: "about", variant: "plain", heading: "What we fix", text: "Leaks, heaters and drains." }] },
    { path: "/book", title: "Book a visit", sections: [{ type: "booking", id: "book", heading: "Pick a time" }] },
  ],
};
const SLOT = "2027-03-15T14:00:00.000Z";
const MEETING_MIN = 30;
const OPEN: Openings = { days: [{ label: "Monday, March 15", slots: [{ at: SLOT, label: "9:00 AM" }] }], minutes: MEETING_MIN, timezone: "America/Chicago" };
const DOC = ((c) => (c.ok ? c.value : assert.fail(c.error)))(cleanSite(SITE)) as StoredSite;
const ORIGIN = "https://www.lopez.com";

function fake(found: Found = { live: { workspaceId: "w1", origin: ORIGIN, doc: DOC } }, allowed = true) {
  const box = { leads: [] as FormLead[], mails: [] as string[], logs: [] as string[], booked: [] as string[], taken: new Set<string>(), visits: 0, reports: [] as string[], reportOk: true };
  const deps: ServeDeps = {
    find: async (host) => (host === "www.lopez.com" ? found : null),
    formAllowed: async () => allowed,
    saveLead: async (_ws, lead) => {
      box.leads.push(lead);
    },
    notify: async (ws, _site, lead) => {
      box.mails.push(`${ws} ${lead.email}`);
    },
    openings: async () => OPEN,
    book: async (_ws, lead, at, minutes) => {
      if (box.taken.has(at)) return false;
      box.booked.push(`${lead.email} ${at} ${minutes}`);
      return true;
    },
    notifyBooking: async (ws, lead, when) => {
      box.mails.push(`${ws} ${lead.email} ${when}`);
    },
    countVisit: () => {
      box.visits += 1;
    },
    report: async (ws, host, r, who) => {
      if (!box.reportOk) return false;
      box.reports.push(`${ws} ${host} ${r.reason} ${r.email} ${who} ${r.details}`);
      return true;
    },
    notifyReport: async (ws, host, r) => {
      box.mails.push(`report ${ws} ${host} ${r.reason}`);
    },
    log: (m) => box.logs.push(m),
    year: YEAR,
  };
  return { deps, box };
}

const get = (path: string, host = "www.lopez.com"): ServeRequest => ({ method: "GET", host, path, who: "h1" });
const post = (form: Record<string, string>, path = FORM_PATH): ServeRequest => ({ method: "POST", host: "www.lopez.com", path, who: "h1", form });

test("the home page and other pages show with SEO tags and the strict policy", async () => {
  const { deps } = fake();
  const home = await serveSite(get("/"), deps);
  assert.equal(home.status, OK);
  has(home.body, "Same-day plumbing");
  has(home.body, `<link rel="canonical" href="${ORIGIN}/">`);
  has(home.body, "application/ld+json");
  has(home.body, `action="${FORM_PATH}"`);
  has(home.body, '<link rel="icon" href="data:,">');
  has(SITE_CSP, "connect-src 'self'");
  has(home.body, 'name="page" value="/"');
  assert.equal(home.headers["Content-Security-Policy"], SITE_CSP);
  has(home.headers["Cache-Control"], "max-age=60");
  assert.equal(home.headers["Set-Cookie"], undefined);
  const services = await serveSite(get("/Services/"), deps);
  assert.equal(services.status, OK);
  has(services.body, "What we fix");
  lacks(services.body, "application/ld+json");
});

test("the policy lets the motion script run and nothing else", () => {
  const hash = createHash("sha256").update(MOTION_JS).digest("base64");
  has(SITE_CSP, `script-src 'sha256-${hash}'`);
  has(SITE_CSP, "default-src 'none'");
  has(SITE_CSP, "frame-ancestors 'none'");
  has(SITE_CSP, "form-action 'self'");
  lacks(SITE_CSP, "unsafe-eval");
});

test("unknown pages, unknown hosts and offline sites", async () => {
  const missing = await serveSite(get("/nope"), fake().deps);
  assert.equal(missing.status, NOT_FOUND);
  has(missing.body, "This page isn&#39;t here.");
  has(missing.body, "Lopez &amp; Sons");
  assert.equal((await serveSite(get("/", "www.other.com"), fake().deps)).status, NOT_FOUND);
  const off = await serveSite(get("/"), fake({ offline: "Lopez & <Sons>" }).deps);
  assert.equal(off.status, OFFLINE);
  has(off.body, "Lopez &amp; &lt;Sons&gt; is offline for now.");
  const moved = await serveSite(get("/services"), fake({ redirect: "https://www.lopez.com" }).deps);
  assert.equal(moved.status, MOVED);
  assert.equal(moved.headers.Location, "https://www.lopez.com/services");
  assert.equal((await serveSite({ ...get("/"), method: "DELETE" }, fake().deps)).status, NOT_ALLOWED);
  assert.equal((await serveSite(post({}, "/"), fake().deps)).status, NOT_ALLOWED);
});

test("robots.txt and sitemap.xml", async () => {
  assert.equal(robotsTxt(ORIGIN), `User-agent: *\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml\n`);
  const map = sitemapXml("https://a.com", [{ path: "/" }, { path: "/a&b" }]);
  has(map, "<loc>https://a.com/</loc>");
  has(map, "<loc>https://a.com/a&amp;b</loc>");
  const { deps } = fake();
  const robots = await serveSite(get("/robots.txt"), deps);
  has(robots.headers["Content-Type"], "text/plain");
  const sitemap = await serveSite(get("/sitemap.xml"), deps);
  has(sitemap.headers["Content-Type"], "application/xml");
  has(sitemap.body, `<loc>${ORIGIN}/services</loc>`);
  assert.equal(pathOf("/"), "/");
  assert.equal(pathOf("/About//"), "/about");
});

test("the form adds a lead and emails the owner", async () => {
  const f = fake();
  const r = await serveSite(post({ name: " Ana ", email: "Ana@Example.com", phone: "512", message: "Leaky sink", page: "/services", section: "book" }), f.deps);
  assert.equal(r.status, OK);
  has(r.body, "Thanks. We got your message.");
  assert.deepEqual(f.box.leads, [{ name: "Ana", email: "ana@example.com", phone: "512", message: "Leaky sink", page: "/services" }]);
  assert.deepEqual(f.box.mails, ["w1 ana@example.com"]);
});

test("the form refuses bad input, robots and too many messages", async () => {
  const bot = fake();
  const r = await serveSite(post({ name: "Bot", email: "bot@spam.com", website: "http://spam" }), bot.deps);
  assert.equal(r.status, OK, "robots see the same thanks");
  assert.equal(bot.box.leads.length, 0);
  const bad = fake();
  assert.equal((await serveSite(post({ name: "Ana", email: "nope" }), bad.deps)).status, BAD);
  assert.equal((await serveSite(post({ email: "ana@example.com" }), bad.deps)).status, BAD);
  assert.equal(bad.box.leads.length, 0);
  const busy = fake(undefined, false);
  assert.equal((await serveSite(post({ name: "Ana", email: "ana@example.com" }), busy.deps)).status, TOO_MANY);
  assert.equal(busy.box.leads.length, 0);
});

test("a failed email still thanks the visitor and is logged", async () => {
  const f = fake();
  f.deps.notify = async () => {
    throw new Error("Resend returned 500");
  };
  const r = await serveSite(post({ name: "Ana", email: "ana@example.com" }), f.deps);
  assert.equal(r.status, OK);
  assert.equal(f.box.leads.length, 1);
  has(f.box.logs[0], "Resend returned 500");
});

test("form fields are trimmed and cut to size", () => {
  const NAME_MAX = 120;
  const MESSAGE_MAX = 2000;
  const c = cleanForm({ name: "A".repeat(NAME_MAX + NAME_MAX), email: "a@b.co", message: "m".repeat(MESSAGE_MAX + MESSAGE_MAX) });
  assert.ok(c.ok);
  if (c.ok) {
    assert.equal(c.lead.name.length, NAME_MAX);
    assert.equal(c.lead.message.length, MESSAGE_MAX);
    assert.equal(c.lead.page, "/");
  }
});

test("the app's own headers are set per request, so they never replace a site's", async () => {
  const { APP_HEADERS } = await import("../src/lib/securityHeaders.ts");
  assert.equal(APP_HEADERS["X-Frame-Options"], "DENY");
  assert.equal(APP_HEADERS["Content-Security-Policy"], "frame-ancestors 'none'");
  const config = (await import("../next.config.ts")).default as { headers?: unknown };
  assert.equal(config.headers, undefined, "headers in next.config.ts would replace each live site's policy");
});

const BOOKING = { kind: "booking", name: "Ana", email: "ana@example.com", page: "/book", at: SLOT, message: "Kitchen sink." };

test("a booking page lists the open times", async () => {
  const { deps } = fake();
  const page = await serveSite(get("/book"), deps);
  assert.equal(page.status, OK);
  has(page.body, 'name="kind" value="booking"');
  has(page.body, `<option value="${SLOT}">`);
  has(page.body, "Monday, March 15");
});

test("a booking asks for the time, adds a lead and emails the owner", async () => {
  const { deps, box } = fake();
  const res = await serveSite(post(BOOKING), deps);
  assert.equal(res.status, OK);
  has(res.body, "You asked for Monday, March 15 at 9:00 AM.");
  assert.deepEqual(box.booked, [`ana@example.com ${SLOT} ${MEETING_MIN}`]);
  has(box.leads[0].message, "Asked to book Monday, March 15 at 9:00 AM.");
  has(box.leads[0].message, "Kitchen sink.");
  assert.deepEqual(box.mails, ["w1 ana@example.com Monday, March 15 at 9:00 AM"]);
});

test("a time that isn't open, or was just taken, is refused", async () => {
  const { deps, box } = fake();
  const closed = await serveSite(post({ ...BOOKING, at: "2027-03-15T03:00:00.000Z" }), deps);
  assert.equal(closed.status, CONFLICT);
  has(closed.body, "isn&#39;t open");
  box.taken.add(SLOT);
  const taken = await serveSite(post(BOOKING), deps);
  assert.equal(taken.status, CONFLICT);
  has(taken.body, "just taken");
  assert.equal(box.leads.length, 0);
  assert.equal(box.mails.length, 0);
});

const GONE = 451;
const REPORT = "/__report";

test("views count only for pages a browser gets, never for robots, HEAD, files or forms", async () => {
  const { deps, box } = fake();
  await serveSite(get("/"), deps);
  await serveSite(get("/services/"), deps);
  await serveSite({ ...get("/"), bot: true }, deps);
  await serveSite({ ...get("/"), method: "HEAD" }, deps);
  await serveSite(get("/robots.txt"), deps);
  await serveSite(get("/nope"), deps);
  await serveSite(get(REPORT), deps);
  await serveSite(post({ name: "Ana", email: "ana@x.com" }), deps);
  assert.equal(box.visits, 2);
});

test("live pages link to Report this site, and the report form saves a report and emails staff", async () => {
  const { deps, box } = fake();
  has((await serveSite(get("/"), deps)).body, `href="${REPORT}"`);
  const page = await serveSite(get(REPORT), deps);
  assert.equal(page.status, OK);
  has(page.body, "Report www.lopez.com");
  has(page.body, 'name="reason"');
  has(page.body, "noindex");
  const sent = await serveSite(post({ reason: "sensitive", details: "It asks for my card", email: "Sam@X.com" }, REPORT), deps);
  assert.equal(sent.status, OK);
  has(sent.body, "Thanks. Our team will look at this site.");
  assert.deepEqual(box.reports, ["w1 www.lopez.com sensitive sam@x.com h1 It asks for my card"]);
  assert.deepEqual(box.mails, ["report w1 www.lopez.com sensitive"]);
});

test("a report needs a reason, robots get thanks with nothing saved, and too many reports are refused", async () => {
  const { deps, box } = fake();
  assert.equal((await serveSite(post({ details: "x" }, REPORT), deps)).status, BAD);
  assert.equal((await serveSite(post({ reason: "made-up" }, REPORT), deps)).status, BAD);
  assert.equal((await serveSite(post({ reason: "spam", email: "nope" }, REPORT), deps)).status, BAD);
  assert.equal((await serveSite(post({ reason: "spam", website: "http://spam" }, REPORT), deps)).status, OK);
  assert.equal(box.reports.length, 0);
  box.reportOk = false;
  assert.equal((await serveSite(post({ reason: "spam" }, REPORT), deps)).status, TOO_MANY);
  assert.equal(box.mails.length, 0);
});

test("a site our team took down shows only that it isn't available, on every path", async () => {
  const { deps, box } = fake({ takenDown: true });
  for (const r of [get("/"), get(REPORT), get("/robots.txt"), post({ name: "Ana", email: "ana@x.com" })]) {
    const res = await serveSite(r, deps);
    assert.equal(res.status, GONE);
    has(res.body, "This site isn't available.");
    lacks(res.body, "Lopez");
  }
  assert.equal(box.leads.length + box.visits, 0);
});
