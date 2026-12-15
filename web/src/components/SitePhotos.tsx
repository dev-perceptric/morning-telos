"use client";

// The owner's photos for the website, under the preview on Archon's Pages tab. Editors upload a photo with a line
// saying what's in it; the server makes the sizes a website needs (src/lib/sites/photoResize.ts). Archon uses these
// first (list_photos), and the AI photos he makes show here too.
import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useRef, useState } from "react";
import { plainError } from "@/lib/plainError";
import { PHOTO_WIDTHS, type SitePhoto } from "@/lib/sites/photos";
import { getApi, message } from "./nav";
import type { Workspace } from "./Settings";
import { ErrorText, input as inputClass, Notice } from "./ui";

const THUMB = `/${PHOTO_WIDTHS[0]}.webp`;
const WIDEST = `/${PHOTO_WIDTHS[PHOTO_WIDTHS.length - 1]}.webp`;
const thumb = (src: string) => src.replace(WIDEST, THUMB);

async function send(sb: SupabaseClient, method: "POST" | "DELETE", body: FormData | Record<string, unknown>): Promise<Record<string, unknown>> {
  const token = (await sb.auth.getSession()).data.session?.access_token;
  const json = !(body instanceof FormData);
  const res = await fetch("/api/sites/photos", {
    method,
    headers: { ...(json ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: json ? JSON.stringify(body) : body,
  }).catch(() => null);
  if (!res) throw new Error("Couldn't reach the server. Check your connection and try again.");
  const out = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: string };
  if (!res.ok) throw new Error(plainError(out.error));
  return out;
}

export function SitePhotos({ sb, ws, editor }: { sb: SupabaseClient; ws: Workspace; editor: boolean }) {
  const [photos, setPhotos] = useState<SitePhoto[] | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [alt, setAlt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [tick, setTick] = useState(0);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let on = true;
    (async () => {
      try {
        const d = await getApi<{ photos: SitePhoto[] }>(sb, `/api/sites/photos?${new URLSearchParams({ workspaceId: ws.id })}`);
        if (on) setPhotos(d.photos);
      } catch (e) {
        if (on) setError(message(e));
      }
    })();
    return () => {
      on = false;
    };
  }, [sb, ws.id, tick]);

  async function upload() {
    if (!file) return;
    setBusy(true);
    setError("");
    setNote("");
    const form = new FormData();
    form.set("workspaceId", ws.id);
    form.set("alt", alt);
    form.set("file", file);
    try {
      await send(sb, "POST", form);
      setFile(null);
      setAlt("");
      if (picker.current) picker.current.value = "";
      setNote("Added. Archon uses your photos first.");
      setTick((t) => t + 1);
    } catch (e) {
      setError(message(e));
    }
    setBusy(false);
  }

  async function remove(p: SitePhoto) {
    if (!window.confirm("Remove this photo? If your website uses it, that spot will show no photo until Archon picks another.")) return;
    setBusy(true);
    setError("");
    setNote("");
    try {
      await send(sb, "DELETE", { workspaceId: ws.id, id: p.id });
      setTick((t) => t + 1);
    } catch (e) {
      setError(message(e));
    }
    setBusy(false);
  }

  return (
    <div className="site-photos card">
      <div>
        <b>Your photos</b>
        <p>Real photos of your work, your team and your place make the site. Archon uses these before anything else.</p>
      </div>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {note ? <Notice>{note}</Notice> : null}
      {photos?.length ? (
        <ul className="site-photos-grid">
          {photos.map((p) => (
            <li key={p.id}>
              {/* eslint-disable-next-line @next/next/no-img-element -- our own small WebP from storage */}
              <img src={thumb(p.src)} alt={p.alt} width={p.width} height={p.height} loading="lazy" />
              <span>{p.source === "upload" ? p.alt : `${p.source === "ai" ? "AI photo" : "From your old website"}. ${p.alt}`}</span>
              {editor ? (
                <button type="button" className="btn sm ghost" disabled={busy} onClick={() => remove(p)} aria-label={`Remove ${p.alt}`}>
                  Remove
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {photos && !photos.length ? <p className="hint-s">No photos yet.</p> : null}
      {editor ? (
        <div className="site-photos-add">
          <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif" aria-label="Choose a photo" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <input className={inputClass} value={alt} maxLength={200} placeholder="What's in it? Like: Jose fixing a kitchen sink" aria-label="What's in the photo" onChange={(e) => setAlt(e.target.value)} />
          <button type="button" className="btn primary sm" disabled={busy || !file || !alt.trim()} onClick={upload}>
            {busy ? "Uploading..." : "Add photo"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
