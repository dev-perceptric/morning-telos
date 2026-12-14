// Draws a website page (schema.ts) as one HTML document: the theme's CSS, the sections, and a small script for motion
// in browsers without CSS scroll timelines. Archon never writes any of this; he only picks parts (catalog.ts).
//
// Motion rules, kept here in code and checked in tests/sites.test.ts:
// - Content shows first. CSS only adds motion, and the fallback script only hides what it is about to animate.
// - Only opacity and transform move (plus the header's shadow), so nothing shifts the layout.
// - The hero's heading and button never animate; only its photo may move.
// - Every animation and transition sits inside @media (prefers-reduced-motion: no-preference).
// - At Subtle, Lively-only effects turn into calmer ones; at Off nothing moves.
// Shared by the Pages tab preview, the server and the tests. Pure.
import { buttonInk, type Link, type Page, type Photo, type Section, type SiteDoc, type Theme } from "./schema.ts";
import type { SlotDay } from "./bookingSlots.ts";
import { photoSources } from "./photos.ts";
import { LIVELY_ONLY, PRESET_LOOKS, SECTIONS, type Effect, type MotionLevel, type SectionType } from "./catalog.ts";

export type RenderOptions = {
  /** Every page of the site, for the header's links. */
  pages: readonly { path: string; title: string }[];
  /** In the Pages tab: links between pages and the form talk to the app instead of the browser. */
  preview?: boolean;
  /** Where the contact form posts. Left out, the form only shows. */
  formAction?: string;
  /** For the footer's copyright line. */
  year: number;
  /** The open times for a booking section (src/lib/sites/bookingSlots.ts). Left out, it says there are none. */
  booking?: readonly SlotDay[];
  /** On the live site: its address, like https://lopez-plumbing.example.site, for the canonical link, Open Graph and search data. */
  origin?: string;
  /** Cloudflare Turnstile's site key. Set, each form gets a spam check that loads only when the form comes near. */
  turnstile?: string;
};

type Ctx = RenderOptions & { site: SiteDoc; page: Page; level: MotionLevel };

// The five characters HTML needs escaped. Matches the & and < in "Tom & Jerry <3".
// https://regex101.com/?flavor=javascript&regex=%5B%26%3C%3E%22'%5D&testString=Tom%20%26%20Jerry%20%3C3
const ESCAPE_RE = /[&<>"']/g;
const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (v: unknown): string => String(v ?? "").replace(ESCAPE_RE, (c) => ENTITY[c]);

// A blank line between paragraphs. Matches the gap in "One.\n\nTwo."
// https://regex101.com/?flavor=javascript&regex=%5Cn%5Cs*%5Cn&testString=One.%0A%0ATwo.
const PARAGRAPHS_RE = /\n\s*\n/;
// A single line break inside a paragraph. Matches the break in "Line one\nLine two".
// https://regex101.com/?flavor=javascript&regex=%5Cn&testString=Line%20one%0ALine%20two
const LINE_RE = /\n/g;
// Spaces between words, for the headline reveal. Matches the space in "Same day".
// https://regex101.com/?flavor=javascript&regex=%5Cs%2B&testString=Same%20day
const SPACES_RE = /\s+/;
// Characters a tel: link can drop. Matches " ", "(", ")", "-" and "." in "(512) 555-0100".
// https://regex101.com/?flavor=javascript&regex=%5B%5E%2B0-9%5D&testString=(512)%20555-0100
const NOT_DIAL_RE = /[^+0-9]/g;

/** Items past this many share the last stagger delay, so a long list doesn't wait. */
const STAGGER_CAP = 7;
const STAR_COUNT = 5;
const STARS_FULL = "★★★★★";
const RATING_PLACES = 1;
/** Pricing cards per row at most. */
const MAX_PLAN_COLS = 3;

/** Calmer stand-ins for Lively-only effects at the Subtle level. */
const CALM: Record<string, Effect> = { "slide-left": "rise", "slide-right": "rise", marquee: "stagger", "slow-zoom": "scale-in", parallax: "none", "headline-reveal": "rise" };

/** The effect a section really shows at a motion level. */
export function effectFor(s: Pick<Section, "type" | "motion">, level: MotionLevel): Effect {
  if (level === "off") return "none";
  const want = s.motion ?? SECTIONS[s.type].defaultEffect;
  return level === "subtle" && LIVELY_ONLY.includes(want) ? (CALM[want] ?? "none") : want;
}

const paras = (t: unknown, cls = ""): string =>
  t ? String(t).split(PARAGRAPHS_RE).map((p) => `<p${cls ? ` class="${cls}"` : ""}>${esc(p.trim()).replace(LINE_RE, "<br>")}</p>`).join("") : "";

const isPagePath = (to: string) => to.startsWith("/");

function href(to: string, ctx: Ctx): string {
  if (to.startsWith("https://")) return `href="${esc(to)}" target="_blank" rel="noopener noreferrer"`;
  if (ctx.preview && isPagePath(to)) return `href="#" data-mt-page="${esc(to)}"`;
  return `href="${esc(to)}"`;
}

const button = (l: Link | undefined, ctx: Ctx, cls = "mt-btn"): string => (l ? `<a class="${cls}" ${href(l.to, ctx)}>${esc(l.label)}</a>` : "");

/** How wide a photo shows: the whole screen on phones, about half of it on wider screens. */
const SIZES = "(min-width: 900px) 50vw, 100vw";

/** A photo in its frame. Our own photos (photos.ts) come as AVIF or WebP in the size the screen needs. */
const img = (p: Photo, cls: string, first = false, sizes = SIZES): string => {
  const tag = `<img src="${esc(p.src)}" alt="${esc(p.alt)}" ${first ? 'fetchpriority="high" loading="eager"' : 'loading="lazy"'} decoding="async"`;
  const set = photoSources(p.src);
  const pic = set
    ? `<picture><source type="image/avif" srcset="${esc(set.avif)}" sizes="${sizes}"><source type="image/webp" srcset="${esc(set.webp)}" sizes="${sizes}">${tag}></picture>`
    : `${tag}>`;
  return `<div class="mt-ph ${cls}">${pic}</div>`;
};

const fx = (e: Effect): string => (e === "none" ? "" : ` data-fx="${e}"`);
const item = (i: number): string => ` data-fx-item style="--i:${Math.min(i, STAGGER_CAP)}"`;
const itemIf = (e: Effect, i: number): string => (e === "stagger" ? item(i) : "");
/** The wrapper's effect: a stagger moves the items, so the wrapper itself stays still. */
const wrapFx = (e: Effect): string => (e === "stagger" ? ' data-fx="stagger"' : fx(e));

function heading(text: unknown, e: Effect, tag = "h2"): string {
  if (!text) return "";
  if (e !== "headline-reveal") return `<${tag}>${esc(text)}</${tag}>`;
  const words = String(text).split(SPACES_RE).map((w, i) => `<span class="w" style="--i:${Math.min(i, STAGGER_CAP)}">${esc(w)}</span>`);
  return `<${tag} data-fx="headline-reveal">${words.join(" ")}</${tag}>`;
}

const head = (s: Section, e: Effect): string =>
  s.heading || s.text ? `<div class="mt-head">${heading(s.heading, e)}${paras(s.text, "mt-lead")}</div>` : "";

/** The start of every site form: which form it is, the page, a hidden field robots fill in, then name, email and phone. */
const formTop = (s: Section, ctx: Ctx, kind: string): string =>
  `<input type="hidden" name="kind" value="${kind}"><input type="hidden" name="section" value="${esc(s.id)}"><input type="hidden" name="page" value="${esc(ctx.page.path)}"><div class="mt-hp" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label></div><label>Name<input name="name" autocomplete="name" required maxlength="120"></label><label>Email<input name="email" type="email" autocomplete="email" required maxlength="200"></label><label>Phone<input name="phone" type="tel" autocomplete="tel" maxlength="40"></label>`;

/** Turnstile's spam check, shown only when Cloudflare needs the visitor to click it. */
const guard = (ctx: Ctx): string => (ctx.turnstile ? `<div class="cf-turnstile" data-sitekey="${esc(ctx.turnstile)}" data-appearance="interaction-only" data-size="flexible"></div>` : "");

const sec = (s: Section, cls: string, inner: string): string => `<section id="${esc(s.id)}" class="mt-sec mt-s-${s.type} v-${esc(s.variant)} ${cls}">${inner}</section>`;

const tel = (phone: unknown): string => `tel:${String(phone).replace(NOT_DIAL_RE, "")}`;

const count = (n: number, e: Effect, places = 0): string => {
  const shown = n.toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });
  return e === "count-up" ? `<span data-count="${n.toFixed(places)}">${shown}</span>` : shown;
};

function navLinks(s: Section, ctx: Ctx): Link[] {
  const own = s.links as Link[] | undefined;
  if (own?.length) return own;
  return ctx.pages.filter((p) => p.path !== "/").map((p) => ({ label: p.title.split(" | ")[0], to: p.path }));
}

type Draw = (s: Section, ctx: Ctx, e: Effect) => string;

const DRAW: Record<SectionType, Draw> = {
  header: (s, ctx) => {
    const logo = ctx.site.theme.logo;
    const name = esc((s.name as string | undefined) ?? ctx.site.name);
    const brand = `<a class="mt-brand" ${href("/", ctx)}>${logo ? `<img src="${esc(logo.src)}" alt="${esc(logo.alt)}" height="40">` : name}</a>`;
    const links = navLinks(s, ctx);
    const nav = links.map((l) => `<a ${href(l.to, ctx)}${l.to === ctx.page.path ? ' aria-current="page"' : ""}>${esc(l.label)}</a>`).join("");
    const phone = s.phone ? `<a class="mt-phone" href="${esc(tel(s.phone))}">${esc(s.phone)}</a>` : "";
    const menu = links.length ? `<details class="mt-menu"><summary>Menu</summary><nav aria-label="Pages">${nav}</nav></details><nav class="mt-nav" aria-label="Pages">${nav}</nav>` : "";
    return `<header class="mt-header v-${esc(s.variant)}"><div class="mt-wrap mt-bar">${brand}${menu}<div class="mt-act">${phone}${button(s.button as Link | undefined, ctx, "mt-btn sm")}</div></div></header>`;
  },
  hero: (s, ctx, e) => {
    const photo = s.photo as Photo | undefined;
    const media = photo ? `<div class="mt-hero-media"${e === "none" ? "" : ` data-hero-fx="${e}"`}>${img(photo, s.variant === "split-photo" ? "r43" : "r169", true, s.variant === "split-photo" ? SIZES : "100vw")}</div>` : "";
    const copy = `<div class="mt-hero-copy"><h1>${esc(s.heading)}</h1>${paras(s.text, "mt-lead")}<div class="mt-btns">${button(s.button as Link, ctx)}${button(s.button2 as Link | undefined, ctx, "mt-btn ghost")}</div></div>`;
    return sec(s, "", `<div class="mt-wrap mt-hero-in">${copy}${media}</div>`);
  },
  proof: (s, _ctx, e) => {
    const rating = s.rating as number | undefined;
    const stars = rating === undefined ? "" : `<span class="mt-stars" role="img" aria-label="${esc(rating)} out of ${STAR_COUNT} stars">${STARS_FULL}</span>`;
    const line =
      rating === undefined
        ? ""
        : `<p class="mt-proof-line">${stars}<span><b>${count(rating, e, RATING_PLACES)}</b>${s.count === undefined ? "" : ` from ${count(s.count as number, e)} reviews`}${s.source ? ` on ${esc(s.source)}` : ""}</span></p>`;
    const stats = ((s.stats as { value: number; suffix?: string; label: string }[] | undefined) ?? [])
      .map((x) => `<div class="mt-stat"><b>${count(x.value, e)}${esc(x.suffix ?? "")}</b><span>${esc(x.label)}</span></div>`)
      .join("");
    return sec(s, "mt-soft mt-slim", `<div class="mt-wrap mt-proof-in"${e === "count-up" ? "" : fx(e)}>${line}${stats ? `<div class="mt-stats">${stats}</div>` : ""}</div>`);
  },
  services: (s, ctx, e) => {
    const items = (s.items as { name: string; text?: string; price?: string; photo?: Photo; link?: Link }[]).map((x, i) => {
      const pic = s.variant === "photo-cards" && x.photo ? img(x.photo, "r43") : "";
      return `<article class="mt-card mt-svc"${itemIf(e, i)}>${pic}<div class="mt-svc-in"><h3>${esc(x.name)}${x.price ? ` <span class="mt-price">${esc(x.price)}</span>` : ""}</h3>${paras(x.text)}${x.link ? `<a class="mt-more" ${href(x.link.to, ctx)}>${esc(x.link.label)}</a>` : ""}</div></article>`;
    });
    return sec(s, "", `<div class="mt-wrap">${head(s, "none")}<div class="mt-grid ${s.variant === "list" ? "c2" : "c3"}"${wrapFx(e)}>${items.join("")}</div></div>`);
  },
  about: (s, _ctx, e) => {
    const photo = s.photo as Photo | undefined;
    const pic = photo && s.variant !== "plain" ? `<div class="mt-about-media">${img(photo, "r43")}</div>` : "";
    const textFx = e === "headline-reveal" ? "" : fx(e);
    return sec(s, "", `<div class="mt-wrap mt-about-in"><div class="mt-about-copy"${textFx}>${heading(s.heading, e)}${paras(s.text)}</div>${pic}</div>`);
  },
  steps: (s, _ctx, e) => {
    const items = (s.items as { title: string; text?: string }[]).map((x, i) => `<li class="mt-step"${itemIf(e, i)}><span class="mt-step-n" aria-hidden="true">${i + 1}</span><div><h3>${esc(x.title)}</h3>${paras(x.text)}</div></li>`);
    return sec(s, "mt-soft", `<div class="mt-wrap">${head(s, "none")}<ol class="mt-steps"${wrapFx(e)}>${items.join("")}</ol></div>`);
  },
  reviews: (s, _ctx, e) => {
    const list = s.items as { quote: string; name: string; place?: string; stars?: number }[];
    const card = (x: (typeof list)[number], i: number, extra = "") =>
      `<figure class="mt-card mt-review${extra}"${itemIf(e, i)}>${x.stars ? `<span class="mt-stars" role="img" aria-label="${x.stars} out of ${STAR_COUNT} stars">${STARS_FULL.slice(0, x.stars)}</span>` : ""}<blockquote>${paras(x.quote)}</blockquote><figcaption><b>${esc(x.name)}</b>${x.place ? `, ${esc(x.place)}` : ""}</figcaption></figure>`;
    if (e === "marquee") {
      const once = list.map((x, i) => card(x, i)).join("");
      const twice = list.map((x, i) => card(x, i, " mt-marquee-dup")).join("").replaceAll('<figure class="mt-card mt-review mt-marquee-dup"', '<figure aria-hidden="true" class="mt-card mt-review mt-marquee-dup"');
      return sec(s, "", `<div class="mt-wrap">${head(s, "none")}</div><div class="mt-marquee"><div class="mt-marquee-track">${once}${twice}</div></div>`);
    }
    return sec(s, "", `<div class="mt-wrap">${head(s, "none")}<div class="mt-grid ${s.variant === "quote" ? "c1 mt-quotes" : "c3"}"${wrapFx(e)}>${list.map((x, i) => card(x, i)).join("")}</div></div>`);
  },
  gallery: (s, _ctx, e) => {
    const shapes = s.variant === "masonry" ? ["r34", "r43", "r11"] : ["r11"];
    const pics = (s.photos as Photo[]).map((p, i) => `<div class="mt-gal-item"${itemIf(e, i)}${e === "scale-in" ? fx(e) : ""}>${img(p, shapes[i % shapes.length])}</div>`);
    return sec(s, "", `<div class="mt-wrap">${head(s, "none")}<div class="mt-gal v-${esc(s.variant)}"${e === "scale-in" ? "" : wrapFx(e)}>${pics.join("")}</div></div>`);
  },
  pricing: (s, ctx, e) => {
    const list = s.items as { name: string; price: string; per?: string; text?: string; features?: string[]; button?: Link; featured?: boolean }[];
    if (s.variant === "table") {
      const rows = list.map((x) => `<tr><th scope="row">${esc(x.name)}</th><td>${esc(x.text ?? "")}</td><td class="mt-num">${esc(x.price)}${x.per ? ` <small>${esc(x.per)}</small>` : ""}</td></tr>`);
      return sec(s, "", `<div class="mt-wrap">${head(s, "none")}<div class="mt-table-wrap"${fx(e === "stagger" ? "rise" : e)}><table class="mt-table"><tbody>${rows.join("")}</tbody></table></div></div>`);
    }
    const cards = list.map(
      (x, i) =>
        `<article class="mt-card mt-plan${x.featured ? " featured" : ""}"${itemIf(e, i)}><h3>${esc(x.name)}</h3><p class="mt-plan-price"><b>${esc(x.price)}</b>${x.per ? ` <span>${esc(x.per)}</span>` : ""}</p>${paras(x.text)}${x.features?.length ? `<ul class="mt-feat">${x.features.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}${button(x.button, ctx, x.featured ? "mt-btn" : "mt-btn ghost")}</article>`,
    );
    return sec(s, "mt-soft", `<div class="mt-wrap">${head(s, "none")}<div class="mt-grid c${Math.min(list.length, MAX_PLAN_COLS)}"${wrapFx(e)}>${cards.join("")}</div></div>`);
  },
  faq: (s, _ctx, e) => {
    const list = s.items as { q: string; a: string }[];
    const body =
      s.variant === "accordion"
        ? list.map((x) => `<details class="mt-qa"><summary>${esc(x.q)}</summary><div class="mt-qa-a">${paras(x.a)}</div></details>`).join("")
        : `<div class="mt-grid c2">${list.map((x) => `<div class="mt-qa2"><h3>${esc(x.q)}</h3>${paras(x.a)}</div>`).join("")}</div>`;
    return sec(s, "", `<div class="mt-wrap mt-faq-in"${fx(e)}>${heading(s.heading ?? "Questions", "none")}${body}</div>`);
  },
  contact: (s, ctx, e) => {
    const hours = (s.hours as { days: string; time: string }[] | undefined) ?? [];
    const info = [
      s.phone ? `<p><a href="${esc(tel(s.phone))}">${esc(s.phone)}</a></p>` : "",
      s.email ? `<p><a href="mailto:${esc(s.email)}">${esc(s.email)}</a></p>` : "",
      s.address ? `<p>${esc(s.address)}</p>` : "",
      hours.length ? `<table class="mt-hours"><tbody>${hours.map((h) => `<tr><th scope="row">${esc(h.days)}</th><td>${esc(h.time)}</td></tr>`).join("")}</tbody></table>` : "",
    ].join("");
    const action = ctx.formAction ? esc(ctx.formAction) : "#";
    const form =
      s.form === false
        ? ""
        : `<form class="mt-card mt-form" method="post" action="${action}" data-mt-form>${formTop(s, ctx, "contact")}<label>How can we help?<textarea name="message" rows="4" maxlength="2000"></textarea></label>${guard(ctx)}<button class="mt-btn" type="submit">${esc(s.button ?? "Send")}</button><p class="mt-form-note" role="status"></p></form>`;
    return sec(s, "mt-soft", `<div class="mt-wrap mt-contact-in"${fx(e)}><div class="mt-contact-info">${heading(s.heading, "none")}${paras(s.text, "mt-lead")}${info}</div>${form}</div>`);
  },
  booking: (s, ctx, e) => {
    const days = ctx.booking ?? [];
    const action = ctx.formAction ? esc(ctx.formAction) : "#";
    const options = days.map((d) => `<optgroup label="${esc(d.label)}">${d.slots.map((x) => `<option value="${esc(x.at)}">${esc(d.label)}, ${esc(x.label)}</option>`).join("")}</optgroup>`).join("");
    const form = days.length
      ? `<form class="mt-card mt-form" method="post" action="${action}" data-mt-form>${formTop(s, ctx, "booking")}<label>Pick a time<select name="at" required><option value="">Choose a day and time</option>${options}</select></label><label>Anything we should know?<textarea name="message" rows="3" maxlength="2000"></textarea></label>${guard(ctx)}<button class="mt-btn" type="submit">${esc(s.button ?? "Request this time")}</button><p class="mt-form-note" role="status">${esc(s.note ?? "We confirm by email.")}</p></form>`
      : `<div class="mt-card mt-form"><p>There are no open times right now. Please call or send us a message instead.</p></div>`;
    return sec(s, "mt-soft", `<div class="mt-wrap mt-contact-in"${fx(e)}><div class="mt-contact-info">${heading(s.heading, "none")}${paras(s.text, "mt-lead")}</div>${form}</div>`);
  },
  cta: (s, ctx, e) => {
    const photo = s.photo as Photo | undefined;
    const bg = photo ? `<div class="mt-cta-bg"${e === "parallax" ? " data-par" : ""}><img src="${esc(photo.src)}" alt="" loading="lazy" decoding="async"></div>` : "";
    const textFx = ["headline-reveal", "parallax"].includes(e) ? "" : fx(e);
    return sec(s, `${photo ? "has-photo" : ""}`, `${bg}<div class="mt-wrap mt-cta-in"${textFx}><div>${heading(s.heading, e)}${paras(s.text)}</div>${button(s.button as Link, ctx, "mt-btn inv")}</div>`);
  },
  footer: (s, ctx) => {
    const name = esc((s.name as string | undefined) ?? ctx.site.name);
    const links = ((s.links as Link[] | undefined) ?? navLinks({ ...s, links: undefined }, ctx)).map((l) => `<a ${href(l.to, ctx)}>${esc(l.label)}</a>`).join("");
    const contact = [s.phone ? `<a href="${esc(tel(s.phone))}">${esc(s.phone)}</a>` : "", s.email ? `<a href="mailto:${esc(s.email)}">${esc(s.email)}</a>` : "", s.address ? `<span>${esc(s.address)}</span>` : ""].filter(Boolean).join("");
    return `<footer class="mt-footer v-${esc(s.variant)}"><div class="mt-wrap mt-foot-in"><div><b class="mt-foot-name">${name}</b>${paras(s.text)}</div>${links ? `<nav aria-label="Footer">${links}</nav>` : ""}${contact ? `<div class="mt-foot-contact">${contact}</div>` : ""}</div><div class="mt-wrap mt-copy">© ${ctx.year} ${name}</div></footer>`;
  },
};

/** One section's HTML. */
export const renderSection = (s: Section, ctx: Ctx): string => DRAW[s.type](s, ctx, effectFor(s, ctx.level));

const BUTTON_RADIUS: Record<string, string> = { pill: "999px", round: "10px", square: "var(--radius)" };

/** The Google Fonts stylesheet for the theme's two fonts. */
export function fontsHref(t: Theme): string {
  const fam = [...new Set([t.fonts.heading, t.fonts.body])].map((f) => `family=${f.replaceAll(" ", "+")}:wght@400;600;700;800`);
  return `https://fonts.googleapis.com/css2?${fam.join("&")}&display=swap`;
}

/** The theme as CSS custom properties. */
export function themeVars(t: Theme): string {
  const look = PRESET_LOOKS[t.preset];
  const vars: Record<string, string> = {
    "--c-primary": t.colors.primary,
    "--c-ink": buttonInk(t.colors.primary),
    "--c-text": t.colors.text,
    "--c-bg": t.colors.background,
    "--c-soft": t.colors.soft,
    "--f-head": `"${t.fonts.heading}"`,
    "--f-body": `"${t.fonts.body}"`,
    "--radius": look.radius,
    "--btn-r": BUTTON_RADIUS[look.button],
    "--hw": look.headingWeight,
    "--track": look.headingTrack,
    "--h1": look.h1,
    "--pad": look.pad,
    "--shadow": look.shadow,
  };
  return `:root{${Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(";")}}`;
}

/** Layout and looks. No motion here: that's MOTION_CSS. */
export const BASE_CSS = `*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--c-bg);color:var(--c-text);font:400 1.0625rem/1.6 var(--f-body),system-ui,sans-serif;--c-muted:color-mix(in srgb,var(--c-text) 82%,var(--c-bg));--c-line:color-mix(in srgb,var(--c-text) 12%,transparent)}
img{display:block;max-width:100%}
figure,blockquote{margin:0}
h1,h2,h3{font-family:var(--f-head),Georgia,serif;font-weight:var(--hw);letter-spacing:var(--track);line-height:1.12;margin:0 0 .5em;text-wrap:balance}
h1{font-size:clamp(calc(var(--h1) * .62),7vw,var(--h1))}
h2{font-size:clamp(1.75rem,4vw,2.6rem)}
h3{font-size:1.2rem;line-height:1.3}
p{margin:0 0 1em;text-wrap:pretty}
a{color:inherit}
:focus-visible{outline:3px solid var(--c-primary);outline-offset:3px}
.mt-skip{position:absolute;left:-9999px;top:8px;background:var(--c-bg);padding:8px 12px;z-index:20}
.mt-skip:focus{left:8px}
.mt-wrap{width:min(1160px,100% - 40px);margin-inline:auto}
.mt-sec{padding-block:calc(var(--pad) * .6);position:relative}
.mt-soft{background:var(--c-soft)}
.mt-sec.mt-slim{padding-block:28px}
.mt-head{max-width:720px;margin-bottom:40px}
.mt-lead{font-size:1.15rem;color:var(--c-muted);max-width:62ch}
.mt-btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 24px;border-radius:var(--btn-r);background:var(--c-primary);color:var(--c-ink);font-weight:600;text-decoration:none;border:2px solid var(--c-primary);cursor:pointer;font-family:inherit;font-size:1rem}
.mt-btn.sm{min-height:44px;padding:0 18px}
.mt-btn.ghost{background:transparent;color:var(--c-text);border-color:currentColor}
.mt-btn.inv{background:var(--c-ink);color:var(--c-primary);border-color:var(--c-ink)}
.mt-btns{display:flex;flex-wrap:wrap;gap:12px;margin-top:28px}
.mt-card{background:var(--c-bg);border-radius:var(--radius);box-shadow:var(--shadow);border:1px solid var(--c-line);padding:28px;overflow:hidden}
.mt-grid{display:grid;gap:20px;grid-template-columns:1fr}
.mt-ph{overflow:hidden;border-radius:var(--radius);background:var(--c-soft)}
.mt-ph img{width:100%;height:100%;object-fit:cover}
.mt-ph picture{display:contents}
.r43{aspect-ratio:4/3}.r169{aspect-ratio:16/9}.r11{aspect-ratio:1}.r34{aspect-ratio:3/4}
.mt-header{position:sticky;top:0;z-index:10;background:var(--c-bg);border-bottom:1px solid var(--c-line)}
.mt-bar{display:flex;align-items:center;gap:16px;min-height:68px}
.mt-brand{font-family:var(--f-head),serif;font-weight:var(--hw);font-size:1.2rem;text-decoration:none;margin-right:auto}
.mt-brand img{height:40px;width:auto}
.mt-nav{display:none;gap:22px}
.mt-nav a,.mt-menu nav a{text-decoration:none;font-weight:500}
.mt-nav a[aria-current]{color:var(--c-primary)}
.mt-menu{position:relative}
.mt-menu summary{list-style:none;cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:600}
.mt-menu summary::-webkit-details-marker{display:none}
.mt-menu nav{position:absolute;right:0;top:100%;display:grid;gap:4px;min-width:200px;background:var(--c-bg);border:1px solid var(--c-line);border-radius:var(--radius);box-shadow:var(--shadow);padding:10px}
.mt-menu nav a{padding:10px 12px}
.mt-act{display:flex;align-items:center;gap:14px}
.mt-phone{display:none;font-weight:600;text-decoration:none}
.mt-header.v-centered .mt-bar{flex-wrap:wrap;justify-content:center}
.mt-hero-in{display:grid;gap:40px;align-items:center}
.mt-s-hero .mt-lead{margin-top:8px}
.v-centered .mt-hero-copy{text-align:center;max-width:780px;margin-inline:auto}
.v-centered .mt-btns{justify-content:center}
.mt-s-hero.v-full-photo{padding:0;color:#fff;min-height:min(86vh,760px);display:grid;align-items:end;overflow:hidden}
.mt-s-hero.v-full-photo .mt-hero-in{position:relative;z-index:1;padding-block:calc(var(--pad) * .8)}
.mt-s-hero.v-full-photo .mt-hero-media{position:absolute;inset:0;z-index:0}
.mt-s-hero.v-full-photo .mt-hero-media .mt-ph{height:100%;aspect-ratio:auto;border-radius:0}
.mt-s-hero.v-full-photo .mt-hero-media::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgb(0 0 0 / .25),rgb(0 0 0 / .68))}
.mt-s-hero.v-full-photo .mt-lead,.mt-s-hero.v-full-photo .mt-btn.ghost{color:#fff}
.mt-proof-in{display:flex;flex-wrap:wrap;gap:24px 48px;align-items:center;justify-content:center;text-align:center}
.mt-proof-line{margin:0;display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:center}
.mt-stars{color:#b45309;letter-spacing:2px}
.mt-stats{display:grid;grid-template-columns:repeat(2,minmax(120px,1fr));gap:20px 40px}
.mt-stat b{display:block;font-family:var(--f-head),serif;font-size:2.2rem;line-height:1.1;font-variant-numeric:tabular-nums}
.mt-stat span{color:var(--c-muted)}
.mt-svc{padding:0;display:flex;flex-direction:column}
.mt-svc-in{padding:24px}
.mt-price{display:inline-block;font-family:var(--f-body),sans-serif;font-size:.95rem;font-weight:600;color:var(--c-primary);margin-left:6px}
.mt-more{font-weight:600;color:var(--c-primary)}
.v-list .mt-svc{box-shadow:none;border-width:0 0 1px;border-radius:0}
.mt-about-in{display:grid;gap:40px;align-items:center}
.v-plain .mt-about-copy{max-width:720px;margin-inline:auto}
.mt-steps{list-style:none;margin:0;padding:0;display:grid;gap:20px}
.mt-step{display:flex;gap:18px;align-items:flex-start}
.mt-step-n{flex:none;width:44px;height:44px;border-radius:50%;background:var(--c-primary);color:var(--c-ink);display:grid;place-items:center;font-weight:700}
.v-timeline .mt-steps{border-left:2px solid var(--c-line);padding-left:20px;gap:32px}
.v-timeline .mt-step-n{margin-left:-43px}
.mt-review blockquote{margin:12px 0 16px;font-size:1.05rem}
.mt-review figcaption{color:var(--c-muted)}
.mt-quotes .mt-review{max-width:820px;margin-inline:auto;text-align:center;box-shadow:none;border:0;background:transparent}
.mt-quotes blockquote{font-family:var(--f-head),serif;font-size:clamp(1.3rem,2.6vw,1.8rem);line-height:1.35}
.mt-marquee{overflow:hidden;padding-block:8px}
.mt-marquee-track{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:20px;width:min(1160px,100% - 40px);margin-inline:auto}
.mt-marquee-dup{display:none}
.mt-gal{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}
.mt-gal.v-masonry{display:block;columns:2;column-gap:12px}
.mt-gal.v-masonry .mt-gal-item{break-inside:avoid;margin-bottom:12px}
.mt-plan{display:flex;flex-direction:column}
.mt-plan.featured{border:2px solid var(--c-primary)}
.mt-plan-price b{font-family:var(--f-head),serif;font-size:2.2rem}
.mt-plan-price span{color:var(--c-muted)}
.mt-plan .mt-btn{margin-top:auto}
.mt-feat{padding-left:20px;margin:0 0 24px}
.mt-table-wrap{overflow-x:auto}
.mt-table{width:100%;border-collapse:collapse}
.mt-table th,.mt-table td{text-align:left;padding:16px 12px;border-bottom:1px solid var(--c-line);vertical-align:top}
.mt-num{white-space:nowrap;font-weight:600}
.mt-faq-in{max-width:820px}
.mt-qa{border-bottom:1px solid var(--c-line)}
.mt-qa summary{cursor:pointer;padding:20px 0;font-weight:600;font-size:1.1rem;list-style:none;display:flex;justify-content:space-between;gap:16px}
.mt-qa summary::-webkit-details-marker{display:none}
.mt-qa summary::after{content:"+";font-size:1.4rem;line-height:1}
.mt-qa[open] summary::after{content:"\\2212"}
.mt-qa-a{padding-bottom:16px;color:var(--c-muted)}
.mt-contact-in{display:grid;gap:40px;align-items:start}
.mt-hours{border-collapse:collapse;margin-top:12px}
.mt-hours th{text-align:left;padding:4px 24px 4px 0;font-weight:600}
.mt-form{display:grid;gap:14px}
.mt-form label{display:grid;gap:6px;min-width:0;font-weight:600;font-size:.95rem}
.mt-form input,.mt-form textarea,.mt-form select{width:100%;min-width:0;box-sizing:border-box;font:inherit;font-weight:400;padding:12px 14px;border:1px solid color-mix(in srgb,var(--c-text) 30%,transparent);border-radius:min(var(--radius),10px);background:var(--c-bg);color:var(--c-text);min-height:48px}
.mt-hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
.mt-form-note{margin:0;color:var(--c-muted)}
.mt-s-cta{background:var(--c-primary);color:var(--c-ink);overflow:hidden}
.mt-s-cta.v-split{background:var(--c-soft);color:var(--c-text)}
.mt-s-cta.v-split .mt-btn.inv{background:var(--c-primary);color:var(--c-ink);border-color:var(--c-primary)}
.mt-s-cta.has-photo{color:#fff;background:#111}
.mt-s-cta.has-photo .mt-btn.inv{background:var(--c-primary);color:var(--c-ink);border-color:var(--c-primary)}
.mt-cta-bg{position:absolute;inset:-12% 0;z-index:0}
.mt-cta-bg img{width:100%;height:100%;object-fit:cover;opacity:.4}
.mt-cta-in{position:relative;z-index:1;display:grid;gap:24px;align-items:center}
.mt-footer{border-top:1px solid var(--c-line);padding-block:48px 28px}
.mt-foot-in{display:grid;gap:28px}
.mt-foot-name{font-family:var(--f-head),serif;font-size:1.2rem;display:block;margin-bottom:8px}
.mt-footer nav,.mt-foot-contact{display:grid;gap:8px;align-content:start}
.mt-footer a{text-decoration:none}
.mt-copy{margin-top:32px;color:var(--c-muted);font-size:.9rem}
@media (min-width:768px){
.mt-sec{padding-block:var(--pad)}
.mt-sec.mt-slim{padding-block:28px}
.mt-grid.c2{grid-template-columns:repeat(2,1fr)}
.mt-grid.c3{grid-template-columns:repeat(3,1fr)}
.mt-stats{grid-template-columns:repeat(4,minmax(120px,1fr))}
.mt-gal{grid-template-columns:repeat(3,1fr)}
.mt-gal.v-masonry{columns:3}
.mt-steps{grid-template-columns:repeat(auto-fit,minmax(200px,1fr))}
.v-timeline .mt-steps{grid-template-columns:1fr}
.mt-contact-in{grid-template-columns:1fr 1fr}
.v-simple .mt-contact-in{grid-template-columns:1fr;max-width:720px}
.mt-cta-in{grid-template-columns:1fr auto}
.mt-foot-in{grid-template-columns:2fr 1fr 1fr}
.mt-phone{display:inline}
}
@media (min-width:900px){
.mt-nav{display:flex}
.mt-menu{display:none}
.v-split-photo .mt-hero-in{grid-template-columns:1.05fr 1fr}
.v-photo-left .mt-about-in{grid-template-columns:1fr 1fr}
.v-photo-left .mt-about-media{order:-1}
.v-photo-right .mt-about-in{grid-template-columns:1fr 1fr}
}`;

/**
 * All motion. Scroll effects use CSS scroll timelines where the browser has them; elsewhere MOTION_JS adds .mt-io
 * and reveals each part with .mt-in. Nothing here runs when the visitor's device asks for less motion.
 */
export const MOTION_CSS = `@keyframes mt-fade{from{opacity:0}}
@keyframes mt-rise{from{opacity:0;transform:translateY(16px)}}
@keyframes mt-scale{from{opacity:0;transform:scale(.96)}}
@keyframes mt-grow{from{transform:scale(.96)}}
@keyframes mt-left{from{opacity:0;transform:translateX(-32px)}}
@keyframes mt-right{from{opacity:0;transform:translateX(32px)}}
@keyframes mt-zoom{to{transform:scale(1.06)}}
@keyframes mt-par{from{transform:translateY(-6%)}to{transform:translateY(6%)}}
@keyframes mt-marq{to{transform:translateX(-50%)}}
@keyframes mt-shadow{to{box-shadow:0 2px 14px rgb(0 0 0 / .08)}}
@media (prefers-reduced-motion:no-preference){
:root{--ease:cubic-bezier(.2,.7,.2,1);interpolate-size:allow-keywords}
@view-transition{navigation:auto}
::view-transition-old(root),::view-transition-new(root){animation-duration:.3s}
.mt-btn,.mt-card,.mt-more{transition:transform .3s var(--ease),box-shadow .3s var(--ease)}
.mt-btn:hover,.mt-card:hover{transform:translateY(-2px)}
.mt-qa::details-content{transition:height .35s var(--ease),content-visibility .35s allow-discrete;height:0;overflow:clip}
.mt-qa[open]::details-content{height:auto}
[data-hero-fx=scale-in] img{animation:mt-grow .7s var(--ease) both}
[data-hero-fx=slow-zoom] img{animation:mt-zoom 18s ease-out both}
.mt-marquee .mt-marquee-track{display:flex;width:max-content;gap:20px;animation:mt-marq 48s linear infinite}
.mt-marquee .mt-marquee-dup{display:block}
.mt-marquee .mt-review{width:320px;flex:none}
.mt-marquee:hover .mt-marquee-track,.mt-marquee:focus-within .mt-marquee-track{animation-play-state:paused}
@supports (animation-timeline:view()) and (animation-range:0% 100%){
[data-fx=fade]{animation:mt-fade linear both;animation-timeline:view();animation-range:entry 0% entry 70%}
[data-fx=rise]{animation:mt-rise linear both;animation-timeline:view();animation-range:entry 0% entry 70%}
[data-fx=scale-in]{animation:mt-scale linear both;animation-timeline:view();animation-range:entry 0% entry 70%}
[data-fx=slide-left]{animation:mt-left linear both;animation-timeline:view();animation-range:entry 0% entry 80%}
[data-fx=slide-right]{animation:mt-right linear both;animation-timeline:view();animation-range:entry 0% entry 80%}
[data-fx=stagger]>[data-fx-item]{animation:mt-rise linear both;animation-timeline:view();animation-range:entry calc(var(--i) * 5%) entry calc(60% + var(--i) * 5%)}
[data-fx=headline-reveal] .w{display:inline-block;animation:mt-rise linear both;animation-timeline:view();animation-range:entry calc(var(--i) * 4%) entry calc(50% + var(--i) * 4%)}
[data-hero-fx=parallax] img{animation:mt-par linear both;animation-timeline:scroll(root);animation-range:0 100vh}
[data-par] img{animation:mt-par linear both;animation-timeline:view()}
.mt-header{animation:mt-shadow linear both;animation-timeline:scroll(root);animation-range:0 80px}
}
.mt-io [data-fx]:not([data-fx=stagger]):not([data-fx=headline-reveal]){transition:opacity .6s var(--ease),transform .6s var(--ease)}
.mt-io [data-fx=fade]:not(.mt-in){opacity:0}
.mt-io [data-fx=rise]:not(.mt-in),.mt-io [data-fx=stagger]:not(.mt-in)>[data-fx-item],.mt-io [data-fx=headline-reveal]:not(.mt-in) .w{opacity:0;transform:translateY(16px)}
.mt-io [data-fx=scale-in]:not(.mt-in){opacity:0;transform:scale(.96)}
.mt-io [data-fx=slide-left]:not(.mt-in){opacity:0;transform:translateX(-32px)}
.mt-io [data-fx=slide-right]:not(.mt-in){opacity:0;transform:translateX(32px)}
.mt-io [data-fx=stagger]>[data-fx-item],.mt-io [data-fx=headline-reveal] .w{display:inline-block;transition:opacity .6s var(--ease),transform .6s var(--ease);transition-delay:calc(var(--i) * 60ms)}
.mt-io [data-fx=stagger]>[data-fx-item]{display:revert}
}`;

/**
 * The fallback for browsers without scroll timelines, and the count-up. It hides a part only once it knows it will
 * show it again, so a page without this script, or with it broken, shows everything.
 */
export const MOTION_JS = `(()=>{if(matchMedia("(prefers-reduced-motion: reduce)").matches)return;var d=document,q=s=>d.querySelectorAll(s),io=()=>new IntersectionObserver((e,w)=>e.forEach(x=>{x.isIntersecting&&(x.target.dispatchEvent(new Event("mt-in")),w.unobserve(x.target))}),{rootMargin:"0px 0px -8% 0px"});if(!CSS.supports("(animation-timeline: view()) and (animation-range: 0% 100%)")){d.documentElement.classList.add("mt-io");var o=io();q("[data-fx]").forEach(e=>{e.addEventListener("mt-in",()=>e.classList.add("mt-in"),{once:1});o.observe(e)})}var c=io();q("[data-count]").forEach(e=>{e.addEventListener("mt-in",()=>{var t=+e.dataset.count,p=(e.dataset.count.split(".")[1]||"").length,s=performance.now(),f=n=>{var k=Math.min((n-s)/1200,1);e.textContent=(t*(1-Math.pow(1-k,3))).toLocaleString("en-US",{minimumFractionDigits:p,maximumFractionDigits:p});k<1&&requestAnimationFrame(f)};requestAnimationFrame(f)},{once:1});c.observe(e)})})();`;

/** In the Pages tab: page links ask the app to switch pages, and the form says it works once the site is live. */
/** Where Turnstile's script and frame come from. */
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";
/**
 * Loads Turnstile's script once a form is near the screen or someone starts filling it in, so pages without a form in
 * view load nothing extra. Allowed by its hash in the live site's policy (serve.ts).
 */
export const GUARD_JS = `(()=>{var d=document,f=d.querySelectorAll("[data-mt-form]"),l=0,go=()=>{if(l)return;l=1;var s=d.createElement("script");s.src="${TURNSTILE_ORIGIN}/turnstile/v0/api.js";s.async=1;d.head.appendChild(s)};if(!f.length)return;d.addEventListener("focusin",e=>e.target.closest&&e.target.closest("[data-mt-form]")&&go());if(window.IntersectionObserver){var o=new IntersectionObserver(e=>e.some(x=>x.isIntersecting)&&(go(),o.disconnect()),{rootMargin:"300px"});f.forEach(x=>o.observe(x))}else go()})();`;

export const PREVIEW_JS = `document.addEventListener("click",e=>{var a=e.target.closest("a[data-mt-page]");if(a){e.preventDefault();parent.postMessage({mtPage:a.dataset.mtPage},"*")}});document.addEventListener("submit",e=>{if(e.target.matches("[data-mt-form]")){e.preventDefault();var n=e.target.querySelector(".mt-form-note");if(n)n.textContent="This form starts working when your site is live."}});`;

const needsScript = (html: string): boolean => html.includes("data-fx") || html.includes("data-count");

/** The whole site's CSS for a theme. */
export const siteCss = (t: Theme): string => `${themeVars(t)}\n${BASE_CSS}\n${t.motion === "off" ? "" : MOTION_CSS}`;

/** One page of the site as a full HTML document. */
const firstText = (keys: readonly string[], sections: readonly Section[]): string | undefined =>
  sections.flatMap((x) => keys.map((k) => x[k])).find((v): v is string => typeof v === "string" && v.trim() !== "");

// Characters that could end a script tag inside JSON. Matches "<" in "</script>".
// https://regex101.com/?flavor=javascript&flags=g&regex=%3C&testString=%3C%2Fscript%3E
const LT_RE = /</g;

/** What search engines read about the business: LocalBusiness data from the site's own sections. */
export function businessData(site: SiteDoc, page: Page, origin: string): Record<string, unknown> {
  const all = [site.header, ...page.sections, site.footer];
  const hero = page.sections.find((x) => x.type === "hero")?.photo as Photo | undefined;
  const data: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    name: site.name,
    url: `${origin}/`,
    telephone: firstText(["phone"], all),
    email: firstText(["email"], all),
    address: firstText(["address"], all),
    image: hero?.src ?? site.theme.logo?.src,
  };
  return Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
}

/** The canonical link, Open Graph tags and search data for a live page. */
export function seoHead(site: SiteDoc, page: Page, origin: string): string {
  const url = `${origin}${page.path}`;
  const hero = page.sections.find((x) => x.type === "hero")?.photo as Photo | undefined;
  const json = JSON.stringify(businessData(site, page, origin)).replace(LT_RE, "\\u003c");
  return [
    `<link rel="canonical" href="${esc(url)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="${esc(site.name)}">`,
    `<meta property="og:title" content="${esc(page.title)}">`,
    page.description ? `<meta property="og:description" content="${esc(page.description)}">` : "",
    `<meta property="og:url" content="${esc(url)}">`,
    hero ? `<meta property="og:image" content="${esc(hero.src)}">` : "",
    `<meta name="twitter:card" content="${hero ? "summary_large_image" : "summary"}">`,
    page.path === "/" ? `<script type="application/ld+json">${json}</script>` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function renderPage(site: SiteDoc, page: Page, opts: RenderOptions): string {
  const ctx: Ctx = { ...opts, site, page, level: site.theme.motion };
  const body = page.sections.map((s) => renderSection(s, ctx)).join("\n");
  const html = `${renderSection(site.header, ctx)}\n<main id="main">\n${body}\n</main>\n${renderSection(site.footer, ctx)}`;
  const guarded = Boolean(opts.turnstile && !opts.preview && body.includes("data-mt-form"));
  const scripts = [site.theme.motion !== "off" && needsScript(body) ? MOTION_JS : "", opts.preview ? PREVIEW_JS : "", guarded ? GUARD_JS : ""].filter(Boolean);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(page.title)}</title>
<link rel="icon" href="${site.theme.logo ? esc(site.theme.logo.src) : "data:,"}">
${page.description ? `<meta name="description" content="${esc(page.description)}">` : ""}
${opts.origin ? seoHead(site, page, opts.origin) : ""}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${esc(fontsHref(site.theme))}">
<style>${siteCss(site.theme)}</style>
</head>
<body>
<a class="mt-skip" href="#main">Skip to content</a>
${html}
${scripts.map((s) => `<script>${s}</script>`).join("\n")}
</body>
</html>`;
}
