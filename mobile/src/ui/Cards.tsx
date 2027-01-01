// Telos's answer cards (web/src/lib/cards.ts), drawn for the phone. The ones made for a big screen open on the web.
import { LIMITS, type Card as Answer } from "@web/cards.ts";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { API } from "@/lib/env";
import { useColors } from "@/lib/theme";
import { Btn, Card, Icon, T } from "./kit";
import { Grid } from "./Markdown";

type P<K extends Answer["kind"]> = { card: Extract<Answer, { kind: K }>; onSend: (text: string) => void; off: boolean };

function Choices({ card, onSend, off }: P<"choices">) {
  const c = useColors();
  const [picked, setPicked] = useState<string[][]>(() => card.questions.map((q) => q.picked));
  const toggle = (i: number, o: string) =>
    setPicked((p) => p.map((x, j) => (j !== i ? x : x.includes(o) ? x.filter((y) => y !== o) : card.questions[i].multi ? [...x, o] : [o])));
  const text = card.questions.map((q, i) => `${q.label.replace(/[?:.\s]+$/, "")}: ${picked[i].join(", ")}`).join("\n").slice(0, LIMITS.message);
  return (
    <>
      {card.questions.map((q, i) => (
        <View key={q.label} style={{ gap: 6 }}>
          <T kind="strong">{q.label}</T>
          {q.options.map((o) => {
            const on = picked[i].includes(o);
            return (
              <Pressable key={o} disabled={off} accessibilityRole={q.multi ? "checkbox" : "radio"} accessibilityState={{ checked: on, disabled: off }} onPress={() => toggle(i, o)} style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 10, backgroundColor: on ? c.tint : c.sunk }}>
                <T kind="sub" style={{ flex: 1 }}>{o}</T>
                {on ? <Icon name="check" size={16} color={c.link} /> : null}
              </Pressable>
            );
          })}
        </View>
      ))}
      <Btn small kind="main" disabled={off || picked.some((p) => !p.length)} onPress={() => onSend(text)}>{card.submit}</Btn>
    </>
  );
}

const Ask = ({ items, onSend, off }: { items: { label: string; message: string }[]; onSend: (t: string) => void; off: boolean }) => (
  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{items.map((a) => <Btn key={a.label} small disabled={off} onPress={() => onSend(a.message)}>{a.label}</Btn>)}</View>
);

export function AnswerCard({ card, thread, onSend, off }: { card: Answer; thread: string | null; onSend: (text: string) => void; off: boolean }) {
  const inside = () => {
    switch (card.kind) {
      case "choices":
        return <Choices card={card} onSend={onSend} off={off} />;
      case "quick_replies":
        return <Ask items={card.replies.map((r) => ({ label: r, message: r }))} onSend={onSend} off={off} />;
      case "table":
        return (
          <>
            <Grid head={card.columns} rows={card.rows.map((r) => r.cells.map(String))} />
            {card.actions.length ? <Ask items={card.actions} onSend={onSend} off={off} /> : null}
          </>
        );
      case "email_preview":
        return (
          <>
            <T kind="small" tone="mute">{`To ${card.to}`}</T>
            <T kind="strong" selectable>{card.subject}</T>
            <T selectable>{card.body}</T>
          </>
        );
      case "summary":
        return card.rows.map((r, i) => (
          <View key={i} style={{ gap: 6 }}>
            <View style={{ flexDirection: "row", gap: 12 }}>
              <T kind="sub" tone="mute" style={{ flex: 1 }}>{r.label}</T>
              <T kind="strong">{r.value}</T>
            </View>
            {r.detail ? <T kind="small" tone="mute">{r.detail}</T> : null}
            {r.action ? <Ask items={[r.action]} onSend={onSend} off={off} /> : null}
          </View>
        ));
      case "plan":
        return card.steps.map((x, i) => <T key={i}>{`${i + 1}. ${x.title}`}</T>);
      default:
        return (
          <>
            <T kind="sub" tone="mute">This one is easier to use on a bigger screen.</T>
            <Btn small icon="out" onPress={() => void WebBrowser.openBrowserAsync(`${API}${thread ? `/chat/${thread}` : "/"}`)}>Open on the web</Btn>
          </>
        );
    }
  };
  return (
    <Card>
      {card.title ? <T kind="strong">{card.title}</T> : null}
      {card.note ? <T kind="small" tone="mute">{card.note}</T> : null}
      {inside()}
    </Card>
  );
}
