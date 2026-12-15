// screenshot_site: phone and desktop pictures of a draft page, so review-the-design looks at the real page before
// Archon asks to publish (issue #120). The page is drawn the same way the live site draws it (render.ts), then a
// browser takes the pictures (screenshotServer.ts, Cloudflare's Browser Rendering). Long pages come back in pieces, top
// to bottom. Only Archon gets it. Pure: the browser comes in as deps.
import type { ToolDef } from "../agentLoop.ts";
import type { ToolSource } from "../toolRegistry.ts";
import { renderPage } from "./render.ts";
import type { StoredSite } from "./siteTools.ts";

export type Device = "phone" | "desktop";
export const DEVICES: readonly Device[] = ["phone", "desktop"];

export type ScreenshotDeps = {
  load: (workspaceId: string) => Promise<StoredSite | null>;
  /** False when no browser is set up on this server. */
  ready: boolean;
  /** Pictures of the page on one device, top to bottom, as base64 JPEG. */
  capture: (html: string, device: Device) => Promise<string[]>;
  log?: (message: string) => void;
  year: number;
};

const HOME = "/";
const NOT_READY = "Screenshots aren't set up on this server yet. Review the page from read_site instead, and tell the owner to check the preview on your Pages tab on a phone.";
const errText = (e: unknown) => String((e as Error)?.message ?? e);

export function screenshotTool(deps: ScreenshotDeps): ToolDef {
  return {
    definition: {
      name: "screenshot_site",
      description:
        "Take phone and desktop pictures of one page of the draft website, top to bottom, to check how it really looks before you ask to publish. Use it in review-the-design for every page you added or changed. Look for text that's hard to read, crowded or empty spots, photos that don't fit, and anything that looks broken on a phone.",
      input_schema: {
        type: "object",
        properties: {
          path: { type: "string", description: "The page, like / or /services." },
          device: { type: "string", enum: ["phone", "desktop", "both"], description: "Which pictures. Both unless you only need one." },
        },
        required: ["path"],
      },
    },
    label: "Taking screenshots of the website",
    async run(input, ctx) {
      if (!deps.ready) return { content: NOT_READY };
      const s = await deps.load(ctx.workspace.id);
      if (!s) return { content: "There's no site yet. Make one with create_site.", isError: true };
      const path = (typeof input.path === "string" ? input.path.trim().toLowerCase() : "") || HOME;
      const page = s.pages.find((p) => p.path === path);
      if (!page) return { content: `There's no page ${path}. The pages are: ${s.pages.map((p) => p.path).join(", ")}.`, isError: true };
      const html = renderPage(s.site, page, { pages: s.pages.map((p) => ({ path: p.path, title: p.title })), year: deps.year });
      const devices = DEVICES.filter((d) => input.device !== (d === "phone" ? "desktop" : "phone"));
      try {
        const shots = await Promise.all(devices.map(async (d) => ({ device: d, images: await deps.capture(html, d) })));
        const lines = shots.map((x) => `${x.device}: ${x.images.length} picture${x.images.length === 1 ? "" : "s"}, top to bottom`);
        return { content: `Screenshots of ${path}, in this order:\n${lines.join("\n")}`, images: shots.flatMap((x) => x.images) };
      } catch (e) {
        deps.log?.(`Screenshots of ${path} for ${ctx.workspace.id} failed: ${errText(e)}`);
        return { content: `The screenshots didn't work this time. ${NOT_READY}`, isError: true };
      }
    },
  };
}

/** screenshot_site, for Archon only. */
export function screenshotToolSource(deps: ScreenshotDeps): ToolSource {
  const tool = screenshotTool(deps);
  return async (ctx) => ({ tools: ctx.agent === "web" ? [tool] : [], missing: [] });
}
