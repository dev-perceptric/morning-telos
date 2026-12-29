"use client";

// Puts one of our animated drawings (src/lib/figures/figures.ts) on an empty screen. It loops on its own and turns a
// little toward the pointer. Off screen it stops, and for people who turned motion off it shows a still picture.
// It is only decoration: the words under it say everything, so screen readers skip it.

import { useEffect, useRef } from "react";
import { drawFigure, TURN, type FigureName, type Shape } from "@/lib/figures/figures";

const NS = "http://www.w3.org/2000/svg";
/** A slow frame moves the drawing at most this far, so it never jumps. */
const MAX_STEP = 0.05;
/** How fast it turns to the pointer: the share of the way left after one second. */
const TURN_LEFT = 0.002;

/** Writes the shapes into the svg, touching only what changed. */
function paint(svg: SVGSVGElement, shapes: Shape[]) {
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

export function Figure({ name }: { name: FigureName }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const svg = ref.current;
    if (!svg) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    let raf = 0, last = 0, t = 0, turn = 0, want = 0, seen = false;
    const frame = (now: number) => {
      const dt = Math.min(MAX_STEP, Math.max(0, (now - last) / 1000));
      last = now;
      t += dt;
      turn += (want - turn) * (1 - Math.pow(TURN_LEFT, dt));
      paint(svg, drawFigure(name, t, turn));
      raf = requestAnimationFrame(frame);
    };
    const play = () => {
      cancelAnimationFrame(raf);
      if (calm.matches) return paint(svg, drawFigure(name));
      if (!seen) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    paint(svg, drawFigure(name, calm.matches ? undefined : 0));
    const watch = new IntersectionObserver(([e]) => {
      seen = e.isIntersecting;
      play();
    });
    watch.observe(svg);
    calm.addEventListener("change", play);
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
      calm.removeEventListener("change", play);
      svg.removeEventListener("pointermove", look);
      svg.removeEventListener("pointerleave", rest);
    };
  }, [name]);
  return <svg ref={ref} className="fig" viewBox="0 0 400 320" aria-hidden="true" focusable="false" />;
}
