"use client";

// Puts one of our animated drawings (src/lib/figures/figures.ts) on an empty screen. play.ts runs it.
// It is only decoration: the words under it say everything, so screen readers skip it.

import { useEffect, useRef } from "react";
import { drawFigure, type FigureName } from "@/lib/figures/figures";
import { paint, play } from "@/lib/figures/play";

export function Figure({ name }: { name: FigureName }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const svg = ref.current;
    if (svg) return play(svg, (t, turn) => paint(svg, drawFigure(name, t, turn)));
  }, [name]);
  return <svg ref={ref} className="fig" viewBox="0 0 400 320" aria-hidden="true" focusable="false" />;
}
