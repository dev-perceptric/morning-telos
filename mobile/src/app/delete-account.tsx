// Deleting everything from the phone, which Apple asks for. A workspace the person owns goes first, by typing its name
// (POST /api/workspace/delete, the web's own route), then the account (POST /api/account/delete).
import { deleteConfirmMatches } from "@web/workspace.ts";
import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { callApi, say } from "@/lib/api";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApp, type Workspace } from "@/lib/app";
import { useColors } from "@/lib/theme";
import { Btn, Card, Field, Note, T } from "@/ui/kit";

const WORD = "DELETE";
export default function DeleteAccount() {
  const c = useColors();
  const pad = useSafeAreaInsets();
  const { workspaces, signOut, reload } = useApp();
  const [gone, setGone] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const owned = (workspaces ?? []).filter((w) => w.role === "owner" && !gone.includes(w.id));
  async function remove() {
    setBusy(true);
    setProblem("");
    try {
      await callApi("/api/account/delete", { confirm: WORD });
      await signOut();
    } catch (e) {
      setProblem(say(e));
    }
    setBusy(false);
  }
  // The list of workspaces is read again only on the way out, so this screen stays while they go one by one.
  async function close() {
    if (gone.length) await reload();
    router.replace("/");
  }
  return (
    <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" style={{ backgroundColor: c.group }} contentContainerStyle={{ padding: 20, paddingTop: pad.top + 8, paddingBottom: pad.bottom + 24, gap: 20 }}>
      <View style={{ flexDirection: "row" }}><Btn small kind="quiet" disabled={busy} onPress={() => void close()}>Cancel</Btn></View>
      <T kind="title" accessibilityRole="header">Delete account</T>
      <T tone="mute">{owned.length ? "You own the workspace below. It goes first, along with everything in it, for everyone who uses it. Its paid plan is canceled too." : "This deletes your sign-in, your connected inbox and your own settings for good. Work you did in someone else's workspace stays with them."}</T>
      {owned.length ? (
        owned.map((w) => <Owned key={w.id} w={w} onGone={() => setGone((g) => [...g, w.id])} />)
      ) : (
        <Card>
          <Field label={`Type ${WORD} to confirm`} value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} />
          {problem ? <Note tone="bad">{problem}</Note> : null}
          <Btn kind="danger" icon="trash" busy={busy} disabled={typed.trim() !== WORD} onPress={() => void remove()}>Delete my account</Btn>
        </Card>
      )}
    </ScrollView>
  );
}

function Owned({ w, onGone }: { w: Workspace; onGone: () => void }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function remove() {
    setBusy(true);
    setProblem("");
    try {
      await callApi("/api/workspace/delete", { workspaceId: w.id, confirm: typed });
      onGone();
    } catch (e) {
      setProblem(say(e));
      setBusy(false);
    }
  }
  return (
    <Card>
      <T kind="strong">{w.name}</T>
      <Field label={`Type ${w.name} to confirm`} value={typed} onChangeText={setTyped} autoCorrect={false} />
      {problem ? <Note tone="bad">{problem}</Note> : null}
      <Btn kind="danger" icon="trash" busy={busy} disabled={!deleteConfirmMatches(typed, w.name)} onPress={() => void remove()}>Delete this workspace</Btn>
    </Card>
  );
}
