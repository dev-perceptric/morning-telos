import { Inter_400Regular } from "@expo-google-fonts/inter/400Regular";
import { Inter_500Medium } from "@expo-google-fonts/inter/500Medium";
import { Inter_600SemiBold } from "@expo-google-fonts/inter/600SemiBold";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import type { ReactNode } from "react";
import { View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { AppProvider, useApp } from "@/lib/app";
import { configured } from "@/lib/supabase";
import { useColors } from "@/lib/theme";
import { Btn, Empty, headers, Loading } from "@/ui/kit";

function Screens() {
  const c = useColors();
  const { session, workspaces, ws, agreed, problem, reload, signOut } = useApp();
  const ready = Boolean(session && ws && agreed);
  const waiting = session === undefined || (session && (workspaces === undefined || agreed === undefined));
  if (!configured) return <Shell><Empty title="Almost there">This build is missing its server settings. Add them from .env.example, then build again.</Empty></Shell>;
  if (waiting)
    return (
      <Shell>
        {problem ? (
          <Empty title="We couldn't load your account" action={<View style={{ gap: 8 }}><Btn kind="main" onPress={() => void reload()}>Try again</Btn><Btn kind="quiet" onPress={() => void signOut()}>Sign out</Btn></View>}>{problem}</Empty>
        ) : (
          <Loading />
        )}
      </Shell>
    );
  return (
    <Stack screenOptions={{ ...headers(c), headerShown: false }}>
      <Stack.Protected guard={!session}>
        <Stack.Screen name="sign-in" />
      </Stack.Protected>
      <Stack.Protected guard={Boolean(session) && !ws}>
        <Stack.Screen name="business" />
      </Stack.Protected>
      <Stack.Protected guard={Boolean(session && ws) && !agreed}>
        <Stack.Screen name="privacy" />
      </Stack.Protected>
      <Stack.Protected guard={Boolean(session)}>
        <Stack.Screen name="delete-account" options={{ presentation: "fullScreenModal", gestureEnabled: false }} />
      </Stack.Protected>
      <Stack.Protected guard={ready}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="record" options={{ presentation: "fullScreenModal", gestureEnabled: false }} />
      </Stack.Protected>
    </Stack>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const c = useColors();
  return <View style={{ flex: 1, justifyContent: "center", backgroundColor: c.bg }}>{children}</View>;
}

export default function Layout() {
  // A font that can't load never holds the app back: the phone's own takes its place.
  const [ready, failed] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold });
  if (!ready && !failed) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <AppProvider>
        <StatusBar style="auto" />
        <Screens />
      </AppProvider>
    </GestureHandlerRootView>
  );
}
