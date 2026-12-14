// Checks what Archon sends for a website (catalog.ts) before it is saved: known sections, variants, effects and
// fields only, safe links and photos, readable colors, and at most one showy effect a page. Every error says what to
// fix, since Archon reads it and tries again. Shared by his tools (siteTools.ts), the Pages tab and the tests. Pure.
import {
  CHROME,
  EFFECTS,
  FONTS,
  MAX_PAGES,
  MAX_SECTIONS,
  MOTION_LEVELS,
  PRESET_LOOKS,
  PRESETS,
  SECTION_TYPES,
  SECTIONS,
  SHOWY,
  type Effect,
  type Field,
  type MotionLevel,
  type Preset,
  type SectionType,
} from "./catalog.ts";

export type Link = { label: string; to: string };
export type Photo = { src: string; alt: string };
export type Section = { id: string; type: SectionType; variant: string; motion?: Effect } & Record<string, unknown>;
export type Colors = { primary: string; text: string; background: string; soft: string };
export type Theme = { preset: Preset; motion: MotionLevel; colors: Colors; fonts: { heading: string; body: string }; logo: Photo | null };
export type Page = { path: string; title: string; description: string; sections: Section[] };
export type SiteDoc = { name: string; theme: Theme; header: Section; footer: Section };
export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = <T>(error: string): Result<T> => ({ ok: false, error });

const NAME_MAX = 60;
const TITLE_MAX = 60;
const DESCRIPTION_MAX = 160;
const LABEL_MAX = 40;
const URL_MAX = 500;
/** Body text needs this contrast against its background (WCAG AA). */
const MIN_CONTRAST = 4.5;
const HEX_CHANNELS = 3;
const BYTE = 255;
const HEX = 16;
const LINEAR_EDGE = 0.03928;
const LINEAR_DIV = 12.92;
const GAMMA_OFFSET = 0.055;
const GAMMA_DIV = 1.055;
const GAMMA = 2.4;
const LUMA_R = 0.2126;
const LUMA_G = 0.7152;
const LUMA_B = 0.0722;
const LUMA = [LUMA_R, LUMA_G, LUMA_B] as const;
const PAIR = 2;
const MASONRY_MIN = 3;
const FLARE = 0.05;
const ROUND = 100;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// A page path: / or one lowercase word with dashes. Matches "/", "/services", "/teeth-whitening"; not "/About" or "/a/b".
// https://regex101.com/?flavor=javascript&regex=%5E%5C%2F(%3F%3A%5Ba-z0-9%5D%5Ba-z0-9-%5D%7B0%2C39%7D)%3F%24&testString=%2Fservices
export const PATH_RE = /^\/(?:[a-z0-9][a-z0-9-]{0,39})?$/;
// A link inside the site: a page path with an optional anchor, or an anchor. Matches "/services#prices", "#book".
// https://regex101.com/?flavor=javascript&regex=%5E(%3F%3A%5C%2F(%3F%3A%5Ba-z0-9%5D%5Ba-z0-9-%5D%7B0%2C39%7D)%3F)%3F(%3F%3A%23%5Ba-z0-9-%5D%7B1%2C40%7D)%3F%24&testString=%2Fservices%23prices
const INSIDE_RE = /^(?:\/(?:[a-z0-9][a-z0-9-]{0,39})?)?(?:#[a-z0-9-]{1,40})?$/;
// A phone link. Matches "tel:+15125550100", "tel:512-555-0100"; not "tel:call me".
// https://regex101.com/?flavor=javascript&regex=%5Etel%3A%5C%2B%3F%5B0-9%20().-%5D%7B3%2C24%7D%24&testString=tel%3A%2B15125550100
const TEL_RE = /^tel:\+?[0-9 ().-]{3,24}$/;
// An email address, loosely. Matches "ana@shop.com"; not "ana@shop" or "a b@c.com".
// https://regex101.com/?flavor=javascript&regex=%5E%5B%5E%40%5Cs%5D%2B%40%5B%5E%40%5Cs%5D%2B%5C.%5B%5E%40%5Cs%5D%2B%24&testString=ana%40shop.com
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
// A color as #rrggbb. Matches "#1f4e79"; not "#fff" or "blue".
// https://regex101.com/?flavor=javascript&regex=%5E%23%5B0-9a-f%5D%7B6%7D%24&testString=%231f4e79
const HEX_RE = /^#[0-9a-f]{6}$/;
// A section id: a lowercase word with dashes. Matches "book", "hero-2"; not "Book" or "2-hero".
// https://regex101.com/?flavor=javascript&regex=%5E%5Ba-z%5D%5Ba-z0-9-%5D%7B0%2C29%7D%24&testString=hero-2
const ID_RE = /^[a-z][a-z0-9-]{0,29}$/;
// Line breaks inside a one-line text. Matches the break in "a\nb".
// https://regex101.com/?flavor=javascript&regex=%5Cs*%5Cn%5Cs*&testString=a%0Ab
const BREAKS_RE = /\s*\n\s*/g;
// Windows and old Mac line ends, made plain. Matches "\r\n" and "\r"; leaves "\n".
// https://regex101.com/?flavor=javascript&regex=%5Cr%5Cn%3F&testString=a%0D%0Ab
const CR_RE = /\r\n?/g;
// Three or more line breaks in a row, kept to one blank line. Matches "\n\n\n".
// https://regex101.com/?flavor=javascript&regex=%5Cn%7B3%2C%7D&testString=a%0A%0A%0Ab
const GAPS_RE = /\n{3,}/g;

/** A link's target, if it's one a site may have: a page, an anchor, https, tel: or mailto:. */
export function cleanTo(v: unknown): string | null {
  const to = typeof v === "string" ? v.trim() : "";
  if (!to || to.length > URL_MAX) return null;
  if (INSIDE_RE.test(to) || TEL_RE.test(to)) return to;
  if (to.startsWith("mailto:")) return EMAIL_RE.test(to.slice("mailto:".length)) ? to : null;
  return httpsUrl(to);
}

/** An https address, or null. */
export function httpsUrl(v: unknown): string | null {
  if (typeof v !== "string" || v.length > URL_MAX) return null;
  try {
    const u = new URL(v.trim());
    return u.protocol === "https:" && !u.username && !u.password ? u.toString() : null;
  } catch {
    return null;
  }
}

type Cleaner = (f: Field, v: unknown, where: string) => Result<unknown>;

const text = (f: Field & { max: number }, v: unknown, where: string, long: boolean): Result<unknown> => {
  if (typeof v !== "string") return fail(`${where} must be text.`);
  const t = long ? v.replace(CR_RE, "\n").replace(GAPS_RE, "\n\n").trim() : v.replace(BREAKS_RE, " ").trim();
  if (t.length > f.max) return fail(`${where} is too long: ${t.length} characters, the most is ${f.max}.`);
  return ok(t || undefined);
};

const link = (v: unknown, where: string): Result<Link> => {
  if (!isObj(v)) return fail(`${where} must be {label, to}.`);
  const label = typeof v.label === "string" ? v.label.trim() : "";
  if (!label || label.length > LABEL_MAX) return fail(`${where}.label must be 1 to ${LABEL_MAX} characters.`);
  const to = cleanTo(v.to);
  if (!to) return fail(`${where}.to must be a page like /services, an anchor like #book, an https address, tel: or mailto:.`);
  return ok({ label, to });
};

const photo = (v: unknown, where: string): Result<Photo> => {
  if (!isObj(v)) return fail(`${where} must be {src, alt}.`);
  const src = httpsUrl(v.src);
  if (!src) return fail(`${where}.src must be an https address of a photo.`);
  const alt = typeof v.alt === "string" ? v.alt.replace(BREAKS_RE, " ").trim() : "";
  if (!alt) return fail(`${where}.alt must say what the photo shows.`);
  if (alt.length > DESCRIPTION_MAX) return fail(`${where}.alt is too long, the most is ${DESCRIPTION_MAX} characters.`);
  return ok({ src, alt });
};

const CLEAN: Record<Field["kind"], Cleaner> = {
  text: (f, v, w) => text(f as Field & { max: number }, v, w, false),
  long: (f, v, w) => text(f as Field & { max: number }, v, w, true),
  number: (f, v, w) => {
    const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
    if (typeof n !== "number" || !Number.isFinite(n)) return fail(`${w} must be a number.`);
    const { min, max } = f as Field & { min: number; max: number };
    return n < min || n > max ? fail(`${w} must be from ${min} to ${max}.`) : ok(n);
  },
  bool: (_f, v, w) => (typeof v === "boolean" ? ok(v) : fail(`${w} must be true or false.`)),
  email: (_f, v, w) => (typeof v === "string" && EMAIL_RE.test(v.trim()) ? ok(v.trim().toLowerCase()) : fail(`${w} must be an email address.`)),
  link: (_f, v, w) => link(v, w),
  photo: (_f, v, w) => photo(v, w),
  strings: (f, v, w) => {
    const { max, itemMax } = f as Field & { max: number; itemMax: number };
    if (!Array.isArray(v)) return fail(`${w} must be a list of short lines.`);
    const lines = v.map((s) => (typeof s === "string" ? s.replace(BREAKS_RE, " ").trim() : "")).filter(Boolean);
    if (lines.length > max) return fail(`${w} has ${lines.length} lines, the most is ${max}.`);
    const long = lines.find((s) => s.length > itemMax);
    return long ? fail(`${w} has a line over ${itemMax} characters: "${long.slice(0, LABEL_MAX)}..."`) : ok(lines);
  },
  list: (f, v, w) => {
    const spec = f as Extract<Field, { kind: "list" }>;
    if (!Array.isArray(v)) return fail(`${w} must be a list.`);
    if (v.length < spec.min || v.length > spec.max) return fail(`${w} needs ${spec.min} to ${spec.max} items, it has ${v.length}.`);
    return v.reduce<Result<unknown[]>>((acc, item, i) => {
      if (!acc.ok) return acc;
      // The gallery's photos are photos, so their alt text gets the same check.
      const one = spec.of.src && spec.of.alt ? photo(item, `${w}[${i}]`) : fields(spec.of, item, `${w}[${i}]`);
      return one.ok ? ok([...acc.value, one.value]) : one;
    }, ok([]));
  },
};

/** An object's fields, checked against a spec. Unknown fields are refused so Archon learns the real names. */
function fields(spec: Record<string, Field>, v: unknown, where: string): Result<Record<string, unknown>> {
  if (!isObj(v)) return fail(`${where} must be an object.`);
  const unknown = Object.keys(v).find((k) => !(k in spec));
  if (unknown) return fail(`${where} has no field "${unknown}". Its fields are: ${Object.keys(spec).join(", ")}.`);
  return Object.entries(spec).reduce<Result<Record<string, unknown>>>((acc, [k, f]) => {
    if (!acc.ok) return acc;
    const raw = v[k];
    const empty = raw === undefined || raw === null || raw === "";
    if (empty) return "need" in f && f.need ? fail(`${where}.${k} is needed.`) : acc;
    const c = CLEAN[f.kind](f, raw, `${where}.${k}`);
    if (!c.ok) return c;
    if (c.value === undefined && "need" in f && f.need) return fail(`${where}.${k} is needed.`);
    return c.value === undefined ? acc : ok({ ...acc.value, [k]: c.value });
  }, ok({}));
}

const SECTION_KEYS = new Set(["id", "type", "variant", "motion"]);

/** One section. `taken` holds the ids already used on its page, so a new id never repeats one. */
export function cleanSection(v: unknown, taken: ReadonlySet<string> = new Set()): Result<Section> {
  if (!isObj(v)) return fail("A section must be an object like {type, variant, ...fields}.");
  const type = v.type as SectionType;
  if (!SECTION_TYPES.includes(type)) return fail(`Unknown section type "${String(v.type)}". Use one of: ${SECTION_TYPES.join(", ")}.`);
  const spec = SECTIONS[type];
  const variant = v.variant === undefined ? spec.variants[0] : String(v.variant);
  if (!spec.variants.includes(variant)) return fail(`${type} has no variant "${variant}". Use one of: ${spec.variants.join(", ")}.`);
  const motion = v.motion === undefined || v.motion === null ? undefined : (String(v.motion) as Effect);
  if (motion !== undefined && !(EFFECTS.includes(motion) && spec.effects.includes(motion))) return fail(`${type} can't use motion "${motion}". Use one of: ${spec.effects.join(", ")}.`);
  const rest = Object.fromEntries(Object.entries(v).filter(([k]) => !SECTION_KEYS.has(k)));
  const f = fields(spec.fields, rest, type);
  if (!f.ok) return f;
  if (spec.photoVariants?.includes(variant) && !f.value.photo) return fail(`${type} in the ${variant} variant needs a photo {src, alt}. Use another variant if there's no real photo.`);
  if (type === "proof" && f.value.rating === undefined && !(f.value.stats as unknown[] | undefined)?.length) return fail("proof needs a rating or at least one stat.");
  if (type === "gallery" && variant === "masonry" && (f.value.photos as unknown[]).length < MASONRY_MIN) return fail("gallery in the masonry variant needs at least 3 photos.");
  const id = v.id === undefined ? newId(type, taken) : String(v.id);
  if (!ID_RE.test(id)) return fail(`Section id "${id}" must be a lowercase word with dashes, like book or hero-2.`);
  return ok({ id, type, variant, ...(motion ? { motion } : {}), ...f.value });
}

/** The first free id for a section type: hero, then hero-2, hero-3... */
export function newId(type: SectionType, taken: ReadonlySet<string>): string {
  const tries = Array.from({ length: MAX_SECTIONS + 1 }, (_, i) => (i === 0 ? type : `${type}-${i + 1}`));
  return tries.find((t) => !taken.has(t)) ?? `${type}-${taken.size + 1}`;
}

/** A page: a path, a title and a description for search, and its sections. */
export function cleanPage(v: unknown): Result<Page> {
  if (!isObj(v)) return fail("A page must be {path, title, description, sections}.");
  const path = typeof v.path === "string" ? v.path.trim().toLowerCase() : "";
  if (!PATH_RE.test(path)) return fail(`Page path "${path}" must be / or one lowercase word with dashes, like /services.`);
  const title = typeof v.title === "string" ? v.title.replace(BREAKS_RE, " ").trim() : "";
  if (!title || title.length > TITLE_MAX) return fail(`${path} needs a title of 1 to ${TITLE_MAX} characters, naming the service and the place.`);
  const description = typeof v.description === "string" ? v.description.replace(BREAKS_RE, " ").trim() : "";
  if (description.length > DESCRIPTION_MAX) return fail(`${path}'s description is too long, the most is ${DESCRIPTION_MAX} characters.`);
  if (!Array.isArray(v.sections) || !v.sections.length) return fail(`${path} needs at least one section.`);
  if (v.sections.length > MAX_SECTIONS) return fail(`${path} has ${v.sections.length} sections, the most is ${MAX_SECTIONS}.`);
  const sections = v.sections.reduce<Result<Section[]>>((acc, s, i) => {
    if (!acc.ok) return acc;
    if (isObj(s) && CHROME.includes(s.type as SectionType)) return fail(`${path} section ${i + 1}: the ${String(s.type)} belongs to the whole site. Set it with update_section, not on a page.`);
    const c = cleanSection(s, new Set(acc.value.map((x) => x.id)));
    if (!c.ok) return fail(`${path} section ${i + 1}: ${c.error}`);
    return acc.value.some((x) => x.id === c.value.id) ? fail(`${path} has two sections with the id "${c.value.id}".`) : ok([...acc.value, c.value]);
  }, ok([]));
  if (!sections.ok) return sections;
  const showy = showyIn(sections.value);
  if (showy.length > 1) return fail(`${path} asks for ${showy.join(" and ")}. A page may use only one of ${SHOWY.join(", ")}.`);
  return ok({ path, title, description, sections: sections.value });
}

/** The showy effects a page asks for, by name. */
export const showyIn = (sections: readonly Section[]): Effect[] => sections.map((s) => s.motion).filter((m): m is Effect => m !== undefined && SHOWY.includes(m));

const hexIn = (v: unknown): string | null => (typeof v === "string" && HEX_RE.test(v.trim().toLowerCase()) ? v.trim().toLowerCase() : null);

/** Relative luminance of #rrggbb (WCAG 2). */
export function luminance(hex: string): number {
  const channels = Array.from({ length: HEX_CHANNELS }, (_, i) => parseInt(hex.slice(1 + i * PAIR, 1 + (i + 1) * PAIR), HEX) / BYTE);
  const lin = channels.map((c) => (c <= LINEAR_EDGE ? c / LINEAR_DIV : ((c + GAMMA_OFFSET) / GAMMA_DIV) ** GAMMA));
  return lin.reduce((sum, c, i) => sum + c * LUMA[i], 0);
}

/** WCAG contrast ratio of two colors, rounded to 2 places. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return Math.round(((hi + FLARE) / (lo + FLARE)) * ROUND) / ROUND;
}

const WHITE = "#ffffff";
const INK = "#111111";
/** The text color for a button in this color: white or near-black, whichever reads better. */
export const buttonInk = (primary: string): string => (contrast(primary, WHITE) >= contrast(primary, INK) ? WHITE : INK);

/**
 * A theme, from what Archon sends on top of `base` (the site's theme now, or the preset's look). Colors must pass
 * contrast: body text on the background and on the soft fill, and button text on the main color.
 */
export function cleanTheme(v: unknown, base?: Theme): Result<Theme> {
  const t = isObj(v) ? v : {};
  const preset = (t.preset === undefined ? (base?.preset ?? "clean") : String(t.preset)) as Preset;
  if (!PRESETS.includes(preset)) return fail(`Unknown preset "${preset}". Use one of: ${PRESETS.join(", ")}.`);
  const look = PRESET_LOOKS[preset];
  const presetChanged = base !== undefined && preset !== base.preset;
  const keptMotion = presetChanged || !base ? look.motion : base.motion;
  const motion = (t.motion === undefined ? keptMotion : String(t.motion)) as MotionLevel;
  if (!MOTION_LEVELS.includes(motion)) return fail(`Motion must be one of: ${MOTION_LEVELS.join(", ")}.`);
  const sent = isObj(t.colors) ? t.colors : {};
  const startColors = base && !presetChanged ? base.colors : look.colors;
  const colors = (Object.keys(look.colors) as (keyof Colors)[]).reduce<Result<Colors>>((acc, k) => {
    if (!acc.ok || sent[k] === undefined) return acc;
    const hex = hexIn(sent[k]);
    return hex ? ok({ ...acc.value, [k]: hex }) : fail(`colors.${k} must be a color like #1f4e79.`);
  }, ok({ ...startColors }));
  if (!colors.ok) return colors;
  const c = colors.value;
  const checks: [string, string, string][] = [
    ["text", c.text, c.background],
    ["text on the soft fill", c.text, c.soft],
    ["button text", buttonInk(c.primary), c.primary],
  ];
  const weak = checks.find(([, a, b]) => contrast(a, b) < MIN_CONTRAST);
  if (weak) return fail(`The ${weak[0]} is hard to read: contrast ${contrast(weak[1], weak[2])} to 1, it needs ${MIN_CONTRAST} to 1. Pick a darker or lighter color.`);
  const sentFonts = isObj(t.fonts) ? t.fonts : {};
  const startFonts = base && !presetChanged ? base.fonts : look.fonts;
  const fonts = { heading: sentFonts.heading === undefined ? startFonts.heading : String(sentFonts.heading), body: sentFonts.body === undefined ? startFonts.body : String(sentFonts.body) };
  const badFont = [fonts.heading, fonts.body].find((f) => !(FONTS as readonly string[]).includes(f));
  if (badFont) return fail(`Font "${badFont}" isn't on the list. Use one of: ${FONTS.join(", ")}.`);
  const logo = logoOf(t.logo, base);
  if (!logo.ok) return logo;
  return ok({ preset, motion, colors: c, fonts, logo: logo.value });
}

/** The logo Archon sent: left out keeps the old one, null takes it off. */
function logoOf(v: unknown, base?: Theme): Result<Photo | null> {
  if (v === undefined) return ok(base?.logo ?? null);
  if (v === null) return ok(null);
  return photo(v, "logo");
}

const HEADER: Section = { id: "header", type: "header", variant: "logo-left" };
const FOOTER: Section = { id: "footer", type: "footer", variant: "simple" };

/** The header or footer, with its fixed id. */
export function cleanChrome(v: unknown, type: "header" | "footer"): Result<Section> {
  if (v === undefined || v === null) return ok(type === "header" ? HEADER : FOOTER);
  const c = cleanSection(isObj(v) ? { ...v, type, id: type } : v);
  return c.ok ? ok({ ...c.value, id: type }) : c;
}

/** The site's name, like the business's name. */
export function cleanName(v: unknown): Result<string> {
  const name = typeof v === "string" ? v.replace(BREAKS_RE, " ").trim() : "";
  return name && name.length <= NAME_MAX ? ok(name) : fail(`The site needs a name of 1 to ${NAME_MAX} characters, like the business's name.`);
}

/** A whole site for create_site: its name, theme, header, footer and pages, with a home page at /. */
export function cleanSite(v: unknown): Result<{ site: SiteDoc; pages: Page[] }> {
  if (!isObj(v)) return fail("The site must be an object.");
  const name = cleanName(v.name);
  if (!name.ok) return name;
  const theme = cleanTheme(v.theme);
  if (!theme.ok) return theme;
  const header = cleanChrome(v.header, "header");
  if (!header.ok) return header;
  const footer = cleanChrome(v.footer, "footer");
  if (!footer.ok) return footer;
  if (!Array.isArray(v.pages) || !v.pages.length) return fail("The site needs at least a home page at /.");
  if (v.pages.length > MAX_PAGES) return fail(`A site may have ${MAX_PAGES} pages at most.`);
  const pages = v.pages.reduce<Result<Page[]>>((acc, p) => {
    if (!acc.ok) return acc;
    const c = cleanPage(p);
    if (!c.ok) return c;
    return acc.value.some((x) => x.path === c.value.path) ? fail(`Two pages have the path ${c.value.path}.`) : ok([...acc.value, c.value]);
  }, ok([]));
  if (!pages.ok) return pages;
  if (!pages.value.some((p) => p.path === "/")) return fail("The site needs a home page with the path /.");
  return ok({ site: { name: name.value, theme: theme.value, header: header.value, footer: footer.value }, pages: pages.value });
}

/** A theme read back from the database, or the preset's own look when it's missing or broken. */
export function themeOf(v: unknown): Theme {
  const c = cleanTheme(v);
  return c.ok ? c.value : (cleanTheme({}) as { ok: true; value: Theme }).value;
}
