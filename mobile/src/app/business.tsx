// A new person with no workspace yet names their business, as on the web (create_workspace).
import { cleanWebsite } from "@web/signup.ts";
import { router } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApp } from "@/lib/app";
import { say } from "@/lib/api";
import { setUpOnce } from "@/lib/setup";
import { sb } from "@/lib/supabase";
import { useColors } from "@/lib/theme";
import { Figure } from "@/ui/Figure";
import { Ground, Stage } from "@/ui/Stage";
import { Btn, Field, Note } from "@/ui/kit";

export default function Business() {
  const c = useColors();
  const pad = useSafeAreaInsets();
  const { reload, signOut } = useApp();
  const [name, setName] = useState("");
  const [site, setSite] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [setUp] = useState(setUpOnce);
  async function save() {
    setBusy(true);
    setProblem("");
    try {
      await setUp(async () => {
        const { error } = await sb.rpc("create_workspace", { p_name: name.trim(), p_website: cleanWebsite(site) || null, p_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
        if (error) throw error;
      }, reload);
    } catch (e) {
      setProblem(say(e, "That didn't save. Try again."));
    }
    setBusy(false);
  }
  return (
    <Ground tone="sand">
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
        <Stage tone="sand" title="Set up your business" sub="Telos uses these details when it drafts replies for you."><View style={{ alignItems: "center" }}><Figure name="sprout" tone="sand" width={200} /></View></Stage>
        <View style={{ flexGrow: 1, backgroundColor: c.bg, paddingHorizontal: 24, paddingBottom: pad.bottom + 24, gap: 18 }}>
        {problem ? <Note tone="bad">{problem}</Note> : null}
        <Field label="Business name" value={name} onChangeText={setName} maxLength={120} textContentType="organizationName" />
        <Field label="Website (optional)" value={site} onChangeText={setSite} keyboardType="url" autoCapitalize="none" autoCorrect={false} placeholder="yourbusiness.com" hint="Telos reads your site to learn about your business." />
        <Btn kind="main" busy={busy} disabled={!name.trim()} onPress={save}>Continue</Btn>
        <Btn kind="quiet" onPress={() => void signOut()}>Sign out</Btn>
        <Btn kind="quiet" onPress={() => router.push("/delete-account")}>Delete my account</Btn>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
    </Ground>
  );
}
