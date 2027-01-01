// Record a meeting in person. It keeps going with the phone locked, and Telos writes the notes after Stop.
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from "expo-audio";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, Linking, ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { say } from "@/lib/api";
import { useWork } from "@/lib/app";
import { clock } from "@/lib/clock";
import { dropRecording, keepRecording, sendRecording, waiting, type Recording } from "@/lib/recordings";
import { loudness } from "@/figures/hairline";
import { STAGES, useColors } from "@/lib/theme";
import { Figure } from "@/ui/Figure";
import { Pillars } from "@/ui/Pillars";
import { Dots, StageBtn } from "@/ui/Stage";
import { StatusBar } from "expo-status-bar";
import { Btn, Field, Loading, Note, T } from "@/ui/kit";

// One voice channel is plenty for words, and keeps an hour near 30 MB.
const VOICE = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, isMeteringEnabled: true, bitRate: 64_000, directory: "document" as const };
const MS = 1000;
/** How often the pillars hear the voice. */
const LEVEL_MS = 90;

export default function Record() {
  const c = useColors();
  const pad = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { ws, userId } = useWork();
  const { saved } = useLocalSearchParams<{ saved?: string }>();
  const recorder = useAudioRecorder(VOICE);
  const state = useAudioRecorderState(recorder, LEVEL_MS);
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
    Alert.alert("Delete this recording?", "It's only saved on this phone, so this can't be undone.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => rec && void dropRecording(rec).finally(() => router.back()) },
    ]);

  const dark = step === "ready" || step === "on";
  const g = STAGES.ink;
  const size = Math.min(width - 24, height * 0.46);
  return (
    <View style={{ flex: 1, backgroundColor: dark ? g.bg : c.bg }}>
    <StatusBar style={dark ? "light" : "auto"} />
    {dark ? <Dots tone="ink" /> : null}
    <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, padding: 24, paddingTop: pad.top + 12, paddingBottom: pad.bottom + 24, gap: 20 }}>
      <View style={{ minHeight: 44, flexDirection: "row" }}>{step === "ready" ? <StageBtn tone="glass" onPress={() => router.back()}>Cancel</StageBtn> : step === "name" ? <Btn small kind="quiet" onPress={() => router.back()}>Later</Btn> : null}</View>
      {problem ? <Note tone="bad">{problem}</Note> : null}
      {step === "loading" ? <Loading /> : null}
      {step === "ready" ? (
        <>
          <View style={{ flex: 1, gap: 12 }}>
            <T kind="display" accessibilityRole="header" style={{ color: g.fg }}>Record a meeting</T>
            <T style={{ color: g.sub }}>Place your phone near the conversation. Telos prepares the notes, action items and a follow-up email for your review.</T>
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><Pillars width={size} /></View>
            <T kind="sub" style={{ color: g.sub }}>Please get everyone&apos;s consent before you record. Many places require it by law.</T>
            {blocked ? (
              <Note tone="bad">
                <T kind="sub">The microphone is off for Morning Telos. You can turn it on in your phone&apos;s Settings.</T>
                <Btn small onPress={() => void Linking.openSettings()}>Open Settings</Btn>
              </Note>
            ) : null}
          </View>
          <StageBtn tone="clay" icon="mic" onPress={() => void start()}>I have consent, start recording</StageBtn>
        </>
      ) : null}
      {step === "on" ? (
        <>
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 6 }}>
            <T style={{ color: g.fg, fontSize: 76, lineHeight: 88, letterSpacing: -3.5, fontVariant: ["tabular-nums"] }} maxFontSizeMultiplier={1.3} accessibilityLabel={`${Math.round(state.durationMillis / MS)} seconds`}>{clock(state.durationMillis / MS)}</T>
            <T kind="sub" style={{ color: g.sub, textAlign: "center" }}>Recording continues while your phone is locked.</T>
            <Pillars width={size} level={loudness(state.metering)} />
          </View>
          <StageBtn tone="clay" icon="stop" onPress={() => void stop()}>Stop</StageBtn>
        </>
      ) : null}
      {step === "name" && rec ? (
        <>
          <View style={{ gap: 6 }}>
            <T kind="title" accessibilityRole="header">Meeting details</T>
            <T tone="mute">{`${clock(rec.seconds)} recorded. The recording stays on this phone until your notes are ready. Then it's deleted.`}</T>
          </View>
          <Field label="Meeting name" value={title} onChangeText={setTitle} maxLength={200} placeholder="Pricing discussion" />
          <Field label="Guest emails (optional)" value={guests} onChangeText={setGuests} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} placeholder="bo@shop.com, ana@shop.com" hint="Telos addresses the follow-up email to these guests." />
          <Btn kind="main" icon="spark" onPress={() => void send()}>Create notes</Btn>
          <Btn kind="danger" icon="trash" onPress={remove}>Delete recording</Btn>
        </>
      ) : null}
      {step === "sending" ? (
        <View style={{ flex: 1, justifyContent: "center", gap: 8 }}>
          <View style={{ alignItems: "center" }}><Figure name="pen" tone="mint" width={260} plays={200} touch={false} /></View>
          <T kind="heading" style={{ textAlign: "center" }}>{part < 1 ? `Sending, ${Math.round(part * 100)}%` : "Preparing your notes"}</T>
          <T tone="mute" style={{ textAlign: "center" }}>A long meeting can take a few minutes. Keep the app open.</T>
        </View>
      ) : null}
    </ScrollView>
    </View>
  );
}
