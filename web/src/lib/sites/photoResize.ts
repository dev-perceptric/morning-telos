// Turns one photo into the sizes a website needs (photos.ts): turned upright from the camera's tag, camera data
// dropped, then each width as AVIF and WebP. Runs on the server with sharp.
import sharp from "sharp";
import { PHOTO_MIN_WIDTH, widthsFor, type PhotoFormat } from "./photos.ts";

/** The biggest upload we read: 15 MB. */
export const PHOTO_MAX_BYTES = 15_728_640;
/** Photos bigger than about 50 megapixels are turned away before they're opened. */
const MAX_PIXELS = 50_000_000;
const KINDS = ["jpeg", "png", "webp", "heif", "avif", "gif", "tiff"];
const WEBP_QUALITY = 78;
/** EXIF orientations 5 to 8 turn the photo a quarter turn. */
const QUARTER_TURN = 5;
const AVIF_QUALITY = 52;
const AVIF_EFFORT = 4;

export type Resized = { width: number; height: number; files: { width: number; format: PhotoFormat; type: string; bytes: Buffer }[] };
export type ResizeResult = { ok: true; value: Resized } | { ok: false; error: string };

export const PHOTO_MESSAGES = {
  tooBig: "That photo is over 15 MB. Use a smaller one.",
  notPhoto: "That isn't a photo we can use. Use a JPG, PNG, WebP or HEIC file.",
  tooSmall: `That photo is too small. Use one at least ${PHOTO_MIN_WIDTH} pixels wide.`,
};

export async function resizePhoto(bytes: Uint8Array): Promise<ResizeResult> {
  if (bytes.byteLength > PHOTO_MAX_BYTES) return { ok: false, error: PHOTO_MESSAGES.tooBig };
  const open = () => sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "error" }).rotate();
  const meta = await open()
    .metadata()
    .catch(() => null);
  if (!meta?.format || !KINDS.includes(meta.format) || !meta.width || !meta.height) return { ok: false, error: PHOTO_MESSAGES.notPhoto };
  // A photo the camera turned on its side has its width and height swapped until .rotate() turns it upright.
  const sideways = (meta.orientation ?? 1) >= QUARTER_TURN;
  const width = sideways ? meta.height : meta.width;
  const height = sideways ? meta.width : meta.height;
  if (width < PHOTO_MIN_WIDTH) return { ok: false, error: PHOTO_MESSAGES.tooSmall };
  const widths = widthsFor(width);
  const files = await Promise.all(
    widths.flatMap((w) => [
      open()
        .resize({ width: w, withoutEnlargement: true })
        .avif({ quality: AVIF_QUALITY, effort: AVIF_EFFORT })
        .toBuffer()
        .then((b) => ({ width: w, format: "avif" as const, type: "image/avif", bytes: b })),
      open()
        .resize({ width: w, withoutEnlargement: true })
        .webp({ quality: WEBP_QUALITY })
        .toBuffer()
        .then((b) => ({ width: w, format: "webp" as const, type: "image/webp", bytes: b })),
    ]),
  );
  const widest = widths[widths.length - 1];
  return { ok: true, value: { width: widest, height: Math.round((height * widest) / width), files } };
}
