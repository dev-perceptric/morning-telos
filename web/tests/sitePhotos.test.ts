// Photos for customer websites: where each size lives and how pages show them (src/lib/sites/photos.ts), and the
// resizing (src/lib/sites/photoResize.ts), on photos made here.
import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import type { ToolContext } from "../src/lib/agentLoop.ts";
import { falImage } from "../src/lib/sites/fal.ts";
import { photoRoute, UPLOAD_MAX, type PhotoRouteDeps } from "../src/lib/sites/photoRoute.ts";
import { photoToolSource, photoTools, type PhotoDeps } from "../src/lib/sites/photoTools.ts";
import { ROLE_RANK, type Role } from "../src/lib/workspace.ts";
import type { Gate } from "../src/lib/workspaceRoutes.ts";
import { PHOTO_MESSAGES, resizePhoto } from "../src/lib/sites/photoResize.ts";
import { isWorkspacePhoto, PHOTO_WIDTHS, photoPath, photoSources, photoUrl, widthsFor, type SitePhoto } from "../src/lib/sites/photos.ts";
import { renderPage } from "../src/lib/sites/render.ts";
import { cleanSite } from "../src/lib/sites/schema.ts";

const WS = "0b7c3a4e-1f2d-4e5f-8a9b-0c1d2e3f4a5b";
const ID = "1c8d4b5f-2e3f-4a6b-9c0d-1e2f3a4b5c6d";
const BASE = "https://db.example.com/";
const WIDE = 2000;
const TALL = 1500;
const SMALL = 300;
const MID = 900;
const YEAR = 2027;
const [PHONE, TABLET, LAPTOP, WIDEST] = PHOTO_WIDTHS;
const OWN = photoUrl(BASE, photoPath(WS, ID, WIDEST, "webp"));
/** EXIF's tag for a photo the camera held on its side. */
const ON_SIDE = 6;
const SMALL_HEIGHT = 360;
const RGB = 3;
const NOT_A_PHOTO = new Uint8Array(Array.from({ length: RGB }, (_, i) => i));

test("each photo keeps the widths it fills", () => {
  assert.deepEqual(widthsFor(WIDE), [...PHOTO_WIDTHS]);
  assert.deepEqual(widthsFor(MID), [PHONE, TABLET]);
  assert.deepEqual(widthsFor(SMALL), [PHONE]);
});

test("our photos get a srcset in each format, and other addresses don't", () => {
  assert.equal(OWN, `https://db.example.com/storage/v1/object/public/site-photos/${WS}/${ID}/1600.webp`);
  const set = photoSources(OWN);
  assert.ok(set);
  assert.ok(set.avif.startsWith(`https://db.example.com/storage/v1/object/public/site-photos/${WS}/${ID}/480.avif 480w`));
  assert.ok(set.webp.endsWith("1600.webp 1600w"));
  assert.deepEqual(photoSources(OWN.replace("1600", "800"))?.webp.split(", "), [`${OWN.replace("1600.webp", "480.webp")} 480w`, `${OWN.replace("1600.webp", "800.webp")} 800w`]);
  assert.equal(photoSources(OWN.replace("1600", "999")), null);
  assert.equal(photoSources("https://example.com/a.jpg"), null);
  assert.equal(isWorkspacePhoto(OWN, WS), true);
  assert.equal(isWorkspacePhoto(OWN, ID), false);
});

test("a page shows our photos as picture elements", () => {
  const c = cleanSite({
    name: "Lopez",
    theme: { preset: "warm" },
    pages: [{ path: "/", title: "Lopez", sections: [{ type: "hero", variant: "split-photo", heading: "Same-day plumbing", button: { label: "Call", to: "#book" }, photo: { src: OWN, alt: "A plumber at a sink" } }] }],
  });
  assert.ok(c.ok, c.ok ? "" : c.error);
  const html = renderPage(c.value.site, c.value.pages[0], { pages: [{ path: "/", title: "Lopez" }], year: YEAR });
  assert.ok(html.includes('<picture><source type="image/avif" srcset="'));
  assert.ok(html.includes(`<img src="${OWN}" alt="A plumber at a sink" fetchpriority="high"`));
});

test("a photo is turned upright and kept at each width as AVIF and WebP", async () => {
  const jpg = await sharp({ create: { width: TALL, height: WIDE, channels: RGB, background: "#c84" } })
    .jpeg()
    .withMetadata({ orientation: ON_SIDE })
    .toBuffer();
  const r = await resizePhoto(jpg);
  assert.ok(r.ok);
  assert.equal(r.value.width, WIDEST);
  assert.equal(r.value.height, LAPTOP);
  assert.deepEqual(
    r.value.files.map((f) => `${f.width}.${f.format}`),
    ["480.avif", "480.webp", "800.avif", "800.webp", "1200.avif", "1200.webp", "1600.avif", "1600.webp"],
  );
  const small = await sharp(r.value.files[1].bytes).metadata();
  assert.equal(small.format, "webp");
  assert.equal(small.width, PHONE);
  assert.equal(small.height, SMALL_HEIGHT);
});

test("files that aren't photos, and tiny photos, are turned away", async () => {
  assert.deepEqual(await resizePhoto(NOT_A_PHOTO), { ok: false, error: PHOTO_MESSAGES.notPhoto });
  const tiny = await sharp({ create: { width: SMALL, height: SMALL, channels: RGB, background: "#fff" } }).png().toBuffer();
  assert.deepEqual(await resizePhoto(tiny), { ok: false, error: PHOTO_MESSAGES.tooSmall });
});

const CTX = { workspace: { id: WS, name: "Lopez", website: null }, agent: "web", threadId: "t1", trust: 0, emit: () => {} } as unknown as ToolContext;
const PHOTO: SitePhoto = { id: ID, src: OWN, alt: "Jose at a sink", width: WIDEST, height: LAPTOP, source: "upload", created_at: "2027-03-14T12:00:00Z" };
const PER_DAY = 2;
const PROMPT = "A clean kitchen sink in morning light, shot on a 35mm lens";

function photoFake(o: { made?: number; canMake?: boolean } = {}) {
  const box = { made: [] as string[] };
  const deps: PhotoDeps = {
    list: async (ws) => (ws === WS ? [PHOTO, { ...PHOTO, id: "ai1", source: "ai", alt: "A sink" }] : []),
    canMake: o.canMake ?? true,
    madeToday: async () => o.made ?? 0,
    perDay: PER_DAY,
    make: async (_ws, prompt, shape, alt) => {
      box.made.push(`${shape} ${prompt}`);
      return { ok: true, photo: { ...PHOTO, source: "ai", alt } };
    },
  };
  const tools = Object.fromEntries(photoTools(deps).map((t) => [t.definition.name, t] as const));
  return { tools, box };
}

test("list_photos puts the owner's photos first", async () => {
  const { tools } = photoFake();
  const out = String((await tools.list_photos.run({}, CTX)).content);
  assert.ok(out.indexOf("The owner's photos") < out.indexOf("AI photos you made"));
  assert.ok(out.includes(`${OWN} (1600x1200, the owner's photo): Jose at a sink`));
  const none = String((await tools.list_photos.run({}, { ...CTX, workspace: { ...CTX.workspace, id: "other" } })).content);
  assert.ok(none.includes("There are no photos yet"));
});

test("make_photo checks its input and the daily limit, then makes one", async () => {
  const { tools, box } = photoFake();
  assert.equal((await tools.make_photo.run({ prompt: "sink", alt: "A sink", shape: "wide" }, CTX)).isError, true);
  assert.equal((await tools.make_photo.run({ prompt: PROMPT, alt: "", shape: "wide" }, CTX)).isError, true);
  assert.equal((await tools.make_photo.run({ prompt: PROMPT, alt: "A sink", shape: "tall" }, CTX)).isError, true);
  const ok = await tools.make_photo.run({ prompt: PROMPT, alt: "A sink", shape: "wide" }, CTX);
  assert.equal(ok.isError, undefined);
  assert.ok(String(ok.content).includes(`"src": "${OWN}"`));
  assert.deepEqual(box.made, [`wide ${PROMPT}`]);
  const full = photoFake({ made: PER_DAY });
  assert.ok(String((await full.tools.make_photo.run({ prompt: PROMPT, alt: "A sink", shape: "wide" }, CTX)).content).includes("today"));
  const off = photoFake({ canMake: false });
  assert.ok(String((await off.tools.make_photo.run({ prompt: PROMPT, alt: "A sink", shape: "wide" }, CTX)).content).includes("aren't set up"));
  assert.deepEqual(full.box.made, []);
});

test("only Archon gets the photo tools", async () => {
  const src = photoToolSource({ list: async () => [], canMake: false, madeToday: async () => 0, perDay: PER_DAY, make: async () => ({ ok: false, error: "x" }) });
  assert.deepEqual((await src(CTX)).tools.map((t) => t.definition.name), ["list_photos", "make_photo"]);
  assert.deepEqual((await src({ ...CTX, agent: "seo" })).tools, []);
});

const OK = 200;
const BAD = 400;
const DENIED = 403;
const NOT_FOUND = 404;
const TOO_BIG = 413;

function gateAs(role: Role): Gate {
  return async (min) => (ROLE_RANK[role] < ROLE_RANK[min] ? { ok: false, status: DENIED, error: "Not allowed." } : { ok: true, userId: "me", email: "me@example.com" });
}

function routeFake() {
  const box = { saved: [] as string[], removed: [] as string[] };
  const deps: PhotoRouteDeps = {
    list: async () => [PHOTO],
    save: async (_ws, bytes, alt) => {
      box.saved.push(`${bytes.byteLength} ${alt}`);
      return alt === "bad" ? { ok: false, error: PHOTO_MESSAGES.notPhoto } : { ok: true, photo: PHOTO };
    },
    remove: async (_ws, id) => {
      box.removed.push(id);
      return id === ID;
    },
  };
  return { deps, box };
}
const FILE = { size: RGB, bytes: async () => NOT_A_PHOTO };

test("the photo route lists for members and uploads and removes for editors", async () => {
  const { deps, box } = routeFake();
  assert.equal((await photoRoute("GET", WS, {}, gateAs("viewer"), deps)).status, OK);
  assert.equal((await photoRoute("POST", WS, { alt: "Jose", file: FILE }, gateAs("viewer"), deps)).status, DENIED);
  assert.equal((await photoRoute("POST", WS, { alt: " ", file: FILE }, gateAs("editor"), deps)).status, BAD);
  assert.equal((await photoRoute("POST", WS, { alt: "Jose", file: null }, gateAs("editor"), deps)).status, BAD);
  assert.equal((await photoRoute("POST", WS, { alt: "Jose", file: { ...FILE, size: UPLOAD_MAX + 1 } }, gateAs("editor"), deps)).status, TOO_BIG);
  assert.equal((await photoRoute("POST", WS, { alt: "bad", file: FILE }, gateAs("editor"), deps)).status, BAD);
  assert.equal((await photoRoute("POST", WS, { alt: " Jose ", file: FILE }, gateAs("editor"), deps)).status, OK);
  assert.deepEqual(box.saved, ["3 bad", "3 Jose"]);
  assert.equal((await photoRoute("DELETE", WS, { id: "x" }, gateAs("editor"), deps)).status, BAD);
  assert.equal((await photoRoute("DELETE", WS, { id: WS }, gateAs("editor"), deps)).status, NOT_FOUND);
  assert.equal((await photoRoute("DELETE", WS, { id: ID }, gateAs("editor"), deps)).status, OK);
});

test("fal gets the prompt and shape, and a stopped or empty answer is an error", async () => {
  const sent: string[] = [];
  const answer = (body: unknown, status = OK) =>
    (async (url: string | URL | Request, init?: RequestInit) => {
      sent.push(`${String(url)} ${new Headers(init?.headers).get("authorization")} ${String(init?.body)}`);
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch;
  const img = await falImage(PROMPT, "wide", "k1", answer({ images: [{ url: "https://v3.fal.media/a.jpg", width: WIDEST, height: LAPTOP }] }));
  assert.deepEqual(img, { url: "https://v3.fal.media/a.jpg", width: WIDEST, height: LAPTOP });
  assert.ok(sent[0].startsWith("https://fal.run/fal-ai/flux/dev Key k1 "));
  assert.ok(sent[0].includes('"image_size":"landscape_16_9"'));
  await assert.rejects(falImage(PROMPT, "wide", "k1", answer({ images: [{ url: "x" }], has_nsfw_concepts: [true] })), (e: Error) => e.message.includes("safety"));
  await assert.rejects(falImage(PROMPT, "wide", "k1", answer({ images: [] })), (e: Error) => e.message.includes("didn't send back"));
  await assert.rejects(falImage(PROMPT, "wide", "k1", answer({ detail: "no" }, DENIED)), (e: Error) => e.message.includes("403"));
});
