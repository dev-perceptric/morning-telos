// The animated drawings on the website's use case pages, drawn the same way as the ones on the app's empty screens
// (figures.ts). Each shows one kind of step, so many pages can share them. scripts/build_figures.mjs puts them on the
// site. The one with the app logos is `scene`, at the end.
import { box, disc, draw, drawFigure, FIGURES, flat, glide, hold, joined, line, move, nearer, settle, step, swing, TAU, TURN, type Figure, type FigureName, type Shape, type View } from "./figures.ts";
import { Cam, circ, clamp, facing, hull, lerp, open, poly, proj, rad, ringAt, rrect, run, type Ring, type Vec2, type Vec3 } from "./iso.ts";

export const PAGE_FIGURES = ["search", "drawer", "pen", "faders", "calendar", "plug", "gate"] as const;
export type PageFigure = (typeof PAGE_FIGURES)[number];

/** A round stick between two points. */
const stick = (v: View, a: Vec3, b: Vec3, r0: number, r1: number): string =>
  poly(hull([[a, r0], [b, r1]].flatMap(([p, r]) => {
    const [x, y] = v.P(...(p as Vec3));
    return circ(r as number, 20).map((q): Vec2 => [x + q.u * v.C.S, y + q.v * v.C.S]);
  })));
const along = (a: Vec3, b: Vec3, k: number): Vec3 => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];

/** Finding: a magnifying glass passes over a row of cards, and the one it was looking for rises. */
const search: Figure = {
  seconds: 5.2,
  still: 2.6,
  scale: 3,
  reach: { r: 40, top: 44 },
  draw(v, t) {
    const found = hold(t, 1.75, 3.7, 0.5, glide);
    const lens = lerp(-34, 13, step(t, 0.3, 1.5)) + 21 * hold(t, 2.3, 3.4, 0.6) - 47 * step(t, 3.9, 1.2);
    const out: Shape[] = [];
    for (const i of [0, 1, 2, 3]) {
      const x = -39 + i * 21, me = i === 2, z = (me ? 13 * found : 0) + 2 * Math.max(0, 1 - Math.abs(lens - x - 7) / 14);
      out.push(...box(v, x, -17, x + 15, 17, 3, z, z + 4, me && found > 0.3 ? "accent" : "solid", 0));
      for (const [k, w] of [[0, 9], [1, 9], [2, 5]]) out.push(line(v, [[x + 3, -10 + k * 7, z + 4], [x + 3 + w, -10 + k * 7, z + 4]], me && found > 0.3 ? "accentLine" : "inner"));
    }
    const at = move(circ(13, 48), lens, 2), hole = move(circ(9.6, 48), lens, 2), Z = 33;
    const handle = [0, 1].map((k): Vec3 => [lens + 13 + k * 19, 2 - k * 2, Z]);
    out.push({ d: stick(v, handle[0], handle[1], 2, 3), look: "solid" });
    out.push({ d: poly(ringAt(v.P, at, Z)) + poly(ringAt(v.P, hole, Z).reverse()), look: "solid" });
    out.push({ d: open(ringAt(v.P, move(circ(6.4, 48), lens, 2).slice(26, 34), Z)), look: "inner" });
    return out;
  },
};

/** Reading back: files flick past in a drawer until the right one stands up. */
const drawer: Figure = {
  seconds: 4.8,
  still: 2.6,
  scale: 2.85,
  reach: { r: 36, top: 62 },
  draw(v, t) {
    const N = 7, RIM = 17, pick = 4, wave = -1 + 9 * step(t, 0.2, 1.7, (p) => p);
    const out = box(v, -22, -34, 22, 34, 5, 0, RIM, "solid", 2.6);
    for (let i = 0; i < N; i++) {
      const y = -27 + i * 8.6, chosen = i === pick ? hold(t, 1.7, 3.9, 0.55, glide) : 0;
      const z = RIM + 13 + 7 * Math.exp(-Math.pow((i - wave) / 0.9, 2)) + 17 * chosen;
      const tab = -15 + (i % 3) * 11, look = chosen > 0.2 ? "accent" : "solid";
      // A file is a sheet with a tab on its top edge. It starts at the rim, so the drawer hides the rest.
      const edge: Vec2[] = [[-17, RIM], [-17, z], [tab, z], [tab + 1.5, z + 4], [tab + 9, z + 4], [tab + 10.5, z], [17, z], [17, RIM]];
      out.push(flat(v, edge.map(([x, h]): Vec3 => [x, y, h]), look));
      if (chosen > 0.5) for (const [k, w] of [[0, 24], [1, 16]]) out.push(line(v, [[-12, y, z - 7 - k * 6], [-12 + w, y, z - 7 - k * 6]], "accentLine", (chosen - 0.5) * 2));
    }
    out.push(line(v, [[-7, 34, 9], [7, 34, 9]], "line"));
    return out;
  },
};

/** Drafting: a pen writes a short note, line by line. */
const pen: Figure = {
  seconds: 5.4,
  still: 2.45,
  scale: 3,
  reach: { r: 34, top: 48 },
  draw(v, t) {
    const lines = [34, 38, 30, 18], gone = step(t, 4.4, 0.6);
    const out = [...box(v, -27, -31, 27, 31, 4, 0, 3, "solid", 0), ...box(v, -27, -31, 27, 31, 4, 4, 7, "solid", 0)];
    let tip: Vec3 = [-20, -21, 7];
    lines.forEach((w, i) => {
      const p = step(t, 0.35 + i * 0.95, 0.78, (k) => k), y = -20 + i * 12.5;
      if (p > 0) out.push(line(v, [[-20, y, 7], [-20 + w * p, y, 7]], "accentLine", 1 - gone));
      if (t >= 0.2 + i * 0.95) tip = [lerp(-20 + (i ? lines[i - 1] : 0), -20, i ? step(t, 0.17 + i * 0.95, 0.18) : 1) + w * p, i ? lerp(y - 12.5, y, step(t, 0.17 + i * 0.95, 0.18)) : y, 7];
    });
    const back = step(t, 4.35, 0.9);
    tip = [lerp(tip[0], -20, back), lerp(tip[1], -20, back), 7 + 9 * Math.sin(back * Math.PI) + Math.abs(Math.sin(t * 13)) * (t < 4.1 ? 0.9 : 0)];
    const top: Vec3 = [tip[0] + 13, tip[1] - 13, tip[2] + 38];
    out.push({ d: stick(v, tip, along(tip, top, 0.24), 0.4, 3), look: "solid" }, { d: stick(v, along(tip, top, 0.24), top, 3, 3), look: "solid" });
    out.push({ d: open([v.P(...along(tip, top, 0.76)), v.P(...along(tip, top, 0.98))]), look: "inner" });
    return out;
  },
};

/** Setting the tone: three sliders find their place. */
const faders: Figure = {
  seconds: 6,
  still: 1.25,
  scale: 2.95,
  reach: { r: 38, top: 24 },
  draw(v, t) {
    const out = box(v, -34, -31, 34, 31, 7, 0, 8, "solid", 3);
    const stops = [[-14, 12, 3], [16, -6, -16], [-4, -18, 14]];
    for (const i of [0, 1, 2]) {
      const x = -21 + i * 21, s = stops[i];
      const go = [step(t, 0.3 + i * 0.4, 0.8), step(t, 2.3 + i * 0.4, 0.8), step(t, 4.2 + i * 0.4, 0.8)];
      const y = s[0] + (s[1] - s[0]) * go[0] + (s[2] - s[1]) * go[1] + (s[0] - s[2]) * go[2], busy = go.some((g) => g > 0.02 && g < 0.98);
      out.push({ d: poly(ringAt(v.P, rrect(x - 1.6, -23, x + 1.6, 23, 1.6, 5), 8)), look: "inner" });
      for (const k of [-1, 0, 1]) out.push(line(v, [[x + 6, k * 14, 8], [x + 9, k * 14, 8]], "inner"));
      out.push(...box(v, x - 6.5, y - 4.5, x + 6.5, y + 4.5, 2.5, 8, 17, busy ? "accent" : "solid", 0), line(v, [[x - 4, y, 17], [x + 4, y, 17]], busy ? "accentLine" : "inner"));
    }
    return out;
  },
};

/** Watching dates: the days go by, and the one that is due jumps up. */
const calendar: Figure = {
  seconds: 5.6,
  still: 3.1,
  scale: 2.85,
  reach: { r: 40, top: 28 },
  draw(v, t) {
    const out = box(v, -37, -30, 37, 30, 6, 0, 5, "solid", 2.4), due = 12;
    const day = step(t, 0.3, 2.2, (p) => p) * (due + 0.5), up = hold(t, 2.45, 4.5, 0.5, glide), reset = step(t, 4.6, 0.6);
    for (let i = 0; i < 20; i++) {
      const x = -30 + (i % 5) * 12.4, y = -23 + Math.floor(i / 5) * 12, me = i === due;
      const past = clamp(day - i, 0, 1) * (1 - reset), hop = Math.sin(clamp(day - i, 0, 1) * Math.PI) * 4 * (me ? 0 : 1);
      const z = lerp(9, 6.2, me ? 0 : past) + hop + (me ? 15 * up + settle(t, 2.8, 1.4) * (t < 4.4 ? 1 : 0) : 0);
      out.push(...box(v, x, y, x + 10, y + 9.4, 2, 5, z, me && up > 0.1 ? "accent" : "solid", 0));
    }
    for (const x of [-20, 20]) out.push({ d: stick(v, [x, -30, 3], [x, -30, 12], 1.6, 1.6), look: "solid" });
    return out;
  },
};

/** Connecting: a plug meets its socket, and it's on. */
const plug: Figure = {
  seconds: 4.4,
  still: 2.2,
  scale: 2.8,
  reach: { r: 42, top: 34 },
  draw(v, t) {
    const shut = hold(t, 0.7, 3.3, 0.6), gap = 17 * (1 - shut), on = hold(t, 1.25, 3.2, 0.35, glide), Z = 9;
    const cable = (x: number, dir: 1 | -1) => line(v, Array.from({ length: 16 }, (_, i): Vec3 => [x + dir * i * 1.5, Math.sin(i * 0.32) * 5, Z + 7]), on > 0.5 ? "accentLine" : "line");
    const out: Shape[] = [];
    for (const k of [0, 1]) {
      const p = clamp((t - 1.3 - k * 0.35) / 1.3, 0, 1);
      if (p > 0 && p < 1) out.push({ d: poly(ringAt(v.P, circ(14 + p * 26, 56), 0)), look: "accentLine", opacity: Math.pow(1 - p, 1.5) });
    }
    const l = -4 - gap / 2, r = 4 + gap / 2;
    out.push(cable(l - 22, -1), ...box(v, l - 24, -12, l, 12, 5, Z, Z + 15, "solid", 2.4));
    if (gap > 0.8) for (const y of [-5, 5]) out.push(...box(v, l, y - 1.6, l + Math.min(9, gap), y + 1.6, 1, Z + 6, Z + 9, "accent", 0));
    out.push(cable(r + 22, 1), ...box(v, r - 8, -12, r + 17, 12, 5, Z, Z + 15, on > 0.5 ? "accent" : "solid", 2.4));
    out.push(...disc(v, r + 5, 0, 3, Z + 15, Z + 16.5, on > 0.5 ? "accent" : "solid", 0));
    return out;
  },
};

/** Your OK: a ball waits at the gate until it opens. */
const gate: Figure = {
  seconds: 5,
  still: 2.55,
  scale: 2.7,
  reach: { r: 42, top: 48 },
  draw(v, t) {
    const lift = hold(t, 1.7, 3.7, 0.6, swing), x = lerp(-60, -15, step(t, 0.1, 1.2, glide)) + 80 * step(t, 2.2, 1.7), R = 7;
    const show = step(t, 0.1, 0.3) - step(t, 3.4, 0.4);
    const out = box(v, -46, -11, 46, 13, 6, 0, 4, "solid", 2.4);
    const c = v.P(x, 1, 4 + R), ring = (r: number, a0 = 0, a1 = TAU): Vec2[] => Array.from({ length: 33 }, (_, i) => [c[0] + Math.cos(a0 + ((a1 - a0) * i) / 32) * r * v.C.S, c[1] + Math.sin(a0 + ((a1 - a0) * i) / 32) * r * v.C.S]);
    const spin = (x / R) * 0.9;
    const ball: Shape[] = show > 0 ? [{ d: poly(ring(R)), look: "accent", opacity: show }, { d: open(ring(R * 0.58, spin, spin + 1.3)), look: "accentLine", opacity: show }] : [];
    // The arm turns on a post behind the track, so it crosses in front of the ball only while the ball waits.
    const post = box(v, -4, -26, 4, -18, 2.5, 0, 22, "solid", 0), a = lift * rad(74);
    const arm = (d: number): Vec3 => [0, -22 + d * Math.cos(a), 18 + d * Math.sin(a)];
    const bar: Shape[] = [{ d: stick(v, arm(-6), arm(40), 2.3, 2.3), look: "solid" }, ...[12, 22, 32].map((d): Shape => ({ d: open([v.P(...arm(d)), v.P(...arm(d + 4))]), look: "accentLine" }))];
    out.push(...post);
    return x < 0 ? [...out, ...ball, ...bar] : [...out, ...bar, ...ball];
  },
};

const PAGES: Record<PageFigure, Figure> = { search, drawer, pen, faders, calendar, plug, gate };

/** A drawing by name, from this file or from the app's empty screens. */
export const drawAny = (name: PageFigure | FigureName, t?: number, turn = 0): Shape[] =>
  name in PAGES ? draw(PAGES[name as PageFigure], t, turn) : drawFigure(name as FigureName, t, turn);
export const isDrawing = (name: string): name is PageFigure | FigureName => Object.hasOwn(PAGES, name) || (FIGURES as readonly string[]).includes(name);

/* ---------- the calculator ---------- */

/** Money: three piles of coins that grow with the total, from 0 to 1. */
export function coins(level: number, t = 0, turn = 0): Shape[] {
  return draw({
    seconds: 1000,
    still: 0,
    scale: 2.75,
    reach: { r: 38, top: 62 },
    draw(v, now) {
      const MOST = 13, HIGH = 4.2, share = [0.55, 1, 0.78];
      const out = box(v, -38, -24, 38, 24, 9, -5, 0, "solid", 3);
      const piles = [{ x: -22, y: 4 }, { x: 0, y: -7 }, { x: 21, y: 6 }].map((p, i) => ({ ...p, n: Math.max(1, clamp(level, 0, 1) * MOST * share[i]) }));
      for (const p of piles.sort(nearer)) {
        const whole = Math.floor(p.n), part = p.n - whole;
        for (let k = 0; k < whole; k++) out.push(...disc(v, p.x, p.y, 9.5, k * HIGH, (k + 1) * HIGH, "solid", k === whole - 1 && part < 0.05 ? 2.6 : 0));
        // The next coin is on its way down.
        const z = part >= 0.05 ? whole * HIGH + (1 - part) * 11 + Math.sin(now * 2 + p.x) * 0.8 : (whole - 1) * HIGH;
        out.push(...disc(v, p.x, p.y, 9.5, z, z + HIGH, "accent", 2.6));
      }
      return out;
    },
  }, t, turn);
}

/** Time: an hourglass whose sand is the hours. */
export function hourglass(level: number, t = 0, turn = 0): Shape[] {
  return draw({
    seconds: 1000,
    still: 0,
    scale: 2.95,
    reach: { r: 24, top: 78 },
    draw(v, now) {
      const at = (r: number, z: number) => ringAt(v.P, circ(r, 48), z), cup = (r0: number, z0: number, r1: number, z1: number) => poly(hull([...at(r0, z0), ...at(r1, z1)]));
      const MID = 38, k = clamp(level, 0.04, 1), low = 6 + 19 * k, top = 70 - 21 * k;
      const wide = (z: number) => lerp(2, 17, Math.pow(Math.abs(z - MID) / 32, 0.7));
      const glass = Array.from({ length: 16 }, (_, i) => cup(wide(6 + i * 4), 6 + i * 4, wide(10 + i * 4), 10 + i * 4));
      const out = [...disc(v, 0, 0, 24, 0, 6, "solid", 3), ...joined(glass)];
      if (k < 0.99) out.push({ d: poly(hull([...at(wide(top) * 0.86, top), ...at(1.2, MID + 2)])), look: "accent" });
      out.push({ d: poly(hull([...at(15, 7.5), ...at(wide(low) * 0.45, low)])), look: "accent" });
      out.push({ d: open([0, 1, 2, 3, 4, 5].map((i) => v.P(Math.sin(now * 9 + i) * 0.3, 0, lerp(MID + 3, low + 1, i / 5)))), look: "accentLine" });
      return [...out, ...disc(v, 0, 0, 24, 70, 76, "solid", 3)];
    },
  }, t, turn);
}

/* ---------- the app logos ---------- */

export const SCENE = { w: 760, h: 450, statue: 262 };
/** Where the logos stand, nearest the statue first: how far right, and how far toward us. */
const SPOTS: Vec2[] = [[0, 1], [1, 0], [-1, 1], [1, -1], [1, 1], [-1, 2], [2, -1], [-2, 1], [1, -2]];
export const SPOT_COUNT = SPOTS.length;
const STEP = 48, HALF = 17, LOGO = 24;
/** `near` tiles stand in front of the statue. */
export type Logo = { index: number; near: boolean; matrix: string; tile: Shape[] };
export type Scene = { back: Shape[]; tiles: Logo[]; socket: Shape[]; rim: string; parcel: Shape[]; foot: Vec2 };

/**
 * The teammate stands in the middle with `count` apps around them, each on its own tile. The first `used` apps are the
 * ones this job needs: a parcel goes from the first, through the teammate, to the last of them. `lift` raises tiles.
 */
export function scene(count: number, used: number, lift: readonly number[], t = 2, turn = 0): Scene {
  const C = Cam(45 + clamp(turn, -TURN, TURN) * 0.35, 0.5, 2.95);
  C.ox = SCENE.w / 2;
  C.oy = 284;
  const v: View = { C, P: proj(C), front: facing(C) };
  const LOOP = 5, now = ((t % LOOP) + LOOP) % LOOP;
  const spots = SPOTS.slice(0, count).map(([i, j]): Vec2 => [i * STEP, j * STEP]);
  // A job that needs no app has no first or last one, so nothing travels.
  const last = Math.min(used, count) - 1, first = last < 0 ? -1 : 0;
  // Sending leaves the first app at 0.4 and reaches the teammate at 1.5. It goes on at 2.4 and arrives at 3.5.
  const into = step(now, 0.4, 1.1), on = step(now, 2.4, 1.1);
  const knock = spots.map((_, i) => (i === first ? 5 * hold(now, 0, 0.7, 0.35) : 0) + (i === last ? settle(now, 3.5, 3) : 0));
  const route = ([x, y]: Vec2): Vec3[] => [[x, y, 0], ...(x && y ? [[x, 0, 0] as Vec3] : []), [0, 0, 0]];
  const back = spots.map((p, i) => line(v, route(p), i < used ? "accentLine" : "trail", i < used ? 0.45 : 1));
  back.push({ d: poly(ringAt(v.P, circ(38, 72), 0)), look: "trail" });
  const at = (p: Vec2, k: number): Vec3 => {
    const pts = route(p), far = pts.slice(1).map((q, i) => Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]));
    let left = k * far.reduce((a, b) => a + b, 0), i = 0;
    while (i < far.length - 1 && left > far[i]) left -= far[i++];
    return along(pts[i], pts[i + 1], clamp(left / far[i], 0, 1));
  };
  const parcel: Shape[] = [];
  const send = (p: Vec3, o: number) => o > 0.02 && parcel.push(...box(v, p[0] - 5, p[1] - 5, p[0] + 5, p[1] + 5, 2, 3, 12, "accent", 2, o));
  if (last >= 0 && into > 0 && into < 1) send(at(spots[first], into), Math.min(1, into * 8) * Math.min(1, (1 - into) * 5));
  if (last >= 0 && on > 0 && on < 1) send(at(spots[last], 1 - on), Math.min(1, on * 5) * Math.min(1, (1 - on) * 8));
  const tiles = spots.map(([x, y], index): Logo => {
    const z = 2 + (index < used ? 7 : 0) + Math.max(0, knock[index]) + 12 * (lift[index] ?? 0) + Math.sin(t * 1.3 + index * 1.7) * 0.9;
    const o = v.P(x, y, z + 7), a = v.P(x + 1, y, z + 7), b = v.P(x, y + 1, z + 7);
    const m = [a[0] - o[0], a[1] - o[1], b[0] - o[0], b[1] - o[1]].map((n) => (n * LOGO) / 100);
    const shade: Shape = { d: poly(ringAt(v.P, rrect(x - HALF, y - HALF, x + HALF, y + HALF, 7, 6), 0)), look: "inner" };
    return { index, near: x + y > 0, matrix: `matrix(${[...m, ...o].map((n) => Math.round(n * 1e4) / 1e4).join(" ")})`, tile: [shade, ...box(v, x - HALF, y - HALF, x + HALF, y + HALF, 7, z, z + 7, index < used || (lift[index] ?? 0) > 0.4 ? "accent" : "solid", 0)] };
  }).sort((a, b) => nearer({ x: spots[a.index][0], y: spots[a.index][1] }, { x: spots[b.index][0], y: spots[b.index][1] }));
  // The statue stands in a round socket: its near wall goes in front of the picture's straight bottom edge.
  const R = 28, TOP = 12, ring: Ring = circ(R, 96), near = ringAt(v.P, run(ring, v.front), TOP), low = ringAt(v.P, run(ring, v.front), 0);
  const glad = 1 + 0.05 * Math.sin(clamp((now - 1.5) / 0.6, 0, 1) * Math.PI);
  const socket: Shape[] = [{ d: poly([...near, ...low.reverse()]), look: "solid" }, { d: open(ringAt(v.P, run(circ(R * glad, 96), v.front), TOP - 4)), look: "accentLine" }];
  return { back, tiles, socket, rim: poly(ringAt(v.P, ring, TOP)), parcel, foot: v.P(0, 0, TOP) };
}
