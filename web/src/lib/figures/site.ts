// Starts the drawings on the website. scripts/build_figures.mjs turns this and what it needs into site/assets/figures.js.
//   <svg data-fig="pen">                     one drawing
//   <svg data-level="coins" data-value="0.4"> a drawing that follows a number from 0 to 1
//   <svg data-scene="2">                      the app logos: its .logo groups stand on tiles, the first 2 are this job's
import type { Shape } from "./figures.ts";
import { coins, drawAny, hourglass, isDrawing, scene, SCENE } from "./pages.ts";
import { paint, play } from "./play.ts";

const all = <T extends Element>(q: string, from: ParentNode = document) => [...from.querySelectorAll<T>(q)];

for (const svg of all<SVGSVGElement>("svg[data-fig]")) {
  const name = svg.dataset.fig ?? "";
  if (isDrawing(name)) play(svg, (t, turn) => paint(svg, drawAny(name, t, turn)));
}

for (const svg of all<SVGSVGElement>("svg[data-level]")) {
  const show = svg.dataset.level === "coins" ? coins : hourglass;
  let now = Number(svg.dataset.value) || 0;
  const frame = (t: number | undefined, turn: number, dt: number) => {
    const want = Number(svg.dataset.value) || 0;
    now += (want - now) * (t === undefined ? 1 : 1 - Math.pow(0.004, dt));
    paint(svg, show(now, t, turn));
  };
  play(svg, frame);
  // With motion off nothing runs, so draw again when the number changes.
  new MutationObserver(() => matchMedia("(prefers-reduced-motion: reduce)").matches && frame(undefined, 0, 1)).observe(svg, { attributeFilter: ["data-value"] });
}

for (const svg of all<SVGSVGElement>("svg[data-scene]")) {
  const part = (q: string) => svg.querySelector<SVGGElement>(q)!;
  const back = part(".s-back"), far = part(".s-far"), near = part(".s-near"), socket = part(".s-socket"), parcel = part(".s-parcel"), rim = part(".s-rim"), statue = svg.querySelector<SVGImageElement>(".s-statue")!;
  const logos = all<SVGGElement>(".logo", svg), lift = logos.map(() => 0);
  let mouse: { x: number; y: number } | null = null;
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
    paint(rim, [{ d: s.rim, look: "solid" } satisfies Shape]);
    paint(socket, s.socket);
    paint(parcel, s.parcel);
    statue.setAttribute("x", String(s.foot[0] - SCENE.statue * 0.47));
    statue.setAttribute("y", String(s.foot[1] - SCENE.statue + 26));
    for (const l of s.tiles) {
      const g = logos[l.index];
      paint(g.querySelector<SVGGElement>(".tile")!, l.tile);
      g.querySelector(".mark-on")!.setAttribute("transform", l.matrix);
      const side = l.near ? near : far;
      if (g.parentNode !== side) side.appendChild(g);
    }
  });
}
