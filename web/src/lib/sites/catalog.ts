// The parts Archon builds a website from (supabase/035_sites.sql): section types, their layout variants and fields,
// the motion effects each may use, the style presets and the fonts. Archon only picks from these; he never writes
// HTML, CSS or scripts. schema.ts checks his picks against this file, render.ts draws them, and siteTools.ts lists
// them in his tool. Shared by the browser, the server and the tests. Pure.

export const SECTION_TYPES = ["header", "hero", "proof", "services", "about", "steps", "reviews", "gallery", "pricing", "faq", "contact", "booking", "cta", "footer"] as const;
export type SectionType = (typeof SECTION_TYPES)[number];

/** Sections that belong to the whole site (sites.header, sites.footer), not to one page. */
export const CHROME: readonly SectionType[] = ["header", "footer"];

export const EFFECTS = ["none", "fade", "rise", "stagger", "scale-in", "slide-left", "slide-right", "count-up", "marquee", "slow-zoom", "parallax", "headline-reveal"] as const;
export type Effect = (typeof EFFECTS)[number];

export const MOTION_LEVELS = ["off", "subtle", "lively"] as const;
export type MotionLevel = (typeof MOTION_LEVELS)[number];

/** Effects only the Lively level shows. At Subtle each becomes its calmer stand-in (render.ts effectFor). */
export const LIVELY_ONLY: readonly Effect[] = ["slide-left", "slide-right", "marquee", "slow-zoom", "parallax", "headline-reveal"];
/** Effects that draw the eye. A page may ask for at most one (schema.ts). */
export const SHOWY: readonly Effect[] = ["marquee", "slow-zoom", "parallax", "headline-reveal"];

/** A field in a section. `need` means the section can't be saved without it. */
export type Field =
  | { kind: "text"; max: number; need?: boolean; hint?: string }
  | { kind: "long"; max: number; need?: boolean; hint?: string }
  | { kind: "number"; min: number; max: number; need?: boolean; hint?: string }
  | { kind: "bool"; hint?: string }
  | { kind: "email"; need?: boolean }
  | { kind: "link"; need?: boolean; hint?: string }
  | { kind: "photo"; need?: boolean; hint?: string }
  | { kind: "strings"; max: number; itemMax: number; hint?: string }
  | { kind: "list"; min: number; max: number; of: Record<string, Field>; hint?: string };

export type SectionSpec = {
  /** What it is, for Archon. */
  about: string;
  variants: readonly string[];
  /** Variants that need a photo. */
  photoVariants?: readonly string[];
  effects: readonly Effect[];
  /** The effect when the section doesn't ask for one, at Subtle and Lively. */
  defaultEffect: Effect;
  fields: Record<string, Field>;
};

// Longest text each kind of field takes, and the sizes of lists.
const SUFFIX = 6;
const LABEL = 30;
const LINE = 40;
const NAME = 60;
const HEADING = 90;
const NOTE = 160;
const ADDRESS = NOTE;
const LINK_TO = 200;
const ITEM_TEXT = 240;
const INTRO = 300;
const QUOTE = 400;
const PHOTO_SRC = 500;
const ANSWER = 800;
const STORY = 1200;
const FEATURE = 80;
const STARS = 5;
const MAX_REVIEWS = 10_000_000;
const MAX_STAT = 1_000_000_000;
const STEPS_MIN = 2;
const STEPS_MAX = 6;
const HEADER_LINKS = 6;
const DAYS = 7;
const FOOTER_LINKS = 8;
const FEATURES = 10;
const MANY = 12;
const PHOTOS_MIN = 2;
const PHOTOS_MAX = 24;
const PLANS = 4;
const STATS = 4;

const heading: Field = { kind: "text", max: HEADING, hint: "The section's heading" };
const intro: Field = { kind: "long", max: INTRO, hint: "A sentence or two under the heading" };
const photo: Field = { kind: "photo" };
const link: Field = { kind: "link" };

export const SECTIONS: Record<SectionType, SectionSpec> = {
  header: {
    about: "The top bar on every page: the logo or name, links to the other pages and one button. Gets a soft shadow when the visitor scrolls.",
    variants: ["logo-left", "centered"],
    effects: ["none"],
    defaultEffect: "none",
    fields: {
      name: { kind: "text", max: NAME, hint: "Shown when there is no logo. The site name when left out" },
      button: { ...link, hint: "The one button, like Book now" },
      phone: { kind: "text", max: LABEL, hint: "Shown as a tap-to-call link on phones" },
      links: { kind: "list", min: 0, max: HEADER_LINKS, of: { label: { kind: "text", max: LABEL, need: true }, to: { kind: "text", max: LINK_TO, need: true } }, hint: "Leave out to link every page" },
    },
  },
  hero: {
    about: "The first screen: what the business does and where, and one button to book. The heading and button never animate; only the photo moves.",
    variants: ["split-photo", "full-photo", "centered"],
    photoVariants: ["split-photo", "full-photo"],
    effects: ["none", "scale-in", "slow-zoom", "parallax"],
    defaultEffect: "scale-in",
    fields: {
      heading: { kind: "text", max: HEADING, need: true, hint: "What the business does and where, like Same-day plumbing in Austin" },
      text: intro,
      button: { kind: "link", need: true },
      button2: { ...link, hint: "A second, plain link, like Call us" },
      photo: { ...photo, hint: "A real photo of the work, the place or the team" },
    },
  },
  proof: {
    about: "A slim bar right under the hero: the star rating and review count, or up to 4 numbers that matter.",
    variants: ["stars-bar", "numbers"],
    effects: ["none", "fade", "rise", "count-up"],
    defaultEffect: "count-up",
    fields: {
      rating: { kind: "number", min: 0, max: STARS, hint: "Like 4.9" },
      count: { kind: "number", min: 0, max: MAX_REVIEWS, hint: "How many reviews" },
      source: { kind: "text", max: LINE, hint: "Where the reviews are, like Google" },
      stats: { kind: "list", min: 0, max: STATS, of: { value: { kind: "number", min: 0, max: MAX_STAT, need: true }, suffix: { kind: "text", max: SUFFIX, hint: "Like + or %" }, label: { kind: "text", max: LINE, need: true } } },
    },
  },
  services: {
    about: "What the business sells: one short block per service, with the price when Knowledge has it.",
    variants: ["cards", "list", "photo-cards"],
    effects: ["none", "fade", "rise", "stagger"],
    defaultEffect: "stagger",
    fields: {
      heading,
      text: intro,
      items: { kind: "list", min: 1, max: MANY, of: { name: { kind: "text", max: NAME, need: true }, text: { kind: "long", max: ITEM_TEXT }, price: { kind: "text", max: LABEL, hint: "Like From $89" }, photo, link } },
    },
  },
  about: {
    about: "Who runs the business and why to trust them, with a photo.",
    variants: ["photo-left", "photo-right", "plain"],
    photoVariants: ["photo-left", "photo-right"],
    effects: ["none", "fade", "rise", "slide-left", "slide-right", "headline-reveal"],
    defaultEffect: "rise",
    fields: { heading: { ...heading, need: true }, text: { kind: "long", max: STORY, need: true, hint: "Short paragraphs, a blank line between them" }, photo },
  },
  steps: {
    about: "How it works, in 2 to 6 steps. Only when booking really has steps.",
    variants: ["numbered", "timeline"],
    effects: ["none", "fade", "rise", "stagger"],
    defaultEffect: "stagger",
    fields: { heading, text: intro, items: { kind: "list", min: STEPS_MIN, max: STEPS_MAX, of: { title: { kind: "text", max: NAME, need: true }, text: { kind: "long", max: LINK_TO } } } },
  },
  reviews: {
    about: "Real reviews with a first name and town. Never invent one.",
    variants: ["cards", "quote"],
    effects: ["none", "fade", "rise", "stagger", "marquee"],
    defaultEffect: "stagger",
    fields: {
      heading,
      items: { kind: "list", min: 1, max: MANY, of: { quote: { kind: "long", max: QUOTE, need: true }, name: { kind: "text", max: NAME, need: true }, place: { kind: "text", max: NAME }, stars: { kind: "number", min: 1, max: STARS } } },
    },
  },
  gallery: {
    about: "Photos of real work: before and after, jobs, the place.",
    variants: ["grid", "masonry"],
    effects: ["none", "fade", "stagger", "scale-in"],
    defaultEffect: "stagger",
    fields: { heading, text: intro, photos: { kind: "list", min: PHOTOS_MIN, max: PHOTOS_MAX, of: { src: { kind: "text", max: PHOTO_SRC, need: true }, alt: { kind: "text", max: NOTE, need: true } } } },
  },
  pricing: {
    about: "Prices or packages, only ones Knowledge has.",
    variants: ["cards", "table"],
    effects: ["none", "fade", "rise", "stagger"],
    defaultEffect: "stagger",
    fields: {
      heading,
      text: intro,
      items: {
        kind: "list",
        min: 1,
        max: PLANS,
        of: {
          name: { kind: "text", max: NAME, need: true },
          price: { kind: "text", max: LABEL, need: true, hint: "Like $149" },
          per: { kind: "text", max: LABEL, hint: "Like a month" },
          text: { kind: "long", max: LINK_TO },
          features: { kind: "strings", max: FEATURES, itemMax: FEATURE },
          button: link,
          featured: { kind: "bool", hint: "Mark one plan as the main pick" },
        },
      },
    },
  },
  faq: {
    about: "3 to 5 questions customers really ask, with short answers.",
    variants: ["accordion", "two-column"],
    effects: ["none", "fade", "rise"],
    defaultEffect: "rise",
    fields: { heading, items: { kind: "list", min: 1, max: MANY, of: { q: { kind: "text", max: NOTE, need: true }, a: { kind: "long", max: ANSWER, need: true } } } },
  },
  contact: {
    about: "How to reach or book: a short form, the phone, email, address and hours. Give it the id book when the buttons link to #book.",
    variants: ["form-side", "simple"],
    effects: ["none", "fade", "rise"],
    defaultEffect: "rise",
    fields: {
      heading: { ...heading, need: true },
      text: intro,
      phone: { kind: "text", max: LABEL },
      email: { kind: "email" },
      address: { kind: "text", max: ADDRESS },
      hours: { kind: "list", min: 0, max: DAYS, of: { days: { kind: "text", max: LABEL, need: true }, time: { kind: "text", max: LINE, need: true } } },
      form: { kind: "bool", hint: "Show the contact form. On unless false" },
      button: { kind: "text", max: LABEL, hint: "The form's button, like Get a quote" },
    },
  },
  booking: {
    about: "Lets visitors ask for a time. It lists open times from Cleo's booking rules, and the owner confirms each one by email. Give it the id book when the buttons link to #book, and then leave the contact form out.",
    variants: ["picker"],
    effects: ["none", "fade", "rise"],
    defaultEffect: "rise",
    fields: {
      heading: { ...heading, need: true },
      text: intro,
      button: { kind: "text", max: LABEL, hint: "The form's button, like Request this time" },
      note: { kind: "text", max: NOTE, hint: "A line under the button, like We confirm by email within the hour" },
    },
  },
  cta: {
    about: "A band near the end that asks for the booking again.",
    variants: ["band", "split"],
    effects: ["none", "fade", "rise", "headline-reveal", "parallax"],
    defaultEffect: "rise",
    fields: { heading: { ...heading, need: true }, text: intro, button: { kind: "link", need: true }, photo: { ...photo, hint: "A background photo, needed for parallax" } },
  },
  footer: {
    about: "The bottom of every page: name, contact details and links.",
    variants: ["simple", "columns"],
    effects: ["none"],
    defaultEffect: "none",
    fields: {
      name: { kind: "text", max: NAME },
      text: { kind: "long", max: LINK_TO },
      phone: { kind: "text", max: LABEL },
      email: { kind: "email" },
      address: { kind: "text", max: ADDRESS },
      links: { kind: "list", min: 0, max: FOOTER_LINKS, of: { label: { kind: "text", max: LABEL, need: true }, to: { kind: "text", max: LINK_TO, need: true } } },
    },
  },
};

export const PRESETS = ["clean", "bold", "warm", "editorial"] as const;
export type Preset = (typeof PRESETS)[number];

export type PresetLook = {
  about: string;
  /** Used when the brand gives none. */
  colors: { primary: string; text: string; background: string; soft: string };
  fonts: { heading: string; body: string };
  /** CSS values. */
  radius: string;
  headingWeight: string;
  headingTrack: string;
  /** The biggest heading on a computer. Phones get about 70% of it. */
  h1: string;
  button: "pill" | "round" | "square";
  shadow: string;
  /** Space above and below each section on a computer. */
  pad: string;
  motion: MotionLevel;
};

export const PRESET_LOOKS: Record<Preset, PresetLook> = {
  clean: {
    about: "Calm and simple: lots of white space, soft corners. Fits most service businesses.",
    colors: { primary: "#1f4e79", text: "#1a1a1a", background: "#ffffff", soft: "#f2f5f8" },
    fonts: { heading: "Inter", body: "Inter" },
    radius: "12px",
    headingWeight: "700",
    headingTrack: "-0.02em",
    h1: "3.2rem",
    button: "round",
    shadow: "0 1px 2px rgb(0 0 0 / 0.06), 0 8px 24px rgb(0 0 0 / 0.06)",
    pad: "96px",
    motion: "subtle",
  },
  bold: {
    about: "Big type, strong color, square corners. Fits trades, gyms and anything loud.",
    colors: { primary: "#c2410c", text: "#111111", background: "#ffffff", soft: "#fff4ec" },
    fonts: { heading: "Archivo", body: "Inter" },
    radius: "4px",
    headingWeight: "800",
    headingTrack: "-0.03em",
    h1: "4rem",
    button: "square",
    shadow: "0 2px 0 rgb(0 0 0 / 0.9)",
    pad: "88px",
    motion: "lively",
  },
  warm: {
    about: "Friendly and soft: rounded shapes and a warm background. Fits cafes, salons, care and kids.",
    colors: { primary: "#9a3f1d", text: "#2b2118", background: "#fffaf3", soft: "#f6ede1" },
    fonts: { heading: "Fraunces", body: "Nunito Sans" },
    radius: "20px",
    headingWeight: "600",
    headingTrack: "-0.01em",
    h1: "3.4rem",
    button: "pill",
    shadow: "0 10px 30px rgb(80 50 20 / 0.10)",
    pad: "96px",
    motion: "subtle",
  },
  editorial: {
    about: "Classic and quiet: serif headings, thin lines, no shadows. Fits law, finance, clinics and design studios.",
    colors: { primary: "#1d3b2f", text: "#1b1b1b", background: "#fbfbf8", soft: "#efeee8" },
    fonts: { heading: "Playfair Display", body: "Source Sans 3" },
    radius: "0px",
    headingWeight: "600",
    headingTrack: "-0.01em",
    h1: "3.6rem",
    button: "square",
    shadow: "none",
    pad: "112px",
    motion: "subtle",
  },
};

/** Google Fonts a site may use. Two at most on a page: one for headings, one for the rest. */
export const FONTS = [
  "Archivo",
  "DM Sans",
  "DM Serif Display",
  "Fraunces",
  "Inter",
  "Lato",
  "Libre Baskerville",
  "Lora",
  "Manrope",
  "Merriweather",
  "Montserrat",
  "Nunito Sans",
  "Open Sans",
  "Playfair Display",
  "Poppins",
  "Raleway",
  "Roboto",
  "Rubik",
  "Source Sans 3",
  "Space Grotesk",
  "Work Sans",
] as const;

/** Most pages a site may have. supabase/035_sites.sql holds the same limit. */
export const MAX_PAGES = 20;
/** Most sections on one page, not counting the header and footer. */
export const MAX_SECTIONS = 20;

/** The catalog as plain text, for Archon's create_site tool. */
export function catalogText(): string {
  const field = (n: string, f: Field): string => {
    const need = "need" in f && f.need ? " (needed)" : "";
    const hint = "hint" in f && f.hint ? `: ${f.hint}` : "";
    if (f.kind === "list") return `${n}: list of ${f.min}-${f.max} {${Object.entries(f.of).map(([k, v]) => field(k, v)).join(", ")}}${hint}`;
    if (f.kind === "link") return `${n}: {label, to}${need}${hint}`;
    if (f.kind === "photo") return `${n}: {src, alt}${need}${hint}`;
    if (f.kind === "strings") return `${n}: list of up to ${f.max} short lines`;
    if (f.kind === "number") return `${n}: number ${f.min}-${f.max}${need}${hint}`;
    if (f.kind === "bool") return `${n}: true or false${hint}`;
    if (f.kind === "email") return `${n}: email${need}`;
    return `${n}: text up to ${f.max}${need}${hint}`;
  };
  const lines = SECTION_TYPES.map((t) => {
    const s = SECTIONS[t];
    const where = CHROME.includes(t) ? " Site-wide." : "";
    return `- ${t}: ${s.about}${where} Variants: ${s.variants.join(", ")}. Motion: ${s.effects.join(", ")}. Fields: ${Object.entries(s.fields).map(([k, v]) => field(k, v)).join("; ")}.`;
  });
  return [
    "Sections (each is {type, variant, motion?, id?, ...fields}):",
    ...lines,
    `Links: "to" is a page path like /services, an anchor like #book, https://..., tel:+15125550100 or mailto:... Photos: "src" is an https address of a real photo; "alt" says what it shows.`,
    `Motion: Lively-only effects (${LIVELY_ONLY.join(", ")}) turn calm at Subtle, and every effect is off at Off or when the visitor's device asks for less motion. A page may use at most one of ${SHOWY.join(", ")}.`,
    `Presets: ${PRESETS.map((p) => `${p} (${PRESET_LOOKS[p].about})`).join("; ")}.`,
    `Fonts: ${FONTS.join(", ")}.`,
  ].join("\n");
}
