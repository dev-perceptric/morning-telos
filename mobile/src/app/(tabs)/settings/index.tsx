import { MAIL_APPS } from "@web/mail.ts";
import { roleLabel } from "@web/workspace.ts";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useState } from "react";
import { Alert, AppState, Linking, ScrollView, Switch, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { alertState, forgetPhone, turnOn, type AlertState } from "@/lib/alerts";
import { say } from "@/lib/api";
import { useApp, useWork } from "@/lib/app";
import { useInbox } from "@/lib/inbox";
import { STAGES, useColors } from "@/lib/theme";
import { Figure } from "@/ui/Figure";
import { Dots, Ground } from "@/ui/Stage";
import { Group, Icon, Note, Row, T } from "@/ui/kit";

export default function Settings() {
  const c = useColors();
  const pad = useSafeAreaInsets();
  /** A switch sets the drawing going too. */
  const [nudge, setNudge] = useState(0);
  const { session, workspaces, pick, signOut } = useApp();
  const { ws } = useWork();
  const { box, editor, busy, change, disconnect, connect, error, note } = useInbox();
  const [alerts, setAlerts] = useState<AlertState>("off");
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);

  // Read again on the way back from the phone's own Settings.
  useEffect(() => {
    const read = () => void alertState().then(setAlerts, () => {});
    read();
    const sub = AppState.addEventListener("change", (x) => x === "active" && read());
    return () => sub.remove();
  }, []);

  async function setAlert(on: boolean) {
    setSaving(true);
    setProblem("");
    try {
      if (on) setAlerts(await turnOn());
      else {
        await forgetPhone();
        setAlerts("off");
      }
    } catch (e) {
      setProblem(say(e));
    }
    setSaving(false);
  }
  const sure = (title: string, text: string, go: string, fn: () => void) => Alert.alert(title, text, [{ text: "Cancel", style: "cancel" }, { text: go, style: "destructive", onPress: fn }]);

  return (
    <Ground tone="sand" below={c.group}>
    <ScrollView contentContainerStyle={{ flexGrow: 1 }}>
      <View style={{ paddingTop: pad.top + 18, paddingLeft: 20, paddingBottom: 46, flexDirection: "row", alignItems: "center", backgroundColor: STAGES.sand.bg }}>
        <Dots tone="sand" />
        <T kind="display" accessibilityRole="header" maxFontSizeMultiplier={1.6} style={{ flex: 1, color: STAGES.sand.fg }}>Set it your way</T>
        <Figure name="faders" tone="sand" width={190} replay={nudge} />
      </View>
      <View style={{ marginTop: -30, borderTopLeftRadius: 30, borderTopRightRadius: 30, borderCurve: "continuous", flexGrow: 1, backgroundColor: c.group, padding: 16, paddingTop: 26, paddingBottom: 110, gap: 24 }}>
      {error || problem ? <Note tone="bad">{error || problem}</Note> : null}
      {note ? <Note tone="good">{note}</Note> : null}
      {box ? (
        <Group title="Your inbox" foot="Drafts wait in the email thread. Nothing goes out until you press Send.">
          <Row first title={MAIL_APPS.find((a) => a.id === box.toolkit)?.name ?? "Inbox"} sub={box.address ?? undefined} />
          <Row title="Sort new email" right={<Switch trackColor={{ true: c.clay }} accessibilityLabel="Sort new email" disabled={busy || !editor} value={box.organize} onValueChange={(organize) => (setNudge((n) => n + 1), void change({ organize }))} />} />
          <Row title="Write reply drafts" right={<Switch trackColor={{ true: c.clay }} accessibilityLabel="Write reply drafts" disabled={busy || !editor} value={box.drafts} onValueChange={(drafts) => (setNudge((n) => n + 1), void change({ drafts }))} />} />
          <Row danger title="Disconnect inbox" onPress={() => sure("Disconnect your inbox?", "Telos stops reading it. The labels and drafts already in it stay there.", "Disconnect", () => void disconnect())} />
        </Group>
      ) : box === null && editor ? (
        <Group title="Your inbox">{MAIL_APPS.map((a, i) => <Row key={a.id} first={!i} title={`Connect ${a.name}`} onPress={() => void connect(a.id)} />)}</Group>
      ) : null}
      <Group title="Alerts" foot={alerts === "blocked" ? "Alerts are off for Morning Telos in your phone's Settings." : "You hear from Telos when a reply is ready to check. Newsletters and receipts stay silent."}>
        {alerts === "blocked" ? <Row first title="Turn on in Settings" onPress={() => void Linking.openSettings()} /> : <Row first title="A reply is ready" right={<Switch trackColor={{ true: c.clay }} accessibilityLabel="A reply is ready" disabled={saving} value={alerts === "on"} onValueChange={(v) => (setNudge((n) => n + 1), void setAlert(v))} />} />}
      </Group>
      <Group title="Workspace">
        {(workspaces ?? []).map((w, i) => <Row key={w.id} first={!i} title={w.name} sub={roleLabel(w.role)} right={w.id === ws.id ? <Icon name="check" size={18} color={c.link} /> : undefined} onPress={(workspaces?.length ?? 0) > 1 && w.id !== ws.id ? () => pick(w.id) : undefined} />)}
      </Group>
      <Group title="Account">
        <Row first title={session?.user.email ?? "Signed in"} />
        <Row title="Privacy policy" onPress={() => void WebBrowser.openBrowserAsync("https://morningtelos.com/privacy/")} />
        <Row title="Terms" onPress={() => void WebBrowser.openBrowserAsync("https://morningtelos.com/terms/")} />
        <Row title="Sign out" onPress={() => sure("Sign out?", "You can sign back in any time.", "Sign out", () => void signOut())} />
        <Row danger title="Delete account" onPress={() => router.push("/delete-account")} />
      </Group>
      </View>
    </ScrollView>
    </Ground>
  );
}
