import { MAIL_APPS } from "@web/mail.ts";
import { roleLabel } from "@web/workspace.ts";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useState } from "react";
import { Alert, AppState, Linking, ScrollView, Switch } from "react-native";
import { alertState, forgetPhone, turnOn, type AlertState } from "@/lib/alerts";
import { say } from "@/lib/api";
import { useApp, useWork } from "@/lib/app";
import { useInbox } from "@/lib/inbox";
import { useColors } from "@/lib/theme";
import { Group, Icon, Note, Row } from "@/ui/kit";

export default function Settings() {
  const c = useColors();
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
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: c.group }} contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 24 }}>
      {error || problem ? <Note tone="bad">{error || problem}</Note> : null}
      {note ? <Note tone="good">{note}</Note> : null}
      {box ? (
        <Group title="YOUR INBOX" foot="Drafts wait in the email thread. Nothing goes out until you press Send.">
          <Row first title={MAIL_APPS.find((a) => a.id === box.toolkit)?.name ?? "Inbox"} sub={box.address ?? undefined} />
          <Row title="Sort new email" right={<Switch accessibilityLabel="Sort new email" disabled={busy || !editor} value={box.organize} onValueChange={(organize) => void change({ organize })} />} />
          <Row title="Write reply drafts" right={<Switch accessibilityLabel="Write reply drafts" disabled={busy || !editor} value={box.drafts} onValueChange={(drafts) => void change({ drafts })} />} />
          <Row danger title="Disconnect inbox" onPress={() => sure("Disconnect your inbox?", "Telos stops reading it. The labels and drafts already in it stay there.", "Disconnect", () => void disconnect())} />
        </Group>
      ) : box === null && editor ? (
        <Group title="YOUR INBOX">{MAIL_APPS.map((a, i) => <Row key={a.id} first={!i} title={`Connect ${a.name}`} onPress={() => void connect(a.id)} />)}</Group>
      ) : null}
      <Group title="ALERTS" foot={alerts === "blocked" ? "Alerts are off for Morning Telos in your phone's Settings." : "You hear from Telos when a reply is ready to check. Newsletters and receipts stay silent."}>
        {alerts === "blocked" ? <Row first title="Turn on in Settings" onPress={() => void Linking.openSettings()} /> : <Row first title="A reply is ready" right={<Switch accessibilityLabel="A reply is ready" disabled={saving} value={alerts === "on"} onValueChange={(v) => void setAlert(v)} />} />}
      </Group>
      <Group title="WORKSPACE">
        {(workspaces ?? []).map((w, i) => <Row key={w.id} first={!i} title={w.name} sub={roleLabel(w.role)} right={w.id === ws.id ? <Icon name="check" size={18} color={c.link} /> : undefined} onPress={(workspaces?.length ?? 0) > 1 && w.id !== ws.id ? () => pick(w.id) : undefined} />)}
      </Group>
      <Group title="ACCOUNT">
        <Row first title={session?.user.email ?? "Signed in"} />
        <Row title="Privacy policy" onPress={() => void WebBrowser.openBrowserAsync("https://morningtelos.com/privacy/")} />
        <Row title="Terms" onPress={() => void WebBrowser.openBrowserAsync("https://morningtelos.com/terms/")} />
        <Row title="Sign out" onPress={() => sure("Sign out?", "You can sign back in any time.", "Sign out", () => void signOut())} />
        <Row danger title="Delete account" onPress={() => router.push("/delete-account")} />
      </Group>
    </ScrollView>
  );
}
