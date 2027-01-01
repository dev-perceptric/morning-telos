import * as Apple from "expo-apple-authentication";
import * as Crypto from "expo-crypto";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, useColorScheme, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { callApi, say } from "@/lib/api";
import { SUPABASE_KEY, SUPABASE_URL } from "@/lib/env";
import { sb } from "@/lib/supabase";
import { useColors } from "@/lib/theme";
import { Figure } from "@/ui/Figure";
import { Ground, Stage } from "@/ui/Stage";
import { Btn, Field, Note, T } from "@/ui/kit";

type Ways = { google: boolean; apple: boolean };
/** Which buttons to show: only the ways in that are really turned on at the server. */
async function waysIn(): Promise<Ways> {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_KEY } });
  const on = ((await res.json()) as { external?: Record<string, boolean> }).external ?? {};
  return { google: on.google === true, apple: on.apple === true && Platform.OS === "ios" && (await Apple.isAvailableAsync()) };
}

async function withGoogle() {
  const redirectTo = Linking.createURL("sign-in");
  const { data, error } = await sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo, skipBrowserRedirect: true } });
  if (error || !data.url) throw new Error("Google sign-in didn't open. Try again.");
  const back = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (back.type !== "success") return;
  const code = new URL(back.url).searchParams.get("code");
  if (!code) throw new Error("Google didn't finish signing you in. Try again.");
  const { error: failed } = await sb.auth.exchangeCodeForSession(code);
  if (failed) throw new Error("Google didn't finish signing you in. Try again.");
}

async function withApple() {
  const nonce = Crypto.randomUUID();
  const hashed = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, nonce);
  const got = await Apple.signInAsync({ requestedScopes: [Apple.AppleAuthenticationScope.FULL_NAME, Apple.AppleAuthenticationScope.EMAIL], nonce: hashed });
  if (!got.identityToken) throw new Error("Apple didn't finish signing you in. Try again.");
  const { error } = await sb.auth.signInWithIdToken({ provider: "apple", token: got.identityToken, nonce });
  if (error) throw new Error("Apple didn't finish signing you in. Try again.");
  // Apple gives the name the first time only.
  const name = [got.fullName?.givenName, got.fullName?.familyName].filter(Boolean).join(" ");
  if (name) await sb.auth.updateUser({ data: { name: name.slice(0, 80) } });
}

export default function SignIn() {
  const c = useColors();
  const dark = useColorScheme() === "dark";
  const pad = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [ways, setWays] = useState<Ways>({ google: false, apple: false });
  const [step, setStep] = useState<"email" | "code" | "password">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  useEffect(() => {
    waysIn().then(setWays, () => {});
  }, []);

  async function run(what: string, fn: () => Promise<void>) {
    setBusy(what);
    setProblem("");
    try {
      await fn();
    } catch (e) {
      if ((e as { code?: string }).code !== "ERR_REQUEST_CANCELED") setProblem(say(e));
    }
    setBusy("");
  }
  const to = email.trim().toLowerCase();
  const sendCode = () =>
    run("email", async () => {
      if (!/^\S+@\S+\.\S+$/.test(to)) throw new Error("Enter a valid email address.");
      const { error } = await sb.auth.signInWithOtp({ email: to });
      if (error) throw new Error(error.status === 429 ? "We just sent you a code. Wait a minute before asking for another." : "We couldn't send the code. Try again.");
      setCode("");
      setStep("code");
    });
  const checkCode = () =>
    run("code", async () => {
      const { error } = await sb.auth.verifyOtp({ email: to, token: code.trim(), type: "email" });
      if (error) throw new Error("That code isn't valid. Check it, or request a new one.");
    });
  const checkPassword = () =>
    run("password", async () => {
      const out = await callApi<{ access_token?: string; refresh_token?: string }>("/api/auth/signin", { email: to, password });
      if (!out.access_token || !out.refresh_token) throw new Error("We couldn't sign you in. Try again.");
      const { error } = await sb.auth.setSession({ access_token: out.access_token, refresh_token: out.refresh_token });
      if (error) throw new Error("We couldn't sign you in. Try again.");
    });

  return (
    <Ground tone="clay">
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
        <Stage tone="clay" title={step === "code" ? "Check your email" : "Your inbox, organized every day"} sub={step === "code" ? `We sent a code to ${to}. It may take a minute to arrive.` : "Telos sorts your email and drafts replies in your writing style. You review each one before you send it."}>
          <View style={{ alignItems: "center" }}><Figure name={step === "code" ? "plane" : "mailbox"} width={Math.min(300, height * 0.36)} zoom={1.2} plays={4} /></View>
        </Stage>
        <View style={{ flexGrow: 1, backgroundColor: c.bg, paddingHorizontal: 24, paddingBottom: pad.bottom + 24, gap: 20 }}>
        {problem ? <Note tone="bad">{problem}</Note> : null}
        {step === "code" ? (
          <View style={{ gap: 14 }}>
            <Field label="Code" value={code} onChangeText={setCode} keyboardType="number-pad" textContentType="oneTimeCode" autoComplete="one-time-code" autoFocus maxLength={10} />
            <Btn kind="main" busy={busy === "code"} disabled={!code.trim()} onPress={checkCode}>Sign in</Btn>
            <Btn kind="quiet" disabled={Boolean(busy)} onPress={sendCode}>Send a new code</Btn>
            <Btn kind="quiet" onPress={() => setStep("email")}>Use another email</Btn>
          </View>
        ) : (
          <View style={{ gap: 14 }}>
            <Field label="Email" value={email} onChangeText={setEmail} placeholder="you@yourbusiness.com" keyboardType="email-address" textContentType="username" autoComplete="email" autoCapitalize="none" autoCorrect={false} returnKeyType="go" onSubmitEditing={step === "email" ? sendCode : undefined} />
            {step === "password" ? <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry textContentType="password" autoComplete="current-password" onSubmitEditing={checkPassword} returnKeyType="go" /> : null}
            <Btn kind="main" busy={busy === "email" || busy === "password"} disabled={!to || (step === "password" && !password)} onPress={step === "email" ? sendCode : checkPassword}>{step === "email" ? "Email me a code" : "Sign in"}</Btn>
            <Btn kind="quiet" onPress={() => setStep(step === "email" ? "password" : "email")}>{step === "email" ? "Use a password" : "Email me a code"}</Btn>
            {ways.apple ? <Apple.AppleAuthenticationButton buttonType={Apple.AppleAuthenticationButtonType.CONTINUE} buttonStyle={dark ? Apple.AppleAuthenticationButtonStyle.WHITE : Apple.AppleAuthenticationButtonStyle.BLACK} cornerRadius={26} style={{ height: 52 }} onPress={() => void run("apple", withApple)} /> : null}
            {ways.google ? <Btn busy={busy === "google"} onPress={() => void run("google", withGoogle)}>Continue with Google</Btn> : null}
          </View>
        )}
        <T kind="small" tone="mute" style={{ textAlign: "center" }}>
          By signing in you agree to our{" "}
          <T kind="small" tone="link" accessibilityRole="link" onPress={() => void WebBrowser.openBrowserAsync("https://morningtelos.com/terms/")}>terms</T> and{" "}
          <T kind="small" tone="link" accessibilityRole="link" onPress={() => void WebBrowser.openBrowserAsync("https://morningtelos.com/privacy/")}>privacy policy</T>.
        </T>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
    </Ground>
  );
}
