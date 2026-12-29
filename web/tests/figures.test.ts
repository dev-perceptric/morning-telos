// The animated drawings on empty screens (src/lib/figures/figures.ts): every one draws, stays in its frame, loops
// without a jump, and is used on a screen.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { drawFigure, FIGURES, figureSeconds, TURN, type FigureName } from "../src/lib/figures/figures.ts";

// A number in a path: matches "12", "-3.5" in "M12 -3.5L", nothing in "MLZ".
// https://regex101.com/?regex=-%3F%5Cd%2B%28%3F%3A%5C.%5Cd%2B%29%3F&flags=g&testString=M12%20-3.5L
const NUMBER = /-?\d+(?:\.\d+)?/g;
const WIDE = 400, TALL = 320, FRAMES = 60;
const numbers = (d: string) => (d.match(NUMBER) ?? []).map(Number);
/** How far a shape reaches: left, right, top, bottom. An outline may start at another point and still look the same. */
const box = (d: string) => {
  const n = numbers(d), x = n.filter((_, i) => i % 2 === 0), y = n.filter((_, i) => i % 2 === 1);
  return [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)];
};

test("every figure stays inside its frame, all the way round and turned either way", () => {
  for (const f of FIGURES)
    for (const turn of [-TURN, 0, TURN])
      for (let i = 0; i < FRAMES; i++)
        for (const s of drawFigure(f, (i / FRAMES) * figureSeconds(f), turn)) {
          assert.ok(s.d.startsWith("M") && !s.d.includes("NaN"), `${f} ${i}: ${s.d.slice(0, 40)}`);
          const n = numbers(s.d);
          for (let k = 0; k < n.length; k += 2) assert.ok(n[k] >= 0 && n[k] <= WIDE && n[k + 1] >= 0 && n[k + 1] <= TALL, `${f} ${i}: ${n[k]}, ${n[k + 1]}`);
        }
});

test("every loop ends where it starts", () => {
  // Shapes that are nearly faded out may come and go.
  const seen = (f: FigureName, t: number) => drawFigure(f, t).filter((s) => (s.opacity ?? 1) > 0.05);
  for (const f of FIGURES) {
    const a = seen(f, 0), b = seen(f, figureSeconds(f) - 0.001);
    assert.deepEqual(b.map((s) => s.look), a.map((s) => s.look), f);
    a.forEach((s, i) => box(s.d).forEach((v, k) => assert.ok(Math.abs(v - box(b[i].d)[k]) < 1.5, `${f} shape ${i}: ${box(s.d)} and ${box(b[i].d)}`)));
  }
});

test("each figure moves, and its still picture has the clay accent", () => {
  for (const f of FIGURES) {
    assert.notDeepEqual(drawFigure(f, figureSeconds(f) * 0.3), drawFigure(f, figureSeconds(f) * 0.45), f);
    assert.ok(drawFigure(f).some((s) => s.look.toLowerCase().includes("accent")), f);
  }
});

test("a turn past the limit is held at the limit", () => {
  assert.deepEqual(drawFigure("book", 1, 90), drawFigure("book", 1, TURN));
});

test("every figure is on a screen", () => {
  const dir = new URL("../src/components/", import.meta.url);
  const all = readdirSync(dir).filter((n) => n.endsWith(".tsx")).map((n) => readFileSync(new URL(n, dir), "utf8")).join("\n");
  for (const f of FIGURES) assert.ok(all.includes(`art="${f}"`), f);
});
