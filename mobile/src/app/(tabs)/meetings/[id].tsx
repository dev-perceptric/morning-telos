import { MEETING_COLUMNS, type Meeting } from "@web/meetingNotes.ts";
import { FOLLOW_UP_WORDS, followUpState, todoLine } from "@web/meetingView.ts";
import { Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ScrollView, Share, View } from "react-native";
import { say } from "@/lib/api";
import { dayOf } from "@/lib/clock";
import { useWork } from "@/lib/app";
import { oneAsk, type Ask } from "@/lib/approvals";
import { sb } from "@/lib/supabase";
import { useColors } from "@/lib/theme";
import { Markdown } from "@/ui/Markdown";
import { Review } from "@/ui/Review";
import { Btn, Card, Empty, Face, IconButton, Loading, T } from "@/ui/kit";

export default function Notes() {
  const c = useColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { ws } = useWork();
  const [m, setM] = useState<Meeting | null | undefined>(undefined);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [problem, setProblem] = useState("");
  const load = useCallback(async () => {
    setProblem("");
    try {
      const { data, error } = await sb.from("meetings").select(MEETING_COLUMNS).eq("workspace_id", ws.id).eq("id", id).maybeSingle();
      if (error) throw new Error("We couldn't open these notes. Try again.");
      const got = data as Meeting | null;
      setAsk(got?.follow_up_approval ? await oneAsk(ws.id, got.follow_up_approval) : null);
      setM(got);
    } catch (e) {
      setProblem(say(e));
    }
  }, [ws.id, id]);
  useEffect(() => void load(), [load]);

  if (problem) return <Empty title="Something went wrong" action={<Btn onPress={() => void load()}>Try again</Btn>}>{problem}</Empty>;
  if (m === undefined) return <Loading />;
  if (m === null) return <Empty title="These notes are no longer available" />;
  const words = [m.title, m.summary, m.todos.map((t) => `- ${todoLine(t)}`).join("\n"), m.notes].filter(Boolean).join("\n\n");
  const state = followUpState(m, ask?.status);
  return (
    <>
      <Stack.Screen options={{ headerRight: () => <IconButton name="share" label="Share notes" color={c.link} onPress={() => void Share.share({ message: words }).catch(() => {})} /> }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentContainerStyle={{ padding: 20, paddingTop: 4, paddingBottom: 48, gap: 30 }}>
        <View style={{ gap: 6 }}>
          <T kind="title" accessibilityRole="header" selectable>{m.title}</T>
          <T kind="small" tone="mute">{new Date(m.started_at ?? m.created_at).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</T>
        </View>
        {m.summary ? <T selectable>{m.summary}</T> : null}
        {m.todos.length ? (
          <View style={{ gap: 16 }}>
            <T kind="heading" accessibilityRole="header">Action items</T>
            {m.todos.map((t, i) => (
              <View key={i} style={{ flexDirection: "row", gap: 12 }}>
                <Face name={t.who ?? t.text} id={t.who ?? "?"} size={34} />
                <View style={{ flex: 1, paddingTop: t.who || t.due ? 0 : 5 }}>
                  <T selectable>{t.text}</T>
                  {t.who || t.due ? <T kind="small" tone="mute">{[t.who, t.due ? `by ${Object.values(dayOf(`${t.due}T12:00:00`)).reverse().join(" ")}` : null].filter(Boolean).join(", ")}</T> : null}
                </View>
              </View>
            ))}
          </View>
        ) : null}
        <View style={{ gap: 10 }}>
          <T kind="heading" accessibilityRole="header">Follow-up email</T>
          {ask && ask.status === "pending" ? (
            <Review ask={ask} onDecided={() => void load()} />
          ) : (
            <>
              <T kind="sub" tone="mute">{FOLLOW_UP_WORDS[state]}</T>
              {m.follow_up ? (
                <Card>
                  <T kind="strong" selectable>{m.follow_up.subject}</T>
                  <T selectable>{m.follow_up.body}</T>
                </Card>
              ) : null}
            </>
          )}
        </View>
        {m.notes ? (
          <View style={{ gap: 10 }}>
            <T kind="heading" accessibilityRole="header">Notes</T>
            <Markdown text={m.notes} />
          </View>
        ) : null}
      </ScrollView>
    </>
  );
}
