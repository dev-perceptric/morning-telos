// Takes screenshot_site's pictures (screenshot.ts) with Cloudflare's Browser Rendering: the page's HTML goes in, one
// tall picture of the whole page comes out, and sharp cuts it into pieces Claude can read, top to bottom. Needs
// CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_BROWSER_TOKEN (web/.env.example). Server only.
import "server-only";
import sharp from "sharp";
import type { Device, ScreenshotDeps } from "./screenshot.ts";
import type { StoredSite } from "./siteTools.ts";

const API = "https://api.cloudflare.com/client/v4/accounts";
const PHONE_WIDTH = 390;
const PHONE_HEIGHT = 844;
const DESKTOP_WIDTH = 1280;
const DESKTOP_HEIGHT = 800;
const VIEWPORTS: Record<Device, { width: number; height: number }> = {
  phone: { width: PHONE_WIDTH, height: PHONE_HEIGHT },
  desktop: { width: DESKTOP_WIDTH, height: DESKTOP_HEIGHT },
};
/** Each piece is this many screens tall, and a page gives at most this many pieces. */
const SCREENS_PER_PIECE = 2;
const PHONE_PIECES = 6;
const DESKTOP_PIECES = 4;
const PIECES_MAX: Record<Device, number> = { phone: PHONE_PIECES, desktop: DESKTOP_PIECES };
const JPEG_QUALITY = 70;
/** Waits for fonts and photos, then gives up. */
const LOAD_TIMEOUT_MS = 30_000;
const CALL_TIMEOUT_MS = 60_000;
/** The tallest page we cut up, in pixels. Anything below is left out. */
const MAX_PAGE_HEIGHT = 16_000;
const ERROR_MAX = 200;

export type CloudflareShot = { accountId: string; token: string };

/** The account and token from the server's settings, or null when screenshots aren't set up. */
export function shotSettings(env: Record<string, string | undefined> = process.env): CloudflareShot | null {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "";
  const token = env.CLOUDFLARE_BROWSER_TOKEN?.trim() ?? "";
  return accountId && token ? { accountId, token } : null;
}

/** One tall picture of the whole page. */
async function wholePage(html: string, device: Device, s: CloudflareShot, send: typeof fetch): Promise<Buffer> {
  const res = await send(`${API}/${encodeURIComponent(s.accountId)}/browser-rendering/screenshot`, {
    method: "POST",
    headers: { Authorization: `Bearer ${s.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      html,
      viewport: VIEWPORTS[device],
      screenshotOptions: { fullPage: true, type: "jpeg", quality: JPEG_QUALITY },
      gotoOptions: { waitUntil: "networkidle0", timeout: LOAD_TIMEOUT_MS },
    }),
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !type.startsWith("image/")) throw new Error(`Cloudflare answered ${res.status}: ${(await res.text()).slice(0, ERROR_MAX)}`);
  return Buffer.from(await res.arrayBuffer());
}

/** The page cut into pieces of a few screens each, top to bottom, as base64 JPEG. */
export async function cutPage(picture: Buffer, device: Device): Promise<string[]> {
  const meta = await sharp(picture).metadata();
  const width = meta.width ?? VIEWPORTS[device].width;
  const height = Math.min(meta.height ?? 0, MAX_PAGE_HEIGHT);
  const step = VIEWPORTS[device].height * SCREENS_PER_PIECE;
  const tops = Array.from({ length: Math.min(Math.ceil(height / step), PIECES_MAX[device]) }, (_, i) => i * step);
  return Promise.all(
    tops.map(async (top) => {
      const piece = await sharp(picture).extract({ left: 0, top, width, height: Math.min(step, height - top) }).jpeg({ quality: JPEG_QUALITY }).toBuffer();
      return piece.toString("base64");
    }),
  );
}

export function screenshotDeps(load: (ws: string) => Promise<StoredSite | null>, log?: (message: string) => void, send: typeof fetch = fetch): ScreenshotDeps {
  const settings = shotSettings();
  return {
    load,
    ready: Boolean(settings),
    async capture(html, device) {
      if (!settings) return [];
      return cutPage(await wholePage(html, device, settings, send), device);
    },
    log,
    year: new Date().getFullYear(),
  };
}
