// Saving, listing and removing website photos (039_site_photos.sql) with the server key. Every query is held to one
// workspace, and every file goes in that workspace's folder of the public site-photos bucket. Server only.
import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseUrl } from "../serverAuth.ts";
import { falImage, type PhotoShape } from "./fal.ts";
import { resizePhoto } from "./photoResize.ts";
import { PHOTO_BUCKET, photoPath, photoUrl, type SitePhoto } from "./photos.ts";
import type { PhotoDeps } from "./photoTools.ts";

const COLUMNS = "id, src, alt, width, height, source, created_at";
/** The most photos a workspace keeps. */
export const PHOTO_LIMIT = 300;
/** AI photos a workspace can make in a day. */
export const AI_PER_DAY = 12;
const DAY_MS = 86_400_000;
const LIST_MAX = 100;
/** Photos from fal are this size at most. */
const DOWNLOAD_MAX = 15_728_640;

export type Saved = { ok: true; photo: SitePhoto } | { ok: false; error: string };

export async function listPhotos(db: SupabaseClient, ws: string): Promise<SitePhoto[]> {
  const { data, error } = await db.from("site_photos").select(COLUMNS).eq("workspace_id", ws).order("created_at", { ascending: false }).limit(LIST_MAX);
  if (error) throw new Error(error.message);
  return (data ?? []) as SitePhoto[];
}

/** Resizes a photo, keeps each size in the bucket, and adds it to the list. */
export async function savePhoto(db: SupabaseClient, ws: string, bytes: Uint8Array, alt: string, source: SitePhoto["source"], prompt = ""): Promise<Saved> {
  const { count, error: e1 } = await db.from("site_photos").select("id", { count: "exact", head: true }).eq("workspace_id", ws);
  if (e1) throw new Error(e1.message);
  if ((count ?? 0) >= PHOTO_LIMIT) return { ok: false, error: `You have ${PHOTO_LIMIT} photos. Remove some you don't use first.` };
  const r = await resizePhoto(bytes);
  if (!r.ok) return r;
  const id = randomUUID();
  const bucket = db.storage.from(PHOTO_BUCKET);
  const results = await Promise.all(r.value.files.map((f) => bucket.upload(photoPath(ws, id, f.width, f.format), f.bytes, { contentType: f.type, upsert: false, cacheControl: "31536000" })));
  const failed = results.find((x) => x.error);
  if (failed?.error) {
    await bucket.remove(r.value.files.map((f) => photoPath(ws, id, f.width, f.format)));
    throw new Error(failed.error.message);
  }
  const src = photoUrl(supabaseUrl(), photoPath(ws, id, r.value.width, "webp"));
  const { data, error } = await db.from("site_photos").insert({ id, workspace_id: ws, src, alt, width: r.value.width, height: r.value.height, source, prompt }).select(COLUMNS).single();
  if (error) throw new Error(error.message);
  return { ok: true, photo: data as SitePhoto };
}

/** Removes a photo and all its sizes. False when it isn't in this workspace. */
export async function removePhoto(db: SupabaseClient, ws: string, id: string): Promise<boolean> {
  const { data, error } = await db.from("site_photos").delete().eq("workspace_id", ws).eq("id", id).select("id").maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return false;
  const { data: files } = await db.storage.from(PHOTO_BUCKET).list(`${ws}/${id}`);
  const paths = ((files ?? []) as { name: string }[]).map((f) => `${ws}/${id}/${f.name}`);
  if (paths.length) await db.storage.from(PHOTO_BUCKET).remove(paths);
  return true;
}

async function download(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fal's photo couldn't be downloaded (${res.status}).`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > DOWNLOAD_MAX) throw new Error("fal's photo was too big.");
  return bytes;
}

/** Archon's photo tools wired to the database, the bucket and fal. */
export function photoDeps(db: SupabaseClient): PhotoDeps {
  const key = process.env.FAL_KEY?.trim() ?? "";
  return {
    list: (ws) => listPhotos(db, ws),
    canMake: Boolean(key),
    async madeToday(ws) {
      const since = new Date(Date.now() - DAY_MS).toISOString();
      const { count, error } = await db.from("site_photos").select("id", { count: "exact", head: true }).eq("workspace_id", ws).eq("source", "ai").gte("created_at", since);
      if (error) throw new Error(error.message);
      return count ?? 0;
    },
    perDay: AI_PER_DAY,
    async make(ws, prompt: string, shape: PhotoShape, alt: string) {
      const img = await falImage(prompt, shape, key);
      return savePhoto(db, ws, await download(img.url), alt, "ai", prompt);
    },
  };
}
