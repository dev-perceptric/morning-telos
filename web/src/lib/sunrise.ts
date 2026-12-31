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
const SEA_ROWS = 128;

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
  const across = Math.ceil((wide * height) / 6.2);
  for (let j = 0; j < SEA_ROWS; j++) for (let i = -across; i <= across; i++) out.push((i / across) * wide * 1.9, j / (SEA_ROWS - 1), 1);
  // The sailboat, as dots 0.0055 apart: a hull, a tall main sail and a smaller front sail.
  const d = 0.0055;
  for (let y = 0; y <= 0.112; y += d)
    for (let x = -0.045; x <= 0.045; x += d) {
      const hull = y < 0.011 && Math.abs(x) < 0.027 + y * 1.1;
      const main = y > 0.016 && x > 0.0015 && x < 0.036 * (1 - (y - 0.016) / 0.096);
      const front = y > 0.016 && x < -0.0035 && x > -0.027 * (1 - (y - 0.016) / 0.074);
      if (hull || main || front) out.push(x, y, 2);
    }
  for (let gull = 0; gull < 4; gull++) for (let i = -9; i <= 9; i++) out.push(i / 9, gull, 3);
  return new Float32Array(out);
}
