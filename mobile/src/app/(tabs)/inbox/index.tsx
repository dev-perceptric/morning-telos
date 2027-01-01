import { ago } from "@web/home.ts";
import { labelName, LABELS, MAIL_APPS, MAIL_MESSAGES, type Label, type MailThread } from "@web/mail.ts";
import { router } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useInbox } from "@/lib/inbox";
import { useColors } from "@/lib/theme";
import { SendToast } from "@/ui/Toast";
import { Btn, Empty, Loading, Note, T, Tag } from "@/ui/kit";

const TONE: Partial<Record<Label, "clay" | "green">> = { reply: "clay", waiting: "clay", done: "green" };
type View_ = Label | "all";

export default function InboxList() {
  const c = useColors();
  const { box, threads, editor, error, note, checking, busy, check, connect } = useInbox();
  const [view, setView] = useState<View_>("reply");
  const [pulled, setPulled] = useState(false);
  const all = threads ?? [];
  const count = (id: Label) => all.filter((t) => t.label === id).length;
  const list = view === "all" ? all : all.filter((t) => t.label === view);
  const chips = [...LABELS.map((l) => ({ v: l.id as View_, t: l.name, n: count(l.id) })).filter((x) => x.n || x.v === "reply" || x.v === view), { v: "all" as View_, t: "All", n: all.length }];

  const messages = (
    <>
      {note ? <Note tone="good">{note}</Note> : null}
      {error ? <Note tone="bad">{error}</Note> : null}
    </>
  );
  if (box === undefined) return error ? <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={false} onRefresh={() => void check()} />}>{messages}</ScrollView> : <Loading />;
  if (box === null)
    return (
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={s.pad}>
        {messages}
        <Empty icon="tray" title="Connect your inbox">{editor ? "Telos sorts new email with labels and writes replies that sound like you. Nothing goes out until you press Send." : MAIL_MESSAGES.adminsOnly}</Empty>
        {editor ? (
          <>
            {MAIL_APPS.map((a) => <Btn key={a.id} kind={a.id === "gmail" ? "main" : "plain"} disabled={busy} onPress={() => void connect(a.id)}>{`Connect ${a.name}`}</Btn>)}
            <T kind="small" tone="mute" style={{ textAlign: "center" }}>Nobody else in your workspace can see your email.</T>
          </>
        ) : null}
      </ScrollView>
    );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <FlatList
        data={list}
        keyExtractor={(t) => t.id}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: 96 }}
        refreshControl={
          <RefreshControl
            refreshing={pulled}
            onRefresh={async () => {
              setPulled(true);
              await check();
              setPulled(false);
            }}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: 12, paddingBottom: 8 }}>
            {note || error ? <View style={s.side}>{messages}</View> : null}
            {box.last_error ? (
              <View style={s.side}>
                <Note tone="warn">
                  <T kind="sub">{box.last_error}</T>
                  {box.status === "reconnect" && editor ? <Btn small disabled={busy} onPress={() => void connect(box.toolkit)}>Connect again</Btn> : null}
                </Note>
              </View>
            ) : null}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
              {chips.map((x) => {
                const on = view === x.v;
                return (
                  <Pressable key={x.v} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${x.t}, ${x.n}`} onPress={() => setView(x.v)} style={[s.chip, { backgroundColor: on ? c.ink : c.sunk }]}>
                    <T kind="sub" tone={on ? "onInk" : "ink"} style={{ fontWeight: "600" }}>{x.t}</T>
                    <T kind="sub" tone={on ? "onInk" : "mute"}>{String(x.n)}</T>
                  </Pressable>
                );
              })}
            </ScrollView>
            <T kind="small" tone="mute" style={s.side} accessibilityLiveRegion="polite">{checking ? "Checking for new email" : box.synced_at ? `Checked ${ago(box.synced_at) === "now" ? "just now" : `${ago(box.synced_at)} ago`}` : "Not checked yet"}</T>
          </View>
        }
        renderItem={({ item }) => <Mail t={item} tagged={view === "all" || item.draft_state === "ready"} />}
        ListEmptyComponent={
          threads ? (
            <Empty icon="check" title={view === "reply" && box.synced_at ? "Nobody is waiting on you" : "Nothing here yet"}>{box.synced_at ? "New email shows up here by itself." : box.status === "active" ? "We're reading your last few days of email. It usually takes a few minutes." : "Connect your inbox again to see new email."}</Empty>
          ) : (
            <Loading />
          )
        }
      />
      <SendToast />
    </View>
  );
}

function Mail({ t, tagged }: { t: MailThread; tagged: boolean }) {
  const c = useColors();
  const ready = t.draft_state === "ready" && t.label === "reply";
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: "/inbox/[id]", params: { id: t.id } })} style={({ pressed }) => [s.mail, { borderTopColor: c.line, backgroundColor: pressed ? c.sunk : undefined }]}>
      <View style={s.top}>
        <T kind="strong" numberOfLines={1} style={{ flex: 1 }}>{t.person_name || t.person_email}</T>
        <T kind="small" tone="mute">{ago(t.last_at)}</T>
      </View>
      <T kind="sub" numberOfLines={1}>{t.subject || "(No subject)"}</T>
      {t.summary ? <T kind="sub" tone="mute" numberOfLines={2}>{t.summary}</T> : null}
      {tagged ? <View style={{ paddingTop: 4 }}><Tag tone={ready ? "green" : (TONE[t.label] ?? "plain")}>{ready ? "Reply ready" : labelName(t.label)}</Tag></View> : null}
    </Pressable>
  );
}

const s = StyleSheet.create({
  pad: { padding: 20, gap: 12 },
  side: { paddingHorizontal: 20 },
  chips: { paddingHorizontal: 20, gap: 8 },
  chip: { minHeight: 44, borderRadius: 22, paddingHorizontal: 16, flexDirection: "row", gap: 6, alignItems: "center" },
  mail: { paddingHorizontal: 20, paddingVertical: 14, gap: 3, borderTopWidth: StyleSheet.hairlineWidth },
  top: { flexDirection: "row", alignItems: "baseline", gap: 12 },
});
