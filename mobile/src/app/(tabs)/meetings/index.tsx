import { MEETING_COLUMNS, type Meeting } from "@web/meetingNotes.ts";
import { summarySnippet } from "@web/meetingView.ts";
import { can } from "@web/workspace.ts";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useWork } from "@/lib/app";
import { waiting, type Recording } from "@/lib/recordings";
import { sb } from "@/lib/supabase";
import { dayOf } from "@/lib/clock";
import { STAGES, useColors } from "@/lib/theme";
import { Figure } from "@/ui/Figure";
import { Ground, Stage, StageBtn } from "@/ui/Stage";
import { Btn, Empty, Loading, Note, T, Tag } from "@/ui/kit";

const LIMIT = 100;
export default function Meetings() {
  const c = useColors();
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
    <Ground tone="mint">
      <FlatList
        data={rows ?? []}
        keyExtractor={(m) => m.id}
        contentContainerStyle={{ flexGrow: 1, paddingBottom: 110 }}
        ListFooterComponentStyle={{ flex: 1, backgroundColor: c.bg }}
        ListFooterComponent={<View />}
        refreshControl={<RefreshControl tintColor={STAGES.mint.fg} refreshing={pulled} onRefresh={async () => {
          setPulled(true);
          await load();
          setPulled(false);
        }} />}
        ListHeaderComponent={
          <View>
            <Stage tone="mint" title="Meeting notes, written for you">
              <View style={{ alignItems: "center" }}><Figure name="table" tone="mint" width={290} zoom={1.3} /></View>
              {editor ? <View style={s.record}><StageBtn icon="mic" onPress={() => router.push(unsent ? { pathname: "/record", params: { saved: "1" } } : "/record")}>{unsent ? "Finish your notes" : "Record a meeting"}</StageBtn></View> : null}
            </Stage>
            <View style={[s.head, { backgroundColor: c.bg }]}>
            {error ? <Note tone="bad">{error}</Note> : null}
            {unsent ? (
              <Note tone="warn">
                <T kind="sub">{`${unsent.title || "A recording"} is saved on this phone. Its notes haven't been written yet.`}</T>
                <Btn small onPress={() => router.push({ pathname: "/record", params: { saved: "1" } })}>Finish notes</Btn>
              </Note>
            ) : null}
            </View>
          </View>
        }
        renderItem={({ item }) => (
          <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: "/meetings/[id]", params: { id: item.id } })} style={({ pressed }) => [s.row, { backgroundColor: pressed ? c.sunk : c.bg }]}>
            <Day at={item.started_at ?? item.created_at} />
            <View style={{ flex: 1, gap: 3 }}>
              <T kind="strong">{item.title}</T>
              <T kind="sub" tone="mute" numberOfLines={2}>{summarySnippet(item.summary)}</T>
              {item.todos.length ? <View style={{ paddingTop: 5 }}><Tag tone="green">{item.todos.length === 1 ? "1 action item" : `${item.todos.length} action items`}</Tag></View> : null}
            </View>
          </Pressable>
        )}
        ListEmptyComponent={rows ? <View style={{ backgroundColor: c.bg }}><Empty title="No meetings yet">Record a meeting and Telos prepares the notes, action items and a follow-up email.</Empty></View> : error ? undefined : <View style={{ backgroundColor: c.bg }}><Loading /></View>}
      />
    </Ground>
  );
}
function Day({ at }: { at: string }) {
  const c = useColors();
  const { day, month } = dayOf(at);
  return (
    <View accessible accessibilityLabel={`${month} ${day}`} style={[s.day, { borderColor: c.line }]}>
      <T kind="heading" maxFontSizeMultiplier={1.2}>{day}</T>
      <T kind="small" tone="mute" maxFontSizeMultiplier={1.2}>{month}</T>
    </View>
  );
}
const s = StyleSheet.create({
  head: { paddingHorizontal: 20, paddingBottom: 8, gap: 12 },
  row: { paddingHorizontal: 20, paddingVertical: 13, gap: 14, flexDirection: "row" },
  record: { paddingHorizontal: 20, paddingBottom: 18 },
  day: { width: 54, height: 60, borderRadius: 18, borderCurve: "continuous", borderWidth: 1, alignItems: "center", justifyContent: "center" },
});
