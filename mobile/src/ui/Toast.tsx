// The line over the tab bar after Send: Undo while it waits, then how it went.
import { router } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useInbox } from "@/lib/inbox";
import { useColors } from "@/lib/theme";
import { T } from "./kit";

const TAB_BAR = 58;
export function SendToast() {
  const c = useColors();
  const pad = useSafeAreaInsets();
  const { toast, undo, hideToast } = useInbox();
  if (!toast) return null;
  const act = { held: ["Undo", undo], failed: ["Open", () => (hideToast(), router.navigate({ pathname: "/inbox/[id]", params: { id: toast.thread } }))], sending: null, sent: null }[toast.kind] as [string, () => void] | null;
  return (
    <View accessibilityLiveRegion="polite" style={[s.toast, { backgroundColor: c.ink, bottom: pad.bottom + TAB_BAR }]}>
      <T kind="sub" tone="onInk" style={{ flex: 1 }}>{toast.text}</T>
      {act ? (
        <Pressable accessibilityRole="button" onPress={act[1]} style={s.act}>
          <T kind="sub" tone="onInk" style={{ fontWeight: "700", textDecorationLine: "underline" }}>{act[0]}</T>
        </Pressable>
      ) : null}
    </View>
  );
}
const s = StyleSheet.create({
  toast: { position: "absolute", left: 16, right: 16, minHeight: 52, borderRadius: 14, borderCurve: "continuous", paddingLeft: 16, paddingRight: 6, paddingVertical: 4, flexDirection: "row", alignItems: "center", gap: 8 },
  act: { minHeight: 44, minWidth: 44, paddingHorizontal: 12, alignItems: "center", justifyContent: "center" },
});
