import { draftWords, linkParts, MAIL_APPS, MAIL_MESSAGES, MAX_REPLY, openNotes, type MailThread, type OpenMessage, type OpenThread } from "@web/mail.ts";
import { router, Stack, useLocalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, TextInput, View } from "react-native";
import { callApi, say } from "@/lib/api";
import { useWork } from "@/lib/app";
import { useInbox } from "@/lib/inbox";
import { STAGES, type as size, useColors } from "@/lib/theme";
import { Dots, StageBtn } from "@/ui/Stage";
import { Btn, Empty, Face, IconButton, Loading, Note, T } from "@/ui/kit";

/** A long conversation opens with its newest messages. */
const SHOWN = 2;
const open = (url: string) => void WebBrowser.openBrowserAsync(url);

export default function Email() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { threads, error } = useInbox();
  const t = threads?.find((x) => x.id === id);
  if (!t) return threads ? <Empty title="This email isn't in your list">It may have moved, or it belongs to another workspace.</Empty> : error ? <Empty title="We couldn't open that email">{error}</Empty> : <Loading />;
  return <Reader key={t.id} t={t} />;
}

function Reader({ t }: { t: MailThread }) {
  const c = useColors();
  const { ws } = useWork();
  const { box, live, texts, setText, drafted, send, toast } = useInbox();
  const app = MAIL_APPS.find((a) => a.id === box?.toolkit)?.name ?? "your mail app";
  const [mail, setMail] = useState<OpenThread | null>(null);
  const [failed, setFailed] = useState("");
  const [tries, setTries] = useState(0);
  const [earlier, setEarlier] = useState(false);
  const [writing, setWriting] = useState(false);
  const [problem, setProblem] = useState("");
  /** The [notes] still in the reply when Send was pressed. A second press sends it as it is. */
  const [notes, setNotes] = useState("");
  const text = texts[t.id] ?? t.draft ?? "";

  // Opened, or a new email came in on this thread: read it again.
  useEffect(() => {
    if (!live) return;
    let on = true;
    callApi<{ thread: OpenThread }>("/api/mailbox/thread", { workspaceId: ws.id, threadId: t.id }).then(
      (out) => {
        if (!on) return;
        setMail(out.thread);
        setFailed("");
      },
      (e) => on && setFailed(say(e)),
    );
    return () => {
      on = false;
    };
  }, [ws.id, t.id, t.last_at, live, tries]);

  async function write() {
    setWriting(true);
    setProblem("");
    try {
      const out = await callApi<{ state: MailThread["draft_state"]; draft: string | null }>("/api/mailbox/draft", { workspaceId: ws.id, threadId: t.id });
      drafted(t.id, { draft: out.draft, draft_state: out.state });
    } catch (e) {
      setProblem(say(e));
    }
    setWriting(false);
  }
  const to = mail?.reply;
  function press() {
    if (!mail || !to) return;
    const left = openNotes(text).join(" ");
    if (left && notes !== left) return setNotes(left);
    send({ thread: t.id, text, last: mail.last, to: to.name || to.email, lastAt: t.last_at });
    router.back();
  }

  const going = toast?.thread === t.id && (toast.kind === "held" || toast.kind === "sending");
  const words = t.draft_state === "ready" ? "Drafted by Telos. Please review it before you send." : draftWords(t, app);
  const over = text.trim().length > MAX_REPLY;
  const messages = mail?.messages ?? [];
  const hidden = earlier ? 0 : Math.max(0, messages.length - SHOWN);
  const url = t.url;
  const g = STAGES.clay;
  return (
    <>
      <Stack.Screen options={{ headerRight: url ? () => <IconButton name="out" label={`Open in ${app}`} onPress={() => open(url)} color={c.link} /> : undefined }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
        <View style={{ padding: 20, paddingTop: 4, paddingBottom: 28, gap: 24 }}>
        <View style={{ gap: 8 }}>
          <T kind="title" accessibilityRole="header" selectable>{t.subject || "(No subject)"}</T>
          {t.summary ? <T kind="sub" tone="mute">{t.summary}</T> : null}
        </View>
        {failed ? (
          <Note tone="bad">
            <T kind="sub">{failed}</T>
            <Btn small onPress={() => setTries((n) => n + 1)}>Try again</Btn>
          </Note>
        ) : null}
        {!live ? <Note>Reconnect your inbox to read the full conversation.</Note> : !mail && !failed ? <Loading label="Opening the conversation" /> : null}
        {hidden ? <Btn small onPress={() => setEarlier(true)}>{hidden === 1 ? "Show 1 earlier message" : `Show ${hidden} earlier messages`}</Btn> : null}
        {messages.slice(hidden).map((m) => <Message key={m.id} m={m} />)}
        </View>

        {live && mail && to && !going ? (
          <View style={[s.desk, { backgroundColor: g.bg }]}>
            <Dots tone="clay" />
            <View style={{ gap: 2 }}>
              <T kind="heading" style={{ color: g.fg }}>{`Reply to ${to.name}`}</T>
              {to.name === to.email ? null : <T kind="small" style={{ color: g.sub }}>{to.email}</T>}
              {words ? <T kind="small" style={{ color: g.sub }}>{words}</T> : null}
            </View>
            <TextInput
              accessibilityLabel={`Reply to ${to.name}`}
              multiline
              scrollEnabled={false}
              editable={!writing}
              value={text}
              placeholder="Write your reply"
              placeholderTextColor={c.mute}
              onChangeText={(v) => {
                setNotes("");
                setText(t.id, v);
              }}
              style={[size.body, s.reply, { color: c.ink, backgroundColor: c.bg }]}
            />
            {problem ? <Note tone="bad">{problem}</Note> : null}
            {notes ? <Note tone="warn">{`This reply still has a blank to fill in: ${notes}. Complete it, or select Send anyway.`}</Note> : null}
            {over ? <Note tone="warn">{MAIL_MESSAGES.tooLong}</Note> : null}
            {!text.trim() && !mail.draftThere && messages.at(-1)?.mine === false ? <Btn icon="spark" busy={writing} onPress={() => void write()}>{writing ? "Drafting" : "Draft a reply"}</Btn> : null}
            <StageBtn icon="send" disabled={writing || !text.trim() || over} onPress={press}>{notes ? "Send anyway" : "Send"}</StageBtn>
          </View>
        ) : live && mail && !to ? (
          <T kind="sub" tone="mute" style={{ paddingHorizontal: 20, paddingBottom: 48 }}>{`You can't reply to this email from here. Open it in ${app} to respond.`}</T>
        ) : going ? (
          <View style={{ paddingHorizontal: 20 }}><Note>{toast.text}</Note></View>
        ) : null}
      </ScrollView>
    </>
  );
}

/** One email as plain text with its web addresses as links, so nothing inside it can run or load here. */
function Message({ m }: { m: OpenMessage }) {
  const c = useColors();
  const [full, setFull] = useState(false);
  return (
    <View style={[s.msg, m.mine && { backgroundColor: c.sunk, padding: 16, borderRadius: 22 }]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Face name={m.mine ? "You" : m.name || m.email} id={m.email} />
        <View style={{ flex: 1 }}>
          <T kind="strong">{m.mine ? "You" : m.name || m.email}</T>
          <T kind="small" tone="mute">{m.mine ? `to ${m.to}` : m.name === m.email ? "" : m.email}</T>
        </View>
        <T kind="small" tone="mute">{new Date(m.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</T>
      </View>
      <T selectable>
        {linkParts(full && m.full ? m.full : m.text || "(This email has no text.)").map((p, i) => (
          <T key={i} tone={p.href ? "link" : "ink"} accessibilityRole={p.href ? "link" : undefined} onPress={p.href ? () => open(p.href!) : undefined}>{p.t}</T>
        ))}
      </T>
      {m.full ? <Btn small kind="quiet" onPress={() => setFull(!full)}>{full ? "Hide earlier text" : "Show earlier text"}</Btn> : null}
    </View>
  );
}

const s = StyleSheet.create({
  msg: { gap: 14, borderCurve: "continuous" },
  desk: { flexGrow: 1, padding: 20, paddingTop: 24, paddingBottom: 120, gap: 14, borderTopLeftRadius: 30, borderTopRightRadius: 30, borderCurve: "continuous", overflow: "hidden" },
  reply: { minHeight: 150, borderRadius: 22, borderTopLeftRadius: 6, borderCurve: "continuous", padding: 18, textAlignVertical: "top" },
});
