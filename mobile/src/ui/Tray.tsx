// The emails waiting for an answer, as cards in a tray. Move a finger across and they flip past one by one. A mint card
// has its reply ready. The list under it has the same emails, so VoiceOver skips this.
import * as Haptics from "expo-haptics";
import { useMemo, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useReducedMotion } from "react-native-reanimated";
import Svg, { G, Path, Text as Words } from "react-native-svg";
import { card, cardAt, delay, lean, lift, tdone, tray, tset, tval, tween } from "@/figures/hairline";
import { font, STAGES } from "@/lib/theme";
import { useFrames } from "./Figure";

const g = STAGES.clay;
export type TrayCard = { id: string; name: string; ready: boolean };
/** `cards` is newest first. The newest sits at the front. */
export function Tray({ cards, active, onPick, onOpen, width }: { cards: TrayCard[]; active: number; onPick: (i: number) => void; onOpen: () => void; width: number }) {
  const calm = useReducedMotion();
  const n = cards.length;
  const T = useMemo(() => tray(n), [n]);
  const spot = n - 1 - active;
  // They start at rest, and the newest one stands up as the screen opens.
  const moves = useRef({ spot: -1, lean: Array.from({ length: n }, () => tween(lean(0, -1))), lift: Array.from({ length: n }, () => tween(0)) });
  const pose = (now: number) => Array.from({ length: n }, (_, i) => card(T, i, calm ? lean(i, spot) : tval(moves.current.lean[i], now), calm ? lift(i, spot) : tval(moves.current.lift[i], now)));
  const [drawn, setDrawn] = useState(() => Array.from({ length: n }, (_, i) => card(T, i, lean(i, calm ? spot : -1), lift(i, calm ? spot : -1))));
  useFrames(true, spot, (_, now) => {
    const m = moves.current;
    if (m.spot !== spot) {
      const from = m.spot < 0 ? spot : m.spot;
      m.spot = spot;
      m.lean = m.lean.map((w, i) => tset(w, lean(i, spot), now, delay(i, from)));
      m.lift = m.lift.map((w, i) => tset(w, lift(i, spot), now, delay(i, from)));
    }
    setDrawn(pose(now));
    return !calm && ![...m.lean, ...m.lift].every((w) => tdone(w, now));
  });
  const pick = (i: number) => {
    const next = n - 1 - i;
    if (next === active) return false;
    if (Platform.OS !== "web") void Haptics.selectionAsync().catch(() => {});
    onPick(next);
    return true;
  };
  const k = 400 / width;
  const pan = Gesture.Pan().runOnJS(true).activeOffsetX([-6, 6]).failOffsetY([-14, 14]).onUpdate((e) => void pick(cardAt(T, e.x * k)));
  const tap = Gesture.Tap().runOnJS(true).onEnd((e) => {
    if (!pick(cardAt(T, e.x * k, e.y * k + T.top))) onOpen();
  });
  const line = { stroke: g.ink, strokeWidth: 1.5 * k, strokeLinejoin: "round", strokeLinecap: "round" } as const;
  return (
    <GestureDetector gesture={Gesture.Race(pan, tap)}>
      <View testID="tray" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden style={{ width, height: T.tall / k }}>
        <Svg width={width} height={T.tall / k} viewBox={`0 ${T.top} 400 ${T.tall}`}>
          {T.far.map((d) => <Path key={d} d={d} {...line} fill={g.plate} />)}
          {drawn.map((p, i) => {
            const it = cards[n - 1 - i];
            if (!it) return null;
            return (
              <G key={it.id}>
                <Path d={p.back} {...line} fill={g.ink} />
                <Path d={p.face} {...line} fill={it.ready ? g.accent : g.plate} />
                <Path d={p.rules} fill="none" stroke={g.ink} strokeOpacity={0.28} strokeWidth={1.3 * k} strokeLinecap="round" />
                <Words transform={p.name} fontFamily={font.bold} fontSize={6.4} fill={g.ink}>{it.name}</Words>
              </G>
            );
          })}
          <Path d={T.near.body} fill={g.plate} />
          <Path d={T.near.lines} {...line} fill="none" />
        </Svg>
      </View>
    </GestureDetector>
  );
}
