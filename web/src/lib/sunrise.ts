// The timing of the sunrise behind the log in and sign-up screens (components/Sunrise.tsx).

/** How long the sun takes to come up, in seconds. */
export const RISE_SECONDS = 8;

/** How far up the sun is after `t` seconds, from 0 (under the water) to 1. It slows down gently at the top. */
export function riseAt(t: number): number {
  const x = Math.min(Math.max(t / RISE_SECONDS, 0), 1);
  return 1 - (1 - x) ** 2.4;
}

/** The gap between the sky's dots, in screen pixels. Tighter in the short picture on phones, so the sun stays round. */
export function dotGap(height: number): number {
  return Math.min(8, Math.max(4.5, height / 60));
}
const SEA_ROWS = 84;

/** Every point of the picture as x, y, kind (see sunriseShader.ts), for a scene `width` by `height` pixels. */
export function points(width: number, height: number): Float32Array {
  const out: number[] = [];
  const gap = dotGap(height);
  const step = gap / height;
  const cols = Math.ceil(width / 2 / gap);
  const top = 0.5;
  const horizon = -0.1;
  // Counted out from the middle, so the grid stays even when the window changes size.
  for (let y = horizon + step / 2; y < top; y += step) for (let i = -cols; i <= cols; i++) out.push(i * step, y, 0);
  const wide = (width / height) * 0.75 + 0.35;
  const across = Math.ceil((wide * height) / 7.5);
  for (let j = 0; j < SEA_ROWS; j++) for (let i = -across; i <= across; i++) out.push((i / across) * wide * 1.9, j / (SEA_ROWS - 1), 1);
  return new Float32Array(out);
}
