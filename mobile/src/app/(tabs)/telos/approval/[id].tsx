import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ScrollView } from "react-native";
import { say } from "@/lib/api";
import { useWork } from "@/lib/app";
import { oneAsk, type Ask } from "@/lib/approvals";
import { Review } from "@/ui/Review";
import { Btn, Empty, Loading } from "@/ui/kit";

export default function Approval() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { ws } = useWork();
  const [ask, setAsk] = useState<Ask | null | undefined>(undefined);
  const [problem, setProblem] = useState("");
  const load = useCallback(() => {
    setProblem("");
    oneAsk(ws.id, Number(id)).then(setAsk, (e) => setProblem(say(e)));
  }, [ws.id, id]);
  useEffect(load, [load]);
  if (problem) return <Empty title="Something went wrong" action={<Btn onPress={load}>Try again</Btn>}>{problem}</Empty>;
  if (ask === undefined) return <Loading />;
  if (!ask) return <Empty title="This request is no longer available" />;
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
      <Review ask={ask} onDecided={() => {}} />
    </ScrollView>
  );
}
