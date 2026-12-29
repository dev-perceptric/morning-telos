// The drawings and app logos on the website's use case pages (src/lib/figures/pages.ts, scripts/build_use_case.py).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { APP_ACCESS, APPS } from "../src/lib/composio/catalog.ts";
import { figureSeconds, TURN, type FigureName, type Shape } from "../src/lib/figures/figures.ts";
import { coins, drawAny, hourglass, isDrawing, PAGE_FIGURES, scene, SCENE, SPOT_COUNT } from "../src/lib/figures/pages.ts";
import { AGENTS } from "../src/lib/team.ts";

const ROOT = new URL("../../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, ROOT), "utf8");
// A number in a path: matches "12", "-3.5" in "M12 -3.5L", nothing in "MLZ".
// https://regex101.com/?regex=-%3F%5Cd%2B%28%3F%3A%5C.%5Cd%2B%29%3F&flags=g&testString=M12%20-3.5L
const NUMBER = /-?\d+(?:\.\d+)?/g;
/** Every point of every shape is inside the frame. */
function inside(shapes: Shape[], wide: number, tall: number, name: string) {
  for (const s of shapes) {
    assert.ok(!s.d.includes("NaN"), name);
    const n = (s.d.match(NUMBER) ?? []).map(Number);
    for (let i = 0; i < n.length; i += 2) assert.ok(n[i] >= 0 && n[i] <= wide && n[i + 1] >= 0 && n[i + 1] <= tall, `${name}: ${n[i]}, ${n[i + 1]}`);
  }
}

test("every page drawing stays in its frame, moves, and has the clay accent", () => {
  for (const f of PAGE_FIGURES) {
    for (const turn of [-TURN, 0, TURN]) for (let t = 0; t < 6; t += 0.1) inside(drawAny(f, t, turn), 400, 320, `${f} ${t}`);
    assert.notDeepEqual(drawAny(f, 1), drawAny(f, 1.7), f);
    assert.ok(drawAny(f).some((s) => s.look.toLowerCase().includes("accent")), f);
  }
});

test("the app's own drawings work by name too, and an unknown name doesn't", () => {
  assert.ok(isDrawing("clock") && isDrawing("pen"));
  assert.ok(!isDrawing("dragon") && !isDrawing("toString"));
  assert.deepEqual(drawAny("clock", figureSeconds("clock" as FigureName)), drawAny("clock", 0));
});

test("the coins and the hourglass follow the number, and hold at both ends", () => {
  for (const show of [coins, hourglass]) {
    for (const level of [0, 0.31, 0.5, 1]) for (const turn of [-TURN, TURN]) inside(show(level, 3, turn), 400, 320, `${show.name} ${level}`);
    assert.notDeepEqual(show(0.2), show(0.8));
    assert.deepEqual(show(5), show(1));
  }
  assert.ok(coins(1).length > coins(0.2).length);
});

test("every logo gets its own tile, and nothing leaves the scene", () => {
  for (const turn of [-TURN, 0, TURN])
    for (let t = 0; t < 5; t += 0.1) {
      const s = scene(SPOT_COUNT, 2, Array(SPOT_COUNT).fill(1), t, turn);
      inside([...s.back, ...s.socket, ...s.parcel, ...s.tiles.flatMap((l) => l.tile)], SCENE.w, SCENE.h, `scene ${t}`);
      assert.deepEqual(s.tiles.map((l) => l.index).sort(), [...Array(SPOT_COUNT).keys()]);
      assert.equal(new Set(s.tiles.map((l) => l.matrix)).size, SPOT_COUNT);
    }
  assert.equal(scene(0, 0, []).tiles.length, 0);
});

test("the website's script is built from the drawings as they are now", () => {
  const before = read("site/assets/figures.js");
  execFileSync(process.execPath, ["--no-warnings", "scripts/build_figures.mjs"], { cwd: ROOT });
  assert.equal(read("site/assets/figures.js"), before, "run: node scripts/build_figures.mjs");
});

test("the use case pages only show apps people can connect, and give each teammate the right ones", () => {
  const py = execFileSync("python3", ["-c", "import sys, json; sys.path.insert(0, 'scripts'); import build_use_case as b; print(json.dumps([b.LOGO, b.CAN_USE]))"], { cwd: ROOT, encoding: "utf8" });
  const [logo, canUse] = JSON.parse(py) as [Record<string, string>, Record<string, string[]>];
  const social = ["Instagram", "LinkedIn", "TikTok"];
  assert.deepEqual(Object.keys(logo).filter((n) => !social.includes(n)).sort(), APPS.filter((a) => a.managed).map((a) => a.name).sort());
  for (const slug of Object.values(logo)) assert.ok(existsSync(new URL(`site/img/apps/${slug}.svg`, ROOT)), slug);
  for (const [who, names] of Object.entries(canUse)) {
    const key = (Object.keys(AGENTS) as (keyof typeof AGENTS)[]).find((k) => AGENTS[k].god === who)!;
    assert.deepEqual(names.map((n) => logo[n]).sort(), [...(APP_ACCESS[key]?.toolkits ?? [])].sort(), who);
  }
});
