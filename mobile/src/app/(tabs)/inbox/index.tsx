import { ago } from "@web/home.ts";
import { labelName, LABELS, MAIL_APPS, MAIL_MESSAGES, type Label, type MailThread } from "@web/mail.ts";
import { router } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useInbox } from "@/lib/inbox";
import { firstName, inboxTitle } from "@/lib/people";
import { MOST } from "@/figures/hairline";
import { font, STAGES, useColors } from "@/lib/theme";
import { Figure } from "@/ui/Figure";
import { Ground, Stage } from "@/ui/Stage";
import { Tray } from "@/ui/Tray";
import { SendToast } from "@/ui/Toast";
import { Btn, Empty, Face, Icon, Loading, Note, T, Tag } from "@/ui/kit";

const open = (t: MailThread) => router.push({ pathname: "/inbox/[id]", params: { id: t.id } });
const TONE: Partial<Record<Label, "clay" | "green">> = { reply: "clay", waiting: "clay", done: "green" };
type View_ = Label | "all";

export default function InboxList() {
  const c = useColors();
  const { box, threads, editor, error, failed, note, checking, busy, check, connect } = useInbox();
  const [view, setView] = useState<View_>("all");
  const [pulled, setPulled] = useState(false);
  const [trying, setTrying] = useState(false);
  async function tryAgain() {
    setTrying(true);
    await check();
    setTrying(false);
  }
  const all = threads ?? [];
  const count = (id: Label) => all.filter((t) => t.label === id).length;
  const list = view === "all" ? all : all.filter((t) => t.label === view);
  const chips = [...LABELS.map((l) => ({ v: l.id as View_, t: l.name, n: count(l.id) })).filter((x) => x.n || x.v === view)];
  const shown = [{ v: "all" as View_, t: "All", n: all.length }, ...chips];
  const waiting = all.filter((t) => t.label === "reply");

  const messages = (
    <>
      {note ? <Note tone="good">{note}</Note> : null}
      {error ? (
        <Note tone="bad">
          <T kind="sub">{error}</T>
          {failed ? <Btn small busy={trying} onPress={() => void tryAgain()}>Try again</Btn> : null}
        </Note>
      ) : null}
    </>
  );
  if (box === undefined)
    return (
      <Ground tone="clay">
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} refreshControl={<RefreshControl refreshing={false} onRefresh={() => void check()} />}>
          <Stage tone="clay" title={failed ? inboxTitle(0, failed) : "Loading your inbox"}><View style={s.hero}><Figure name="mailbox" width={300} plays={failed ? 0 : 6} /></View></Stage>
          <View style={[s.pad, { flex: 1, backgroundColor: c.bg }]}>{error ? messages : null}</View>
        </ScrollView>
      </Ground>
    );
  if (box === null)
    return (
      <Ground tone="clay">
        <ScrollView contentContainerStyle={{ flexGrow: 1 }}>
          <Stage tone="clay" title="Connect your inbox" sub={editor ? "Telos sorts new email and drafts replies in your writing style." : MAIL_MESSAGES.adminsOnly}><View style={s.hero}><Figure name="mailbox" width={320} plays={4} /></View></Stage>
          <View style={[s.pad, { flex: 1, backgroundColor: c.bg }]}>
            {messages}
            {editor ? (
              <>
                {MAIL_APPS.map((a) => <Btn key={a.id} kind={a.id === "gmail" ? "main" : "plain"} disabled={busy} onPress={() => void connect(a.id)}>{`Connect ${a.name}`}</Btn>)}
                <T kind="small" tone="mute" style={{ textAlign: "center", paddingTop: 4 }}>Nothing is sent until you press Send. Nobody else in your workspace can see your email.</T>
              </>
            ) : null}
          </View>
        </ScrollView>
      </Ground>
    );

  return (
    <Ground tone="clay">
      <FlatList
        data={list}
        keyExtractor={(t) => t.id}
        contentContainerStyle={{ flexGrow: 1, paddingBottom: 140 }}
        ListFooterComponentStyle={{ flex: 1, backgroundColor: c.bg }}
        ListFooterComponent={<View />}
        refreshControl={
          <RefreshControl
            refreshing={pulled}
            tintColor={STAGES.clay.fg}
            onRefresh={async () => {
              setPulled(true);
              await check();
              setPulled(false);
            }}
          />
        }
        ListHeaderComponent={
          <View>
            {threads ? <Waiting key={waiting.slice(0, MOST).map((t) => t.id).join()} threads={waiting} failed={failed} checked={checking ? "Checking for new email" : box.synced_at ? `Checked ${ago(box.synced_at) === "now" ? "just now" : `${ago(box.synced_at)} ago`}` : "Not checked yet"} /> : <Stage tone="clay" title={failed ? inboxTitle(0, failed) : "Loading your inbox"}><View style={s.hero}><Figure name="mailbox" width={300} plays={6} /></View></Stage>}
            <View style={{ gap: 12, paddingBottom: 8, backgroundColor: c.bg }}>
            {note || error ? <View style={s.side}>{messages}</View> : null}
            {box.last_error ? (
              <View style={s.side}>
                <Note tone="warn">
                  <T kind="sub">{box.last_error}</T>
                  {box.status === "reconnect" && editor ? <Btn small disabled={busy} onPress={() => void connect(box.toolkit)}>Reconnect</Btn> : null}
                </Note>
              </View>
            ) : null}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
              {shown.map((x) => {
                const on = view === x.v;
                return (
                  <Pressable key={x.v} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${x.t}, ${x.n}`} onPress={() => setView(x.v)} style={[s.chip, { backgroundColor: on ? c.ink : c.sunk }]}>
                    <T kind="sub" tone={on ? "onInk" : "ink"} style={{ fontFamily: font.medium }}>{x.t}</T>
                    <T kind="sub" tone={on ? "onInk" : "mute"}>{String(x.n)}</T>
                  </Pressable>
                );
              })}
            </ScrollView>
            </View>
          </View>
        }
        renderItem={({ item }) => <Mail t={item} tagged={view === "all"} />}
        ListEmptyComponent={
          threads ? (
            <View style={{ backgroundColor: c.bg }}><Empty title="No emails here">{box.synced_at ? "New email appears here automatically." : box.status === "active" ? "Telos is reading your last few days of email. This usually takes a few minutes." : "Reconnect your inbox to see new email."}</Empty></View>
          ) : failed ? undefined : (
            <View style={{ backgroundColor: c.bg }}><Loading /></View>
          )
        }
      />
      <SendToast />
    </Ground>
  );
}

/** Who is waiting, as a headline and a tray of their emails to flip through. */
function Waiting({ threads, checked, failed }: { threads: MailThread[]; checked: string; failed: boolean }) {
  const { width } = useWindowDimensions();
  const [active, setActive] = useState(0);
  const g = STAGES.clay;
  const top = threads.slice(0, MOST);
  const t = top[active];
  const title = inboxTitle(threads.length, failed);
  if (!t) return <Stage tone="clay" title={title} sub={failed ? `${checked}.` : `No emails need a reply. ${checked}.`}><View style={s.hero}><Figure name="sprout" width={290} /></View></Stage>;
  const ready = t.draft_state === "ready";
  return (
    <Stage tone="clay" title={title} sub={checked} marks={false}>
      <View style={{ marginTop: 4 }}><Tray width={width} active={active} onPick={setActive} onOpen={() => open(t)} cards={top.map((x) => ({ id: x.id, name: firstName(x.person_name || x.person_email), ready: x.draft_state === "ready" }))} /></View>
      <Pressable accessibilityRole="button" accessibilityLabel={`${ready ? "Review the reply to" : "Open the email from"} ${t.person_name || t.person_email}`} onPress={() => open(t)} style={({ pressed }) => [s.pulled, { transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
        <View style={{ flex: 1, gap: 1 }}>
          <T kind="strong" numberOfLines={1} style={{ color: g.fg }}>{t.person_name || t.person_email}</T>
          <T kind="sub" numberOfLines={2} style={{ color: g.sub, minHeight: 42 }}>{t.summary || t.subject}</T>
        </View>
        <View style={[s.go, { backgroundColor: g.fg }]}>
          <T kind="sub" style={{ color: ready ? g.accent : "#fff", fontFamily: font.medium }}>{ready ? "Review reply" : "Open"}</T>
        </View>
      </Pressable>
    </Stage>
  );
}

function Mail({ t, tagged }: { t: MailThread; tagged: boolean }) {
  const c = useColors();
  const ready = t.draft_state === "ready" && t.label === "reply" && t.draft;
  return (
    <Pressable accessibilityRole="button" onPress={() => open(t)} style={({ pressed }) => [s.mail, { backgroundColor: pressed ? c.sunk : c.bg }]}>
      <Face name={t.person_name || t.person_email} id={t.person_email} />
      <View style={{ flex: 1, gap: 2 }}>
        <View style={s.top}>
          <T kind="strong" numberOfLines={1} style={{ flex: 1 }}>{t.person_name || t.person_email}</T>
          <T kind="small" tone="mute">{ago(t.last_at)}</T>
        </View>
        <T kind="sub" numberOfLines={1}>{t.subject || "(No subject)"}</T>
        {ready ? (
          <View style={[s.draft, { backgroundColor: STAGES.mint.bg }]}>
            <Icon name="spark" size={15} color={STAGES.mint.fg} />
            <T kind="sub" numberOfLines={1} style={{ flex: 1, color: STAGES.mint.fg }}>{t.draft!.replace(/\s+/g, " ")}</T>
          </View>
        ) : (
          <>
            {t.summary ? <T kind="sub" tone="mute" numberOfLines={2}>{t.summary}</T> : null}
            {tagged ? <View style={{ paddingTop: 5 }}><Tag tone={TONE[t.label] ?? "plain"}>{labelName(t.label)}</Tag></View> : null}
          </>
        )}
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  pad: { padding: 20, gap: 12 },
  side: { paddingHorizontal: 20 },
  chips: { paddingHorizontal: 20, gap: 8 },
  chip: { minHeight: 44, borderRadius: 22, paddingHorizontal: 16, flexDirection: "row", gap: 6, alignItems: "center" },
  hero: { alignItems: "center", paddingTop: 8 },
  pulled: { flexDirection: "row", alignItems: "center", gap: 14, marginHorizontal: 20, paddingTop: 10, paddingBottom: 18 },
  go: { minHeight: 46, borderRadius: 23, paddingHorizontal: 18, alignItems: "center", justifyContent: "center" },
  mail: { paddingHorizontal: 20, paddingVertical: 13, gap: 12, flexDirection: "row" },
  draft: { flexDirection: "row", alignItems: "center", gap: 7, alignSelf: "stretch", marginTop: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderTopLeftRadius: 4, borderCurve: "continuous" },
  top: { flexDirection: "row", alignItems: "baseline", gap: 12 },
});
