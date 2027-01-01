// Our animated drawings (web/src/lib/figures), on the phone. One plays a few times when its screen opens, then rests. A
// finger turns it and starts it again. They're decoration, so VoiceOver skips them, and they stand still for people
// who turned motion off.
import { drawAny, type PageFigure } from "@web/figures/pages.ts";
import { TURN, type FigureName, type Look, type Shape } from "@web/figures/figures.ts";
import { useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useReducedMotion } from "react-native-reanimated";
import Svg, { Path, type PathProps } from "react-native-svg";
import { STAGES, type Ground, type Tone } from "@/lib/theme";

const FRAME_MS = 32;
const SPEED_LEFT = 0.002;

/** Calls `frame` with the seconds since the last one, until it returns false. Changing `key` starts it again. */
export function useFrames(on: boolean, key: unknown, frame: (dt: number, now: number) => boolean | void) {
  const go = useRef(frame);
  useEffect(() => {
    go.current = frame;
  });
  useEffect(() => {
    if (!on) return;
    let raf = 0, last = performance.now();
    const tick = (now: number) => {
      if (now - last >= FRAME_MS / 2) {
        const more = go.current(Math.min(0.05, (now - last) / 1000), now);
        last = now;
        if (more === false) return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [on, key]);
}

function paint(look: Look, g: Ground, accent: boolean, w: number): PathProps {
  const line = { stroke: g.ink, strokeWidth: w, strokeLinejoin: "round", strokeLinecap: "round" } as const;
  switch (look) {
    case "solid": return { ...line, fill: g.plate };
    case "accent": return { ...line, fill: g.accent };
    case "inner": return { ...line, fill: "none", stroke: g.inner, strokeWidth: w * 0.8 };
    case "line": return { ...line, fill: "none" };
    case "accentLine": return { ...line, fill: "none", stroke: g.stroke, strokeWidth: w * 1.4 };
    case "trail": return { ...line, fill: "none", strokeDasharray: [1, 7] };
    case "glow": return { fill: g.accent, opacity: 0.55 };
    case "wide":
    case "wideAccent": return { ...line, fill: g.plate, strokeWidth: w * 2 };
    case "fill": return { fill: accent ? g.accent : g.plate };
  }
}
export function Shapes({ shapes, ground, w }: { shapes: Shape[]; ground: Ground; w: number }) {
  return shapes.map((s, i) => <Path key={i} d={s.d} {...paint(s.look, ground, shapes[i - 1]?.look === "wideAccent", w)} opacity={(s.opacity ?? 1) * (s.look === "glow" ? 0.55 : 1)} />);
}

export function Figure({ name, tone = "clay", width, plays = 2, from = 0, replay = 0, touch = true, zoom = 1 }: {
  name: FigureName | PageFigure; tone?: Tone; width: number;
  /** Seconds it moves for, given as loops of five seconds. 0 holds it still at `from`. */
  plays?: number; from?: number; replay?: number; touch?: boolean;
  /** Small drawings can fill more of their frame. */
  zoom?: number;
}) {
  const calm = useReducedMotion();
  const seen = useIsFocused();
  const [shapes, setShapes] = useState(() => drawAny(name, calm ? undefined : from));
  const [again, setAgain] = useState(0);
  const at = useRef({ t: from, left: 0, turn: 0, want: 0 });
  useEffect(() => {
    at.current.left = plays * 5;
    if (replay) at.current.t = from;
  }, [name, plays, from, replay, again]);
  useFrames(seen && !calm && plays > 0, `${name}:${replay}:${again}`, (dt) => {
    const a = at.current;
    a.t += dt;
    a.left -= dt;
    a.turn += (a.want - a.turn) * (1 - Math.pow(SPEED_LEFT, dt));
    setShapes(drawAny(name, a.t, a.turn));
    return a.left > 0;
  });
  const pan = Gesture.Pan().runOnJS(true).activeOffsetX([-8, 8]).failOffsetY([-12, 12])
    .onStart(() => setAgain((n) => n + 1))
    .onUpdate((e) => { at.current.want = (0.5 - e.x / width) * 2 * TURN * 1.6; })
    .onFinalize(() => { at.current.want = 0; });
  const svg = (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden style={{ width, height: width * 0.8 }}>
      <Svg width={width} height={width * 0.8} viewBox={`${200 - 200 / zoom} ${160 - 160 / zoom} ${400 / zoom} ${320 / zoom}`}><Shapes shapes={shapes} ground={STAGES[tone]} w={Math.min(7, (1.5 * 400) / width / zoom)} /></Svg>
    </View>
  );
  return touch && plays ? <GestureDetector gesture={pan}>{svg}</GestureDetector> : svg;
}
