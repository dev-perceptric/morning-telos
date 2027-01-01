// The top of a screen: a colored ground with a field of dots, a large light heading and a drawing. The rest of the
// screen is a sheet that slides up over it. Same dots and + marks as the web app's home (web/src/app/telos.css).
import { useIsFocused } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { type ReactNode } from "react";
import { Pressable, StyleSheet, View, type ViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Defs, Path, Pattern, Rect } from "react-native-svg";
import { STAGES, useColors, type Tone } from "@/lib/theme";
import { Icon, T, type IconName } from "./kit";

const GRID = 16;
export function Dots({ tone }: { tone: Tone }) {
  return (
    <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" pointerEvents="none">
      <Defs>
        <Pattern id={`dots-${tone}`} width={GRID} height={GRID} patternUnits="userSpaceOnUse"><Circle cx={GRID / 2} cy={GRID / 2} r={1} fill={STAGES[tone].dot} /></Pattern>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#dots-${tone})`} />
    </Svg>
  );
}
const Plus = ({ tone, side }: { tone: Tone; side: "left" | "right" }) => (
  <Svg width={11} height={11} style={{ position: "absolute", bottom: 40, [side]: 14 }} pointerEvents="none"><Path d="M5.5 0V11M0 5.5H11" stroke={STAGES[tone].fg} strokeWidth={1} /></Svg>
);

export function Stage({ tone, title, sub, right, children, sheet = true, marks = true }: { tone: Tone; title?: string; sub?: string; right?: ReactNode; children?: ReactNode; sheet?: boolean; marks?: boolean }) {
  const c = useColors();
  const pad = useSafeAreaInsets();
  const g = STAGES[tone];
  return (
    <View style={{ backgroundColor: g.bg, paddingTop: pad.top + 18 }}>
      <Dots tone={tone} />
      {title ? (
        <View style={s.head}>
          <View style={{ flex: 1, gap: 8 }}>
            <T kind="display" accessibilityRole="header" maxFontSizeMultiplier={1.6} style={{ color: g.fg }}>{title}</T>
            {sub ? <T kind="sub" style={{ color: g.sub }}>{sub}</T> : null}
          </View>
          {right}
        </View>
      ) : null}
      {children}
      {sheet ? <>{marks ? <><Plus tone={tone} side="left" /><Plus tone={tone} side="right" /></> : null}<View style={[s.sheet, { backgroundColor: c.bg }]} /></> : null}
    </View>
  );
}

/** A button that sits on a stage, so it looks the same by day and by night. */
export function StageBtn({ children, icon, tone = "ink", disabled, onPress }: { children: string; icon?: IconName; tone?: "ink" | "clay" | "glass"; disabled?: boolean; onPress: () => void }) {
  const ink = STAGES.ink;
  const [bg, fg, mark] = { ink: [ink.bg, "#ffffff", STAGES.mint.bg], clay: [ink.accent, ink.bg, ink.bg], glass: ["rgba(255,255,255,0.12)", "#ffffff", "#ffffff"] }[tone];
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [s.btn, tone === "glass" && { minHeight: 44, paddingHorizontal: 18 }, { backgroundColor: bg, opacity: disabled ? 0.45 : 1, transform: [{ scale: pressed ? 0.97 : 1 }] }]}>
      {icon ? <Icon name={icon} size={19} color={mark} /> : null}
      <T kind="strong" style={{ color: fg }}>{children}</T>
    </Pressable>
  );
}

/** What's behind a scrolling screen: the stage's color past the top, the sheet's past the bottom, and under the clock. */
export function Ground({ tone, children, below, style, ...p }: ViewProps & { tone: Tone; below?: string }) {
  const c = useColors();
  const pad = useSafeAreaInsets();
  const seen = useIsFocused();
  return (
    <View {...p} style={[{ flex: 1, backgroundColor: STAGES[tone].bg }, style]}>
      {seen ? <StatusBar style={tone === "ink" ? "light" : "dark"} /> : null}
      <View pointerEvents="none" style={[s.below, { backgroundColor: below ?? c.bg }]} />
      {children}
      <View pointerEvents="none" style={[s.clock, { height: pad.top, backgroundColor: STAGES[tone].bg }]} />
    </View>
  );
}
const s = StyleSheet.create({
  head: { flexDirection: "row", gap: 12, paddingHorizontal: 20 },
  btn: { minHeight: 58, borderRadius: 999, paddingHorizontal: 24, flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" },
  sheet: { height: 30, marginTop: 4, marginBottom: -1, borderTopLeftRadius: 30, borderTopRightRadius: 30, borderCurve: "continuous" },
  below: { position: "absolute", left: 0, right: 0, bottom: 0, height: "50%" },
  clock: { position: "absolute", top: 0, left: 0, right: 0 },
});
