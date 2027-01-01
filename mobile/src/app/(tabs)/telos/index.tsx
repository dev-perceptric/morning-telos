// Talk to Telos. Messages are read from the database as the person, and a reply streams from POST /api/chat.
// Ported from web/src/components/Chat.tsx.
import { storedCards, type Card } from "@web/cards.ts";
import { MAX_MESSAGE } from "@web/chat.ts";
import { IDLE, started, step, type Live } from "@web/liveReply.ts";
import { partialMarkdown } from "@web/markdown.ts";
import { can } from "@web/workspace.ts";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View, type ScrollViewInstance } from "react-native";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { say, streamChat } from "@/lib/api";
import { useWork } from "@/lib/app";
import { useWaiting } from "@/lib/approvals";
import { sb } from "@/lib/supabase";
import { STAGES, type as size, useColors } from "@/lib/theme";
import { Figure } from "@/ui/Figure";
import { Dots } from "@/ui/Stage";
import { useIsFocused } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { AnswerCard } from "@/ui/Cards";
import { Markdown } from "@/ui/Markdown";
import { Btn, Group, Icon, IconButton, Loading, Note, Row, T } from "@/ui/kit";

type Item = { key: string; who: "me" | "telos" | "note"; text: string; cards: Card[]; bad?: boolean };
type Saved = { id: number; role: string; content: string; meta: Record<string, unknown> | null };
const IDEAS = ["What should I prioritize today?", "Summarize my last meeting", "List my open action items"];
const TAB_BAR = 50;

const toItem = (m: Saved): Item => ({ key: String(m.id), who: m.role === "user" ? "me" : m.role === "note" ? "note" : "telos", text: m.content, cards: storedCards(m.meta), bad: Boolean(m.meta?.error) });

export default function Telos() {
  const { thread, n } = useLocalSearchParams<{ thread?: string; n?: string }>();
  // Another chat is another screen's worth of state.
  return <Chat key={`${thread ?? "new"}:${n ?? ""}`} opened={thread || null} />;
}

function Chat({ opened }: { opened: string | null }) {
  const c = useColors();
  const pad = useSafeAreaInsets();
  const header = useHeaderHeight();
  const { height } = useWindowDimensions();
  const { ws } = useWork();
  const { rows: waiting, load: loadWaiting } = useWaiting();
  const editor = can(ws.role, "approve");
  const [thread, setThread] = useState(opened);
  const [items, setItems] = useState<Item[] | null>(opened ? null : []);
  const [live, setLive] = useState<Live>(IDLE);
  const [cards, setCards] = useState<Card[]>([]);
  const [going, setGoing] = useState(false);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const stop = useRef<AbortController | null>(null);
  const seen = useIsFocused();
  const scroll = useRef<ScrollViewInstance>(null);
  const near = useRef(true);

  const read = useCallback(
    async (id: string) => {
      const { data, error } = await sb.from("messages").select("id, role, content, meta").eq("thread_id", id).eq("workspace_id", ws.id).order("id");
      if (error) throw new Error("We couldn't load this chat. Try again.");
      setItems(((data ?? []) as Saved[]).map(toItem));
    },
    [ws.id],
  );
  const openIt = useCallback(() => {
    if (!opened) return;
    setProblem("");
    read(opened).catch((e) => setProblem(say(e)));
  }, [opened, read]);
  useEffect(openIt, [openIt]);
  useEffect(() => () => stop.current?.abort(), []);

  async function send(words: string) {
    const body = words.trim();
    if (!body || going) return;
    const ctl = new AbortController();
    stop.current = ctl;
    near.current = true;
    setText("");
    setProblem("");
    setGoing(true);
    setLive(started());
    setItems((x) => [...(x ?? []), { key: `me-${Date.now()}`, who: "me", text: body, cards: [] }]);
    let id = thread;
    let now: Live = started();
    const said: Card[] = [];
    try {
      await streamChat(
        { workspaceId: ws.id, threadId: id, text: body },
        (e) => {
          if (e.type === "thread") {
            id = e.id;
            setThread(e.id);
          } else if (e.type === "card") {
            said.push(e.card);
            setCards([...said]);
          } else if (e.type === "message") {
            const answer: Item = { key: `t-${Date.now()}`, who: "telos", text: e.text, cards: [...said], bad: e.error };
            setItems((x) => [...(x ?? []), answer]);
            said.length = 0;
            setCards([]);
          }
          now = step(now, e);
          setLive(now);
        },
        ctl.signal,
      );
    } catch (e) {
      if (!ctl.signal.aborted) setProblem(say(e));
    }
    setGoing(false);
    setLive(IDLE);
    setCards([]);
    // What the server saved is the truth, above all after Stop or a dropped line.
    if (id && !(ctl.signal.aborted && stop.current !== ctl)) await read(id).catch(() => {});
    void loadWaiting();
  }

  const mine = (waiting ?? []).filter((w) => thread && w.thread_id === thread);
  const rest = (waiting?.length ?? 0) - mine.length;
  const bottom = pad.bottom + TAB_BAR;
  // Before the first message the whole screen is a stage.
  const fresh = items?.length === 0 && !problem;
  const g = STAGES.ink;
  const top = fresh ? "#ffffff" : c.link;
  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={header - bottom} style={{ flex: 1, backgroundColor: fresh ? g.bg : c.bg }}>
      {seen ? <StatusBar style={fresh ? "light" : "auto"} /> : null}
      {fresh ? <Dots tone="ink" /> : null}
      <Stack.Screen
        options={{
          headerStyle: { backgroundColor: fresh ? g.bg : c.bg },
          headerTitleStyle: { ...size.strong, color: fresh ? "#ffffff" : c.ink },
          headerLeft: () => <IconButton name="clock" label="Chat history" color={top} onPress={() => router.push("/telos/chats")} />,
          headerRight: () => (items?.length ? <IconButton name="pen" label="New chat" color={c.link} onPress={() => router.setParams({ thread: "", n: String(Date.now()) })} /> : null),
        }}
      />
      <ScrollView
        ref={scroll}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={100}
        onScroll={({ nativeEvent: e }) => {
          near.current = e.contentSize.height - e.contentOffset.y - e.layoutMeasurement.height < 120;
        }}
        onContentSizeChange={() => near.current && items?.length && scroll.current?.scrollToEnd({ animated: false })}
        contentContainerStyle={{ flexGrow: 1, padding: 20, paddingTop: 12, gap: 20 }}
      >
        {rest > 0 ? (
          <Pressable accessibilityRole="button" onPress={() => router.push("/telos/approvals")} style={({ pressed }) => [s.wait, { transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
            <Figure name="stamp" tone="mint" width={64} plays={0} from={2.5} />
            <T kind="strong" style={{ flex: 1, color: STAGES.mint.fg }}>{rest === 1 ? "1 item needs your approval" : `${rest} items need your approval`}</T>
            <Icon name="chevron" size={14} color={STAGES.mint.fg} />
          </Pressable>
        ) : null}
        {items === null && !problem ? <Loading /> : null}
        {items?.length === 0 ? (
          <View style={{ flex: 1, justifyContent: "space-between", gap: 4 }}>
            <T kind="display" accessibilityRole="header" maxFontSizeMultiplier={1.6} style={{ color: g.fg }}>How can I help today?</T>
            <View style={{ alignItems: "center" }}><Figure name="bubbles" tone="ink" zoom={1.25} width={height < 740 ? 150 : 270} /></View>
            {editor ? (
              <View>
                {IDEAS.map((x) => (
                  <Pressable key={x} accessibilityRole="button" onPress={() => void send(x)} style={({ pressed }) => [s.idea, { opacity: pressed ? 0.6 : 1 }]}>
                    <T style={{ flex: 1, color: g.fg }}>{x}</T>
                    <Icon name="send" size={16} color={g.accent} />
                  </Pressable>
                ))}
              </View>
            ) : (
              <T style={{ color: g.sub }}>You have view access. Ask an admin for editor access to chat with Telos.</T>
            )}
          </View>
        ) : null}
        {items?.map((m, i) => (
          <View key={m.key} style={{ gap: 12 }}>
            {m.who === "me" ? (
              <View style={[s.me, { backgroundColor: STAGES.clay.bg }]}><T selectable style={{ color: STAGES.clay.fg }}>{m.text}</T></View>
            ) : m.who === "note" ? (
              <T kind="sub" tone="mute">{m.text}</T>
            ) : m.bad ? (
              <Note tone="bad">{m.text}</Note>
            ) : m.text ? (
              <Markdown text={m.text} />
            ) : null}
            {m.cards.map((x) => <AnswerCard key={x.id} card={x} thread={thread} off={going || !editor || i !== items.length - 1} onSend={(t) => void send(t)} />)}
          </View>
        ))}
        {going ? (
          <View style={{ gap: 10 }}>
            {live.text ? <Markdown text={partialMarkdown(live.text)} /> : null}
            {live.line ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Figure name="bubbles" tone="mint" width={72} plays={40} touch={false} />
                <T kind="sub" tone="mute" accessibilityLiveRegion="polite" style={{ flex: 1 }}>{live.line}</T>
              </View>
            ) : null}
            {cards.map((x) => <AnswerCard key={x.id} card={x} thread={thread} off onSend={() => {}} />)}
          </View>
        ) : null}
        {mine.length ? (
          <Group title="Needs your approval">
            {mine.map((w, i) => <Row key={w.id} first={!i} title={w.title} onPress={() => router.push({ pathname: "/telos/approval/[id]", params: { id: String(w.id) } })} />)}
          </Group>
        ) : null}
        {problem ? (
          <Note tone="bad">
            <T kind="sub">{problem}</T>
            {items === null ? <Btn small onPress={openIt}>Try again</Btn> : null}
          </Note>
        ) : null}
      </ScrollView>
      {editor ? (
        <View style={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: bottom + 8 }}>
          <View style={[s.box, { backgroundColor: c.card, borderColor: c.line }]}>
            <TextInput accessibilityLabel="Message Telos" multiline maxLength={MAX_MESSAGE} value={text} onChangeText={setText} placeholder="Ask Telos" placeholderTextColor={c.mute} style={[size.body, s.input, { color: c.ink }]} />
            <View style={{ borderRadius: 22, backgroundColor: c.ink, opacity: going || text.trim() ? 1 : 0.35 }}>
              {going ? <IconButton name="stop" label="Stop" color={c.onInk} onPress={() => stop.current?.abort()} /> : <IconButton name="send" label="Send" color={c.onInk} disabled={!text.trim()} onPress={() => void send(text)} />}
            </View>
          </View>
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}
const s = StyleSheet.create({
  me: { alignSelf: "flex-end", maxWidth: "88%", borderRadius: 22, borderBottomRightRadius: 6, borderCurve: "continuous", paddingHorizontal: 16, paddingVertical: 11 },
  box: { flexDirection: "row", alignItems: "flex-end", borderWidth: 1, borderRadius: 27, padding: 4, paddingLeft: 16 },
  input: { flex: 1, maxHeight: 140, paddingTop: 10, paddingBottom: 10 },
  wait: { backgroundColor: STAGES.mint.bg, borderRadius: 26, borderCurve: "continuous", flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 12, paddingRight: 18, paddingVertical: 6, minHeight: 60 },
  idea: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "rgba(255,255,255,0.28)" },
});
