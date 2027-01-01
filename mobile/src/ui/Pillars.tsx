// A field of pillars that rises with your voice while you record, and under your finger before you start.
import { useRef, useState } from "react";
import { View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useReducedMotion } from "react-native-reanimated";
import Svg, { G, Path } from "react-native-svg";
import { isTall, pillar, PILLARS, PLINTH, underFinger, underVoice } from "@/figures/hairline";
import { STAGES } from "@/lib/theme";
import { useFrames } from "./Figure";

const g = STAGES.ink;
/** They jump up with a sound and sink back slowly. */
const UP = 26, DOWN = 7;
/** `level` is the voice now, 0 to 1. Leave it out when nothing is recording. */
export function Pillars({ width, level }: { width: number; level?: number }) {
  const calm = useReducedMotion();
  const on = level !== undefined;
  const at = useRef({ h: PILLARS.map((p) => p.rest), levels: [] as number[], since: 0, finger: null as [number, number] | null });
  const [hs, setHs] = useState(() => PILLARS.map((p) => p.rest));
  const [touched, setTouched] = useState(0);
  useFrames(!calm, `${on}:${touched}`, (dt) => {
    const a = at.current;
    a.since += dt;
    if (on && a.since > 0.05) {
      a.since = 0;
      a.levels = [level, ...a.levels].slice(0, 10);
    }
    const up = 1 - Math.exp(-UP * dt), down = 1 - Math.exp(-DOWN * dt);
    let moving = on || a.finger !== null;
    a.h = a.h.map((h, i) => {
      const to = on ? underVoice(PILLARS[i], a.levels) : a.finger ? underFinger(PILLARS[i], ...a.finger) : PILLARS[i].rest;
      if (Math.abs(to - h) > 0.1) moving = true;
      return h + (to - h) * (to > h ? up : down);
    });
    setHs(a.h);
    return moving;
  });
  const k = 400 / width;
  const pan = Gesture.Pan().runOnJS(true).enabled(!on).minDistance(0)
    .onBegin((e) => { at.current.finger = [e.x * k, e.y * k]; setTouched((n) => n + 1); })
    .onUpdate((e) => { at.current.finger = [e.x * k, e.y * k]; })
    .onFinalize(() => { at.current.finger = null; });
  const line = { stroke: g.ink, strokeWidth: 1.3 * k, strokeLinejoin: "round", strokeLinecap: "round" } as const;
  return (
    <GestureDetector gesture={pan}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden style={{ width, height: width * 0.8 }}>
        <Svg width={width} height={width * 0.8} viewBox="0 0 400 320">
          <Path d={PLINTH} {...line} fill={g.plate} />
          {PILLARS.map((p, i) => {
            const { sil, crease } = pillar(p, hs[i]);
            const tall = isTall(hs[i]);
            return (
              <G key={`${p.i}.${p.j}`}>
                <Path d={sil} {...line} fill={tall ? g.accent : g.plate} stroke={tall ? g.bg : g.ink} />
                <Path d={crease} fill="none" stroke={tall ? g.bg : g.inner} strokeWidth={k} />
              </G>
            );
          })}
        </Svg>
      </View>
    </GestureDetector>
  );
}
