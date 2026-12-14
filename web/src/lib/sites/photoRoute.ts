// The owner's website photos on Archon's Pages tab (src/app/api/sites/photos). GET lists them for any member. POST
// (a form with workspaceId, file and alt) uploads one for an editor, and DELETE {workspaceId, id} removes one. Pure:
// the database and the resizing come in as deps (src/lib/sites/photosServer.ts).
import type { Gate } from "../workspaceRoutes.ts";
import { isUuid } from "./bookings.ts";
import type { SitePhoto } from "./photos.ts";

export type PhotoRouteDeps = {
  list: (ws: string) => Promise<SitePhoto[]>;
  save: (ws: string, bytes: Uint8Array, alt: string) => Promise<{ ok: true; photo: SitePhoto } | { ok: false; error: string }>;
  remove: (ws: string, id: string) => Promise<boolean>;
};
export type PhotoIn = { alt?: unknown; file?: { size: number; bytes: () => Promise<Uint8Array> } | null; id?: unknown };
export type RouteOut = { status: number; body: unknown };

const HTTP_OK = 200;
const HTTP_BAD = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_NOT_ALLOWED = 405;
const HTTP_TOO_BIG = 413;
const ALT_MAX = 200;
/** The biggest upload: 15 MB, the same as photoResize.ts. */
export const UPLOAD_MAX = 15_728_640;

const fail = (status: number, error: string): RouteOut => ({ status, body: { error } });

export async function photoRoute(method: string, ws: string, input: PhotoIn, gate: Gate, deps: PhotoRouteDeps): Promise<RouteOut> {
  const allowed = await gate(method === "GET" ? "viewer" : "editor");
  if (!allowed.ok) return fail(allowed.status, allowed.error);
  if (method === "GET") return { status: HTTP_OK, body: { photos: await deps.list(ws) } };
  if (method === "DELETE") {
    if (!isUuid(input.id)) return fail(HTTP_BAD, "That photo isn't right.");
    return (await deps.remove(ws, input.id)) ? { status: HTTP_OK, body: { removed: input.id } } : fail(HTTP_NOT_FOUND, "That photo is already gone.");
  }
  if (method !== "POST") return fail(HTTP_NOT_ALLOWED, "Not allowed.");
  const alt = typeof input.alt === "string" ? input.alt.trim() : "";
  if (!alt) return fail(HTTP_BAD, "Say what's in the photo, so people who can't see it know.");
  if (alt.length > ALT_MAX) return fail(HTTP_BAD, `Keep the description under ${ALT_MAX} characters.`);
  if (!input.file) return fail(HTTP_BAD, "Choose a photo to upload.");
  if (input.file.size > UPLOAD_MAX) return fail(HTTP_TOO_BIG, "That photo is over 15 MB. Use a smaller one.");
  const saved = await deps.save(ws, await input.file.bytes(), alt);
  return saved.ok ? { status: HTTP_OK, body: { photo: saved.photo } } : fail(HTTP_BAD, saved.error);
}
