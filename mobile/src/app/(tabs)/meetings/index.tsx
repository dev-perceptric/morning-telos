import { MEETING_COLUMNS, type Meeting } from "@web/meetingNotes.ts";
import { meetingMeta, summarySnippet } from "@web/meetingView.ts";
import { can } from "@web/workspace.ts";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useWork } from "@/lib/app";
import { waiting, type Recording } from "@/lib/recordings";
import { sb } from "@/lib/supabase";
import { useColors } from "@/lib/theme";
import { Btn, Empty, Loading, Note, T } from "@/ui/kit";

const LIMIT = 100;
export default function Meetings() {
  const c = useColors();
  const pad = useSafeAreaInsets();
  const { ws, userId } = useWork();
  const [rows, setRows] = useState<Meeting[] | null>(null);
  const [unsent, setUnsent] = useState<Recording | null>(null);
  const [error, setError] = useState("");
  const [pulled, setPulled] = useState(false);
  const editor = can(ws.role, "approve");

  const load = useCallback(async () => {
    setUnsent(await waiting(userId, ws.id).catch(() => null));
    const { data, error: e } = await sb.from("meetings").select(MEETING_COLUMNS).eq("workspace_id", ws.id).order("created_at", { ascending: false }).limit(LIMIT);
    setError(e ? "We couldn't load your meetings. Pull down to try again." : "");
    if (!e) setRows((data ?? []) as Meeting[]);
  }, [ws.id, userId]);
  useFocusEffect(useCallback(() => void load(), [load]));

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <FlatList
        data={rows ?? []}
        keyExtractor={(m) => m.id}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: 180 }}
        refreshControl={<RefreshControl refreshing={pulled} onRefresh={async () => {
          setPulled(true);
          await load();
          setPulled(false);
        }} />}
        ListHeaderComponent={
          <View style={s.head}>
            {error ? <Note tone="bad">{error}</Note> : null}
            {unsent ? (
              <Note tone="warn">
                <T kind="sub">{`${unsent.title || "A recording"} is waiting on this phone. Its notes aren't written yet.`}</T>
                <Btn small onPress={() => router.push({ pathname: "/record", params: { saved: "1" } })}>Finish it</Btn>
              </Note>
            ) : null}
          </View>
        }
        renderItem={({ item }) => (
          <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: "/meetings/[id]", params: { id: item.id } })} style={({ pressed }) => [s.row, { borderTopColor: c.line, backgroundColor: pressed ? c.sunk : undefined }]}>
            <T kind="strong">{item.title}</T>
            <T kind="small" tone="mute">{meetingMeta(item)}</T>
            <T kind="sub" tone="mute" numberOfLines={2}>{summarySnippet(item.summary)}</T>
          </Pressable>
        )}
        ListEmptyComponent={rows ? <Empty icon="person" title="No meetings yet">Record one in person and Telos writes the notes, the to-dos and a follow-up email.</Empty> : error ? undefined : <Loading />}
      />
      {editor ? <View style={[s.record, { bottom: pad.bottom + 62 }]}><Btn kind="main" icon="mic" onPress={() => router.push(unsent ? { pathname: "/record", params: { saved: "1" } } : "/record")}>{unsent ? "Finish your recording" : "Record a meeting"}</Btn></View> : null}
    </View>
  );
}
const s = StyleSheet.create({
  head: { paddingHorizontal: 20, paddingBottom: 8, gap: 12 },
  row: { paddingHorizontal: 20, paddingVertical: 14, gap: 4, borderTopWidth: StyleSheet.hairlineWidth },
  record: { position: "absolute", left: 20, right: 20 },
});
