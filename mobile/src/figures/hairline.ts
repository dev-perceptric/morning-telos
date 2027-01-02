// The moving drawing you touch: a field of pillars, as pure maths. Drawn by src/ui/Pillars.tsx.
// From Hairline by Lucas Marques, https://github.com/lucasmarkes/hairline (Terrain), changed to follow a voice.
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
import { Cam, clamp, facing, fit, prism, proj, rrect, type Ring, type Sample, type Vec3 } from "../../../web/src/lib/figures/iso.ts";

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
