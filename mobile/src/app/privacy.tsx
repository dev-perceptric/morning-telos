// Said once, before anything is read: what goes to AI, and to whom. Apple asks for a clear yes (guideline 5.1.2).
import * as WebBrowser from "expo-web-browser";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApp } from "@/lib/app";
import { useColors } from "@/lib/theme";
import { Figure } from "@/ui/Figure";
import { Ground, Stage } from "@/ui/Stage";
import { Btn, Icon, T, type IconName } from "@/ui/kit";

const POINTS: { icon: IconName; title: string; text: string }[] = [
  { icon: "tray", title: "Your email", text: "If you connect an inbox, new email is sent to Claude, an AI made by Anthropic, to sort it and write drafts. We keep the subject, a one-line summary, the draft and a short note on how you write. We don't keep the email itself." },
  { icon: "mic", title: "Your meetings", text: "If you record one, Deepgram turns the sound into words and Claude writes the notes. We keep the notes. We don't keep the recording." },
  { icon: "spark", title: "Your chats", text: "What you write to Telos goes to Claude so it can answer." },
  { icon: "lock", title: "You stay in charge", text: "No email goes out until you press Send or approve it. Nobody else in your workspace can see your inbox." },
];

export default function Privacy() {
  const c = useColors();
  const pad = useSafeAreaInsets();
  const { agree, signOut } = useApp();
  return (
    <Ground tone="mint">
      <ScrollView contentContainerStyle={{ flexGrow: 1 }}>
        <Stage tone="mint" title="How Telos uses AI"><View style={{ alignItems: "center" }}><Figure name="gate" tone="mint" width={230} zoom={1.25} /></View></Stage>
        <View style={{ flexGrow: 1, backgroundColor: c.bg, paddingHorizontal: 24, paddingBottom: 24, gap: 24 }}>
        {POINTS.map((p) => (
          <View key={p.title} style={{ flexDirection: "row", gap: 14 }}>
            <View style={{ paddingTop: 2 }}><Icon name={p.icon} size={24} color={c.link} /></View>
            <View style={{ flex: 1, gap: 2 }}>
              <T kind="strong">{p.title}</T>
              <T kind="sub" tone="mute">{p.text}</T>
            </View>
          </View>
        ))}
        <T kind="sub" tone="link" accessibilityRole="link" onPress={() => void WebBrowser.openBrowserAsync("https://morningtelos.com/privacy/")}>Read the privacy policy</T>
        </View>
      </ScrollView>
      <View style={{ backgroundColor: c.bg, borderTopWidth: 1, borderTopColor: c.line, paddingHorizontal: 24, paddingTop: 14, paddingBottom: pad.bottom + 12, gap: 4 }}>
        <Btn kind="main" onPress={() => void agree()}>Agree and continue</Btn>
        <Btn kind="quiet" onPress={() => void signOut()}>Not now</Btn>
      </View>
    </Ground>
  );
}
