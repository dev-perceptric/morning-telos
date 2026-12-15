// The website builder's parts: the catalog (src/lib/sites/catalog.ts), the checks (schema.ts) and the renderer (render.ts).
import assert from "node:assert/strict";
import test from "node:test";
import { EFFECTS, MOTION_LEVELS, SECTIONS, SECTION_TYPES, catalogText, type MotionLevel } from "../src/lib/sites/catalog.ts";
import { secretAsk } from "../src/lib/sites/safety.ts";
import { buttonInk, cleanPage, cleanSection, cleanSite, cleanTheme, contrast, httpsUrl, type Page, type Section, type SiteDoc } from "../src/lib/sites/schema.ts";
import { MOTION_CSS, MOTION_JS, PREVIEW_JS, effectFor, esc, renderPage, siteCss } from "../src/lib/sites/render.ts";

const PHOTO = { src: "https://images.example.com/a.jpg", alt: "A plumber fixing a sink" };
const PHOTOS = [PHOTO, PHOTO, PHOTO, PHOTO];
const YEAR = 2027;
const RATING = 4.9;
const REVIEWS = 212;
const YEARS = 15;
const FIVE_STARS = 5;
/** WCAG AA for body text. */
const READABLE = 4.5;
/** The motion script's size limit in bytes. */
const SCRIPT_MAX = 1200;

/** How many times a piece of text shows up in the page. */
const countOf = (html: string, needle: string): number => html.split(needle).length - 1;

// Text that moves something in CSS. Matches "animation:" and "transition:" in ".a{animation:x 1s}".
// https://regex101.com/?flavor=javascript&regex=animation%3A%7Ctransition%3A%7Canimation-timeline&testString=.a%7Banimation%3Ax%201s%7D
const MOVES_RE = /animation:|transition:|animation-timeline/;
// Any animation or transition at all. Matches "animation" in "animation-name"; rejects "color:red".
// https://regex101.com/?flavor=javascript&regex=animation%7Ctransition&testString=animation-name
const ANY_MOTION_RE = /animation|transition/;
// One keyframes block and its body. Matches "@keyframes mt-fade{from{opacity:0}}"; rejects ".a{opacity:0}".
// https://regex101.com/?flavor=javascript&flags=g&regex=%40keyframes%20%5B%5Cw-%5D%2B%5C%7B(.*)%5C%7D&testString=%40keyframes%20mt-fade%7Bfrom%7Bopacity%3A0%7D%7D
const KEYFRAMES_RE = /@keyframes [\w-]+\{(.*)\}/g;
// A CSS property name before its colon. Matches "opacity" in "opacity:0"; rejects "0".
// https://regex101.com/?flavor=javascript&flags=g&regex=(%5Ba-z-%5D%2B)%3A&testString=from%7Bopacity%3A0%3Btransform%3Ascale(.9)%7D
const PROP_RE = /([a-z-]+):/g;
// What a transition moves. Matches "opacity .6s,transform .6s" in "transition:opacity .6s,transform .6s}".
// https://regex101.com/?flavor=javascript&flags=g&regex=transition%3A(%5B%5E%3B%7D%5D%2B)&testString=.a%7Btransition%3Aopacity%20.6s%2Ctransform%20.6s%7D
const TRANSITION_RE = /transition:([^;}]+)/g;

/** Sample input for every field a section type has, so each one renders fully. */
const SAMPLE: Record<string, Record<string, unknown>> = {
  header: { name: "Lopez Plumbing", button: { label: "Book now", to: "#book" }, phone: "(512) 555-0100" },
  hero: { heading: "Same-day plumbing in Austin", text: "Licensed and insured.", button: { label: "Book now", to: "#book" }, button2: { label: "Call us", to: "tel:+15125550100" }, photo: PHOTO },
  proof: { rating: RATING, count: REVIEWS, source: "Google", stats: [{ value: YEARS, suffix: "+", label: "Years" }] },
  services: { heading: "What we fix", items: [{ name: "Leaks", text: "Found and fixed.", price: "From $89", photo: PHOTO }, { name: "Water heaters" }] },
  about: { heading: "Family owned since 2009", text: "We are a family.\n\nWe show up on time.", photo: PHOTO },
  steps: { heading: "How it works", items: [{ title: "Call" }, { title: "We come" }, { title: "Fixed" }] },
  reviews: { heading: "What people say", items: [{ quote: "Fast and kind.", name: "Ana", place: "Austin", stars: FIVE_STARS }, { quote: "Great work.", name: "Bo" }] },
  gallery: { heading: "Our work", photos: PHOTOS },
  pricing: { heading: "Prices", items: [{ name: "Visit", price: "$89", features: ["1 hour"], featured: true }, { name: "Install", price: "$499", per: "a job" }] },
  faq: { heading: "Questions", items: [{ q: "Do you work weekends?", a: "Yes." }] },
  contact: { heading: "Book a visit", phone: "(512) 555-0100", email: "hi@lopez.com", address: "1 Main St", hours: [{ days: "Mon to Fri", time: "8am to 6pm" }] },
  booking: { heading: "Book a visit", text: "Pick a time that suits you.", button: "Request this time", note: "We confirm by email." },
  cta: { heading: "Need a plumber today?", button: { label: "Book now", to: "#book" }, photo: PHOTO },
  footer: { name: "Lopez Plumbing", phone: "(512) 555-0100", email: "hi@lopez.com" },
};

function section(type: string, extra: Record<string, unknown> = {}): Section {
  const r = cleanSection({ type, ...SAMPLE[type], ...extra });
  assert.ok(r.ok, `${type}: ${r.ok ? "" : r.error}`);
  return r.value;
}

function site(motion: MotionLevel = "lively"): SiteDoc {
  const theme = cleanTheme({ preset: "clean", motion });
  assert.ok(theme.ok);
  return { name: "Lopez Plumbing", theme: theme.value, header: section("header", { id: "header" }), footer: section("footer", { id: "footer" }) };
}

const page = (sections: Section[]): Page => ({ path: "/", title: "Lopez Plumbing | Austin", description: "Same-day plumbing.", sections });
const PAGES = [{ path: "/", title: "Home" }, { path: "/services", title: "Services" }];
const render = (s: SiteDoc, p: Page, preview = false) => renderPage(s, p, { pages: PAGES, preview, year: YEAR });

test("every section type has variants, a default effect it allows, and a line in the tool text", () => {
  const text = catalogText();
  SECTION_TYPES.forEach((t) => {
    const spec = SECTIONS[t];
    assert.ok(spec.variants.length > 0, t);
    assert.ok(spec.effects.includes(spec.defaultEffect), t);
    assert.ok(spec.effects.every((e) => EFFECTS.includes(e)), t);
    assert.ok(text.includes(t), t);
  });
});

test("cleanSection: refuses unknown types, variants, effects and fields, and fills in an id", () => {
  assert.equal(cleanSection({ type: "carousel" }).ok, false);
  assert.equal(cleanSection({ ...SAMPLE.hero, type: "hero", variant: "video" }).ok, false);
  assert.equal(cleanSection({ ...SAMPLE.hero, type: "hero", motion: "marquee" }).ok, false);
  assert.equal(cleanSection({ ...SAMPLE.hero, type: "hero", script: "alert(1)" }).ok, false);
  assert.equal(cleanSection({ type: "hero", button: { label: "Go", to: "#book" } }).ok, false, "the heading is needed");
  const photoless = { ...SAMPLE.hero, photo: undefined };
  assert.equal(cleanSection({ ...photoless, type: "hero", variant: "split-photo" }).ok, false, "split-photo needs a photo");
  assert.equal(cleanSection({ ...photoless, type: "hero", variant: "centered" }).ok, true);
  const hero = cleanSection({ ...SAMPLE.hero, type: "hero" }, new Set(["hero"]));
  assert.ok(hero.ok);
  assert.equal(hero.value.id, "hero-2");
  assert.equal(hero.value.variant, "split-photo");
});

test("cleanSection: links and photos must be safe", () => {
  ["javascript:alert(1)", "http://plain.com", "https://user:pw@x.com", "data:text/html,hi"].forEach((to) =>
    assert.equal(cleanSection({ ...SAMPLE.hero, type: "hero", button: { label: "Go", to } }).ok, false, to),
  );
  ["#book", "/services", "tel:+15125550100", "mailto:hi@lopez.com", "https://lopez.com/a"].forEach((to) =>
    assert.equal(cleanSection({ ...SAMPLE.hero, type: "hero", button: { label: "Go", to } }).ok, true, to),
  );
  assert.equal(cleanSection({ ...SAMPLE.hero, type: "hero", photo: { src: "http://x.com/a.jpg", alt: "x" } }).ok, false);
  assert.equal(httpsUrl("https://x.com/a.jpg"), "https://x.com/a.jpg");
  assert.equal(httpsUrl("ftp://x.com"), null);
});

test("cleanSection: proof needs a rating or numbers, masonry needs enough photos", () => {
  assert.equal(cleanSection({ type: "proof" }).ok, false);
  assert.equal(cleanSection({ type: "gallery", variant: "masonry", photos: [PHOTO, PHOTO] }).ok, false);
  assert.equal(cleanSection({ type: "gallery", variant: "masonry", photos: PHOTOS }).ok, true);
});

test("cleanPage: one showy effect at most, no header or footer, unique ids", () => {
  const ok = cleanPage({ path: "/", title: "Home", sections: [{ ...SAMPLE.hero, type: "hero", motion: "parallax" }, { ...SAMPLE.reviews, type: "reviews" }] });
  assert.ok(ok.ok);
  const two = cleanPage({ path: "/", title: "Home", sections: [{ ...SAMPLE.hero, type: "hero", motion: "parallax" }, { ...SAMPLE.reviews, type: "reviews", motion: "marquee" }] });
  assert.equal(two.ok, false);
  assert.equal(cleanPage({ path: "/", title: "Home", sections: [{ ...SAMPLE.header, type: "header" }] }).ok, false);
  assert.equal(cleanPage({ path: "/About Us", title: "About", sections: [{ ...SAMPLE.faq, type: "faq" }] }).ok, false);
  assert.equal(cleanPage({ path: "/", title: "Home", sections: [] }).ok, false);
});

test("cleanTheme: text must be easy to read, and fonts come from the list", () => {
  assert.equal(cleanTheme({ preset: "clean", colors: { text: "#dddddd", background: "#ffffff" } }).ok, false);
  assert.equal(cleanTheme({ preset: "clean", fonts: { heading: "Comic Sans MS" } }).ok, false);
  assert.equal(cleanTheme({ preset: "clean", colors: { primary: "not a color" } }).ok, false);
  const t = cleanTheme({ preset: "bold", motion: "subtle", colors: { primary: "#0f766e" } });
  assert.ok(t.ok);
  assert.ok(contrast(buttonInk(t.value.colors.primary), t.value.colors.primary) >= READABLE);
  assert.ok(contrast(t.value.colors.text, t.value.colors.background) >= READABLE);
  const kept = cleanTheme({ motion: "off" }, t.value);
  assert.ok(kept.ok);
  assert.equal(kept.value.colors.primary, "#0f766e", "a change keeps what wasn't sent");
});

test("cleanSite: needs a home page and unique paths", () => {
  const home = { path: "/", title: "Home", sections: [{ ...SAMPLE.hero, type: "hero" }] };
  assert.equal(cleanSite({ name: "Lopez", pages: [{ ...home, path: "/about" }] }).ok, false);
  assert.equal(cleanSite({ name: "Lopez", pages: [home, home] }).ok, false);
  const r = cleanSite({ name: "Lopez", pages: [home] });
  assert.ok(r.ok);
  assert.equal(r.value.site.header.type, "header");
  assert.equal(r.value.site.footer.type, "footer");
});

test("effectFor: Subtle turns lively effects calm, Off turns everything off", () => {
  const s = section("reviews", { motion: "marquee" });
  assert.equal(effectFor(s, "lively"), "marquee");
  assert.equal(effectFor(s, "subtle"), "stagger");
  assert.equal(effectFor(s, "off"), "none");
  assert.equal(effectFor(section("hero", { motion: "parallax" }), "subtle"), "none");
  assert.equal(effectFor(section("faq"), "lively"), "rise", "the default effect");
});

test("renderer escapes text and keeps out scripts and bad links", () => {
  assert.equal(esc(`<b>"Tom" & 'Jerry'</b>`), "&lt;b&gt;&quot;Tom&quot; &amp; &#39;Jerry&#39;&lt;/b&gt;");
  const s = site();
  const html = render(s, page([section("hero", { heading: "<script>alert(1)</script>" }), section("about", { text: `Hi <img src=x onerror=alert(1)>` })]));
  assert.ok(!html.includes("<script>alert"), "heading is escaped");
  assert.ok(!html.includes("<img src=x"), "text is escaped");
  assert.ok(html.includes("&lt;script&gt;"));
  const out = render(s, page([section("hero", { button: { label: "Our reviews", to: "https://g.page/lopez" } })]));
  assert.ok(out.includes('<a class="mt-btn" href="https://g.page/lopez" target="_blank" rel="noopener noreferrer">'), "outside links open safely");
});

test("renderer draws every section type and variant at every motion level", () => {
  MOTION_LEVELS.forEach((level) => {
    const s = site(level);
    SECTION_TYPES.filter((t) => t !== "header" && t !== "footer").forEach((t) =>
      SECTIONS[t].variants.forEach((variant) =>
        SECTIONS[t].effects.forEach((motion) => {
          const html = render(s, page([section(t, { variant, motion })]));
          assert.ok(html.includes(`class="mt-sec mt-s-${t} v-${variant}`), `${t} ${variant} ${motion} ${level}`);
          assert.ok(html.startsWith("<!doctype html>"));
          if (level === "off") assert.ok(!html.includes("data-fx") && !html.includes("<script>"), `${t} ${motion} moves at Off`);
        }),
      ),
    );
  });
});

test("the hero's heading and button never animate", () => {
  ["scale-in", "slow-zoom", "parallax"].forEach((motion) => {
    const html = render(site(), page([section("hero", { motion })]));
    const copy = html.slice(html.indexOf('<div class="mt-hero-copy">'), html.indexOf('<div class="mt-hero-media"'));
    assert.ok(copy.length > 0);
    assert.ok(!copy.includes("data-fx"), motion);
    assert.ok(html.includes(`data-hero-fx="${motion}"`), motion);
  });
});

test("the hero photo loads first and the others load late, in boxes that keep their shape", () => {
  const html = render(site(), page([section("hero"), section("gallery")]));
  assert.equal(countOf(html, 'fetchpriority="high"'), 1);
  assert.ok(countOf(html, 'loading="lazy"') >= PHOTOS.length);
  assert.ok(countOf(html, '<div class="mt-ph r') > PHOTOS.length);
  assert.equal(countOf(html, '<div class="mt-ph"'), 0, "every photo box has a shape");
});

test("all motion sits inside the reduced-motion check, and only opacity and transform move", () => {
  const start = "@media (prefers-reduced-motion:no-preference){";
  const before = MOTION_CSS.slice(0, MOTION_CSS.indexOf(start));
  assert.ok(MOTION_CSS.includes(start));
  assert.ok(!MOVES_RE.test(before), "nothing moves outside the check");
  assert.ok(!ANY_MOTION_RE.test(siteCss(site("off").theme)), "Off ships no motion CSS");
  const frames = [...before.matchAll(KEYFRAMES_RE)].map((m) => m[1]);
  assert.ok(frames.length > 0);
  const props = frames.flatMap((f) => [...f.matchAll(PROP_RE)].map((m) => m[1]));
  assert.deepEqual([...new Set(props)].filter((p) => !["opacity", "transform", "box-shadow"].includes(p)), []);
  const transitions = [...MOTION_CSS.matchAll(TRANSITION_RE)].flatMap((m) => m[1].split(",").map((x) => x.trim().split(" ")[0]));
  assert.deepEqual([...new Set(transitions)].filter((p) => !["opacity", "transform", "box-shadow", "height", "content-visibility"].includes(p)), []);
});

test("pages ship one small script, and only when something moves", () => {
  assert.ok(MOTION_JS.length < SCRIPT_MAX, `${MOTION_JS.length} bytes`);
  assert.ok(MOTION_JS.includes("prefers-reduced-motion: reduce"));
  const still = render(site(), page([section("faq", { motion: "none" })]));
  assert.ok(!still.includes("<script>"));
  const moving = render(site(), page([section("services")]));
  assert.equal(countOf(moving, "<script>"), 1);
  assert.ok(!moving.includes(PREVIEW_JS));
});

test("in the preview, page links talk to the app and the form says it works once live", () => {
  const html = render(site(), page([section("contact")]), true);
  assert.ok(html.includes('data-mt-page="/services"'));
  assert.ok(html.includes(PREVIEW_JS));
  assert.ok(html.includes("data-mt-form"));
  assert.ok(!render(site(), page([section("contact")])).includes("data-mt-page"));
});

test("the marquee copies its reviews for the loop but hides the copies from screen readers", () => {
  const html = render(site(), page([section("reviews", { motion: "marquee" })]));
  const shown = (SAMPLE.reviews.items as unknown[]).length;
  assert.equal(countOf(html, 'aria-hidden="true" class="mt-card mt-review mt-marquee-dup"'), shown);
  assert.equal(countOf(html, 'class="mt-card mt-review"'), shown);
});

test("count-up shows the real number in the page, so it reads right without the script", () => {
  const html = render(site(), page([section("proof")]));
  assert.ok(html.includes('<span data-count="4.9">4.9</span>'));
  assert.ok(html.includes('<span data-count="212">212</span>'));
  const calm = render(site("off"), page([section("proof")]));
  assert.ok(!calm.includes("data-count") && calm.includes("4.9"));
});

// The only fields a live page's forms may have: the hidden ones, the honeypot, name, email, phone, a message and a time.
const FORM_FIELDS = new Set(["kind", "section", "page", "website", "name", "email", "phone", "message", "at"]);
// The name of each input, textarea or select on a page. Matches name="email" in <input name="email" type="email">.
// https://regex101.com/?flavor=javascript&flags=g&regex=%3C(%3F%3Ainput%7Ctextarea%7Cselect)%5Cb%5B%5E%3E%5D*%5Cbname%3D%22(%5B%5E%22%5D%2B)%22&testString=%3Cinput%20name%3D%22email%22%20type%3D%22email%22%3E
const FIELD_RE = /<(?:input|textarea|select)\b[^>]*\bname="([^"]+)"/g;

test("no section can put a password, card or other secret field on a live page", () => {
  const all = SECTION_TYPES.filter((t) => t !== "header" && t !== "footer").map((t) => section(t));
  const slots = [{ label: "Monday", slots: [{ at: "2027-03-15T14:00:00.000Z", label: "9:00 AM" }] }];
  const html = renderPage(site(), page(all), { pages: PAGES, year: YEAR, origin: "https://www.lopez.com", formAction: "/__form", booking: slots });
  const names = [...html.matchAll(FIELD_RE)].map((m) => m[1]);
  assert.ok(names.includes("email") && names.includes("at"), "the contact and booking forms are on the page");
  for (const n of names) assert.ok(FORM_FIELDS.has(n), `a form asks for "${n}"`);
  assert.doesNotMatch(html, /type="password"|autocomplete="cc-|autocomplete="(?:current|new)-password"/);
});

test("only live pages link to Report this site", () => {
  const p = page([section("faq")]);
  assert.match(renderPage(site(), p, { pages: PAGES, year: YEAR, origin: "https://www.lopez.com" }), /href="\/__report"/);
  assert.doesNotMatch(render(site(), p, true), /__report/);
  assert.doesNotMatch(render(site(), p), /__report/);
});

test("a site whose words ask visitors for a secret can't be published, and normal words pass", () => {
  const doc = { site: site(), pages: [page([section("faq")]), { ...page([section("about")]), path: "/services" }] };
  assert.equal(secretAsk(doc), null);
  const asks = [
    ["Enter your card number and CVV below.", "card number"],
    ["Log in with your bank login to pay.", "bank login"],
    ["Send us your Password to verify.", "Password"],
    ["Text us the verification code we sent.", "verification code"],
    ["We need your social security number.", "social security number"],
  ];
  for (const [text, word] of asks) {
    const bad = structuredClone(doc);
    bad.pages[1].sections = [section("about", { text })];
    const why = secretAsk(bad);
    assert.ok(why?.includes(`"${word}"`) && why.includes("The page /services"), `${text}: ${why}`);
  }
  const inFooter = structuredClone(doc);
  inFooter.site.footer = section("footer", { id: "footer", text: "Pay with your PIN number." });
  assert.ok(secretAsk(inFooter)?.startsWith("The footer"));
  const fine = structuredClone(doc);
  fine.pages[1].sections = [section("about", { text: "Passport photos and card printing, same day. We take cards and cash." })];
  assert.equal(secretAsk(fine), null);
});
