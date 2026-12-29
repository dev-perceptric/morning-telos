// The animated drawings on empty screens. Each one is ours, drawn for what its screen does, on Hairline's drawing maths
// (iso.ts). A figure is a pure function of time: it returns its shapes back to front, and src/components/Figure.tsx
// puts them on the page. Nearer solids are filled with the page color, so they cover what is behind them.
//
// Each figure has one clay accent: the part that moves the story along. Everything else is ink.
import { bezier, Cam, circ, clamp, facing, fillet, fit, hull, lerp, open, poly, prism, proj, rad, ringAt, rrect, run, type Camera, type Projector, type Ring, type Sample, type Vec2, type Vec3 } from "./iso.ts";

export type Look =
  | "solid" // an ink outline, filled
  | "accent" // a clay outline, filled
  | "inner" // a quiet line inside a solid
  | "line" // an ink line, no fill
  | "accentLine" // a clay line, no fill
  | "trail" // a dashed quiet line
  | "glow" // a soft clay fill, no line
  | "wide" // the outer line of joined solids; "fill" goes on top of it
  | "wideAccent"
  | "fill";
export type Shape = { d: string; look: Look; opacity?: number };

export const FIGURES = ["stamp", "bubbles", "clock", "dominoes", "book", "keepsake", "table", "mailbox", "steps", "lighthouse", "plane", "sprout"] as const;
export type FigureName = (typeof FIGURES)[number];

export type View = { C: Camera; P: Projector; front: (q: Sample) => boolean };
/** `seconds` is one loop, `still` the moment shown when motion is off, `reach` the space the figure needs around its middle. */
export type Figure = { seconds: number; still: number; scale: number; reach: { r: number; top: number }; draw: (v: View, t: number) => Shape[] };

/* ---------- time ---------- */

export const glide = bezier(0.32, 0.72, 0, 1);
export const swing = bezier(0.65, 0, 0.35, 1);
export const drop = bezier(0.55, 0, 0.9, 0.5);
type Ease = (p: number) => number;
/** 0 before `at`, 1 once `dur` seconds have passed, eased in between. */
export const step = (t: number, at: number, dur: number, ease: Ease = swing) => ease(clamp((t - at) / dur, 0, 1));
/** Up from `at`, and back down from `off`. */
export const hold = (t: number, at: number, off: number, dur: number, ease: Ease = swing) => step(t, at, dur, ease) - step(t, off, dur, ease);
/** A bounce that dies out, from the moment something lands. */
export const settle = (t: number, at: number, size: number) => (t < at ? 0 : size * Math.exp(-(t - at) * 6) * Math.sin((t - at) * 22));
export const TAU = Math.PI * 2;

/* ---------- solids ---------- */

export const move = (ring: Ring, x: number, y: number): Ring => ring.map((q) => ({ ...q, u: q.u + x, v: q.v + y }));

export function solid(v: View, ring: Ring, inner: Ring | null, z0: number, z1: number, look: Look = "solid", opacity?: number): Shape[] {
  const p = prism(v.P, v.front, ring, inner, z0, z1);
  return [{ d: p.sil, look, opacity }, ...(p.crease ? [{ d: p.crease, look: "inner" as const, opacity }] : [])];
}
/** A box with rounded corners. `bevel` is how far its inner line sits from the edge, 0 for none. */
export const box = (v: View, x0: number, y0: number, x1: number, y1: number, r: number, z0: number, z1: number, look?: Look, bevel = 2, opacity?: number) =>
  solid(v, rrect(x0, y0, x1, y1, r, 6), bevel ? rrect(x0 + bevel, y0 + bevel, x1 - bevel, y1 - bevel, Math.max(0.5, r - bevel), 6) : null, z0, z1, look, opacity);
/** A round slab. */
export const disc = (v: View, x: number, y: number, r: number, z0: number, z1: number, look?: Look, bevel = 2) =>
  solid(v, move(circ(r, 48), x, y), bevel ? move(circ(r - bevel, 48), x, y) : null, z0, z1, look);
/** A round solid whose top and foot differ in size, like a pot or a tower. */
export const cone = (v: View, r0: number, r1: number, z0: number, z1: number, look: Look = "solid"): Shape => ({ d: poly(hull(ringAt(v.P, circ(r0, 48), z0).concat(ringAt(v.P, circ(r1, 48), z1)))), look });
/** A squashed ball: the grip of a stamp. */
export const dome = (v: View, r: number, tall: number, z: number) =>
  poly(hull([-80, -55, -30, 0, 30, 55, 80].flatMap((a) => ringAt(v.P, circ(r * Math.cos(rad(a)), 32), z + tall * Math.sin(rad(a))))));
/** The near half of a circle at height z: a band round a tower. */
const band = (v: View, r: number, z: number): Shape => ({ d: open(ringAt(v.P, run(circ(r, 48), v.front), z)), look: "inner" });
/** Points in the world as one closed shape, or as a line. */
export const flat = (v: View, pts: Vec3[], look: Look, opacity?: number): Shape => ({ d: poly(pts.map((p) => v.P(...p))), look, opacity });
export const line = (v: View, pts: Vec3[], look: Look, opacity?: number): Shape => ({ d: open(pts.map((p) => v.P(...p))), look, opacity });
/** Solids joined into one: the outline goes round all of them, with no line where they meet. */
export const joined = (parts: string[], accent = false): Shape[] => [
  { d: parts.join(""), look: accent ? "wideAccent" : "wide" },
  { d: parts.join(""), look: "fill" },
];
export const nearer = (a: { x: number; y: number }, b: { x: number; y: number }) => a.x + a.y - (b.x + b.y);

/** A box placed anywhere by `at`, so it can lean or fall. Its faces that show meet in quiet lines. */
function block(v: View, w: number, d: number, h: number, at: (x: number, y: number, z: number) => Vec3, look: Look = "solid"): Shape[] {
  const c = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => v.P(...at(i & 1 ? w : 0, i & 2 ? d : 0, i & 4 ? h : 0)));
  const outline = hull(c);
  const out: Shape[] = [{ d: poly(fillet(outline, outline.map(() => 4))), look }];
  // The one corner inside the outline that faces us is where the three faces we see meet.
  const s = Math.sin(v.C.az), k = Math.cos(v.C.az), up = Math.sqrt(1 - v.C.k * v.C.k);
  const depth = (i: number) => {
    const [x, y, z] = at(i & 1 ? w : 0, i & 2 ? d : 0, i & 4 ? h : 0);
    return (x * s + y * k) * up + z * v.C.k;
  };
  const near = [0, 1, 2, 3, 4, 5, 6, 7].reduce((a, b) => (depth(b) > depth(a) ? b : a));
  // Lines stop short of the outline, like a worn edge.
  const short = (a: Vec2, b: Vec2): Vec2 => [lerp(a[0], b[0], 0.86), lerp(a[1], b[1], 0.86)];
  if (!outline.includes(c[near])) out.push({ d: [1, 2, 4].map((bit) => open([c[near], short(c[near], c[near ^ bit])])).join(""), look: "inner" });
  return out;
}

/* ---------- the figures ---------- */

/** Approvals: a stamp comes down on a sheet, leaves a tick, and the sheet slides off to show the next one. */
const stamp: Figure = {
  seconds: 4.6,
  still: 2.5,
  scale: 3.05,
  reach: { r: 34, top: 56 },
  draw(v, t) {
    const down = hold(t, 0.8, 1.35, 0.42, swing), off = step(t, 2.9, 0.8);
    const rise = off * 3;
    const sheet = (z: number, y = 0, o = 1) => box(v, -27, -22 + y, 27, 22 + y, 4, z, z + 3, "solid", 0, o);
    const out: Shape[] = [];
    if (off > 0) out.push(...sheet(0, 0, 1));
    out.push(...sheet(rise), ...sheet(3 + rise));
    const y = off * 26, z = 9 + rise, o = 1 - step(t, 3.2, 0.5);
    if (o > 0) {
      out.push(...sheet(6 + rise, y, o));
      const ink = step(t, 1.5, 0.4, glide);
      // The tick lies on the sheet and draws itself from its short end.
      const a: Vec3 = [-9, 4 + y, z], b: Vec3 = [4, 8 + y, z], c: Vec3 = [-3, -15 + y, z];
      const p = clamp(ink * 3, 0, 1), q = clamp((ink - 0.33) * 1.5, 0, 1);
      const mix = (m: Vec3, n: Vec3, k: number): Vec3 => [lerp(m[0], n[0], k), lerp(m[1], n[1], k), z];
      if (t >= 1.35) out.push(line(v, q > 0 ? [a, b, mix(b, c, q)] : [a, mix(a, b, p)], "accentLine", o));
    }
    const h = lerp(27 + Math.sin((t / 4.6) * TAU) * 1.5, 9, down);
    out.push(...box(v, -13, -13, 13, 13, 5, h, h + 8, "solid", 2.5));
    out.push(...joined([cone(v, 5.5, 4, h + 8, h + 17).d, dome(v, 10, 6, h + 21)]));
    return out;
  },
};

/** A point on an upright board facing us from the left: across it, up it. */
export const upright = (y: number, ring: Vec2[]) => ring.map(([x, z]): Vec3 => [x, y, z]);

/** Chats: someone is typing, and an answer pops up. */
const bubbles: Figure = {
  seconds: 4.8,
  still: 2.6,
  scale: 2.9,
  reach: { r: 30, top: 71 },
  draw(v, t) {
    const bubble = (x: number, y: number, z: number, w: number, h: number, tail: 1 | -1, s: number, accent: boolean): Shape[] => {
      const at = (px: number, pz: number): Vec2 => [x + px * s, z + pz * s];
      const ring = (inset: number) => rrect(-w / 2 + inset, 9 + inset, w / 2 - inset, 9 + h - inset, 8 - inset, 8).map((q) => at(q.u, q.v));
      const thick = 7 * s;
      const cast = (pts: Vec2[]) => poly(hull(upright(y, pts).concat(upright(y + thick, pts)).map((p) => v.P(...p))));
      const tip = tail * (w / 2 - 6);
      return [...joined([cast(ring(0)), cast([at(tip, 1), at(tip - tail * 11, 11), at(tip, 13)])], accent), { d: poly(upright(y + thick, ring(2.6)).map((p) => v.P(...p))), look: "inner" }];
    };
    const bob = Math.sin((t / 4.8) * TAU) * 1.2;
    const out = bubble(-9, -4, 24 + bob, 50, 27, -1, 1, false);
    for (const i of [0, 1, 2]) {
      const hop = Math.max(0, Math.sin(((t * 1.25 - i * 0.16) % 1) * TAU)) * 4.5;
      const dot = circ(2.7, 20).map((q): Vec3 => [-20 + i * 11 + q.u, 3, 44 + bob + hop + q.v]);
      out.push(flat(v, dot, "solid"));
    }
    const s = hold(t, 1.4, 4.1, 0.55, glide) + settle(t, 1.75, 0.07) * (t < 4 ? 1 : 0);
    if (s > 0.03) {
      out.push(...bubble(27, 6, 0, 36, 20, 1, s, true));
      const w = step(t, 1.85, 0.5) * s;
      if (w > 0.05) for (const [k, len] of [[0, 20], [1, 12]]) out.push(line(v, [[27 - 10 * s, 6 + 7 * s, (22 - k * 7) * s], [27 + (-10 + len * w) * s, 6 + 7 * s, (22 - k * 7) * s]], "accentLine"));
    }
    return out;
  },
};

/** Routines: the hand goes round, and each hour jumps as it passes. */
const clock: Figure = {
  seconds: 9.6,
  still: 1.9,
  scale: 3.6,
  reach: { r: 33, top: 33 },
  draw(v, t) {
    const beat = 0.8, n = Math.floor(t / beat), hour = n + step(t - n * beat, 0.35, 0.45);
    const out = disc(v, 0, 0, 33, 0, 8, "solid", 3);
    const angle = (h: number) => (h / 12) * TAU - Math.PI / 2;
    const pegs = Array.from({ length: 12 }, (_, i) => {
      const since = (((hour - i) % 12) + 12) % 12, soon = 12 - since;
      const up = since < 4 ? Math.pow(1 - since / 4, 2) : soon < 0.5 ? 1 - soon / 0.5 : 0;
      return { x: Math.cos(angle(i)) * 24, y: Math.sin(angle(i)) * 24, up, hit: since < 0.55 || soon < 0.45 };
    }).sort(nearer);
    const peg = (p: (typeof pegs)[number]) => disc(v, p.x, p.y, 2.7, 8, 10 + p.up * 9, p.hit ? "accent" : "solid", 0);
    const hand = (h: number, len: number, w: number, z: number): Shape[] => {
      const c = Math.cos(angle(h)), s = Math.sin(angle(h));
      const ring = rrect(-4, -w, len, w, w, 5).map((q) => ({ u: q.u * c - q.v * s, v: q.u * s + q.v * c, nu: q.nu * c - q.nv * s, nv: q.nu * s + q.nv * c }));
      return solid(v, ring, null, z, z + 2.4);
    };
    out.push(...pegs.filter((p) => p.x + p.y < -4).flatMap(peg));
    out.push(...hand(8, 11, 2, 9), ...hand(hour, 17, 1.8, 11.4), ...disc(v, 0, 0, 3.4, 11.4, 16, "solid", 0));
    out.push(...pegs.filter((p) => p.x + p.y >= -4).flatMap(peg));
    return out;
  },
};

/** Automations: one push, and the whole row follows. Then it stands back up. */
const dominoes: Figure = {
  seconds: 5.6,
  still: 1.55,
  scale: 2.65,
  reach: { r: 46, top: 54 },
  draw(v, t) {
    const N = 7, GAP = 12, THICK = 4.5, WIDE = 20, TALL = 29;
    // Leaning on the next one, a tile stops where it touches: the gap, seen side on, equals one thickness.
    const LEAN = Math.acos(THICK / GAP);
    const tiles = Array.from({ length: N }, (_, i) => {
      const last = i === N - 1;
      const fall = step(t, 0.7 + i * 0.17, last ? 0.5 : 0.36, drop), back = step(t, 3.4 + (N - 1 - i) * 0.1, 0.7, swing);
      const knock = last ? settle(t, 0.7 + i * 0.17 + 0.5, -0.05) * (1 - back) : 0;
      return { x: -44 + i * GAP, a: Math.max(0, fall * (1 - back) * (last ? Math.PI / 2 : LEAN) + knock), last };
    });
    const tile = (d: (typeof tiles)[number]) => {
      const c = Math.cos(d.a), s = Math.sin(d.a);
      // It turns about its front foot.
      return block(v, THICK, WIDE, TALL, (x, y, z) => [d.x + THICK + (x - THICK) * c + z * s, y - WIDE / 2, 5 + z * c - (x - THICK) * s], d.last ? "accent" : "solid");
    };
    const out = box(v, -50, -16, 56, 16, 7, 0, 5, "solid", 2.4);
    // A tile that has fallen far shows its back, and then the one leaning on it is in front.
    let group: Shape[][] = [];
    tiles.forEach((d, i) => {
      group.unshift(tile(d));
      if (tiles[i + 1] && tiles[i + 1].a > rad(51)) return;
      out.push(...group.flat());
      group = [];
    });
    return out;
  },
};

/** Knowledge: a book turns its own pages. */
const book: Figure = {
  seconds: 4.4,
  still: 0.95,
  scale: 3.15,
  reach: { r: 34, top: 45 },
  draw(v, t) {
    const out = [...box(v, -36, -25, 36, 25, 4, 0, 3, "solid", 0), ...box(v, -33, -22, 0, 22, 2, 3, 8, "solid", 0), ...box(v, 0, -22, 33, 22, 2, 3, 8, "solid", 0)];
    const rules = (side: 1 | -1) => [0, 1, 2, 3].map((i) => line(v, [[side < 0 ? -27 : 7, -13 + i * 8, 8], [side < 0 ? -27 + [20, 20, 16, 11][i] : 7 + [20, 17, 20, 9][i], -13 + i * 8, 8]], "inner"));
    out.push(...rules(-1), ...rules(1));
    const page = (at: number): Shape[] => {
      const p = step(t, at, 1.5);
      if (p <= 0 || p >= 1) return [];
      // The page is a bent strip: it lifts at its free edge first, and lands the same way.
      const bend = Math.sin(p * Math.PI) * 1.15, base = p * Math.PI, curve: Vec2[] = [[0, 8]];
      for (let i = 1; i <= 14; i++) {
        const a = clamp(base + bend * (0.5 - i / 14) * -1, 0, Math.PI);
        const [x, z] = curve[i - 1];
        curve.push([x + (Math.cos(a) * 32) / 14, Math.max(8, z + (Math.sin(a) * 32) / 14)]);
      }
      return [flat(v, [...curve.map(([x, z]): Vec3 => [x, -21, z]), ...curve.map(([x, z]): Vec3 => [x, 21, z]).reverse()], "accent")];
    };
    // Going over, the later page is on the right and the earlier one on the left, so the one nearer us goes last.
    out.push(...page(0.3), ...page(1.5));
    return out;
  },
};

/** Memory: small notes drop into a box that keeps them. */
const keepsake: Figure = {
  seconds: 3.6,
  still: 0.62,
  scale: 3,
  reach: { r: 28, top: 77 },
  draw(v, t) {
    const land = [0.95, 2.75];
    const squash = settle(t, land[0], -1.6) + settle(t, land[1], -1.6) + settle(t + 3.6, land[1], -1.6);
    const top = 27 + squash;
    const out = box(v, -23, -23, 23, 23, 8, 0, top, "solid", 3);
    const slot = rrect(-13, -3.4, 13, 3.4, 3.4, 6);
    out.push({ d: poly(ringAt(v.P, slot, top)), look: "line" });
    // The plate on its front, with two lines written on it.
    const plate = rrect(-11, 7, 11, 18, 2.5, 5).map((q): Vec3 => [q.u, 23, q.v]);
    out.push(flat(v, plate, "inner"), line(v, [[-6, 23, 14.5], [6, 23, 14.5]], "inner"), line(v, [[-6, 23, 10.8], [2, 23, 10.8]], "inner"));
    for (const at of land) {
      const fall = step(t, at - 0.55, 0.6, drop), show = step(t, at - 0.95, 0.3, glide);
      if (show <= 0 || fall >= 1) continue;
      const z = lerp(46 + (1 - show) * 5, 4, fall);
      if (z + 21 <= top) continue;
      out.push(...box(v, -10, -2, 10, 2, 2, Math.max(top, z), z + 21, "accent", 0, show));
    }
    // The near lip of the slot goes over the note.
    out.push({ d: open(ringAt(v.P, run(slot, v.front), top)), look: "line" });
    return out;
  },
};

/** Meetings: stools round a table, taking turns to speak. */
const table: Figure = {
  seconds: 5,
  still: 0.4,
  scale: 2.9,
  reach: { r: 43, top: 54 },
  draw(v, t) {
    const stools = Array.from({ length: 5 }, (_, i) => {
      const a = (i / 5) * TAU + 0.5;
      // They speak out of order, the way people do.
      const turn = [0, 2, 4, 1, 3][i], p = clamp((t - turn) / 0.8, 0, 1);
      return { x: Math.cos(a) * 34, y: Math.sin(a) * 34, lift: Math.sin(p * Math.PI) * 11 + settle(t, turn + 0.8, 1.1) * (t < turn + 1.4 ? 1 : 0), on: p > 0 && p < 1 };
    }).sort(nearer);
    const stool = (s: (typeof stools)[number]) => {
      const z = Math.max(0, s.lift), foot = move(circ(5.4, 32), s.x, s.y), seat = move(circ(8.5, 40), s.x, s.y);
      const cast = (r: Ring, z0: number, z1: number) => prism(v.P, v.front, r, null, z0, z1).sil;
      return [...joined([cast(foot, z, z + 12), cast(seat, z + 11, z + 16)], s.on), { d: open(ringAt(v.P, run(move(circ(6.2, 40), s.x, s.y), v.front), z + 16)), look: "inner" as const }];
    };
    const out: Shape[] = stools.filter((s) => s.x + s.y < 0).flatMap(stool);
    out.push(...disc(v, 0, 0, 11, 0, 3, "solid", 0), ...disc(v, 0, 0, 3.6, 3, 22, "solid", 0), ...disc(v, 0, 0, 23, 21, 26, "solid", 3));
    out.push(...stools.filter((s) => s.x + s.y >= 0).flatMap(stool));
    return out;
  },
};

/** Inbox: the flag goes up, the door drops, and the letter is on its way. */
const mailbox: Figure = {
  seconds: 5.6,
  still: 2.3,
  scale: 2.75,
  reach: { r: 32, top: 79 },
  draw(v, t) {
    const Z = 30, HALF = 13, WALL = 12, BACK = -26, FACE = 20;
    const arch = (inset: number): Vec2[] => {
      const r = HALF - inset, pts: Vec2[] = [[-r, Z + inset], [r, Z + inset]];
      for (let i = 0; i <= 18; i++) pts.push([Math.cos((i / 18) * Math.PI) * r, Z + WALL + Math.sin((i / 18) * Math.PI) * r]);
      return pts;
    };
    const flag = hold(t, 0.3, 4.6, 0.6, glide), door = hold(t, 1.1, 3.9, 0.7, swing), letter = step(t, 1.7, 0.9, swing), away = step(t, 2.7, 0.8, swing);
    const out = [...disc(v, 0, -3, 15, 0, 3, "solid", 0), ...box(v, -3.6, -6.6, 3.6, 0.6, 1.5, 3, Z, "solid", 0)];
    out.push({ d: poly(hull(upright(BACK, arch(0)).concat(upright(FACE, arch(0))).map((p) => v.P(...p)))), look: "solid" });
    out.push(flat(v, upright(FACE, arch(0)), "solid"));
    if (door > 0.02) out.push(flat(v, upright(FACE, arch(3)), "inner"));
    // The door swings down on its bottom edge.
    const a = door * rad(100), lid = (inset: number) => arch(inset).map(([x, z]): Vec3 => [x, FACE + (z - Z) * Math.sin(a) + 0.6, Z + (z - Z) * Math.cos(a)]);
    out.push(flat(v, lid(0), "solid"));
    if (door < 0.4) out.push(flat(v, lid(3), "inner"));
    if (letter > 0.02 && away < 1) {
      const y1 = FACE + letter * 20 + away * 9, y0 = Math.max(FACE, y1 - 20), z = Z + 7 + away * 16, o = 1 - away;
      out.push(...box(v, -9.5, y0, 9.5, y1, 1.6, z, z + 2, "accent", 0, o));
      if (letter > 0.85) out.push(line(v, [[-8, y0 + 1.5, z + 2], [0, y0 + 11, z + 2], [8, y0 + 1.5, z + 2]], "accentLine", o));
    }
    // The flag turns on a pin on the near side.
    const f = (1 - flag) * (Math.PI / 2), X = HALF + 0.8, PY = -4, PZ = Z + 11;
    const pin = (along: number, side: number): Vec3 => [X, PY - along * Math.sin(f) + side * Math.cos(f), PZ + along * Math.cos(f) + side * Math.sin(f)];
    const up = flag > 0.5;
    out.push(line(v, [pin(0, 0), pin(23, 0)], up ? "accentLine" : "line"), flat(v, [pin(23, 0), pin(23, -10), pin(15, -10), pin(15, 0)], up ? "accent" : "solid"));
    return out;
  },
};

/** Goals: a ball hops up the steps to the flag, then starts over. */
const steps: Figure = {
  seconds: 5.8,
  still: 1.55,
  scale: 2.6,
  reach: { r: 36, top: 88 },
  draw(v, t) {
    const N = 5, DEEP = 14, RISE = 9;
    const mid = (k: number): Vec3 => [28 - k * DEEP, 4, RISE * (k + 1)];
    const out: Shape[] = [];
    for (let k = N - 1; k >= 0; k--) {
      out.push(...box(v, 28 - k * DEEP - DEEP / 2, -17, 28 - k * DEEP + DEEP / 2, 17, 2, 0, RISE * (k + 1), "solid", 0));
      // The front edge of the step.
      out.push(line(v, [[28 - k * DEEP + DEEP / 2, -13, RISE * (k + 1)], [28 - k * DEEP + DEEP / 2, 15, RISE * (k + 1)]], "inner"));
      if (k === N - 1) {
        const [x, , z] = mid(k), pole = 27, wave = (u: number) => Math.sin((t / 5.8) * 5 * TAU - u * 3.4) * 1.7 * u;
        const top = Array.from({ length: 9 }, (_, i) => i / 8);
        out.push(line(v, [[x, -10, z], [x, -10, z + pole]], "line"));
        out.push(flat(v, [...top.map((u): Vec3 => [x + u * 17, -10 + wave(u), z + pole - u * 2]), ...top.reverse().map((u): Vec3 => [x + u * 17, -10 + wave(u), z + pole - 12 + u * 2])], "solid"));
      }
    }
    // Up one step at a time, a rest by the flag, then down in quick bounces.
    const hop = 0.55, up = 0.5, down = 4.1, quick = 0.26;
    const n = clamp((t - up) / hop, 0, N - 1), m = clamp((t - down) / quick, 0, N - 1);
    const at = t < down ? n : N - 1 - m, lo = Math.floor(at), f = at - lo;
    const a = mid(lo), b = mid(Math.min(N - 1, lo + 1)), arc = Math.sin(f * Math.PI) * (t < down ? 13 : 8);
    const c = v.P(lerp(a[0], b[0], f), 4, lerp(a[2], b[2], f) + arc + 6);
    const ball = (r: number, from = 0, to = TAU): Vec2[] => Array.from({ length: 33 }, (_, i) => [c[0] + Math.cos(from + ((to - from) * i) / 32) * r, c[1] + Math.sin(from + ((to - from) * i) / 32) * r]);
    const r = 6.2 * v.C.S;
    out.push({ d: poly(ball(r)), look: "accent" }, { d: open(ball(r * 0.58, -2.6, -1.5)), look: "accentLine" });
    return out;
  },
};

/** Nothing found: a lighthouse looks all the way round. */
const lighthouse: Figure = {
  seconds: 6,
  still: 0.55,
  scale: 2.7,
  reach: { r: 34, top: 83 },
  draw(v, t) {
    const a = (t / 6) * TAU - 0.4, LAMP = 57;
    const ray = (turn: number, r: number): Vec3 => [Math.cos(a + turn) * r, Math.sin(a + turn) * r, LAMP];
    const beam = [flat(v, [ray(0, 4), ray(-0.2, 46), ray(0.2, 46)], "glow"), line(v, [ray(-0.6, 5), ray(-0.2, 46)], "accentLine"), line(v, [ray(0.6, 5), ray(0.2, 46)], "accentLine")];
    const facesUs = Math.cos(a) * Math.sin(v.C.az) + Math.sin(a) * Math.cos(v.C.az) > 0;
    const out: Shape[] = [];
    // Ripples spread from the rock and fade.
    for (const k of [0, 1]) {
      const p = (t / 3 + k / 2) % 1, r = 22 + p * 13;
      out.push({ d: poly(ringAt(v.P, circ(r, 56), 0)), look: "inner", opacity: Math.sin(p * Math.PI) });
    }
    out.push(...disc(v, 0, 0, 20, 0, 6, "solid", 3));
    if (!facesUs) out.push(...beam);
    out.push(cone(v, 12.5, 7.5, 6, 49), band(v, 11, 19), band(v, 9.6, 31));
    out.push(...disc(v, 0, 0, 11, 48, 51, "solid", 0), ...disc(v, 0, 0, 5.6, 51, 62, "accent", 0));
    if (facesUs) out.push(...beam);
    out.push(cone(v, 8.5, 0.8, 61, 71));
    return out;
  },
};

/** Campaigns and posts: a paper plane loops round, with its trail behind it. */
const plane: Figure = {
  seconds: 6,
  still: 0.9,
  scale: 3,
  reach: { r: 40, top: 66 },
  draw(v, t) {
    const w = (t / 6) * TAU;
    const at = (p: number): Vec3 => [Math.cos(p) * 27, Math.sin(p) * 27, 27 + Math.sin(2 * p) * 6];
    const [x, y, z] = at(w), [ax, ay, az] = at(w + 0.05);
    const yaw = Math.atan2(ay - y, ax - x), pitch = Math.atan2(az - z, Math.hypot(ax - x, ay - y)) * 0.8;
    const [bx, by] = at(w + 0.1), next = Math.atan2(by - ay, bx - ax);
    const roll = clamp(Math.atan2(Math.sin(next - yaw), Math.cos(next - yaw)) * 6, -0.7, 0.7);
    const place = ([px, py, pz]: Vec3): Vec3 => {
      const y1 = py * Math.cos(roll) + pz * Math.sin(roll), z1 = pz * Math.cos(roll) - py * Math.sin(roll);
      const x2 = px * Math.cos(pitch) - z1 * Math.sin(pitch), z2 = px * Math.sin(pitch) + z1 * Math.cos(pitch);
      return [x + x2 * Math.cos(yaw) - y1 * Math.sin(yaw), y + x2 * Math.sin(yaw) + y1 * Math.cos(yaw), z + z2];
    };
    const nose = place([19, 0, 0]), fold = place([-13, 0, 1]), left = place([-15, 14, 5]), right = place([-15, -14, 5]), keel = place([-13, 0, -8]);
    const trail = Array.from({ length: 40 }, (_, i) => at(w - 0.55 - i * 0.075));
    const depth = (f: Vec3[]) => f.reduce((s, p) => s + (p[0] * Math.sin(v.C.az) + p[1] * Math.cos(v.C.az)) * 0.866 + p[2] * 0.5, 0);
    const faces = [[nose, left, fold], [nose, right, fold], [nose, fold, keel]].sort((p, q) => depth(p) - depth(q));
    // Its shadow on the ground keeps the height readable.
    const shade = [nose, left, fold, right].map((p): Vec3 => [p[0], p[1], 0]);
    return [flat(v, shade, "inner", 0.7), line(v, trail, "trail"), ...faces.map((f) => flat(v, f, "accent"))];
  },
};

/** Leads and first ideas: something small starts to grow. */
const sprout: Figure = {
  seconds: 7,
  still: 3.4,
  scale: 3.2,
  reach: { r: 24, top: 66 },
  draw(v, t) {
    const grow = hold(t, 0.4, 5.9, 0.9, swing) * lerp(0.35, 1, step(t, 0.9, 1.6)), sway = Math.sin((t / 3.5) * TAU) * 1.8;
    const SOIL = 23, tall = 31 * grow;
    const stem = (u: number): Vec3 => [sway * u * u + Math.sin(u * 3) * 1.6, -sway * u * u - Math.sin(u * 3) * 1.6, SOIL + tall * u];
    const leaf = (u: number, turn: number, size: number, look: Look): Shape[] => {
      if (size < 0.6) return [];
      const [x, y, z] = stem(u), c = Math.cos(turn), s = Math.sin(turn), rib: Vec3[] = [], a: Vec3[] = [], b: Vec3[] = [];
      for (let i = 0; i <= 14; i++) {
        const k = i / 14, out = k * size, up = size * (0.95 * k - 0.6 * k * k), wide = Math.sin(Math.pow(k, 0.8) * Math.PI) * size * 0.4;
        const p: Vec3 = [x + c * out, y + s * out, z + up];
        rib.push(p);
        a.push([p[0] - s * wide, p[1] + c * wide, p[2]]);
        b.push([p[0] + s * wide, p[1] - c * wide, p[2]]);
      }
      return [flat(v, [...a, ...b.reverse()], look), line(v, rib.slice(0, 10), look === "accent" ? "accentLine" : "inner")];
    };
    const open1 = hold(t, 1.1, 5.6, 0.9, glide), open2 = hold(t, 1.7, 5.4, 0.9, glide), open3 = hold(t, 2.3, 5.2, 0.9, glide);
    const out: Shape[] = [cone(v, 10.5, 14, 0, 19), ...disc(v, 0, 0, 16.5, 17, 23, "solid", 3)];
    if (grow > 0.03) out.push(line(v, Array.from({ length: 13 }, (_, i) => stem(i / 12)), "line"));
    // Leaves open to the left and right of the screen, where they show best.
    out.push(...leaf(0.45, rad(-45), 19 * open1, "solid"), ...leaf(0.68, rad(135), 17 * open2, "solid"), ...leaf(1, rad(-30), 15 * open3, "accent"), ...leaf(1, rad(120), 13 * open3, "accent"));
    return out;
  },
};

const ALL: Record<FigureName, Figure> = { stamp, bubbles, clock, dominoes, book, keepsake, table, mailbox, steps, lighthouse, plane, sprout };

export const figureSeconds = (name: FigureName) => ALL[name].seconds;
/** The most a figure turns toward the pointer, in degrees each way. */
export const TURN = 14;

/** A figure's shapes at `t` seconds, turned by `turn` degrees. With no time, its still picture. */
export function draw(f: Figure, t?: number, turn = 0): Shape[] {
  const C = Cam(45, 0.5, f.scale), { r, top } = f.reach;
  fit(C, circ(r, 24).map((q): Vec3 => [q.u, q.v, 0]).concat([[0, 0, top]]), 200, 160);
  C.az = rad(45 + clamp(turn, -TURN, TURN));
  const now = t === undefined ? f.still : ((t % f.seconds) + f.seconds) % f.seconds;
  return f.draw({ C, P: proj(C), front: facing(C) }, now);
}
export const drawFigure = (name: FigureName, t?: number, turn = 0) => draw(ALL[name], t, turn);
