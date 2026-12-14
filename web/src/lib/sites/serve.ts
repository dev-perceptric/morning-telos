// Answers a visitor on a customer's live site: its pages, robots.txt and sitemap.xml, the contact form, which adds
// a lead to Midas's list and emails the owner, and the booking form, which asks for one of the open times from Cleo's
// rules (bookingSlots.ts) for the owner to confirm. The pages carry a strict Content Security Policy: the only script that
// runs is the motion script, by its hash. src/app/sites-render calls this with the real deps (serveServer.ts).
// No cookies, ever. Pure apart from hashing.
import { createHash } from "node:crypto";
import { isOpen, whenText, type SlotDay } from "./bookingSlots.ts";
import { GUARD_JS, MOTION_JS, renderPage, TURNSTILE_ORIGIN } from "./render.ts";
import type { Page, Section, SiteDoc } from "./schema.ts";
import type { StoredSite } from "./siteTools.ts";

/** turnstile: the Turnstile site key when this host's forms get the spam check (only on our own site domain). */
export type LiveSite = { workspaceId: string; origin: string; doc: StoredSite; turnstile?: string };
/** What a host shows: a live site, a site that is offline (with its name), or a move to the site's main address. */
export type Found = { live: LiveSite } | { offline: string } | { redirect: string } | null;

export type FormLead = { name: string; email: string; phone: string; message: string; page: string };
/** The open times a booking section offers now, how long each meeting is, and the workspace's time zone. */
export type Openings = { days: SlotDay[]; minutes: number; timezone: string };

export type ServeDeps = {
  find: (host: string) => Promise<Found>;
  /** False when this sender or this site sent too many forms lately. Counts this one. */
  formAllowed: (workspaceId: string, who: string) => Promise<boolean>;
  saveLead: (workspaceId: string, lead: FormLead) => Promise<void>;
  /** Emails the owner about the lead. Failures are the caller's to log; the visitor still sees thanks. */
  notify: (workspaceId: string, site: SiteDoc, lead: FormLead, origin: string) => Promise<void>;
  /** Asks Turnstile whether a form's token is good. Throws when Turnstile can't be reached. */
  human?: (token: string) => Promise<boolean>;
  openings: (workspaceId: string) => Promise<Openings>;
  /** Saves a booking request. False when someone asked for that time first. */
  book: (workspaceId: string, lead: FormLead, at: string, minutes: number) => Promise<boolean>;
  /** Emails the owner about a booking request. */
  notifyBooking: (workspaceId: string, lead: FormLead, when: string, origin: string) => Promise<void>;
  log?: (message: string) => void;
  year: number;
};

export type ServeRequest = { method: string; host: string; path: string; form?: Record<string, string>; who: string };
export type ServeResponse = { status: number; headers: Record<string, string>; body: string };

export const FORM_PATH = "/__form";

const HTTP_OK = 200;
const HTTP_MOVED = 301;
const HTTP_BAD = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_NOT_ALLOWED = 405;
const HTTP_CONFLICT = 409;
const HTTP_TOO_MANY = 429;
const HTTP_OFFLINE = 503;
const STATUS = { ok: HTTP_OK, moved: HTTP_MOVED, bad: HTTP_BAD, notFound: HTTP_NOT_FOUND, notAllowed: HTTP_NOT_ALLOWED, conflict: HTTP_CONFLICT, tooMany: HTTP_TOO_MANY, offline: HTTP_OFFLINE };
/** Browsers and Cloudflare may keep a page this many seconds, so a publish shows within a minute. */
const PAGE_CACHE = 60;
const NAME_MAX = 120;
const EMAIL_MAX = 200;
const PHONE_MAX = 40;
const MESSAGE_MAX = 2000;
const PAGE_MAX = 60;
const AT_MAX = 40;
const LIMITS = { name: NAME_MAX, email: EMAIL_MAX, phone: PHONE_MAX, message: MESSAGE_MAX, page: PAGE_MAX };

const hashOf = (js: string) => `'sha256-${createHash("sha256").update(js).digest("base64")}'`;
const policy = (guarded: boolean) =>
  [
    "default-src 'none'",
    guarded ? `script-src ${hashOf(MOTION_JS)} ${hashOf(GUARD_JS)} ${TURNSTILE_ORIGIN}` : `script-src ${hashOf(MOTION_JS)}`,
    ...(guarded ? [`frame-src ${TURNSTILE_ORIGIN}`, `connect-src 'self' ${TURNSTILE_ORIGIN}`] : ["connect-src 'self'"]),
    "style-src 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "img-src https: data:",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
/**
 * Only the motion script runs. Styles are inline, fonts come from Google, and photos from any https address. Pages
 * may read their own files (search tools read robots.txt that way).
 */
export const SITE_CSP = policy(false);
/** The same, plus Turnstile's loader, script and frame, for sites whose forms get the spam check. */
export const GUARDED_CSP = policy(true);

const html = (status: number, body: string, cache = false, csp = SITE_CSP): ServeResponse => ({
  status,
  body,
  headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": csp,
    "Cache-Control": cache ? `public, max-age=${PAGE_CACHE}` : "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  },
});
const text = (status: number, body: string, type: string): ServeResponse => ({ status, body, headers: { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": `public, max-age=${PAGE_CACHE}` } });

const PLAIN = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not found</title></head><body style="font-family:system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem"><h1>There's no site here.</h1></body></html>`;

/** A short page in the site's own look: a heading and a line, with its header and footer. */
function notice(doc: StoredSite, title: string, heading: string, body: string, year: number): string {
  const section: Section = { id: "notice", type: "about", variant: "plain", motion: "none", heading, text: body };
  const page: Page = { path: "/__notice", title: `${title} | ${doc.site.name}`, description: "", sections: [section] };
  return renderPage(doc.site, page, { pages: doc.pages.map((p) => ({ path: p.path, title: p.title })), year });
}

// One or more slashes at the end of a path. Matches the "/" at the end of "/services/"; rejects "/services".
// https://regex101.com/?flavor=javascript&regex=%2F%2B%24&testString=%2Fservices%2F
const TRAILING_SLASH_RE = /\/+$/;
// An email address: something, @, a name with a dot. Matches "ana@lopez.com"; rejects "ana@lopez".
// https://regex101.com/?flavor=javascript&regex=%5E%5B%5E%40%5Cs%5D%2B%40%5B%5E%40%5Cs%5D%2B%5C.%5B%5E%40%5Cs%5D%2B%24&testString=ana%40lopez.com
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
// Characters that break XML. Matches "&" in "Lopez & Sons".
// https://regex101.com/?flavor=javascript&flags=g&regex=%5B%3C%3E%26'%22%5D&testString=Lopez%20%26%20Sons
const XML_RE = /[<>&'"]/g;
const XML: Record<string, string> = { "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" };
const xml = (s: string) => s.replace(XML_RE, (c) => XML[c]);

/** The page path a request asks for: "/" for the home page, no trailing slash. */
export const pathOf = (path: string): string => (path.replace(TRAILING_SLASH_RE, "") || "/").toLowerCase();

export const robotsTxt = (origin: string): string => `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`;

export const sitemapXml = (origin: string, pages: readonly Pick<Page, "path">[]): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map((p) => `  <url><loc>${xml(`${origin}${p.path}`)}</loc></url>`).join("\n")}\n</urlset>\n`;

const clip = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** The lead a form sends, or what's wrong with it. */
export function cleanForm(form: Record<string, string>): { ok: true; lead: FormLead } | { ok: false; error: string } {
  const lead: FormLead = { name: clip(form.name, LIMITS.name), email: clip(form.email, LIMITS.email).toLowerCase(), phone: clip(form.phone, LIMITS.phone), message: clip(form.message, LIMITS.message), page: clip(form.page, LIMITS.page) || "/" };
  if (!lead.name) return { ok: false, error: "Add your name, then send it again." };
  if (!EMAIL_RE.test(lead.email)) return { ok: false, error: "Add an email address that works, then send it again." };
  return { ok: true, lead };
}

const errText = (e: unknown) => String((e as Error)?.message ?? e);

/** A booking request: the time must still be open. Saved as a lead too, with the time in its notes. */
async function bookingReply(form: Record<string, string>, lead: FormLead, site: LiveSite, deps: ServeDeps, say: (status: number, heading: string, body: string) => ServeResponse): Promise<ServeResponse> {
  const at = clip(form.at, AT_MAX);
  const open = await deps.openings(site.workspaceId);
  if (!at || !isOpen(open.days, at)) return say(STATUS.conflict, "That time isn't open.", "Someone may have just asked for it. Go back, reload the page and pick another time.");
  const when = whenText(at, open.timezone);
  if (!(await deps.book(site.workspaceId, lead, at, open.minutes))) return say(STATUS.conflict, "That time was just taken.", "Go back, reload the page and pick another time.");
  const noted = { ...lead, message: [`Asked to book ${when}.`, lead.message].filter(Boolean).join("\n") };
  await deps.saveLead(site.workspaceId, noted).catch((e) => deps.log?.(`Booking lead for ${site.workspaceId} wasn't saved: ${errText(e)}`));
  await deps.notifyBooking(site.workspaceId, lead, when, site.origin).catch((e) => deps.log?.(`Booking email for ${site.workspaceId} failed: ${errText(e)}`));
  return say(STATUS.ok, `Thanks. You asked for ${when}.`, `${site.doc.site.name} will confirm by email soon.`);
}

const TOKEN_MAX = 2048;
/**
 * Turnstile's answer for a form, when the site has the check. If Turnstile can't be reached, the form still goes
 * through: the hidden field and the rate limits still stop most robots.
 */
async function passed(form: Record<string, string>, site: LiveSite, deps: ServeDeps): Promise<boolean> {
  if (!site.turnstile || !deps.human) return true;
  const token = clip(form["cf-turnstile-response"], TOKEN_MAX);
  if (!token) return false;
  try {
    return await deps.human(token);
  } catch (e) {
    deps.log?.(`Turnstile couldn't be reached, so the form went through: ${errText(e)}`);
    return true;
  }
}

async function formReply(req: ServeRequest, site: LiveSite, deps: ServeDeps): Promise<ServeResponse> {
  const form = req.form ?? {};
  const say = (status: number, heading: string, body: string) => html(status, notice(site.doc, heading, heading, body, deps.year));
  // A filled-in hidden field means a robot. It gets the same thanks, and nothing is saved.
  if (clip(form.website, LIMITS.name)) return say(STATUS.ok, "Thanks. We got your message.", `${site.doc.site.name} will get back to you soon.`);
  const c = cleanForm(form);
  if (!c.ok) return say(STATUS.bad, "Something's missing.", c.error);
  if (!(await passed(form, site, deps))) return say(STATUS.bad, "The spam check didn't finish.", "Go back, wait a few seconds, and send it again.");
  if (!(await deps.formAllowed(site.workspaceId, req.who))) return say(STATUS.tooMany, "Too many messages.", "Please wait a few minutes and try again, or call us.");
  if (form.kind === "booking") return bookingReply(form, c.lead, site, deps, say);
  await deps.saveLead(site.workspaceId, c.lead);
  await deps.notify(site.workspaceId, site.doc.site, c.lead, site.origin).catch((e) => deps.log?.(`Lead email for ${site.workspaceId} failed: ${errText(e)}`));
  return say(STATUS.ok, "Thanks. We got your message.", `${site.doc.site.name} will get back to you soon.`);
}

/** One request to a site host. */
export async function serveSite(req: ServeRequest, deps: ServeDeps): Promise<ServeResponse> {
  const found = await deps.find(req.host);
  if (!found) return html(STATUS.notFound, PLAIN);
  if ("redirect" in found) return { status: STATUS.moved, body: "", headers: { Location: `${found.redirect}${req.path}`, "Cache-Control": `public, max-age=${PAGE_CACHE}` } };
  if ("offline" in found) return html(STATUS.offline, PLAIN.replace("There's no site here.", `${found.offline.replace(XML_RE, (c) => XML[c])} is offline for now.`));
  const site = found.live;
  const path = pathOf(req.path);
  if (req.method === "POST") return path === FORM_PATH ? formReply(req, site, deps) : html(STATUS.notAllowed, PLAIN);
  if (req.method !== "GET" && req.method !== "HEAD") return html(STATUS.notAllowed, PLAIN);
  if (path === "/robots.txt") return text(STATUS.ok, robotsTxt(site.origin), "text/plain");
  if (path === "/sitemap.xml") return text(STATUS.ok, sitemapXml(site.origin, site.doc.pages), "application/xml");
  const page = site.doc.pages.find((p) => p.path === path);
  const pages = site.doc.pages.map((p) => ({ path: p.path, title: p.title }));
  if (!page) return html(STATUS.notFound, notice(site.doc, "Page not found", "This page isn't here.", "Try the home page, or use the menu above.", deps.year));
  const booking = page.sections.some((x) => x.type === "booking") ? (await deps.openings(site.workspaceId)).days : undefined;
  const guarded = Boolean(site.turnstile && deps.human);
  const body = renderPage(site.doc.site, page, { pages, year: deps.year, origin: site.origin, formAction: FORM_PATH, booking, turnstile: guarded ? site.turnstile : undefined });
  return html(STATUS.ok, body, true, guarded ? GUARDED_CSP : SITE_CSP);
}
