import { Stack } from "expo-router";
import { TabStack } from "@/ui/kit";

export default function Layout() {
  return <TabStack title="Meetings"><Stack.Screen name="[id]" options={{ title: "Notes" }} /></TabStack>;
}
