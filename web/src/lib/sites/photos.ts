// Photos for customer websites (039_site_photos.sql): where each size lives, and how a page shows them. Every photo is
// kept at 4 widths as WebP and AVIF, at <workspace id>/<photo id>/<width>.<format> in the public site-photos bucket.
// The photo's src is its widest WebP, so the renderer (render.ts) can find the other sizes from the address alone.
// Shared by the browser and the server. Pure.

export const PHOTO_BUCKET = "site-photos";
/** The widths each photo is kept at, smallest first. A photo narrower than the widest keeps the ones it fills. */
const PHONE = 480;
const TABLET = 800;
const LAPTOP = 1200;
const WIDE = 1600;
export const PHOTO_WIDTHS = [PHONE, TABLET, LAPTOP, WIDE] as const;
export const PHOTO_FORMATS = ["avif", "webp"] as const;
export type PhotoFormat = (typeof PHOTO_FORMATS)[number];
/** Narrower than this and a photo looks blurry on a phone. */
export const PHOTO_MIN_WIDTH = PHOTO_WIDTHS[0];

export type SitePhoto = { id: string; src: string; alt: string; width: number; height: number; source: "upload" | "ai" | "site"; created_at: string };

const PUBLIC_PATH = `/storage/v1/object/public/${PHOTO_BUCKET}/`;
// One of our photos: the bucket's public path, two uuids, then a width and .webp, like
// "https://db.example.com/storage/v1/object/public/site-photos/0b7c3a4e-1f2d-4e5f-8a9b-0c1d2e3f4a5b/1c8d4b5f-2e3f-4a6b-9c0d-1e2f3a4b5c6d/1600.webp".
// https://regex101.com/?flavor=javascript&regex=%5E(https%3A%5C%2F%5C%2F%5B%5E%2F%5D%2B%5C%2Fstorage%5C%2Fv1%5C%2Fobject%5C%2Fpublic%5C%2Fsite-photos%5C%2F%5B0-9a-f-%5D%7B36%7D%5C%2F%5B0-9a-f-%5D%7B36%7D%5C%2F)(%5Cd%7B3%2C4%7D)%5C.webp%24
const OURS_RE = /^(https:\/\/[^/]+\/storage\/v1\/object\/public\/site-photos\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/)(\d{3,4})\.webp$/;

/** The widths a photo this wide is kept at: every width it fills, or just the smallest. */
export const widthsFor = (width: number): number[] => {
  const fit = PHOTO_WIDTHS.filter((w) => w <= width);
  return fit.length ? fit : [PHOTO_WIDTHS[0]];
};

/** Where one size of a photo lives in the bucket. */
export const photoPath = (workspaceId: string, photoId: string, width: number, format: PhotoFormat): string => `${workspaceId}/${photoId}/${width}.${format}`;

// Slashes at the end of an address. Matches the "/" in "https://db.example.com/"; rejects "https://db.example.com".
// https://regex101.com/?flavor=javascript&regex=%5C%2F%2B%24&testString=https%3A%2F%2Fdb.example.com%2F
const END_SLASHES_RE = /\/+$/;

/** The public address of one size, from the database's address. */
export const photoUrl = (storageBase: string, path: string): string => `${storageBase.replace(END_SLASHES_RE, "")}${PUBLIC_PATH}${path}`;

/** For one of our photos: its srcset in each format, widest last. Null for any other address. */
export function photoSources(src: string): Record<PhotoFormat, string> | null {
  const m = OURS_RE.exec(src);
  if (!m) return null;
  const widest = Number(m[2]);
  if (!(PHOTO_WIDTHS as readonly number[]).includes(widest)) return null;
  const widths = widthsFor(widest);
  const set = (f: PhotoFormat) => widths.map((w) => `${m[1]}${w}.${f} ${w}w`).join(", ");
  return { avif: set("avif"), webp: set("webp") };
}

/** Whether this photo is in this workspace's folder of the bucket. */
export const isWorkspacePhoto = (src: string, workspaceId: string): boolean => OURS_RE.test(src) && src.includes(`${PUBLIC_PATH}${workspaceId}/`);
