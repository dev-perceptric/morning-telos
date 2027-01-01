// The app's small set of parts. Text grows with the person's text size, and every press target is at least 44 points.
import { Stack, type Href, Link } from "expo-router";
import { SymbolView, type SFSymbol, type AndroidSymbol } from "expo-symbols";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type ColorValue, type TextInputProps, type TextProps, type ViewProps } from "react-native";
import { type as size, useColors, type Colors } from "@/lib/theme";

type Tone = "ink" | "mute" | "link" | "red" | "green" | "onInk";
export function T({ kind = "body", tone = "ink", style, ...p }: TextProps & { kind?: keyof typeof size; tone?: Tone }) {
  const c = useColors();
  return <Text {...p} style={[size[kind], { color: c[tone] }, style]} />;
}

const ICONS = {
  refresh: ["arrow.clockwise", "refresh"], gear: ["gearshape", "settings"], send: ["arrow.up", "arrow_upward"], stop: ["stop.fill", "stop"], mic: ["mic.fill", "mic"],
  plus: ["plus", "add"], clock: ["clock.arrow.circlepath", "history"], check: ["checkmark", "check"], chevron: ["chevron.right", "chevron_right"], out: ["arrow.up.right.square", "open_in_new"],
  close: ["xmark", "close"], trash: ["trash", "delete"], pen: ["square.and.pencil", "edit_square"], tray: ["tray", "inbox"], person: ["person.2", "group"], share: ["square.and.arrow.up", "share"],
  lock: ["lock", "lock"], bell: ["bell", "notifications"], spark: ["sparkles", "auto_awesome"],
} satisfies Record<string, [SFSymbol, AndroidSymbol]>;
export type IconName = keyof typeof ICONS;
export function Icon({ name, size: s = 20, color }: { name: IconName; size?: number; color?: ColorValue }) {
  const c = useColors();
  const [ios, other] = ICONS[name];
  return <SymbolView name={{ ios, android: other, web: other }} size={s} tintColor={color ?? c.ink} style={{ width: s, height: s }} />;
}

export function IconButton({ name, label, onPress, disabled, color }: { name: IconName; label: string; onPress: () => void; disabled?: boolean; color?: ColorValue }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} hitSlop={4} style={({ pressed }) => [s.icon, { opacity: disabled ? 0.4 : pressed ? 0.6 : 1 }]}>
      <Icon name={name} color={color} />
    </Pressable>
  );
}

export function Btn({ children, onPress, kind = "plain", busy, disabled, icon, small }: { children: string; onPress: () => void; kind?: "main" | "plain" | "quiet" | "danger"; busy?: boolean; disabled?: boolean; icon?: IconName; small?: boolean }) {
  const c = useColors();
  const fg = kind === "main" ? c.onInk : kind === "danger" ? c.red : kind === "quiet" ? c.link : c.ink;
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [s.btn, small && s.btnSmall, kind === "main" && { backgroundColor: c.ink }, (kind === "plain" || kind === "danger") && { backgroundColor: c.card, borderColor: c.line, borderWidth: 1 }, { opacity: off ? 0.5 : pressed ? 0.7 : 1 }]}
    >
      {busy ? <ActivityIndicator size="small" color={fg} /> : icon ? <Icon name={icon} size={18} color={fg} /> : null}
      <Text style={[small ? size.sub : size.strong, s.btnText, { color: fg }]}>{children}</Text>
    </Pressable>
  );
}

export function Card({ style, ...p }: ViewProps) {
  const c = useColors();
  return <View {...p} style={[s.card, { backgroundColor: c.card, borderColor: c.line }, style]} />;
}

export function Tag({ children, tone = "plain" }: { children: string; tone?: "clay" | "green" | "red" | "plain" }) {
  const c = useColors();
  const [bg, fg] = { clay: [c.tint, c.link], green: [c.greenBg, c.green], red: [c.tint, c.red], plain: [c.sunk, c.mute] }[tone];
  return (
    <View style={[s.tag, { backgroundColor: bg }]}>
      <Text style={[size.small, { color: fg, fontWeight: "600" }]}>{children}</Text>
    </View>
  );
}

export function Note({ children, tone = "plain" }: { children: ReactNode; tone?: "plain" | "warn" | "bad" | "good" }) {
  const c = useColors();
  const [bg, fg] = { plain: [c.sunk, c.ink], warn: [c.amberBg, c.amber], bad: [c.tint, c.red], good: [c.greenBg, c.green] }[tone];
  return (
    <View accessibilityLiveRegion="polite" accessibilityRole={tone === "bad" ? "alert" : undefined} style={[s.note, { backgroundColor: bg }]}>
      {typeof children === "string" ? <Text style={[size.sub, { color: fg }]}>{children}</Text> : children}
    </View>
  );
}

export function Empty({ title, children, icon, action }: { title: string; children?: string; icon?: IconName; action?: ReactNode }) {
  const c = useColors();
  return (
    <View style={s.empty}>
      {icon ? (
        <View style={[s.emptyIcon, { backgroundColor: c.tint }]}>
          <Icon name={icon} size={26} color={c.link} />
        </View>
      ) : null}
      <T kind="heading" style={s.center} accessibilityRole="header">{title}</T>
      {children ? <T kind="sub" tone="mute" style={s.center}>{children}</T> : null}
      {action}
    </View>
  );
}

export function Loading({ label = "Loading" }: { label?: string }) {
  const c = useColors();
  return (
    <View style={s.empty} accessibilityLabel={label}>
      <ActivityIndicator color={c.mute} />
    </View>
  );
}

export function Field({ label, hint, style, ...p }: TextInputProps & { label: string; hint?: string }) {
  const c = useColors();
  return (
    <View style={{ gap: 6 }}>
      <T kind="sub" style={{ fontWeight: "600" }}>{label}</T>
      <TextInput accessibilityLabel={label} placeholderTextColor={c.mute} {...p} style={[size.body, s.input, { color: c.ink, backgroundColor: c.card, borderColor: c.line }, style]} />
      {hint ? <T kind="small" tone="mute">{hint}</T> : null}
    </View>
  );
}

/** Rows in a rounded group, as in the iPhone's own Settings. */
export function Group({ title, foot, children }: { title?: string; foot?: string; children: ReactNode }) {
  const c = useColors();
  return (
    <View style={{ gap: 8 }}>
      {title ? <T kind="small" tone="mute" style={s.groupHead} accessibilityRole="header">{title}</T> : null}
      <View style={[s.group, { backgroundColor: c.card }]}>{children}</View>
      {foot ? <T kind="small" tone="mute" style={s.groupHead}>{foot}</T> : null}
    </View>
  );
}
export function Row({ title, sub, right, onPress, danger, first, icon }: { title: string; sub?: string; right?: ReactNode; onPress?: () => void; danger?: boolean; first?: boolean; icon?: IconName }) {
  const c = useColors();
  const inside = (
    <>
      {icon ? <Icon name={icon} color={danger ? c.red : c.link} /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <T tone={danger ? "red" : "ink"}>{title}</T>
        {sub ? <T kind="small" tone="mute">{sub}</T> : null}
      </View>
      {right ?? (onPress && !danger ? <Icon name="chevron" size={14} color={c.mute} /> : null)}
    </>
  );
  const line = first ? null : { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line };
  if (!onPress) return <View style={[s.row, line]}>{inside}</View>;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [s.row, line, pressed && { backgroundColor: c.sunk }]}>
      {inside}
    </Pressable>
  );
}

export function GoTo({ href, children }: { href: Href; children: string }) {
  return (
    <Link href={href} accessibilityRole="link" style={{ paddingVertical: 11 }}>
      <T tone="link">{children}</T>
    </Link>
  );
}

/** What every tab's stack shares: a large title on the first screen, and the system's own back button and swipe. */
export function TabStack({ title, children }: { title: string; children?: ReactNode }) {
  const c = useColors();
  return (
    <Stack screenOptions={headers(c)}>
      <Stack.Screen name="index" options={{ title, headerLargeTitleEnabled: true }} />
      {children}
    </Stack>
  );
}
export const headers = (c: Colors) => ({
  headerTintColor: c.link,
  headerTitleStyle: { color: c.ink },
  headerLargeTitleStyle: { color: c.ink },
  headerShadowVisible: false,
  headerStyle: { backgroundColor: c.bg },
  contentStyle: { backgroundColor: c.bg },
  headerBackButtonDisplayMode: "minimal" as const,
});

const s = StyleSheet.create({
  icon: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  btn: { minHeight: 50, borderRadius: 14, borderCurve: "continuous", paddingHorizontal: 18, paddingVertical: 12, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center" },
  btnSmall: { minHeight: 44, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 12 },
  btnText: { fontWeight: "600", textAlign: "center", flexShrink: 1 },
  card: { borderRadius: 16, borderCurve: "continuous", borderWidth: 1, padding: 16, gap: 10 },
  tag: { alignSelf: "flex-start", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  note: { borderRadius: 12, borderCurve: "continuous", padding: 14, gap: 8 },
  empty: { alignItems: "center", justifyContent: "center", gap: 12, paddingHorizontal: 28, paddingVertical: 48 },
  emptyIcon: { width: 60, height: 60, borderRadius: 18, borderCurve: "continuous", alignItems: "center", justifyContent: "center" },
  center: { textAlign: "center" },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 12, borderCurve: "continuous", paddingHorizontal: 14, paddingVertical: 11 },
  groupHead: { paddingHorizontal: 16 },
  group: { borderRadius: 14, borderCurve: "continuous", overflow: "hidden" },
  row: { minHeight: 48, paddingHorizontal: 16, paddingVertical: 11, flexDirection: "row", alignItems: "center", gap: 12 },
});
