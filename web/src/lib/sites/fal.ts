// AI photos from fal (fal.ai) for customer websites, when the owner has no real photo for a spot. One call makes one
// photo with FLUX and answers its address on fal's file host. The key is FAL_KEY in the server's environment.
export const FAL_MODEL = "fal-ai/flux/dev";
const FAL_RUN = "https://fal.run";
const MAKE_MS = 90_000;
/** How much of an error from fal goes in the log. */
const ERROR_SHOWN = 200;
/** The shapes a photo can be, as fal names them. */
export const FAL_SHAPES = { wide: "landscape_16_9", landscape: "landscape_4_3", square: "square_hd", portrait: "portrait_4_3" } as const;
export type PhotoShape = keyof typeof FAL_SHAPES;
export const isPhotoShape = (v: unknown): v is PhotoShape => typeof v === "string" && Object.hasOwn(FAL_SHAPES, v);

export type FalImage = { url: string; width: number; height: number };

/** Makes one photo. Throws with a plain message when fal says no or doesn't answer. */
export async function falImage(prompt: string, shape: PhotoShape, key: string, f: typeof fetch = fetch): Promise<FalImage> {
  const res = await f(`${FAL_RUN}/${FAL_MODEL}`, {
    method: "POST",
    headers: { Authorization: `Key ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, image_size: FAL_SHAPES[shape], num_images: 1, enable_safety_checker: true, output_format: "jpeg" }),
    signal: AbortSignal.timeout(MAKE_MS),
  });
  if (!res.ok) throw new Error(`fal answered ${res.status}: ${(await res.text()).slice(0, ERROR_SHOWN)}`);
  const out = (await res.json()) as { images?: { url?: unknown; width?: unknown; height?: unknown }[]; has_nsfw_concepts?: unknown[] };
  if (out.has_nsfw_concepts?.some(Boolean)) throw new Error("fal's safety check stopped that photo. Describe something else.");
  const img = out.images?.[0];
  if (typeof img?.url !== "string" || !img.url.startsWith("https://")) throw new Error("fal didn't send back a photo.");
  return { url: img.url, width: Number(img.width) || 0, height: Number(img.height) || 0 };
}
