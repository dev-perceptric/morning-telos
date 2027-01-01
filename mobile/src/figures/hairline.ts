// The moving drawings you touch: a tray of cards and a field of pillars, as pure maths. Drawn by src/ui/Tray.tsx and
// src/ui/Pillars.tsx.
// From Hairline by Lucas Marques, https://github.com/lucasmarkes/hairline (Riffle, Terrain and its motion), changed to
// hold any number of cards, with a name on each tab, and to follow a voice.
//
// MIT License
//
// Copyright (c) 2026 Lucas Marques
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.
import { bezier, Cam, clamp, facing, fillet, fit, hull, open, poly, prism, proj, rad, ringAt, rrect, run, type Projector, type Ring, type Sample, type Vec2, type Vec3 } from "../../../web/src/lib/figures/iso.ts";

/* ---------- motion ---------- */

const EASE = bezier(0.32, 0.72, 0, 1);
const DUR = 700;
export type Tween = { from: number; to: number; t0: number };
export const tween = (v: number): Tween => ({ from: v, to: v, t0: -1e9 });
export const tval = (w: Tween, now: number) => w.from + (w.to - w.from) * EASE(clamp((now - w.t0) / DUR, 0, 1));
/** Turns toward `to` from wherever it is now, after `delay` ms. */
export const tset = (w: Tween, to: number, now: number, delay: number): Tween => (w.to === to ? w : { from: tval(w, now), to, t0: now + delay });
export const tdone = (w: Tween, now: number) => now >= w.t0 + DUR;

/* ---------- the tray ---------- */

export const MOST = 8;
const W = 84, H = 54, TW = 38, TH = 11, TABS = [43, 23, 3], THICK = 1.4;
const REST = -12, BACK = -24, FWD = 20, LIFT = 16, STAGGER = 34;
const X0 = -5, X1 = W + 5, WALL = 20;

/** `top` and `tall` frame the drawing with room for a lifted card at the back. */
export type Tray = { top: number; tall: number; n: number; gap: number; P: Projector; far: string[]; near: { body: string; lines: string } };
const inOrder = (pts: Vec2[]) => (pts[0][0] <= pts[pts.length - 1][0] ? pts : pts.slice().reverse());

/** A tray for `n` cards. Fewer cards sit further apart, in a shorter tray drawn larger. */
export function tray(n: number): Tray {
  const gap = clamp(96 / Math.max(1, n - 1), 13, 20);
  const y0 = -9, y1 = (n - 1) * gap + 9;
  const C = Cam(45, 0.5, Math.min(2.25, 338 / (X1 - X0 + y1 - y0)));
  fit(C, [[X0, y0, 0], [X1, y1, 0], [X1, y0, 0], [X0, y1, 0], [X0, y0, H + TH], [X0, y0, H + TH + LIFT]], 200, 160);
  const P = proj(C), front = facing(C);
  const outer = rrect(X0, y0, X1, y1, 6, 6), inner = rrect(X0 + 2.4, y0 + 2.4, X1 - 2.4, y1 - 2.4, 3.6, 6);
  const rim = inOrder(ringAt(P, run(inner, front), WALL)), top = inOrder(ringAt(P, run(outer, front), WALL)), foot = inOrder(ringAt(P, run(outer, front), 0));
  const pull = (ring: Ring) => poly(ring.map((q) => P(q.u, y1, q.v)));
  const above = Math.min(P(TABS[1], y0, H + TH + LIFT)[1], P(TABS[2], y0, H + TH + LIFT)[1]) - 8;
  return {
    top: above,
    tall: P(X1, y1, 0)[1] + 8 - above,
    n,
    gap,
    P,
    far: [poly(hull(ringAt(P, outer, 0).concat(ringAt(P, outer, WALL)))), poly(ringAt(P, inner, WALL))],
    near: {
      body: poly([...rim, top[top.length - 1], ...foot.slice().reverse(), top[0]]),
      lines: open(top) + open(rim) + open([top[0], ...foot, top[top.length - 1]]) + pull(rrect(W / 2 - 11, 6.5, W / 2 + 11, 12.5, 3, 5)),
    },
  };
}

export type CardPaths = { back: string; face: string; rules: string; name: string };
const outlines = TABS.map((t) =>
  fillet([[0, 0], [W, 0], [W, H], [t + TW, H], [t + TW, H + TH], [t, H + TH], [t, H], [0, H]], [1, 1, 3.2, 1.8, 2.4, 2.4, 1.8, 3.2]),
);
const tab = (T: Tray, i: number) => (T.n - 1 - i) % TABS.length;

/** Card `i` (0 is at the back) leaning `lean` degrees and lifted. `name` is the matrix that lays words on its tab. */
export function card(T: Tray, i: number, lean: number, lift: number): CardPaths {
  const y = i * T.gap, s = Math.sin(rad(lean)), c = Math.cos(rad(lean)), shape = outlines[tab(T, i)];
  const at = (u: number, v: number) => T.P(u, y + v * s, v * c + lift);
  const rule = (v: number, to = W - 6) => open([at(6, v), at(to, v)]);
  const o = at(TABS[tab(T, i)] + 4, H + 2.6), u = at(TABS[tab(T, i)] + 5, H + 2.6), v = at(TABS[tab(T, i)] + 4, H + 3.6);
  return {
    back: poly(shape.map((p) => T.P(p[0], y + p[1] * s - THICK * c, p[1] * c + THICK * s + lift))),
    face: poly(shape.map((p) => at(p[0], p[1]))),
    rules: rule(H - 11, W * 0.6) + rule(H - 19) + rule(H - 27) + rule(H - 35),
    name: `matrix(${[u[0] - o[0], u[1] - o[1], o[0] - v[0], o[1] - v[1], o[0], o[1]].map((x) => x.toFixed(3)).join(" ")})`,
  };
}

/** Where every card goes when card `active` is pulled: it stands and lifts, and the rest lean away from it. */
export const lean = (i: number, active: number) => (active < 0 ? REST : i < active ? BACK : i > active ? FWD : 0);
export const lift = (i: number, active: number) => (i === active ? LIFT : 0);
export const delay = (i: number, from: number) => Math.abs(i - from) * STAGGER;
/** The card under a finger that moves across the tray, in the drawing's own units. Never outside the tray. */
export function cardAt(T: Tray, x: number, y?: number): number {
  const top = (i: number) => T.P(W / 2, i * T.gap + H * Math.sin(rad(REST)), H * Math.cos(rad(REST)));
  const a = top(0), b = top(1), e0 = T.P(0, 0, 0), e1 = T.P(1, 0, 0);
  const d = [b[0] - a[0], b[1] - a[1]], ex = [e1[0] - e0[0], e1[1] - e0[1]];
  const s = y === undefined ? (x - a[0]) / d[0] : ((x - a[0]) * ex[1] - (y - a[1]) * ex[0]) / (d[0] * ex[1] - d[1] * ex[0]);
  return clamp(Math.round(s), 0, T.n - 1);
}

/* ---------- the pillars ---------- */

const N = 7, CELL = 18, FOOT = 14.5, TALL = 62, EXT = N * CELL;
const falloff = (u: number) => (u <= 0 ? 1 : u <= 0.417 ? 1 - (u / 0.417) * 0.6875 : u <= 1 ? 0.3125 - ((u - 0.417) / 0.583) * 0.2185 : 0.094);
type Pillar = { i: number; j: number; rest: number; away: number; ring: Ring; inner: Ring };
const cam = Cam(45, 0.5, 1.95);
fit(cam, [[-6, -6, -5], [EXT + 6, EXT + 6, -5], [EXT + 6, -6, -5], [-6, EXT + 6, -5], [0, 0, TALL * 0.9]] as Vec3[], 200, 166);
const gP = proj(cam), gFront: (q: Sample) => boolean = facing(cam);

/** Back to front, so each one covers what's behind it. */
export const PILLARS: Pillar[] = Array.from({ length: N * N }, (_, k) => ({ i: k % N, j: Math.floor(k / N) }))
  .sort((a, b) => a.i + a.j - (b.i + b.j))
  .map(({ i, j }) => {
    const u = i / (N - 1), v = j / (N - 1), x = i * CELL + (CELL - FOOT) / 2, y = j * CELL + (CELL - FOOT) / 2;
    return {
      i,
      j,
      rest: 5 + 27 * Math.exp(-((u - 0.22) ** 2 + (v - 0.74) ** 2) / 0.07) + 14 * Math.exp(-((u - 0.8) ** 2 + (v - 0.26) ** 2) / 0.035),
      away: Math.hypot(i - (N - 1) / 2, j - (N - 1) / 2),
      ring: rrect(x, y, x + FOOT, y + FOOT, 3.2, 3),
      inner: rrect(x + 1.6, y + 1.6, x + FOOT - 1.6, y + FOOT - 1.6, 1.8, 3),
    };
  });
export const PLINTH = prism(gP, gFront, rrect(-6, -6, EXT + 6, EXT + 6, 9, 6), null, -5, 0).sil;
export const pillar = (p: Pillar, h: number) => prism(gP, gFront, p.ring, p.inner, 0, Math.max(0.6, h));
export const isTall = (h: number) => h > TALL * 0.34;

/** A finger on the drawing, in its own units: pillars rise round it. */
export function underFinger(p: Pillar, x: number, y: number): number {
  const X = (x - cam.ox) / cam.S, Y = (y - cam.oy) / cam.S / cam.k, c = Math.cos(cam.az), s = Math.sin(cam.az);
  return TALL * falloff(Math.hypot((p.i + 0.5) * CELL - (X * c + Y * s), (p.j + 0.5) * CELL - (Y * c - X * s)) / (CELL * 3));
}
/** A voice: the middle follows it now, and the edges a moment later, so sound runs outward. `levels` is newest first, 0 to 1. */
export const underVoice = (p: Pillar, levels: readonly number[]) => 4 + (TALL - 4) * (levels[Math.min(levels.length - 1, Math.round(p.away * 1.5))] ?? 0) * (1 - p.away * 0.12);

const QUIET_DB = -50, LOUD_DB = -8;
/** The microphone's decibels as 0 to 1. */
export const loudness = (db: number | undefined) => (db === undefined || !Number.isFinite(db) ? 0 : clamp((db - QUIET_DB) / (LOUD_DB - QUIET_DB), 0, 1));
