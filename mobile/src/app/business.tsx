// A new person with no workspace yet names their business, as on the web (create_workspace).
import { cleanWebsite } from "@web/signup.ts";
import { router } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApp } from "@/lib/app";
import { say } from "@/lib/api";
import { sb } from "@/lib/supabase";
import { useColors } from "@/lib/theme";
import { Btn, Field, Note, T } from "@/ui/kit";

export default function Business() {
  const c = useColors();
  const pad = useSafeAreaInsets();
  const { reload, signOut } = useApp();
  const [name, setName] = useState("");
  const [site, setSite] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function save() {
    setBusy(true);
    setProblem("");
    try {
      const { error } = await sb.rpc("create_workspace", { p_name: name.trim(), p_website: cleanWebsite(site) || null, p_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      if (error) throw error;
      await reload();
    } catch (e) {
      setProblem(say(e, "That didn't save. Try again."));
    }
    setBusy(false);
  }
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 24, paddingTop: pad.top + 24, paddingBottom: pad.bottom + 24, gap: 24 }}>
        <View style={{ gap: 8 }}>
          <T kind="title" accessibilityRole="header">What&apos;s your business called?</T>
          <T tone="mute">Telos uses it in the replies it writes for you.</T>
        </View>
        {problem ? <Note tone="bad">{problem}</Note> : null}
        <Field label="Business name" value={name} onChangeText={setName} maxLength={120} textContentType="organizationName" autoFocus />
        <Field label="Website (optional)" value={site} onChangeText={setSite} keyboardType="url" autoCapitalize="none" autoCorrect={false} placeholder="yourbusiness.com" hint="Telos reads it to learn what you do." />
        <Btn kind="main" busy={busy} disabled={!name.trim()} onPress={save}>Continue</Btn>
        <Btn kind="quiet" onPress={() => void signOut()}>Sign out</Btn>
        <Btn kind="quiet" onPress={() => router.push("/delete-account")}>Delete my account</Btn>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
