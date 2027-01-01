import { Inter_400Regular } from "@expo-google-fonts/inter/400Regular";
import { Inter_500Medium } from "@expo-google-fonts/inter/500Medium";
import { Inter_600SemiBold } from "@expo-google-fonts/inter/600SemiBold";
import { useFonts } from "expo-font";
import { router, Stack } from "expo-router";
import * as Notifications from "expo-notifications";
import { StatusBar } from "expo-status-bar";
import { useEffect, type ReactNode } from "react";
import { Platform, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { AppProvider, useApp } from "@/lib/app";
import { configured } from "@/lib/supabase";
import { useColors } from "@/lib/theme";
import { Btn, Empty, headers, Loading } from "@/ui/kit";

if (Platform.OS !== "web") {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldPlaySound: false, shouldSetBadge: false, shouldShowBanner: true, shouldShowList: true }),
  });
}

/** Pressing an alert opens its email. Only our own inbox addresses are followed. */
function useAlertPress(ready: boolean, pick: (ws: string) => void) {
  useEffect(() => {
    if (!ready || Platform.OS === "web") return;
    const go = (r: Notifications.NotificationResponse | null) => {
      const { thread: id, ws } = r?.notification.request.content.data ?? {};
      if (typeof ws === "string") pick(ws);
      if (typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)) router.navigate({ pathname: "/inbox/[id]", params: { id } });
    };
    go(Notifications.getLastNotificationResponse());
    Notifications.clearLastNotificationResponse();
    const sub = Notifications.addNotificationResponseReceivedListener(go);
    return () => sub.remove();
    // `pick` is made anew each time; the listener only needs the first.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
}

function Screens() {
  const c = useColors();
  const { session, workspaces, ws, agreed, problem, reload, signOut, pick } = useApp();
  const ready = Boolean(session && ws && agreed);
  useAlertPress(ready, pick);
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
