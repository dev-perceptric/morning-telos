// One thing Telos wants to do: what it is, every detail (editable), and Approve or Don't. Ported from
// web/src/components/Approvals.tsx. Nothing runs until the press.
import { fieldLabel, setPath, STATUS_LABEL, type ApprovalStatus, type Path } from "@web/approvals.ts";
import { can } from "@web/workspace.ts";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Platform, Switch, TextInput, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { callApi, say } from "@/lib/api";
import { useWork } from "@/lib/app";
import type { Ask } from "@/lib/approvals";
import { STAGES, type as size, useColors } from "@/lib/theme";
import { Figure } from "./Figure";
import { Dots } from "./Stage";
import { Btn, Card, Note, T, Tag } from "./kit";

const TONE: Record<ApprovalStatus, "clay" | "green" | "red" | "plain"> = { pending: "clay", approved: "plain", running: "plain", done: "green", denied: "plain", failed: "red" };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** From the press to the stamp's tick, and until the screen moves on. */
const STAMP_MS = 850, SEEN_MS = 2200;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Any value as something a person can read, or change when `onSet` is there. Never raw JSON. */
function Value({ v, name, path, onSet }: { v: unknown; name: string; path: Path; onSet?: (path: Path, next: unknown) => void }) {
  const c = useColors();
  if (isObj(v)) return <Fields value={v} path={path} onSet={onSet} />;
  if (Array.isArray(v)) {
    if (!v.length) return <T kind="sub" tone="mute">None</T>;
    if (!onSet && v.every((x) => !isObj(x) && !Array.isArray(x))) return <T selectable>{v.map((x) => x ?? "None").join(", ")}</T>;
    return (
      <View style={{ gap: 10 }}>
        {v.map((x, i) => (
          <View key={i} style={{ gap: 4 }}>
            {v.length > 1 ? <T kind="small" tone="mute">{`Item ${i + 1}`}</T> : null}
            <Value v={x} name={`${name}, item ${i + 1}`} path={[...path, i]} onSet={onSet} />
          </View>
        ))}
      </View>
    );
  }
  if (typeof v === "boolean") return onSet ? <Switch accessibilityLabel={name} value={v} onValueChange={(x) => onSet(path, x)} /> : <T>{v ? "Yes" : "No"}</T>;
  if (!onSet) return v === null || v === undefined || v === "" ? <T kind="sub" tone="mute">None</T> : <T selectable>{String(v)}</T>;
  const number = typeof v === "number";
  return (
    <TextInput
      accessibilityLabel={name}
      multiline={!number}
      scrollEnabled={false}
      keyboardType={number ? "numbers-and-punctuation" : "default"}
      defaultValue={v === null || v === undefined ? "" : String(v)}
      placeholder="None"
      placeholderTextColor={c.mute}
      onChangeText={(x) => {
        if (!number) return onSet(path, v === null && !x ? null : x);
        if (x.trim() && Number.isFinite(Number(x))) onSet(path, Number(x));
      }}
      style={[size.body, { color: c.ink, borderColor: c.line, borderWidth: 1, borderRadius: 16, padding: 14, minHeight: 48 }]}
    />
  );
}
function Fields({ value, path, onSet }: { value: Record<string, unknown>; path: Path; onSet?: (path: Path, next: unknown) => void }) {
  const all = Object.entries(value);
  if (!all.length) return <T kind="sub" tone="mute">No details.</T>;
  return (
    <View style={{ gap: 14 }}>
      {all.map(([k, v]) => (
        <View key={k} style={{ gap: 4 }}>
          <T kind="small" tone="mute">{fieldLabel(k)}</T>
          <Value v={v} name={fieldLabel(k)} path={[...path, k]} onSet={onSet} />
        </View>
      ))}
    </View>
  );
}

export function Review({ ask, onDecided }: { ask: Ask; onDecided: () => void }) {
  const { ws } = useWork();
  const calm = useReducedMotion();
  const [stamped, setStamped] = useState(0);
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState<Record<string, unknown>>(ask.input ?? {});
  const [busy, setBusy] = useState<"" | "approve" | "deny">("");
  const [problem, setProblem] = useState("");
  const [now, setNow] = useState<{ status: ApprovalStatus; result: string | null }>({ status: ask.status, result: ask.result });

  async function decide(action: "approve" | "deny") {
    setBusy(action);
    setProblem("");
    try {
      const out = await callApi<{ status?: ApprovalStatus; result?: string }>(`/api/approvals/${ask.id}`, { workspaceId: ws.id, action, ...(action === "approve" && editing ? { input } : {}) });
      setNow({ status: out.status ?? (action === "deny" ? "denied" : "running"), result: out.result ?? null });
      setEditing(false);
      if (action === "approve" && out.status !== "failed" && !calm) {
        setStamped(1);
        await wait(STAMP_MS);
        if (Platform.OS !== "web") void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        await wait(SEEN_MS - STAMP_MS);
      }
      onDecided();
    } catch (e) {
      setProblem(say(e));
    }
    setBusy("");
  }

  return (
    <Card style={{ padding: 0, gap: 0, overflow: "hidden" }}>
      <View style={{ alignItems: "center", backgroundColor: STAGES.mint.bg, paddingVertical: 4 }}>
        <Dots tone="mint" />
        <Figure name="stamp" tone="mint" width={200} touch={false} from={stamped ? 0.5 : now.status === "done" ? 2.5 : 0} replay={stamped} plays={stamped ? 0.42 : 0} />
      </View>
      <View style={{ padding: 18, gap: 12 }}>
      <Tag tone={TONE[now.status]}>{now.status === "pending" ? "Needs approval" : STATUS_LABEL[now.status]}</Tag>
      <T kind="heading">{ask.title}</T>
      {ask.why ? <T kind="sub" tone="mute">{ask.why}</T> : null}
      {editing ? <Fields value={input} path={[]} onSet={(p, v) => setInput((x) => setPath(x, p, v))} /> : <Fields value={input} path={[]} />}
      {problem ? <Note tone="bad">{problem}</Note> : null}
      {now.status === "failed" && now.result ? <Note tone="bad">{now.result}</Note> : null}
      {now.status !== "pending" ? null : can(ws.role, "approve") ? (
        <View style={{ gap: 8 }}>
          <Btn kind="main" icon="check" busy={busy === "approve"} disabled={Boolean(busy)} onPress={() => void decide("approve")}>{editing ? "Approve with changes" : "Approve"}</Btn>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Btn small disabled={Boolean(busy)} onPress={() => {
              if (editing) setInput(ask.input ?? {});
              setEditing(!editing);
            }}>{editing ? "Discard changes" : "Edit"}</Btn>
            <Btn small kind="danger" busy={busy === "deny"} disabled={Boolean(busy)} onPress={() => void decide("deny")}>Decline</Btn>
          </View>
        </View>
      ) : (
        <T kind="sub" tone="mute">An editor can approve this request.</T>
      )}
      </View>
    </Card>
  );
}
