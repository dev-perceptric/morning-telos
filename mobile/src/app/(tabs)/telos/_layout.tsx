import { Stack } from "expo-router";
import { headers } from "@/ui/kit";
import { useColors } from "@/lib/theme";

export const unstable_settings = { initialRouteName: "index" };
export default function Layout() {
  const c = useColors();
  return (
    <Stack screenOptions={headers(c)}>
      <Stack.Screen name="index" options={{ title: "Telos" }} />
      <Stack.Screen name="chats" options={{ title: "Chat history" }} />
      <Stack.Screen name="approvals" options={{ title: "Approvals" }} />
      <Stack.Screen name="approval/[id]" options={{ title: "Review request" }} />
    </Stack>
  );
}
