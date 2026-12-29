// Made by scripts/build_figures.mjs from web/src/lib/figures. Change those files, then run it again.
(() => {
"use strict";
// The drawing maths for our animated empty screens (src/lib/figures/figures.ts): a camera, rounded solids and easing.
// From Hairline by Lucas Marques, https://github.com/lucasmarkes/hairline (034f4bf), trimmed to what we use.
// Everything is drawn in a 400 x 320 box. World space is x and y on the ground and z up.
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

                                    
                                            

/** A sample on a rounded outline, with its outward normal on the ground plane. */
                                                                      
                            

/**
 * An orthographic camera. `az` is in radians, `k` is sin(elevation) (.5 is
 * the 2:1 view every figure rests at), `S` is the scale, and `ox`/`oy` the
 * screen offset `fit` computes. Mutable on purpose: the turntable turns it.
 */
                                                                                  
                                                                  

/** Two lines of a solid: its bright silhouette and the one dim crease inside it. */
                                                         

const clamp = (v        , a        , b        ) => Math.max(a, Math.min(b, v));
const lerp = (a        , b        , t        ) => a + (b - a) * t;
const rad = (d        ) => (d * Math.PI) / 180;
/** Two decimals: enough for a hairline at any zoom, and path strings stay short. */
const r2 = (n        ) => Math.round(n * 100) / 100;

/** A closed path through the points. */
const poly = (pts                 ) =>
  "M" + pts.map((p) => r2(p[0]) + " " + r2(p[1])).join("L") + "Z";
/** An open polyline; empty for fewer than two points. */
const open = (pts                 ) =>
  pts.length < 2 ? "" : "M" + pts.map((p) => r2(p[0]) + " " + r2(p[1])).join("L");

/* ---------- projection ---------- */

const Cam = (azDeg        , k        , S        )         => ({ az: rad(azDeg), k, S, ox: 0, oy: 0 });

/**
 * The projector for the camera as it is now. Figures that move the camera
 * (the turntable) call this again each frame; the rest call it once.
 */
function proj(C        )            {
  const c = Math.cos(C.az), s = Math.sin(C.az), zf = Math.sqrt(1 - C.k * C.k);
  return (x, y, z) => {
    const X = x * c - y * s, Y = x * s + y * c;
    return [C.ox + C.S * X, C.oy + C.S * (Y * C.k - z * zf)];
  };
}

/** Sets the camera's offset so the bounding box of `pts` is centred on (cx, cy). */
function fit(C        , pts                 , cx        , cy        ) {
  C.ox = 0; C.oy = 0;
  const P = proj(C);
  let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
  for (const p of pts) {
    const q = P(p[0], p[1], p[2]);
    a = Math.min(a, q[0]); b = Math.max(b, q[0]); c = Math.min(c, q[1]); d = Math.max(d, q[1]);
  }
  C.ox = cx - (a + b) / 2; C.oy = cy - (c + d) / 2;
}

/* ---------- rounded solids ---------- */

/**
 * A rounded rectangle, sampled. Each sample carries its outward normal, so a
 * caller can keep just the run that faces the camera. `n` samples per corner.
 */
function rrect(u0        , v0        , u1        , v1        , r        , n = 4)       {
  r = Math.max(0, Math.min(r, (u1 - u0) / 2, (v1 - v0) / 2));
  const out       = [];
  for (const [cu, cv, a0] of [[u1 - r, v1 - r, 0], [u0 + r, v1 - r, 90], [u0 + r, v0 + r, 180], [u1 - r, v0 + r, 270]])
    for (let k = 0; k <= n; k++) {
      const a = rad(a0 + (90 * k) / n), ca = Math.cos(a), sa = Math.sin(a);
      out.push({ u: cu + r * ca, v: cv + r * sa, nu: ca, nv: sa });
    }
  return out;
}

/** A circle of radius R about the origin, sampled the same way. */
function circ(R        , n = 96)       {
  const out       = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    out.push({ u: R * ca, v: R * sa, nu: ca, nv: sa });
  }
  return out;
}

/** Convex hull (monotone chain), counter-clockwise in screen space. */
function hull(input                 )         {
  const pts = input.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const x = (o      , a      , b      ) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo         = [], up         = [];
  for (const p of pts) { while (lo.length > 1 && x(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length > 1 && x(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  lo.pop(); up.pop();
  return lo.concat(up);
}

/** A ring laid flat at height z, projected. */
const ringAt = (P           , ring                   , z        )         => ring.map((q) => P(q.u, q.v, z));

/**
 * The samples whose normal faces the camera. The world direction of
 * screen-down is (sin az, cos az), so facing is a dot product with it.
 */
const facing = (C        ) => {
  const s = Math.sin(C.az), c = Math.cos(C.az);
  return (q        ) => q.nu * s + q.nv * c >= -1e-6;
};

/** The one cyclic run of samples that pass `keep`, in ring order. */
function run(ring                   , keep                        )       {
  const n = ring.length;
  let s = -1;
  for (let i = 0; i < n; i++) if (keep(ring[i]) && !keep(ring[(i + n - 1) % n])) { s = i; break; }
  if (s < 0) return keep(ring[0]) ? ring.slice() : [];
  const out       = [];
  for (let k = 0; k < n && keep(ring[(s + k) % n]); k++) out.push(ring[(s + k) % n]);
  return out;
}

/**
 * A prism standing from z0 to z1. Its silhouette is the hull of the two rings,
 * so the vertical corners are never drawn; its only inner line is the crease,
 * the front run of an inset ring on the lid, which reads as a bevel.
 */
function prism(
  P           ,
  front                        ,
  ring                   ,
  inner                                      ,
  z0        ,
  z1        ,
)             {
  return {
    sil: poly(hull(ringAt(P, ring, z1).concat(ringAt(P, ring, z0)))),
    crease: inner ? open(ringAt(P, run(inner, front), z1)) : "",
  };
}

/** Rounds every vertex of a closed polygon with a quadratic through the vertex; r per vertex. */
function fillet(pts                 , rs                   , n = 4)         {
  const m = pts.length, out         = [];
  for (let i = 0; i < m; i++) {
    const a = pts[(i + m - 1) % m], p = pts[i], b = pts[(i + 1) % m];
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const t = Math.min(rs[i], la / 2, lb / 2);
    const p1 = [p[0] + ((a[0] - p[0]) / la) * t, p[1] + ((a[1] - p[1]) / la) * t];
    const p2 = [p[0] + ((b[0] - p[0]) / lb) * t, p[1] + ((b[1] - p[1]) / lb) * t];
    for (let k = 0; k <= n; k++) {
      const s = k / n, w = 1 - s;
      out.push([w * w * p1[0] + 2 * w * s * p[0] + s * s * p2[0], w * w * p1[1] + 2 * w * s * p[1] + s * s * p2[1]]);
    }
  }
  return out;
}

/** A CSS cubic-bezier as a function of progress: Newton first, bisection if it strays. */
function bezier(x1        , y1        , x2        , y2        )                        {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const X = (u        ) => ((ax * u + bx) * u + cx) * u;
  const Y = (u        ) => ((ay * u + by) * u + cy) * u;
  const dX = (u        ) => (3 * ax * u + 2 * bx) * u + cx;
  return (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let u = t;
    for (let i = 0; i < 8; i++) {
      const e = X(u) - t;
      if (Math.abs(e) < 1e-5) break;
      const d = dX(u);
      if (Math.abs(d) < 1e-6) break;
      u -= e / d;
    }
    if (!(u >= 0 && u <= 1) || Math.abs(X(u) - t) > 1e-4) {
      let lo = 0, hi = 1;
      u = t;
      for (let i = 0; i < 24; i++) { if (X(u) < t) lo = u; else hi = u; u = (lo + hi) / 2; }
    }
    return Y(u);
  };
}

// The animated drawings on empty screens. Each one is ours, drawn for what its screen does, on Hairline's drawing maths
// (iso.ts). A figure is a pure function of time: it returns its shapes back to front, and src/components/Figure.tsx
// puts them on the page. Nearer solids are filled with the page color, so they cover what is behind them.
//
// Each figure has one clay accent: the part that moves the story along. Everything else is ink.


                  
                                     
                                      
                                          
                                  
                                        
                                  
                                       
                                                                       
                
           
                                                                

const FIGURES = ["stamp", "bubbles", "clock", "dominoes", "book", "keepsake", "table", "mailbox", "steps", "lighthouse", "plane", "sprout"]         ;
                                                  

                                                                              
/** `seconds` is one loop, `still` the moment shown when motion is off, `reach` the space the figure needs around its middle. */
                                                                                                                                                 

/* ---------- time ---------- */

const glide = bezier(0.32, 0.72, 0, 1);
const swing = bezier(0.65, 0, 0.35, 1);
const drop = bezier(0.55, 0, 0.9, 0.5);
                                  
/** 0 before `at`, 1 once `dur` seconds have passed, eased in between. */
const step = (t        , at        , dur        , ease       = swing) => ease(clamp((t - at) / dur, 0, 1));
/** Up from `at`, and back down from `off`. */
const hold = (t        , at        , off        , dur        , ease       = swing) => step(t, at, dur, ease) - step(t, off, dur, ease);
/** A bounce that dies out, from the moment something lands. */
const settle = (t        , at        , size        ) => (t < at ? 0 : size * Math.exp(-(t - at) * 6) * Math.sin((t - at) * 22));
const TAU = Math.PI * 2;

/* ---------- solids ---------- */

const move = (ring      , x        , y        )       => ring.map((q) => ({ ...q, u: q.u + x, v: q.v + y }));

function solid(v      , ring      , inner             , z0        , z1        , look       = "solid", opacity         )          {
  const p = prism(v.P, v.front, ring, inner, z0, z1);
  return [{ d: p.sil, look, opacity }, ...(p.crease ? [{ d: p.crease, look: "inner"         , opacity }] : [])];
}
/** A box with rounded corners. `bevel` is how far its inner line sits from the edge, 0 for none. */
const box = (v      , x0        , y0        , x1        , y1        , r        , z0        , z1        , look       , bevel = 2, opacity         ) =>
  solid(v, rrect(x0, y0, x1, y1, r, 6), bevel ? rrect(x0 + bevel, y0 + bevel, x1 - bevel, y1 - bevel, Math.max(0.5, r - bevel), 6) : null, z0, z1, look, opacity);
/** A round slab. */
const disc = (v      , x        , y        , r        , z0        , z1        , look       , bevel = 2) =>
  solid(v, move(circ(r, 48), x, y), bevel ? move(circ(r - bevel, 48), x, y) : null, z0, z1, look);
/** A round solid whose top and foot differ in size, like a pot or a tower. */
const cone = (v      , r0        , r1        , z0        , z1        , look       = "solid")        => ({ d: poly(hull(ringAt(v.P, circ(r0, 48), z0).concat(ringAt(v.P, circ(r1, 48), z1)))), look });
/** A squashed ball: the grip of a stamp. */
const dome = (v      , r        , tall        , z        ) =>
  poly(hull([-80, -55, -30, 0, 30, 55, 80].flatMap((a) => ringAt(v.P, circ(r * Math.cos(rad(a)), 32), z + tall * Math.sin(rad(a))))));
/** The near half of a circle at height z: a band round a tower. */
const band = (v      , r        , z        )        => ({ d: open(ringAt(v.P, run(circ(r, 48), v.front), z)), look: "inner" });
/** Points in the world as one closed shape, or as a line. */
const flat = (v      , pts        , look      , opacity         )        => ({ d: poly(pts.map((p) => v.P(...p))), look, opacity });
const line = (v      , pts        , look      , opacity         )        => ({ d: open(pts.map((p) => v.P(...p))), look, opacity });
/** Solids joined into one: the outline goes round all of them, with no line where they meet. */
const joined = (parts          , accent = false)          => [
  { d: parts.join(""), look: accent ? "wideAccent" : "wide" },
  { d: parts.join(""), look: "fill" },
];
const nearer = (a                          , b                          ) => a.x + a.y - (b.x + b.y);

/** A box placed anywhere by `at`, so it can lean or fall. Its faces that show meet in quiet lines. */
function block(v      , w        , d        , h        , at                                           , look       = "solid")          {
  const c = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => v.P(...at(i & 1 ? w : 0, i & 2 ? d : 0, i & 4 ? h : 0)));
  const outline = hull(c);
  const out          = [{ d: poly(fillet(outline, outline.map(() => 4))), look }];
  // The one corner inside the outline that faces us is where the three faces we see meet.
  const s = Math.sin(v.C.az), k = Math.cos(v.C.az), up = Math.sqrt(1 - v.C.k * v.C.k);
  const depth = (i        ) => {
    const [x, y, z] = at(i & 1 ? w : 0, i & 2 ? d : 0, i & 4 ? h : 0);
    return (x * s + y * k) * up + z * v.C.k;
  };
  const near = [0, 1, 2, 3, 4, 5, 6, 7].reduce((a, b) => (depth(b) > depth(a) ? b : a));
  // Lines stop short of the outline, like a worn edge.
  const short = (a      , b      )       => [lerp(a[0], b[0], 0.86), lerp(a[1], b[1], 0.86)];
  if (!outline.includes(c[near])) out.push({ d: [1, 2, 4].map((bit) => open([c[near], short(c[near], c[near ^ bit])])).join(""), look: "inner" });
  return out;
}

/* ---------- the figures ---------- */

/** Approvals: a stamp comes down on a sheet, leaves a tick, and the sheet slides off to show the next one. */
const stamp         = {
  seconds: 4.6,
  still: 2.5,
  scale: 3.05,
  reach: { r: 34, top: 56 },
  draw(v, t) {
    const down = hold(t, 0.8, 1.35, 0.42, swing), off = step(t, 2.9, 0.8);
    const rise = off * 3;
    const sheet = (z        , y = 0, o = 1) => box(v, -27, -22 + y, 27, 22 + y, 4, z, z + 3, "solid", 0, o);
    const out          = [];
    if (off > 0) out.push(...sheet(0, 0, 1));
    out.push(...sheet(rise), ...sheet(3 + rise));
    const y = off * 26, z = 9 + rise, o = 1 - step(t, 3.2, 0.5);
    if (o > 0) {
      out.push(...sheet(6 + rise, y, o));
      const ink = step(t, 1.5, 0.4, glide);
      // The tick lies on the sheet and draws itself from its short end.
      const a       = [-9, 4 + y, z], b       = [4, 8 + y, z], c       = [-3, -15 + y, z];
      const p = clamp(ink * 3, 0, 1), q = clamp((ink - 0.33) * 1.5, 0, 1);
      const mix = (m      , n      , k        )       => [lerp(m[0], n[0], k), lerp(m[1], n[1], k), z];
      if (t >= 1.35) out.push(line(v, q > 0 ? [a, b, mix(b, c, q)] : [a, mix(a, b, p)], "accentLine", o));
    }
    const h = lerp(27 + Math.sin((t / 4.6) * TAU) * 1.5, 9, down);
    out.push(...box(v, -13, -13, 13, 13, 5, h, h + 8, "solid", 2.5));
    out.push(...joined([cone(v, 5.5, 4, h + 8, h + 17).d, dome(v, 10, 6, h + 21)]));
    return out;
  },
};

/** A point on an upright board facing us from the left: across it, up it. */
const upright = (y        , ring        ) => ring.map(([x, z])       => [x, y, z]);

/** Chats: someone is typing, and an answer pops up. */
const bubbles         = {
  seconds: 4.8,
  still: 2.6,
  scale: 2.9,
  reach: { r: 30, top: 71 },
  draw(v, t) {
    const bubble = (x        , y        , z        , w        , h        , tail        , s        , accent         )          => {
      const at = (px        , pz        )       => [x + px * s, z + pz * s];
      const ring = (inset        ) => rrect(-w / 2 + inset, 9 + inset, w / 2 - inset, 9 + h - inset, 8 - inset, 8).map((q) => at(q.u, q.v));
      const thick = 7 * s;
      const cast = (pts        ) => poly(hull(upright(y, pts).concat(upright(y + thick, pts)).map((p) => v.P(...p))));
      const tip = tail * (w / 2 - 6);
      return [...joined([cast(ring(0)), cast([at(tip, 1), at(tip - tail * 11, 11), at(tip, 13)])], accent), { d: poly(upright(y + thick, ring(2.6)).map((p) => v.P(...p))), look: "inner" }];
    };
    const bob = Math.sin((t / 4.8) * TAU) * 1.2;
    const out = bubble(-9, -4, 24 + bob, 50, 27, -1, 1, false);
    for (const i of [0, 1, 2]) {
      const hop = Math.max(0, Math.sin(((t * 1.25 - i * 0.16) % 1) * TAU)) * 4.5;
      const dot = circ(2.7, 20).map((q)       => [-20 + i * 11 + q.u, 3, 44 + bob + hop + q.v]);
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
const clock         = {
  seconds: 9.6,
  still: 1.9,
  scale: 3.6,
  reach: { r: 33, top: 33 },
  draw(v, t) {
    const beat = 0.8, n = Math.floor(t / beat), hour = n + step(t - n * beat, 0.35, 0.45);
    const out = disc(v, 0, 0, 33, 0, 8, "solid", 3);
    const angle = (h        ) => (h / 12) * TAU - Math.PI / 2;
    const pegs = Array.from({ length: 12 }, (_, i) => {
      const since = (((hour - i) % 12) + 12) % 12, soon = 12 - since;
      const up = since < 4 ? Math.pow(1 - since / 4, 2) : soon < 0.5 ? 1 - soon / 0.5 : 0;
      return { x: Math.cos(angle(i)) * 24, y: Math.sin(angle(i)) * 24, up, hit: since < 0.55 || soon < 0.45 };
    }).sort(nearer);
    const peg = (p                       ) => disc(v, p.x, p.y, 2.7, 8, 10 + p.up * 9, p.hit ? "accent" : "solid", 0);
    const hand = (h        , len        , w        , z        )          => {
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
const dominoes         = {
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
    const tile = (d                        ) => {
      const c = Math.cos(d.a), s = Math.sin(d.a);
      // It turns about its front foot.
      return block(v, THICK, WIDE, TALL, (x, y, z) => [d.x + THICK + (x - THICK) * c + z * s, y - WIDE / 2, 5 + z * c - (x - THICK) * s], d.last ? "accent" : "solid");
    };
    const out = box(v, -50, -16, 56, 16, 7, 0, 5, "solid", 2.4);
    // A tile that has fallen far shows its back, and then the one leaning on it is in front.
    let group            = [];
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
const book         = {
  seconds: 4.4,
  still: 0.95,
  scale: 3.15,
  reach: { r: 34, top: 45 },
  draw(v, t) {
    const out = [...box(v, -36, -25, 36, 25, 4, 0, 3, "solid", 0), ...box(v, -33, -22, 0, 22, 2, 3, 8, "solid", 0), ...box(v, 0, -22, 33, 22, 2, 3, 8, "solid", 0)];
    const rules = (side        ) => [0, 1, 2, 3].map((i) => line(v, [[side < 0 ? -27 : 7, -13 + i * 8, 8], [side < 0 ? -27 + [20, 20, 16, 11][i] : 7 + [20, 17, 20, 9][i], -13 + i * 8, 8]], "inner"));
    out.push(...rules(-1), ...rules(1));
    const page = (at        )          => {
      const p = step(t, at, 1.5);
      if (p <= 0 || p >= 1) return [];
      // The page is a bent strip: it lifts at its free edge first, and lands the same way.
      const bend = Math.sin(p * Math.PI) * 1.15, base = p * Math.PI, curve         = [[0, 8]];
      for (let i = 1; i <= 14; i++) {
        const a = clamp(base + bend * (0.5 - i / 14) * -1, 0, Math.PI);
        const [x, z] = curve[i - 1];
        curve.push([x + (Math.cos(a) * 32) / 14, Math.max(8, z + (Math.sin(a) * 32) / 14)]);
      }
      return [flat(v, [...curve.map(([x, z])       => [x, -21, z]), ...curve.map(([x, z])       => [x, 21, z]).reverse()], "accent")];
    };
    // Going over, the later page is on the right and the earlier one on the left, so the one nearer us goes last.
    out.push(...page(0.3), ...page(1.5));
    return out;
  },
};

/** Memory: small notes drop into a box that keeps them. */
const keepsake         = {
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
    const plate = rrect(-11, 7, 11, 18, 2.5, 5).map((q)       => [q.u, 23, q.v]);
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
const table         = {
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
    const stool = (s                         ) => {
      const z = Math.max(0, s.lift), foot = move(circ(5.4, 32), s.x, s.y), seat = move(circ(8.5, 40), s.x, s.y);
      const cast = (r      , z0        , z1        ) => prism(v.P, v.front, r, null, z0, z1).sil;
      return [...joined([cast(foot, z, z + 12), cast(seat, z + 11, z + 16)], s.on), { d: open(ringAt(v.P, run(move(circ(6.2, 40), s.x, s.y), v.front), z + 16)), look: "inner"          }];
    };
    const out          = stools.filter((s) => s.x + s.y < 0).flatMap(stool);
    out.push(...disc(v, 0, 0, 11, 0, 3, "solid", 0), ...disc(v, 0, 0, 3.6, 3, 22, "solid", 0), ...disc(v, 0, 0, 23, 21, 26, "solid", 3));
    out.push(...stools.filter((s) => s.x + s.y >= 0).flatMap(stool));
    return out;
  },
};

/** Inbox: the flag goes up, the door drops, and the letter is on its way. */
const mailbox         = {
  seconds: 5.6,
  still: 2.3,
  scale: 2.75,
  reach: { r: 32, top: 79 },
  draw(v, t) {
    const Z = 30, HALF = 13, WALL = 12, BACK = -26, FACE = 20;
    const arch = (inset        )         => {
      const r = HALF - inset, pts         = [[-r, Z + inset], [r, Z + inset]];
      for (let i = 0; i <= 18; i++) pts.push([Math.cos((i / 18) * Math.PI) * r, Z + WALL + Math.sin((i / 18) * Math.PI) * r]);
      return pts;
    };
    const flag = hold(t, 0.3, 4.6, 0.6, glide), door = hold(t, 1.1, 3.9, 0.7, swing), letter = step(t, 1.7, 0.9, swing), away = step(t, 2.7, 0.8, swing);
    const out = [...disc(v, 0, -3, 15, 0, 3, "solid", 0), ...box(v, -3.6, -6.6, 3.6, 0.6, 1.5, 3, Z, "solid", 0)];
    out.push({ d: poly(hull(upright(BACK, arch(0)).concat(upright(FACE, arch(0))).map((p) => v.P(...p)))), look: "solid" });
    out.push(flat(v, upright(FACE, arch(0)), "solid"));
    if (door > 0.02) out.push(flat(v, upright(FACE, arch(3)), "inner"));
    // The door swings down on its bottom edge.
    const a = door * rad(100), lid = (inset        ) => arch(inset).map(([x, z])       => [x, FACE + (z - Z) * Math.sin(a) + 0.6, Z + (z - Z) * Math.cos(a)]);
    out.push(flat(v, lid(0), "solid"));
    if (door < 0.4) out.push(flat(v, lid(3), "inner"));
    if (letter > 0.02 && away < 1) {
      const y1 = FACE + letter * 20 + away * 9, y0 = Math.max(FACE, y1 - 20), z = Z + 7 + away * 16, o = 1 - away;
      out.push(...box(v, -9.5, y0, 9.5, y1, 1.6, z, z + 2, "accent", 0, o));
      if (letter > 0.85) out.push(line(v, [[-8, y0 + 1.5, z + 2], [0, y0 + 11, z + 2], [8, y0 + 1.5, z + 2]], "accentLine", o));
    }
    // The flag turns on a pin on the near side.
    const f = (1 - flag) * (Math.PI / 2), X = HALF + 0.8, PY = -4, PZ = Z + 11;
    const pin = (along        , side        )       => [X, PY - along * Math.sin(f) + side * Math.cos(f), PZ + along * Math.cos(f) + side * Math.sin(f)];
    const up = flag > 0.5;
    out.push(line(v, [pin(0, 0), pin(23, 0)], up ? "accentLine" : "line"), flat(v, [pin(23, 0), pin(23, -10), pin(15, -10), pin(15, 0)], up ? "accent" : "solid"));
    return out;
  },
};

/** Goals: a ball hops up the steps to the flag, then starts over. */
const steps         = {
  seconds: 5.8,
  still: 1.55,
  scale: 2.6,
  reach: { r: 36, top: 88 },
  draw(v, t) {
    const N = 5, DEEP = 14, RISE = 9;
    const mid = (k        )       => [28 - k * DEEP, 4, RISE * (k + 1)];
    const out          = [];
    for (let k = N - 1; k >= 0; k--) {
      out.push(...box(v, 28 - k * DEEP - DEEP / 2, -17, 28 - k * DEEP + DEEP / 2, 17, 2, 0, RISE * (k + 1), "solid", 0));
      // The front edge of the step.
      out.push(line(v, [[28 - k * DEEP + DEEP / 2, -13, RISE * (k + 1)], [28 - k * DEEP + DEEP / 2, 15, RISE * (k + 1)]], "inner"));
      if (k === N - 1) {
        const [x, , z] = mid(k), pole = 27, wave = (u        ) => Math.sin((t / 5.8) * 5 * TAU - u * 3.4) * 1.7 * u;
        const top = Array.from({ length: 9 }, (_, i) => i / 8);
        out.push(line(v, [[x, -10, z], [x, -10, z + pole]], "line"));
        out.push(flat(v, [...top.map((u)       => [x + u * 17, -10 + wave(u), z + pole - u * 2]), ...top.reverse().map((u)       => [x + u * 17, -10 + wave(u), z + pole - 12 + u * 2])], "solid"));
      }
    }
    // Up one step at a time, a rest by the flag, then down in quick bounces.
    const hop = 0.55, up = 0.5, down = 4.1, quick = 0.26;
    const n = clamp((t - up) / hop, 0, N - 1), m = clamp((t - down) / quick, 0, N - 1);
    const at = t < down ? n : N - 1 - m, lo = Math.floor(at), f = at - lo;
    const a = mid(lo), b = mid(Math.min(N - 1, lo + 1)), arc = Math.sin(f * Math.PI) * (t < down ? 13 : 8);
    const c = v.P(lerp(a[0], b[0], f), 4, lerp(a[2], b[2], f) + arc + 6);
    const ball = (r        , from = 0, to = TAU)         => Array.from({ length: 33 }, (_, i) => [c[0] + Math.cos(from + ((to - from) * i) / 32) * r, c[1] + Math.sin(from + ((to - from) * i) / 32) * r]);
    const r = 6.2 * v.C.S;
    out.push({ d: poly(ball(r)), look: "accent" }, { d: open(ball(r * 0.58, -2.6, -1.5)), look: "accentLine" });
    return out;
  },
};

/** Nothing found: a lighthouse looks all the way round. */
const lighthouse         = {
  seconds: 6,
  still: 0.55,
  scale: 2.7,
  reach: { r: 34, top: 83 },
  draw(v, t) {
    const a = (t / 6) * TAU - 0.4, LAMP = 57;
    const ray = (turn        , r        )       => [Math.cos(a + turn) * r, Math.sin(a + turn) * r, LAMP];
    const beam = [flat(v, [ray(0, 4), ray(-0.2, 46), ray(0.2, 46)], "glow"), line(v, [ray(-0.6, 5), ray(-0.2, 46)], "accentLine"), line(v, [ray(0.6, 5), ray(0.2, 46)], "accentLine")];
    const facesUs = Math.cos(a) * Math.sin(v.C.az) + Math.sin(a) * Math.cos(v.C.az) > 0;
    const out          = [];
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
const plane         = {
  seconds: 6,
  still: 0.9,
  scale: 3,
  reach: { r: 40, top: 66 },
  draw(v, t) {
    const w = (t / 6) * TAU;
    const at = (p        )       => [Math.cos(p) * 27, Math.sin(p) * 27, 27 + Math.sin(2 * p) * 6];
    const [x, y, z] = at(w), [ax, ay, az] = at(w + 0.05);
    const yaw = Math.atan2(ay - y, ax - x), pitch = Math.atan2(az - z, Math.hypot(ax - x, ay - y)) * 0.8;
    const [bx, by] = at(w + 0.1), next = Math.atan2(by - ay, bx - ax);
    const roll = clamp(Math.atan2(Math.sin(next - yaw), Math.cos(next - yaw)) * 6, -0.7, 0.7);
    const place = ([px, py, pz]      )       => {
      const y1 = py * Math.cos(roll) + pz * Math.sin(roll), z1 = pz * Math.cos(roll) - py * Math.sin(roll);
      const x2 = px * Math.cos(pitch) - z1 * Math.sin(pitch), z2 = px * Math.sin(pitch) + z1 * Math.cos(pitch);
      return [x + x2 * Math.cos(yaw) - y1 * Math.sin(yaw), y + x2 * Math.sin(yaw) + y1 * Math.cos(yaw), z + z2];
    };
    const nose = place([19, 0, 0]), fold = place([-13, 0, 1]), left = place([-15, 14, 5]), right = place([-15, -14, 5]), keel = place([-13, 0, -8]);
    const trail = Array.from({ length: 40 }, (_, i) => at(w - 0.55 - i * 0.075));
    const depth = (f        ) => f.reduce((s, p) => s + (p[0] * Math.sin(v.C.az) + p[1] * Math.cos(v.C.az)) * 0.866 + p[2] * 0.5, 0);
    const faces = [[nose, left, fold], [nose, right, fold], [nose, fold, keel]].sort((p, q) => depth(p) - depth(q));
    // Its shadow on the ground keeps the height readable.
    const shade = [nose, left, fold, right].map((p)       => [p[0], p[1], 0]);
    return [flat(v, shade, "inner", 0.7), line(v, trail, "trail"), ...faces.map((f) => flat(v, f, "accent"))];
  },
};

/** Leads and first ideas: something small starts to grow. */
const sprout         = {
  seconds: 7,
  still: 3.4,
  scale: 3.2,
  reach: { r: 24, top: 66 },
  draw(v, t) {
    const grow = hold(t, 0.4, 5.9, 0.9, swing) * lerp(0.35, 1, step(t, 0.9, 1.6)), sway = Math.sin((t / 3.5) * TAU) * 1.8;
    const SOIL = 23, tall = 31 * grow;
    const stem = (u        )       => [sway * u * u + Math.sin(u * 3) * 1.6, -sway * u * u - Math.sin(u * 3) * 1.6, SOIL + tall * u];
    const leaf = (u        , turn        , size        , look      )          => {
      if (size < 0.6) return [];
      const [x, y, z] = stem(u), c = Math.cos(turn), s = Math.sin(turn), rib         = [], a         = [], b         = [];
      for (let i = 0; i <= 14; i++) {
        const k = i / 14, out = k * size, up = size * (0.95 * k - 0.6 * k * k), wide = Math.sin(Math.pow(k, 0.8) * Math.PI) * size * 0.4;
        const p       = [x + c * out, y + s * out, z + up];
        rib.push(p);
        a.push([p[0] - s * wide, p[1] + c * wide, p[2]]);
        b.push([p[0] + s * wide, p[1] - c * wide, p[2]]);
      }
      return [flat(v, [...a, ...b.reverse()], look), line(v, rib.slice(0, 10), look === "accent" ? "accentLine" : "inner")];
    };
    const open1 = hold(t, 1.1, 5.6, 0.9, glide), open2 = hold(t, 1.7, 5.4, 0.9, glide), open3 = hold(t, 2.3, 5.2, 0.9, glide);
    const out          = [cone(v, 10.5, 14, 0, 19), ...disc(v, 0, 0, 16.5, 17, 23, "solid", 3)];
    if (grow > 0.03) out.push(line(v, Array.from({ length: 13 }, (_, i) => stem(i / 12)), "line"));
    // Leaves open to the left and right of the screen, where they show best.
    out.push(...leaf(0.45, rad(-45), 19 * open1, "solid"), ...leaf(0.68, rad(135), 17 * open2, "solid"), ...leaf(1, rad(-30), 15 * open3, "accent"), ...leaf(1, rad(120), 13 * open3, "accent"));
    return out;
  },
};

const ALL                             = { stamp, bubbles, clock, dominoes, book, keepsake, table, mailbox, steps, lighthouse, plane, sprout };

const figureSeconds = (name            ) => ALL[name].seconds;
/** The most a figure turns toward the pointer, in degrees each way. */
const TURN = 14;

/** A figure's shapes at `t` seconds, turned by `turn` degrees. With no time, its still picture. */
function draw(f        , t         , turn = 0)          {
  const C = Cam(45, 0.5, f.scale), { r, top } = f.reach;
  fit(C, circ(r, 24).map((q)       => [q.u, q.v, 0]).concat([[0, 0, top]]), 200, 160);
  C.az = rad(45 + clamp(turn, -TURN, TURN));
  const now = t === undefined ? f.still : ((t % f.seconds) + f.seconds) % f.seconds;
  return f.draw({ C, P: proj(C), front: facing(C) }, now);
}
const drawFigure = (name            , t         , turn = 0) => draw(ALL[name], t, turn);

// Runs our animated drawings: on the app's empty screens (src/components/Figure.tsx) and on the website (site.ts).
// A drawing loops while it is on screen, turns a little toward the pointer, and stands still for people who turned
// motion off.


const NS = "http://www.w3.org/2000/svg";
/** A slow frame moves the drawing at most this far, so it never jumps. */
const MAX_STEP = 0.05;
/** How fast it turns to the pointer: the share of the way left after one second. */
const TURN_LEFT = 0.002;

/** Writes the shapes into the svg, touching only what changed. */
function paint(svg            , shapes         ) {
  while (svg.childElementCount < shapes.length) svg.appendChild(document.createElementNS(NS, "path"));
  while (svg.childElementCount > shapes.length) svg.lastElementChild .remove();
  shapes.forEach((s, i) => {
    const el = svg.children[i];
    const set = (k        , v        ) => el.getAttribute(k) !== v && el.setAttribute(k, v);
    set("d", s.d);
    set("class", `fig-${s.look}`);
    set("opacity", String(Math.round((s.opacity ?? 1) * 100) / 100));
  });
}

/** Calls `frame` with the time and the turn while the svg is on screen, and with no time for the still picture. */
function play(svg               , frame                                                           )             {
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  let raf = 0, last = 0, t = 0, turn = 0, want = 0, seen = false;
  const tick = (now        ) => {
    const dt = Math.min(MAX_STEP, Math.max(0, (now - last) / 1000));
    last = now;
    t += dt;
    turn += (want - turn) * (1 - Math.pow(TURN_LEFT, dt));
    frame(t, turn, dt);
    raf = requestAnimationFrame(tick);
  };
  const start = () => {
    cancelAnimationFrame(raf);
    if (calm.matches) return frame(undefined, 0, 1);
    if (!seen) return;
    last = performance.now();
    raf = requestAnimationFrame(tick);
  };
  frame(calm.matches ? undefined : 0, 0, 0);
  const watch = new IntersectionObserver(([e]) => {
    seen = e.isIntersecting;
    start();
  });
  watch.observe(svg);
  calm.addEventListener("change", start);
  const look = (e              ) => {
    const r = svg.getBoundingClientRect();
    want = (0.5 - (e.clientX - r.left) / r.width) * 2 * TURN;
  };
  const rest = () => {
    want = 0;
  };
  svg.addEventListener("pointermove", look);
  svg.addEventListener("pointerleave", rest);
  return () => {
    cancelAnimationFrame(raf);
    watch.disconnect();
    calm.removeEventListener("change", start);
    svg.removeEventListener("pointermove", look);
    svg.removeEventListener("pointerleave", rest);
  };
}

// The animated drawings on the website's use case pages, drawn the same way as the ones on the app's empty screens
// (figures.ts). Each shows one kind of step, so many pages can share them. scripts/build_figures.mjs puts them on the
// site. The one with the app logos is `scene`, at the end.



const PAGE_FIGURES = ["search", "drawer", "pen", "faders", "calendar", "plug", "gate"]         ;
                                                       

/** A round stick between two points. */
const stick = (v      , a      , b      , r0        , r1        )         =>
  poly(hull([[a, r0], [b, r1]].flatMap(([p, r]) => {
    const [x, y] = v.P(...(p        ));
    return circ(r          , 20).map((q)       => [x + q.u * v.C.S, y + q.v * v.C.S]);
  })));
const along = (a      , b      , k        )       => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];

/** Finding: a magnifying glass passes over a row of cards, and the one it was looking for rises. */
const search         = {
  seconds: 5.2,
  still: 2.6,
  scale: 3,
  reach: { r: 40, top: 44 },
  draw(v, t) {
    const found = hold(t, 1.75, 3.7, 0.5, glide);
    const lens = lerp(-34, 13, step(t, 0.3, 1.5)) + 21 * hold(t, 2.3, 3.4, 0.6) - 47 * step(t, 3.9, 1.2);
    const out          = [];
    for (const i of [0, 1, 2, 3]) {
      const x = -39 + i * 21, me = i === 2, z = (me ? 13 * found : 0) + 2 * Math.max(0, 1 - Math.abs(lens - x - 7) / 14);
      out.push(...box(v, x, -17, x + 15, 17, 3, z, z + 4, me && found > 0.3 ? "accent" : "solid", 0));
      for (const [k, w] of [[0, 9], [1, 9], [2, 5]]) out.push(line(v, [[x + 3, -10 + k * 7, z + 4], [x + 3 + w, -10 + k * 7, z + 4]], me && found > 0.3 ? "accentLine" : "inner"));
    }
    const at = move(circ(13, 48), lens, 2), hole = move(circ(9.6, 48), lens, 2), Z = 33;
    const handle = [0, 1].map((k)       => [lens + 13 + k * 19, 2 - k * 2, Z]);
    out.push({ d: stick(v, handle[0], handle[1], 2, 3), look: "solid" });
    out.push({ d: poly(ringAt(v.P, at, Z)) + poly(ringAt(v.P, hole, Z).reverse()), look: "solid" });
    out.push({ d: open(ringAt(v.P, move(circ(6.4, 48), lens, 2).slice(26, 34), Z)), look: "inner" });
    return out;
  },
};

/** Reading back: files flick past in a drawer until the right one stands up. */
const drawer         = {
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
      const edge         = [[-17, RIM], [-17, z], [tab, z], [tab + 1.5, z + 4], [tab + 9, z + 4], [tab + 10.5, z], [17, z], [17, RIM]];
      out.push(flat(v, edge.map(([x, h])       => [x, y, h]), look));
      if (chosen > 0.5) for (const [k, w] of [[0, 24], [1, 16]]) out.push(line(v, [[-12, y, z - 7 - k * 6], [-12 + w, y, z - 7 - k * 6]], "accentLine", (chosen - 0.5) * 2));
    }
    out.push(line(v, [[-7, 34, 9], [7, 34, 9]], "line"));
    return out;
  },
};

/** Drafting: a pen writes a short note, line by line. */
const pen         = {
  seconds: 5.4,
  still: 2.45,
  scale: 3,
  reach: { r: 34, top: 48 },
  draw(v, t) {
    const lines = [34, 38, 30, 18], gone = step(t, 4.4, 0.6);
    const out = [...box(v, -27, -31, 27, 31, 4, 0, 3, "solid", 0), ...box(v, -27, -31, 27, 31, 4, 4, 7, "solid", 0)];
    let tip       = [-20, -21, 7];
    lines.forEach((w, i) => {
      const p = step(t, 0.35 + i * 0.95, 0.78, (k) => k), y = -20 + i * 12.5;
      if (p > 0) out.push(line(v, [[-20, y, 7], [-20 + w * p, y, 7]], "accentLine", 1 - gone));
      if (t >= 0.2 + i * 0.95) tip = [lerp(-20 + (i ? lines[i - 1] : 0), -20, i ? step(t, 0.17 + i * 0.95, 0.18) : 1) + w * p, i ? lerp(y - 12.5, y, step(t, 0.17 + i * 0.95, 0.18)) : y, 7];
    });
    const back = step(t, 4.35, 0.9);
    tip = [lerp(tip[0], -20, back), lerp(tip[1], -20, back), 7 + 9 * Math.sin(back * Math.PI) + Math.abs(Math.sin(t * 13)) * (t < 4.1 ? 0.9 : 0)];
    const top       = [tip[0] + 13, tip[1] - 13, tip[2] + 38];
    out.push({ d: stick(v, tip, along(tip, top, 0.24), 0.4, 3), look: "solid" }, { d: stick(v, along(tip, top, 0.24), top, 3, 3), look: "solid" });
    out.push({ d: open([v.P(...along(tip, top, 0.76)), v.P(...along(tip, top, 0.98))]), look: "inner" });
    return out;
  },
};

/** Setting the tone: three sliders find their place. */
const faders         = {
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
const calendar         = {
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
const plug         = {
  seconds: 4.4,
  still: 2.2,
  scale: 2.8,
  reach: { r: 42, top: 34 },
  draw(v, t) {
    const shut = hold(t, 0.7, 3.3, 0.6), gap = 17 * (1 - shut), on = hold(t, 1.25, 3.2, 0.35, glide), Z = 9;
    const cable = (x        , dir        ) => line(v, Array.from({ length: 16 }, (_, i)       => [x + dir * i * 1.5, Math.sin(i * 0.32) * 5, Z + 7]), on > 0.5 ? "accentLine" : "line");
    const out          = [];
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
const gate         = {
  seconds: 5,
  still: 2.55,
  scale: 2.7,
  reach: { r: 42, top: 48 },
  draw(v, t) {
    const lift = hold(t, 1.7, 3.7, 0.6, swing), x = lerp(-60, -15, step(t, 0.1, 1.2, glide)) + 80 * step(t, 2.2, 1.7), R = 7;
    const show = step(t, 0.1, 0.3) - step(t, 3.4, 0.4);
    const out = box(v, -46, -11, 46, 13, 6, 0, 4, "solid", 2.4);
    const c = v.P(x, 1, 4 + R), ring = (r        , a0 = 0, a1 = TAU)         => Array.from({ length: 33 }, (_, i) => [c[0] + Math.cos(a0 + ((a1 - a0) * i) / 32) * r * v.C.S, c[1] + Math.sin(a0 + ((a1 - a0) * i) / 32) * r * v.C.S]);
    const spin = (x / R) * 0.9;
    const ball          = show > 0 ? [{ d: poly(ring(R)), look: "accent", opacity: show }, { d: open(ring(R * 0.58, spin, spin + 1.3)), look: "accentLine", opacity: show }] : [];
    // The arm turns on a post behind the track, so it crosses in front of the ball only while the ball waits.
    const post = box(v, -4, -26, 4, -18, 2.5, 0, 22, "solid", 0), a = lift * rad(74);
    const arm = (d        )       => [0, -22 + d * Math.cos(a), 18 + d * Math.sin(a)];
    const bar          = [{ d: stick(v, arm(-6), arm(40), 2.3, 2.3), look: "solid" }, ...[12, 22, 32].map((d)        => ({ d: open([v.P(...arm(d)), v.P(...arm(d + 4))]), look: "accentLine" }))];
    out.push(...post);
    return x < 0 ? [...out, ...ball, ...bar] : [...out, ...bar, ...ball];
  },
};

const PAGES                             = { search, drawer, pen, faders, calendar, plug, gate };

/** A drawing by name, from this file or from the app's empty screens. */
const drawAny = (name                         , t         , turn = 0)          =>
  name in PAGES ? draw(PAGES[name              ], t, turn) : drawFigure(name              , t, turn);
const isDrawing = (name        )                                  => Object.hasOwn(PAGES, name) || (FIGURES                     ).includes(name);

/* ---------- the calculator ---------- */

/** Money: three piles of coins that grow with the total, from 0 to 1. */
function coins(level        , t = 0, turn = 0)          {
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
function hourglass(level        , t = 0, turn = 0)          {
  return draw({
    seconds: 1000,
    still: 0,
    scale: 2.95,
    reach: { r: 24, top: 78 },
    draw(v, now) {
      const at = (r        , z        ) => ringAt(v.P, circ(r, 48), z), cup = (r0        , z0        , r1        , z1        ) => poly(hull([...at(r0, z0), ...at(r1, z1)]));
      const MID = 38, k = clamp(level, 0.04, 1), low = 6 + 19 * k, top = 70 - 21 * k;
      const wide = (z        ) => lerp(2, 17, Math.pow(Math.abs(z - MID) / 32, 0.7));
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

const SCENE = { w: 760, h: 450, statue: 262 };
/** Where the logos stand, nearest the statue first: how far right, and how far toward us. */
const SPOTS         = [[0, 1], [1, 0], [-1, 1], [1, -1], [1, 1], [-1, 2], [2, -1], [-2, 1], [1, -2]];
const SPOT_COUNT = SPOTS.length;
const STEP = 48, HALF = 17, LOGO = 24;
/** `near` tiles stand in front of the statue. */
                                                                                   
                                                                                                                

/**
 * The teammate stands in the middle with `count` apps around them, each on its own tile. The first `used` apps are the
 * ones this job needs: a parcel goes from the first, through the teammate, to the last of them. `lift` raises tiles.
 */
function scene(count        , used        , lift                   , t = 2, turn = 0)        {
  const C = Cam(45 + clamp(turn, -TURN, TURN) * 0.35, 0.5, 2.95);
  C.ox = SCENE.w / 2;
  C.oy = 284;
  const v       = { C, P: proj(C), front: facing(C) };
  const LOOP = 5, now = ((t % LOOP) + LOOP) % LOOP;
  const spots = SPOTS.slice(0, count).map(([i, j])       => [i * STEP, j * STEP]);
  // A job that needs no app has no first or last one, so nothing travels.
  const last = Math.min(used, count) - 1, first = last < 0 ? -1 : 0;
  // Sending leaves the first app at 0.4 and reaches the teammate at 1.5. It goes on at 2.4 and arrives at 3.5.
  const into = step(now, 0.4, 1.1), on = step(now, 2.4, 1.1);
  const knock = spots.map((_, i) => (i === first ? 5 * hold(now, 0, 0.7, 0.35) : 0) + (i === last ? settle(now, 3.5, 3) : 0));
  const route = ([x, y]      )         => [[x, y, 0], ...(x && y ? [[x, 0, 0]        ] : []), [0, 0, 0]];
  const back = spots.map((p, i) => line(v, route(p), i < used ? "accentLine" : "trail", i < used ? 0.45 : 1));
  back.push({ d: poly(ringAt(v.P, circ(38, 72), 0)), look: "trail" });
  const at = (p      , k        )       => {
    const pts = route(p), far = pts.slice(1).map((q, i) => Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]));
    let left = k * far.reduce((a, b) => a + b, 0), i = 0;
    while (i < far.length - 1 && left > far[i]) left -= far[i++];
    return along(pts[i], pts[i + 1], clamp(left / far[i], 0, 1));
  };
  const parcel          = [];
  const send = (p      , o        ) => o > 0.02 && parcel.push(...box(v, p[0] - 5, p[1] - 5, p[0] + 5, p[1] + 5, 2, 3, 12, "accent", 2, o));
  if (last >= 0 && into > 0 && into < 1) send(at(spots[first], into), Math.min(1, into * 8) * Math.min(1, (1 - into) * 5));
  if (last >= 0 && on > 0 && on < 1) send(at(spots[last], 1 - on), Math.min(1, on * 5) * Math.min(1, (1 - on) * 8));
  const tiles = spots.map(([x, y], index)       => {
    const z = 2 + (index < used ? 7 : 0) + Math.max(0, knock[index]) + 12 * (lift[index] ?? 0) + Math.sin(t * 1.3 + index * 1.7) * 0.9;
    const o = v.P(x, y, z + 7), a = v.P(x + 1, y, z + 7), b = v.P(x, y + 1, z + 7);
    const m = [a[0] - o[0], a[1] - o[1], b[0] - o[0], b[1] - o[1]].map((n) => (n * LOGO) / 100);
    const shade        = { d: poly(ringAt(v.P, rrect(x - HALF, y - HALF, x + HALF, y + HALF, 7, 6), 0)), look: "inner" };
    return { index, near: x + y > 0, matrix: `matrix(${[...m, ...o].map((n) => Math.round(n * 1e4) / 1e4).join(" ")})`, tile: [shade, ...box(v, x - HALF, y - HALF, x + HALF, y + HALF, 7, z, z + 7, index < used || (lift[index] ?? 0) > 0.4 ? "accent" : "solid", 0)] };
  }).sort((a, b) => nearer({ x: spots[a.index][0], y: spots[a.index][1] }, { x: spots[b.index][0], y: spots[b.index][1] }));
  // The statue stands in a round socket: its near wall goes in front of the picture's straight bottom edge.
  const R = 28, TOP = 12, ring       = circ(R, 96), near = ringAt(v.P, run(ring, v.front), TOP), low = ringAt(v.P, run(ring, v.front), 0);
  const glad = 1 + 0.05 * Math.sin(clamp((now - 1.5) / 0.6, 0, 1) * Math.PI);
  const socket          = [{ d: poly([...near, ...low.reverse()]), look: "solid" }, { d: open(ringAt(v.P, run(circ(R * glad, 96), v.front), TOP - 4)), look: "accentLine" }];
  return { back, tiles, socket, rim: poly(ringAt(v.P, ring, TOP)), parcel, foot: v.P(0, 0, TOP) };
}

// Starts the drawings on the website. scripts/build_figures.mjs turns this and what it needs into site/assets/figures.js.
//   <svg data-fig="pen">                     one drawing
//   <svg data-level="coins" data-value="0.4"> a drawing that follows a number from 0 to 1
//   <svg data-scene="2">                      the app logos: its .logo groups stand on tiles, the first 2 are this job's
                                          



const all =                    (q        , from             = document) => [...from.querySelectorAll   (q)];

for (const svg of all               ("svg[data-fig]")) {
  const name = svg.dataset.fig ?? "";
  if (isDrawing(name)) play(svg, (t, turn) => paint(svg, drawAny(name, t, turn)));
}

for (const svg of all               ("svg[data-level]")) {
  const show = svg.dataset.level === "coins" ? coins : hourglass;
  let now = Number(svg.dataset.value) || 0;
  const frame = (t                    , turn        , dt        ) => {
    const want = Number(svg.dataset.value) || 0;
    now += (want - now) * (t === undefined ? 1 : 1 - Math.pow(0.004, dt));
    paint(svg, show(now, t, turn));
  };
  play(svg, frame);
  // With motion off nothing runs, so draw again when the number changes.
  new MutationObserver(() => matchMedia("(prefers-reduced-motion: reduce)").matches && frame(undefined, 0, 1)).observe(svg, { attributeFilter: ["data-value"] });
}

for (const svg of all               ("svg[data-scene]")) {
  const part = (q        ) => svg.querySelector             (q) ;
  const back = part(".s-back"), far = part(".s-far"), near = part(".s-near"), socket = part(".s-socket"), parcel = part(".s-parcel"), rim = part(".s-rim"), statue = svg.querySelector                 (".s-statue") ;
  const logos = all             (".logo", svg), lift = logos.map(() => 0);
  let mouse                                  = null;
  svg.addEventListener("pointermove", (e) => {
    const r = svg.getBoundingClientRect();
    mouse = { x: ((e.clientX - r.left) / r.width) * SCENE.w, y: ((e.clientY - r.top) / r.height) * SCENE.h };
  });
  svg.addEventListener("pointerleave", () => (mouse = null));
  // Where each tile rests, so a raised tile can't slip out from under the pointer.
  const home = scene(logos.length, 0, [], 0).tiles.map(({ index, matrix }) => ({ index, at: matrix.slice(7, -1).split(" ").slice(4).map(Number) }));
  play(svg, (t, turn, dt) => {
    for (const { index, at } of home) {
      const away = mouse ? Math.hypot(mouse.x - at[0], (mouse.y - at[1]) * 2) : 999;
      lift[index] += (Math.exp(-Math.pow(away / 75, 2)) - lift[index]) * (1 - Math.pow(0.001, dt));
    }
    const s = scene(logos.length, Number(svg.dataset.scene), lift, t, turn);
    paint(back, s.back);
    paint(rim, [{ d: s.rim, look: "solid" }                ]);
    paint(socket, s.socket);
    paint(parcel, s.parcel);
    statue.setAttribute("x", String(s.foot[0] - SCENE.statue * 0.47));
    statue.setAttribute("y", String(s.foot[1] - SCENE.statue + 26));
    for (const l of s.tiles) {
      const g = logos[l.index];
      paint(g.querySelector             (".tile") , l.tile);
      g.querySelector(".mark-on") .setAttribute("transform", l.matrix);
      const side = l.near ? near : far;
      if (g.parentNode !== side) side.appendChild(g);
    }
  });
}

})();
