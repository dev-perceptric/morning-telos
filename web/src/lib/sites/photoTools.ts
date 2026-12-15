// Archon's photo tools for the website on our builder: list_photos shows the owner's photos and the AI photos he made
// before, and make_photo makes a new one with fal when there's no real photo for a spot. Photos only change the app's
// own data, so they need no approval; a daily limit keeps the cost down. Only Archon gets these tools. Pure: the
// database, the bucket and fal come in as deps (src/lib/sites/photosServer.ts).
import type { ToolDef, ToolResult } from "../agentLoop.ts";
import type { ToolSource } from "../toolRegistry.ts";
import { FAL_SHAPES, isPhotoShape, type PhotoShape } from "./fal.ts";
import type { SitePhoto } from "./photos.ts";

export type PhotoDeps = {
  /** The workspace's photos, newest first. */
  list: (ws: string) => Promise<SitePhoto[]>;
  /** False when FAL_KEY isn't set. */
  canMake: boolean;
  /** AI photos made in the last day. */
  madeToday: (ws: string) => Promise<number>;
  perDay: number;
  make: (ws: string, prompt: string, shape: PhotoShape, alt: string) => Promise<{ ok: true; photo: SitePhoto } | { ok: false; error: string }>;
};

const AGENT = "web";
const PROMPT_MIN = 20;
const PROMPT_MAX = 1000;
const ALT_MAX = 200;
const err = (content: string): ToolResult => ({ content, isError: true });
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const KIND: Record<SitePhoto["source"], string> = { upload: "the owner's photo", site: "from the old website", ai: "AI photo" };
const line = (p: SitePhoto): string => `- ${p.src} (${p.width}x${p.height}, ${KIND[p.source]}): ${p.alt}`;

export function photoTools(deps: PhotoDeps): ToolDef[] {
  const list: ToolDef = {
    definition: {
      name: "list_photos",
      description:
        "List the photos the owner uploaded on your Pages tab, the ones brought over from their old website, and the AI photos you made before, with each one's address, size and alt text. Use these addresses in sections as {src, alt}. Use the owner's uploads first, then photos from their old website, and AI photos last.",
      input_schema: { type: "object", properties: {} },
    },
    label: "Looking at the photos",
    async run(_input, ctx) {
      const all = await deps.list(ctx.workspace.id);
      if (!all.length) return { content: "There are no photos yet. Ask the owner to add some on your Pages tab, under the preview. Photos in Knowledge work too." };
      const own = all.filter((p) => p.source === "upload");
      const ai = all.filter((p) => p.source === "ai");
      const old = all.filter((p) => p.source === "site");
      return { content: [own.length ? `The owner's photos:\n${own.map(line).join("\n")}` : "The owner hasn't uploaded photos.", old.length ? `Photos from the owner's old website (import_site):\n${old.map(line).join("\n")}` : "", ai.length ? `AI photos you made:\n${ai.map(line).join("\n")}` : ""].filter(Boolean).join("\n\n") };
    },
  };

  const make: ToolDef = {
    definition: {
      name: "make_photo",
      description: `Make one AI photo with fal for a spot on the website, when the owner has no real photo for it. Only for scenes that don't need to be real, like a clean kitchen sink, tools on a bench or a sunny street. Never for the owner, the staff, the building, real jobs or customers, and never with words or logos in it. Write the prompt like a photographer: the subject, the place, the light, the lens. At most ${deps.perDay} a day. Answers the photo's address to use as {src, alt}.`,
      input_schema: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "What the photo shows, in one or two sentences." },
          alt: { type: "string", description: "What a person sees in it, for screen readers, up to 200 characters." },
          shape: { type: "string", enum: Object.keys(FAL_SHAPES), description: "wide for a hero, landscape for cards and about, square or portrait for galleries." },
        },
        required: ["prompt", "alt", "shape"],
      },
    },
    label: "Making a photo",
    async run(input, ctx) {
      if (!deps.canMake) return err("AI photos aren't set up on this server yet. Use the owner's photos, or leave the photo out.");
      const prompt = str(input.prompt);
      const alt = str(input.alt);
      if (prompt.length < PROMPT_MIN || prompt.length > PROMPT_MAX) return err(`Write a prompt of ${PROMPT_MIN} to ${PROMPT_MAX} characters.`);
      if (!alt || alt.length > ALT_MAX) return err(`Give alt text of 1 to ${ALT_MAX} characters that says what's in the photo.`);
      if (!isPhotoShape(input.shape)) return err(`shape must be one of: ${Object.keys(FAL_SHAPES).join(", ")}.`);
      if ((await deps.madeToday(ctx.workspace.id)) >= deps.perDay) return err(`You've made ${deps.perDay} AI photos today. Use one you made before (list_photos), or try again tomorrow.`);
      const made = await deps.make(ctx.workspace.id, prompt, input.shape, alt);
      if (!made.ok) return err(made.error);
      return { content: `Made it. Use {"src": "${made.photo.src}", "alt": ${JSON.stringify(made.photo.alt)}}. It's ${made.photo.width}x${made.photo.height}. The owner sees it with their photos on your Pages tab.` };
    },
  };

  return [list, make];
}

/** The photo tools for Archon only. */
export function photoToolSource(deps: PhotoDeps): ToolSource {
  const tools = photoTools(deps);
  return async (ctx) => ({ tools: ctx.agent === AGENT ? tools : [], missing: [] });
}
