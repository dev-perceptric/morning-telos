// Live sites (src/lib/sites/serve.ts): pages, robots and sitemap, the contact and booking forms, and the security
// headers.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { GUARD_JS, MOTION_JS } from "../src/lib/sites/render.ts";
import { cleanSite } from "../src/lib/sites/schema.ts";
import { cleanForm, FORM_PATH, GUARDED_CSP, pathOf, robotsTxt, serveSite, SITE_CSP, sitemapXml, type FormLead, type Found, type Openings, type ServeDeps, type ServeRequest } from "../src/lib/sites/serve.ts";
import type { StoredSite } from "../src/lib/sites/siteTools.ts";
import { turnstileKeys, verifyTurnstile } from "../src/lib/sites/turnstile.ts";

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
const ORIGIN = "https://lopez.mtsites.com";

function fake(found: Found = { live: { workspaceId: "w1", origin: ORIGIN, doc: DOC } }, allowed = true) {
  const box = { leads: [] as FormLead[], mails: [] as string[], logs: [] as string[], booked: [] as string[], taken: new Set<string>() };
  const deps: ServeDeps = {
    find: async (host) => (host === "lopez.mtsites.com" ? found : null),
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
    log: (m) => box.logs.push(m),
    year: YEAR,
  };
  return { deps, box };
}

const get = (path: string, host = "lopez.mtsites.com"): ServeRequest => ({ method: "GET", host, path, who: "h1" });
const post = (form: Record<string, string>, path = FORM_PATH): ServeRequest => ({ method: "POST", host: "lopez.mtsites.com", path, who: "h1", form });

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
  assert.equal((await serveSite(get("/", "other.mtsites.com"), fake().deps)).status, NOT_FOUND);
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

const KEY = "0x4AAAAAAAsitekey";
const TOKEN = "ts-token";

function guarded(answer: (token: string) => Promise<boolean>) {
  const made = fake({ live: { workspaceId: "w1", origin: ORIGIN, doc: DOC, turnstile: KEY } });
  made.deps.human = answer;
  return made;
}

test("with Turnstile on, forms get the check and the policy lets only its script in", async () => {
  const { deps } = guarded(async () => true);
  const home = await serveSite(get("/"), deps);
  has(home.body, `data-sitekey="${KEY}"`);
  has(home.body, `<script>${GUARD_JS}</script>`);
  assert.equal(home.headers["Content-Security-Policy"], GUARDED_CSP);
  has(GUARDED_CSP, "frame-src https://challenges.cloudflare.com");
  has(GUARDED_CSP, `'sha256-${createHash("sha256").update(GUARD_JS).digest("base64")}'`);
  const services = await serveSite(get("/services"), deps);
  lacks(services.body, "cf-turnstile");
  lacks(services.body, GUARD_JS);
  const { deps: off } = fake({ live: { workspaceId: "w1", origin: ORIGIN, doc: DOC, turnstile: KEY } });
  lacks((await serveSite(get("/"), off)).body, "cf-turnstile");
});

test("a form without a good Turnstile token is refused, and one with it goes through", async () => {
  const seen: string[] = [];
  const { deps, box } = guarded(async (t) => {
    seen.push(t);
    return t === TOKEN;
  });
  const form = { name: "Ana", email: "ana@example.com", message: "Leak", page: "/" };
  assert.equal((await serveSite(post(form), deps)).status, BAD);
  assert.equal((await serveSite(post({ ...form, "cf-turnstile-response": "bad" }), deps)).status, BAD);
  assert.equal(box.leads.length, 0);
  assert.equal((await serveSite(post({ ...form, "cf-turnstile-response": TOKEN }), deps)).status, OK);
  assert.equal(box.leads.length, 1);
  assert.deepEqual(seen, ["bad", TOKEN]);
});

test("if Turnstile can't be reached, the form still goes through and it's logged", async () => {
  const { deps, box } = guarded(async () => {
    throw new Error("timeout");
  });
  const res = await serveSite(post({ name: "Ana", email: "ana@example.com", page: "/", "cf-turnstile-response": TOKEN }), deps);
  assert.equal(res.status, OK);
  assert.equal(box.leads.length, 1);
  has(box.logs.join(" "), "Turnstile couldn't be reached");
});

test("Turnstile keys need both halves, and siteverify gets the secret, token and address", async () => {
  assert.deepEqual(turnstileKeys({ SITES_TURNSTILE_SITE_KEY: KEY }), { site: "", secret: "" });
  assert.deepEqual(turnstileKeys({ SITES_TURNSTILE_SITE_KEY: ` ${KEY} `, SITES_TURNSTILE_SECRET_KEY: "s" }), { site: KEY, secret: "s" });
  const sent: string[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    sent.push(`${String(url)} ${String(init?.body)}`);
    return new Response(JSON.stringify({ success: sent.length === 1 }), { status: OK });
  }) as typeof fetch;
  assert.equal(await verifyTurnstile(TOKEN, "s", "1.2.3.4", f), true);
  assert.equal(await verifyTurnstile(TOKEN, "s", "unknown", f), false);
  assert.equal(sent[0], `https://challenges.cloudflare.com/turnstile/v0/siteverify secret=s&response=${TOKEN}&remoteip=1.2.3.4`);
  lacks(sent[1], "remoteip");
  const down = (async () => new Response("", { status: OFFLINE })) as typeof fetch;
  await assert.rejects(verifyTurnstile(TOKEN, "s", "", down), (e: Error) => e.message.includes("503"));
});
