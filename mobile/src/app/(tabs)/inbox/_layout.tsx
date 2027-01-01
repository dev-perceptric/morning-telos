import { Stack } from "expo-router";
import { TabStack } from "@/ui/kit";

// Opened from an alert, an email still has the list behind it.
export const unstable_settings = { initialRouteName: "index" };
export default function Layout() {
  return <TabStack title="Inbox"><Stack.Screen name="[id]" options={{ title: "" }} /></TabStack>;
}
