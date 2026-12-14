import { routeError } from "@/lib/routeError";
import { adminClient, roleGate } from "@/lib/serverAuth";
import { photoRoute, UPLOAD_MAX, type PhotoIn } from "@/lib/sites/photoRoute";
import { listPhotos, removePhoto, savePhoto } from "@/lib/sites/photosServer";

// Website photos (src/lib/sites/photoRoute.ts). GET ?workspaceId= lists them. POST is a form with workspaceId, file and
// alt. DELETE {workspaceId, id} removes one. Written with the server key after the role check.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NOT_SET = 500;
const TOO_BIG = 413;
/** Room for the form's other fields. */
const FORM_EXTRA = 65_536;

async function input(request: Request): Promise<{ ws: string; in: PhotoIn } | null> {
  if (request.method === "GET") return { ws: new URL(request.url).searchParams.get("workspaceId") ?? "", in: {} };
  if (request.method === "DELETE") {
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    return { ws: String(b.workspaceId ?? ""), in: { id: b.id } };
  }
  const form = await request.formData().catch(() => null);
  if (!form) return { ws: "", in: {} };
  const file = form.get("file");
  const blob = file && typeof file !== "string" ? file : null;
  return { ws: String(form.get("workspaceId") ?? ""), in: { alt: form.get("alt"), file: blob ? { size: blob.size, bytes: async () => new Uint8Array(await blob.arrayBuffer()) } : null } };
}

async function handle(request: Request): Promise<Response> {
  if (Number(request.headers.get("content-length") ?? 0) > UPLOAD_MAX + FORM_EXTRA) return Response.json({ error: "That photo is over 15 MB. Use a smaller one." }, { status: TOO_BIG });
  const db = adminClient();
  if (!db) return Response.json({ error: "Add SUPABASE_SECRET_KEY to the server's settings." }, { status: NOT_SET });
  const got = await input(request);
  const ws = got?.ws ?? "";
  const { gate } = roleGate(request, ws);
  try {
    const out = await photoRoute(request.method, ws, got?.in ?? {}, gate, {
      list: (w) => listPhotos(db, w),
      save: (w, bytes, alt) => savePhoto(db, w, bytes, alt, "upload"),
      remove: (w, id) => removePhoto(db, w, id),
    });
    return Response.json(out.body, { status: out.status, headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return routeError(e, "site-photos", "We couldn't save the photo. Try again in a minute.");
  }
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
