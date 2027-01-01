// Record a meeting in person. It keeps going with the phone locked, and Telos writes the notes after Stop.
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from "expo-audio";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, Linking, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { say } from "@/lib/api";
import { useWork } from "@/lib/app";
import { clock } from "@/lib/clock";
import { dropRecording, keepRecording, sendRecording, waiting, type Recording } from "@/lib/recordings";
import { useColors } from "@/lib/theme";
import { Btn, Field, Icon, Loading, Note, T } from "@/ui/kit";

// One voice channel is plenty for words, and keeps an hour near 30 MB.
const VOICE = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64_000, directory: "document" as const };
const MS = 1000;

export default function Record() {
  const c = useColors();
  const pad = useSafeAreaInsets();
  const { ws, userId } = useWork();
  const { saved } = useLocalSearchParams<{ saved?: string }>();
  const recorder = useAudioRecorder(VOICE);
  const state = useAudioRecorderState(recorder, MS);
  const [step, setStep] = useState<"loading" | "ready" | "on" | "name" | "sending">(saved ? "loading" : "ready");
  const [rec, setRec] = useState<Recording | null>(null);
  const [title, setTitle] = useState("");
  const [guests, setGuests] = useState("");
  const [part, setPart] = useState(0);
  const [blocked, setBlocked] = useState(false);
  const [problem, setProblem] = useState("");

  // Back to one that wasn't sent yet.
  useEffect(() => {
    if (!saved) return;
    waiting(userId, ws.id).then(
      (r) => {
        setRec(r);
        setTitle(r?.title ?? "");
        setGuests(r?.guests ?? "");
        setStep(r ? "name" : "ready");
      },
      () => setStep("ready"),
    );
  }, [saved, userId, ws.id]);

  async function start() {
    setProblem("");
    try {
      const p = await requestRecordingPermissionsAsync();
      if (!p.granted) return setBlocked(true);
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, allowsBackgroundRecording: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setStep("on");
    } catch {
      setProblem("The microphone didn't start. Another app may be using it.");
    }
  }
  async function stop() {
    const seconds = Math.round(state.durationMillis / MS);
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, allowsBackgroundRecording: false });
      if (!recorder.uri) throw new Error();
      const r: Recording = { file: recorder.uri, user: userId, ws: ws.id, title: "", guests: "", at: new Date().toISOString(), seconds };
      await keepRecording(r);
      setRec(r);
      setStep("name");
    } catch {
      setProblem("The recording didn't save. Try again.");
      setStep("ready");
    }
  }
  async function send() {
    if (!rec) return;
    const r = { ...rec, title: title.trim() || "Meeting", guests: guests.trim() };
    setStep("sending");
    setPart(0);
    setProblem("");
    try {
      await keepRecording(r);
      const out = await sendRecording(r, setPart);
      router.back();
      if (out.id) router.navigate({ pathname: "/meetings/[id]", params: { id: out.id } });
    } catch (e) {
      setProblem(say(e));
      setStep("name");
    }
  }
  const remove = () =>
    Alert.alert("Delete this recording?", "It's only on this phone, so you can't get it back.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => rec && void dropRecording(rec).finally(() => router.back()) },
    ]);

  return (
    <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" style={{ backgroundColor: c.bg }} contentContainerStyle={{ flexGrow: 1, padding: 24, paddingTop: pad.top + 12, paddingBottom: pad.bottom + 24, gap: 20 }}>
      <View style={{ minHeight: 44, flexDirection: "row" }}>{step === "ready" || step === "name" ? <Btn small kind="quiet" onPress={() => router.back()}>{step === "name" ? "Later" : "Cancel"}</Btn> : null}</View>
      {problem ? <Note tone="bad">{problem}</Note> : null}
      {step === "loading" ? <Loading /> : null}
      {step === "ready" ? (
        <>
          <View style={{ flex: 1, justifyContent: "center", gap: 12 }}>
            <Icon name="mic" size={40} color={c.link} />
            <T kind="title" accessibilityRole="header">Record a meeting</T>
            <T tone="mute">Put your phone on the table. Telos writes the notes, the to-dos and a follow-up email for you to check.</T>
            <Note tone="warn">Tell everyone you&apos;re recording and make sure they&apos;re okay with it. In many places the law asks for that.</Note>
            {blocked ? (
              <Note tone="bad">
                <T kind="sub">The microphone is off for Morning Telos. You can turn it on in your phone&apos;s Settings.</T>
                <Btn small onPress={() => void Linking.openSettings()}>Open Settings</Btn>
              </Note>
            ) : null}
          </View>
          <Btn kind="main" icon="mic" onPress={() => void start()}>Everyone&apos;s okay, start</Btn>
        </>
      ) : null}
      {step === "on" ? (
        <>
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 10 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.red }} />
              <T kind="strong" tone="red">Recording</T>
            </View>
            <T style={{ fontSize: 60, lineHeight: 72, fontWeight: "300", fontVariant: ["tabular-nums"] }} maxFontSizeMultiplier={1.3} accessibilityLabel={`${Math.round(state.durationMillis / MS)} seconds`}>{clock(state.durationMillis / MS)}</T>
            <T kind="sub" tone="mute" style={{ textAlign: "center" }}>You can lock your phone. It keeps recording.</T>
          </View>
          <Btn kind="main" icon="stop" onPress={() => void stop()}>Stop</Btn>
        </>
      ) : null}
      {step === "name" && rec ? (
        <>
          <View style={{ gap: 6 }}>
            <T kind="title" accessibilityRole="header">Who did you meet?</T>
            <T tone="mute">{`${clock(rec.seconds)} recorded. It stays on this phone until your notes are ready, then it's deleted.`}</T>
          </View>
          <Field label="Meeting name" value={title} onChangeText={setTitle} maxLength={200} placeholder="Pricing talk with Bo" />
          <Field label="Guest emails (optional)" value={guests} onChangeText={setGuests} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} placeholder="bo@shop.com, ana@shop.com" hint="Telos drafts the follow-up email to them." />
          <Btn kind="main" icon="spark" onPress={() => void send()}>Write my notes</Btn>
          <Btn kind="danger" icon="trash" onPress={remove}>Delete recording</Btn>
        </>
      ) : null}
      {step === "sending" ? (
        <View style={{ flex: 1, justifyContent: "center", gap: 8 }}>
          <Loading label="Writing your notes" />
          <T kind="heading" style={{ textAlign: "center" }}>{part < 1 ? `Sending, ${Math.round(part * 100)}%` : "Writing your notes"}</T>
          <T tone="mute" style={{ textAlign: "center" }}>A long meeting can take a few minutes. Keep the app open.</T>
        </View>
      ) : null}
    </ScrollView>
  );
}
