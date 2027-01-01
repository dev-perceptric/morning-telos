// The line over the tab bar after Send: a paper plane and Undo while it waits, then how it went.
import { router } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useInbox } from "@/lib/inbox";
import { font, STAGES } from "@/lib/theme";
import { Figure } from "./Figure";
import { T } from "./kit";

const TAB_BAR = 58;
export function SendToast() {
  const pad = useSafeAreaInsets();
  const { toast, undo, hideToast } = useInbox();
  if (!toast) return null;
  const act = { held: ["Undo", undo], failed: ["Open", () => (hideToast(), router.navigate({ pathname: "/inbox/[id]", params: { id: toast.thread } }))], sending: null, sent: null }[toast.kind] as [string, () => void] | null;
  return (
    <View accessibilityLiveRegion="polite" style={[s.toast, { backgroundColor: STAGES.ink.bg, bottom: pad.bottom + TAB_BAR }]}>
      {toast.kind === "failed" ? null : <Figure name="plane" tone="ink" width={78} touch={false} plays={4} />}
      <T kind="strong" style={{ flex: 1, color: "#fff" }}>{toast.text}</T>
      {act ? (
        <Pressable accessibilityRole="button" onPress={act[1]} style={s.act}>
          <T kind="sub" style={{ fontFamily: font.bold, color: STAGES.ink.bg }}>{act[0]}</T>
        </Pressable>
      ) : null}
    </View>
  );
}
const s = StyleSheet.create({
  toast: { position: "absolute", left: 12, right: 12, minHeight: 68, borderRadius: 34, paddingLeft: 16, paddingRight: 12, paddingVertical: 4, borderWidth: 1, borderColor: "rgba(255,255,255,0.14)", flexDirection: "row", alignItems: "center", gap: 8 },
  act: { minHeight: 44, minWidth: 44, borderRadius: 22, backgroundColor: STAGES.ink.accent, paddingHorizontal: 18, alignItems: "center", justifyContent: "center" },
});
