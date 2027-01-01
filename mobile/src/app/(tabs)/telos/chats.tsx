import { ago } from "@web/home.ts";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import { useWork } from "@/lib/app";
import { sb } from "@/lib/supabase";
import { useColors } from "@/lib/theme";
import { Btn, Empty, Group, Loading, Note, Row, T } from "@/ui/kit";

type Thread = { id: string; title: string | null; updated_at: string };
const LIMIT = 100;
export default function Chats() {
  const c = useColors();
  const { ws } = useWork();
  const [rows, setRows] = useState<Thread[] | null>(null);
  const [error, setError] = useState(false);
  const load = useCallback(async () => {
    const { data, error: e } = await sb.from("threads").select("id, title, updated_at").eq("workspace_id", ws.id).order("updated_at", { ascending: false }).limit(LIMIT);
    setError(Boolean(e));
    if (!e) setRows((data ?? []) as Thread[]);
  }, [ws.id]);
  useEffect(() => void load(), [load]);
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: c.group }} contentContainerStyle={{ padding: 16, gap: 16 }}>
      {error ? <View style={{ gap: 8 }}><Note tone="bad">We couldn&apos;t load your chats.</Note><Btn onPress={() => void load()}>Try again</Btn></View> : null}
      {!rows && !error ? <Loading /> : null}
      {rows?.length === 0 ? <Empty figure="bubbles" title="No chats yet">Your conversations with Telos appear here.</Empty> : null}
      {rows?.length ? <Group>{rows.map((r, i) => <Row key={r.id} first={!i} title={r.title || "New chat"} right={<T kind="small" tone="mute">{ago(r.updated_at)}</T>} onPress={() => router.dismissTo({ pathname: "/telos", params: { thread: r.id } })} />)}</Group> : null}
    </ScrollView>
  );
}
