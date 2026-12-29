// Runs our animated drawings: on the app's empty screens (src/components/Figure.tsx) and on the website (site.ts).
// A drawing loops while it is on screen, turns a little toward the pointer, and stands still for people who turned
// motion off.
import { TURN, type Shape } from "./figures.ts";

const NS = "http://www.w3.org/2000/svg";
/** A slow frame moves the drawing at most this far, so it never jumps. */
const MAX_STEP = 0.05;
/** How fast it turns to the pointer: the share of the way left after one second. */
const TURN_LEFT = 0.002;

/** Writes the shapes into the svg, touching only what changed. */
export function paint(svg: SVGElement, shapes: Shape[]) {
  while (svg.childElementCount < shapes.length) svg.appendChild(document.createElementNS(NS, "path"));
  while (svg.childElementCount > shapes.length) svg.lastElementChild!.remove();
  shapes.forEach((s, i) => {
    const el = svg.children[i];
    const set = (k: string, v: string) => el.getAttribute(k) !== v && el.setAttribute(k, v);
    set("d", s.d);
    set("class", `fig-${s.look}`);
    set("opacity", String(Math.round((s.opacity ?? 1) * 100) / 100));
  });
}

/** Calls `frame` with the time and the turn while the svg is on screen, and with no time for the still picture. */
export function play(svg: SVGSVGElement, frame: (t: number | undefined, turn: number, dt: number) => void): () => void {
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  let raf = 0, last = 0, t = 0, turn = 0, want = 0, seen = false;
  const tick = (now: number) => {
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
  const look = (e: PointerEvent) => {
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
