import { roleLabel } from "@web/workspace.ts";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { Alert, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { say } from "@/lib/api";
import { useApp, useWork } from "@/lib/app";
import { STAGES, useColors } from "@/lib/theme";
import { Figure } from "@/ui/Figure";
import { Dots, Ground } from "@/ui/Stage";
import { Group, Icon, Note, Row, T } from "@/ui/kit";

export default function Settings() {
  const c = useColors();
  const pad = useSafeAreaInsets();
  const { session, workspaces, pick, signOut } = useApp();
  const { ws } = useWork();
  const [problem, setProblem] = useState("");

  async function leave() {
    setProblem("");
    try {
      await signOut();
    } catch (e) {
      setProblem(say(e));
    }
  }
  const sure = (title: string, text: string, go: string, fn: () => void) => Alert.alert(title, text, [{ text: "Cancel", style: "cancel" }, { text: go, style: "destructive", onPress: fn }]);

  return (
    <Ground tone="sand" below={c.group}>
    <ScrollView contentContainerStyle={{ flexGrow: 1 }}>
      <View style={{ paddingTop: pad.top + 18, paddingLeft: 20, paddingBottom: 46, flexDirection: "row", alignItems: "center", backgroundColor: STAGES.sand.bg }}>
        <Dots tone="sand" />
        <T kind="display" accessibilityRole="header" maxFontSizeMultiplier={1.6} style={{ flex: 1, color: STAGES.sand.fg }}>Settings</T>
        <Figure name="faders" tone="sand" width={190} />
      </View>
      <View style={{ marginTop: -30, borderTopLeftRadius: 30, borderTopRightRadius: 30, borderCurve: "continuous", flexGrow: 1, backgroundColor: c.group, padding: 16, paddingTop: 26, paddingBottom: 110, gap: 24 }}>
      {problem ? <Note tone="bad">{problem}</Note> : null}
      <Group title="Workspace">
        {(workspaces ?? []).map((w, i) => <Row key={w.id} first={!i} title={w.name} sub={roleLabel(w.role)} right={w.id === ws.id ? <Icon name="check" size={18} color={c.link} /> : undefined} onPress={(workspaces?.length ?? 0) > 1 && w.id !== ws.id ? () => pick(w.id) : undefined} />)}
      </Group>
      <Group title="Account">
        <Row first title={session?.user.email ?? "Signed in"} />
        <Row title="Privacy policy" onPress={() => void WebBrowser.openBrowserAsync("https://morningtelos.com/privacy/")} />
        <Row title="Terms" onPress={() => void WebBrowser.openBrowserAsync("https://morningtelos.com/terms/")} />
        <Row title="Sign out" onPress={() => sure("Sign out?", "You can sign back in at any time.", "Sign out", () => void leave())} />
        <Row danger title="Delete account" onPress={() => router.push("/delete-account")} />
      </Group>
      </View>
    </ScrollView>
    </Ground>
  );
}
