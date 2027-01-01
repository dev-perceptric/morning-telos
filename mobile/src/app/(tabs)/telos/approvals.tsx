import { ago } from "@web/home.ts";
import { router } from "expo-router";
import { ScrollView, View } from "react-native";
import { useWaiting } from "@/lib/approvals";
import { useColors } from "@/lib/theme";
import { Btn, Empty, Group, Loading, Note, Row, T } from "@/ui/kit";

export default function Waiting() {
  const c = useColors();
  const { rows, error, load } = useWaiting();
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: c.group }} contentContainerStyle={{ padding: 16, gap: 16 }}>
      {error ? <View style={{ gap: 8 }}><Note tone="bad">{error}</Note><Btn onPress={() => void load()}>Try again</Btn></View> : null}
      {!rows && !error ? <Loading /> : null}
      {rows?.length === 0 ? <Empty figure="stamp" title="No pending approvals">When Telos needs your approval to send or change something, the request appears here.</Empty> : null}
      {rows?.length ? <Group>{rows.map((r, i) => <Row key={r.id} first={!i} title={r.title} sub={r.why || undefined} right={<T kind="small" tone="mute">{ago(r.created_at)}</T>} onPress={() => router.push({ pathname: "/telos/approval/[id]", params: { id: String(r.id) } })} />)}</Group> : null}
    </ScrollView>
  );
}
