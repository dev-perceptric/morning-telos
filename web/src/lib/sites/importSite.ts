// import_site: brings the owner's current website over to our builder (issue #120). It reads the home page and up to
// 5 of its own pages the same way the website scan does (siteScan.ts, siteText.ts), keeps their words for Archon to
// rebuild the pages from, and copies up to 8 of the site's photos into the owner's photo list (source 'site'), sized
// for phones and big screens. Only the website saved in Settings can be read, so Archon never copies another
// business's site. Only Archon gets it. Pure apart from cheerio: fetching and saving come in as deps.
import * as cheerio from "cheerio";
import type { ToolDef } from "../agentLoop.ts";
import { siteUrl } from "../siteScan.ts";
import type { Page as Fetched } from "../siteFetch.ts";
import { htmlToText, MAX_LINKS, pickLinks } from "../siteText.ts";
import type { ToolSource } from "../toolRegistry.ts";
import type { SitePhoto } from "./photos.ts";

/** Most photos copied in one import, and most found on one page. */
export const IMPORT_PHOTOS = 8;
const PER_PAGE = 12;
/** Words kept from each page for Archon. */
const PAGE_WORDS = 3000;
const ALT_MAX = 200;
const HTML_MAX = 1_000_000;

export type FoundPhoto = { url: string; alt: string };
export type ImportedPage = { url: string; title: string; description: string; text: string };

export type ImportDeps = {
  fetchPage: (url: string) => Promise<Fetched>;
  /** Copies one photo from the old site into the photo list. Photos already copied before are skipped. */
  savePhoto: (workspaceId: string, photo: FoundPhoto) => Promise<{ ok: true; photo: SitePhoto } | { ok: false; error: string }>;
  /** The addresses of photos copied before. */
  copied: (workspaceId: string) => Promise<Set<string>>;
  log?: (message: string) => void;
};

// Photos that are never content: icons, logos as sprites, tracking pixels, spacers and SVG drawings. Matches
// "/img/icon-phone.png" and "logo-sprite.webp"; rejects "/uploads/kitchen-remodel.jpg".
// https://regex101.com/?flavor=javascript&flags=i&regex=(%5Cb%7C_)(icon%7Csprite%7Cpixel%7Cspacer%7Ctracking%7Cfavicon%7Cbadge%7Cavatar)%7C%5C.svg(%5C%3F%7C%24)&testString=%2Fimg%2Ficon-phone.png
const NOT_PHOTO_RE = /(\b|_)(icon|sprite|pixel|spacer|tracking|favicon|badge|avatar)|\.svg(\?|$)/i;
// One entry of a srcset: an address and its width, like "photo-1200.jpg 1200w". Matches "a.jpg 1200w"; rejects "a.jpg 2x".
// https://regex101.com/?flavor=javascript&regex=%5E(%5CS%2B)%5Cs%2B(%5Cd%2B)w%24&testString=a.jpg%201200w
const SRCSET_RE = /^(\S+)\s+(\d+)w$/;

// Runs of spaces and line breaks. Matches the gap in "Lopez   Plumbing".
// https://regex101.com/?flavor=javascript&flags=g&regex=%5Cs%2B&testString=Lopez%20%20%20Plumbing
const SPACES_RE = /\s+/g;
const clean = (s: string | undefined) => (s ?? "").replace(SPACES_RE, " ").trim();

/** The widest address in a srcset, or "". */
function widest(srcset: string | undefined): string {
  const entries = (srcset ?? "")
    .split(",")
    .map((x) => SRCSET_RE.exec(x.trim()))
    .filter((m): m is RegExpExecArray => Boolean(m))
    .map((m) => ({ url: m[1], width: Number(m[2]) }));
  return entries.sort((a, b) => b.width - a.width)[0]?.url ?? "";
}

/** A photo address made whole against the page, https only, or "". */
function whole(src: string, base: string): string {
  if (!src.trim()) return "";
  try {
    const u = new URL(src, base);
    return u.protocol === "https:" && !NOT_PHOTO_RE.test(u.pathname) ? u.toString() : "";
  } catch {
    return "";
  }
}

/** The photos on a page that look like real content: the share image first, then each img, biggest size first. */
export function photosOn(html: string, pageUrl: string, max = PER_PAGE): FoundPhoto[] {
  const $ = cheerio.load(html.slice(0, HTML_MAX));
  const title = clean($("title").first().text());
  const found: FoundPhoto[] = [];
  const add = (src: string, alt: string) => {
    const url = whole(src, pageUrl);
    if (url && !found.some((f) => f.url === url)) found.push({ url, alt: clean(alt).slice(0, ALT_MAX) });
  };
  add($('meta[property="og:image"]').attr("content") ?? "", title);
  $("img").each((_, el) => {
    const img = $(el);
    add(widest(img.attr("srcset") ?? img.attr("data-srcset")) || img.attr("data-src") || img.attr("src") || "", img.attr("alt") ?? "");
  });
  return found.slice(0, max);
}

/** Reads the home page and up to 5 of its own pages: their words and their photos. */
export async function readOldSite(home: string, fetchPage: ImportDeps["fetchPage"]): Promise<{ ok: true; pages: ImportedPage[]; photos: FoundPhoto[] } | { ok: false; error: string }> {
  const first = await fetchPage(home);
  if (!first.ok) return { ok: false, error: `Couldn't read ${home}: ${first.error}` };
  const rest = await Promise.all(pickLinks(first.html, first.url, MAX_LINKS).map((l) => fetchPage(l)));
  const read = [first, ...rest].filter((p): p is Extract<Fetched, { ok: true }> => p.ok);
  const pages = read.map((p) => ({ url: p.url, ...htmlToText(p.html, PAGE_WORDS) })).filter((p) => p.text || p.description);
  const photos = read.flatMap((p) => photosOn(p.html, p.url)).filter((p, i, all) => all.findIndex((x) => x.url === p.url) === i);
  if (!pages.length) return { ok: false, error: `${home} shows no text we can read. It may be built only with scripts. Ask the owner to paste the words in chat or add them to Knowledge.` };
  return { ok: true, pages, photos };
}

const alt = (p: FoundPhoto, business: string) => p.alt || `Photo from ${business}'s website`;

export function importTool(deps: ImportDeps): ToolDef {
  return {
    definition: {
      name: "import_site",
      description:
        "Bring the owner's current website over: reads its home page and up to 5 of its pages, gives you their words, and copies up to 8 of its photos into the photo list. Then rebuild those pages with create_site or save_page in our sections, using the real facts and photos. Only the website saved in Settings can be read. Run it once; it skips photos it copied before.",
      input_schema: { type: "object", properties: {} },
    },
    label: "Bringing over the current website",
    async run(_input, ctx) {
      const ws = ctx.workspace;
      const home = siteUrl(ws.website);
      if (!home) return { content: "There's no website saved in Settings. Ask the owner for it, and have them add it under Settings.", isError: true };
      const site = await readOldSite(home, deps.fetchPage);
      if (!site.ok) return { content: site.error, isError: true };
      const before = await deps.copied(ws.id);
      const fresh = site.photos.filter((p) => !before.has(p.url)).slice(0, IMPORT_PHOTOS);
      const saved = await Promise.all(fresh.map((p) => deps.savePhoto(ws.id, { ...p, alt: alt(p, ws.name) }).catch((e: unknown) => ({ ok: false as const, error: String((e as Error)?.message ?? e) }))));
      const kept = saved.filter((r): r is { ok: true; photo: SitePhoto } => r.ok).map((r) => r.photo);
      const full = saved.find((r) => !r.ok && r.error.includes("MB"));
      const words = site.pages.map((p) => [`## ${p.url}`, p.title && `Title: ${p.title}`, p.description && `Description: ${p.description}`, p.text].filter(Boolean).join("\n")).join("\n\n");
      const photoLines = kept.length ? `Copied ${kept.length} photo${kept.length === 1 ? "" : "s"} into the photo list:\n${kept.map((p) => `- ${p.src} (${p.width}x${p.height}): ${p.alt}`).join("\n")}` : "No new photos were copied. They may be too small, copied before, or not real photos.";
      const note = full && !full.ok ? `\n${full.error}` : "";
      return { content: `Read ${site.pages.length} page${site.pages.length === 1 ? "" : "s"} of ${home}. Rebuild them in our sections with the same facts, in plain words. Don't copy text that names other businesses.\n\n${words}\n\n${photoLines}${note}` };
    },
  };
}

/** import_site, for Archon only. */
export function importToolSource(deps: ImportDeps): ToolSource {
  const tool = importTool(deps);
  return async (ctx) => ({ tools: ctx.agent === "web" ? [tool] : [], missing: [] });
}
