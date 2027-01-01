// Telos's replies, from the web app's own Markdown reader (web/src/lib/markdown.ts), drawn with native text.
import { parseMarkdown, type Block, type Inline, type List } from "@web/markdown.ts";
import * as WebBrowser from "expo-web-browser";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { font, useColors } from "@/lib/theme";
import { T } from "./kit";

function Parts({ parts }: { parts: Inline[] }) {
  const c = useColors();
  return parts.map((p, i) => {
    if (p.kind === "link")
      return (
        <Text key={i} accessibilityRole="link" style={{ color: c.link, textDecorationLine: "underline" }} onPress={() => void WebBrowser.openBrowserAsync(p.href)}>
          {p.text}
        </Text>
      );
    const style = { text: undefined, bold: s.bold, italic: s.italic, code: s.code }[p.kind];
    return <Text key={i} style={style}>{p.text}</Text>;
  });
}

function Items({ list, depth = 0 }: { list: List; depth?: number }) {
  return (
    <View style={{ gap: 6, paddingLeft: depth ? 8 : 0 }}>
      {list.items.map((it, i) => (
        <View key={i} style={{ flexDirection: "row", gap: 8 }}>
          <T tone="mute">{list.kind === "ol" ? `${list.start + i}.` : "•"}</T>
          <View style={{ flex: 1, gap: 6 }}>
            <T selectable><Parts parts={it.parts} /></T>
            {it.sub ? <Items list={it.sub} depth={depth + 1} /> : null}
          </View>
        </View>
      ))}
    </View>
  );
}

export function Grid({ head, rows }: { head: (string | Inline[])[]; rows: (string | Inline[])[][] }) {
  const c = useColors();
  const cell = (v: string | Inline[]) => (typeof v === "string" ? v : <Parts parts={v} />);
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View style={[s.table, { borderColor: c.line }]}>
        {[head, ...rows].map((r, i) => (
          <View key={i} style={[s.tr, { borderTopColor: c.line, borderTopWidth: i ? StyleSheet.hairlineWidth : 0, backgroundColor: i ? undefined : c.sunk }]}>
            {head.map((_, j) => (
              <T key={j} kind="sub" style={[s.td, !i && s.bold]}>{cell(r[j] ?? "")}</T>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function One({ b }: { b: Block }) {
  const c = useColors();
  switch (b.kind) {
    case "p":
      return <T selectable>{b.lines.map((l, i) => <Text key={i}>{i ? "\n" : ""}<Parts parts={l} /></Text>)}</T>;
    case "h":
      return <T kind={b.level === 2 ? "heading" : "strong"} accessibilityRole="header"><Parts parts={b.parts} /></T>;
    case "ul":
    case "ol":
      return <Items list={b} />;
    case "quote":
      return <View style={{ borderLeftWidth: 3, borderLeftColor: c.clay, paddingLeft: 12, gap: 8 }}>{b.blocks.map((x, i) => <One key={i} b={x} />)}</View>;
    case "hr":
      return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.line }} />;
    case "code":
      return (
        <ScrollView horizontal style={{ backgroundColor: c.sunk, borderRadius: 10 }} contentContainerStyle={{ padding: 12 }}>
          <T kind="sub" selectable style={s.code}>{b.text}</T>
        </ScrollView>
      );
    case "table":
      return <Grid head={b.head} rows={b.rows} />;
  }
}

export function Markdown({ text }: { text: string }) {
  return <View style={{ gap: 12 }}>{parseMarkdown(text).map((b, i) => <One key={i} b={b} />)}</View>;
}

const s = StyleSheet.create({
  bold: { fontFamily: font.bold },
  italic: { fontStyle: "italic" },
  code: { fontFamily: "Menlo", fontSize: 15 },
  table: { borderWidth: 1, borderRadius: 16, overflow: "hidden" },
  tr: { flexDirection: "row" },
  td: { width: 150, paddingHorizontal: 12, paddingVertical: 9 },
});
