import { NativeTabs } from "expo-router/native-tabs";
import { useWork } from "@/lib/app";
import { useColors } from "@/lib/theme";

// Another workspace starts over: its meetings and chats are its own.
export default function Layout() {
  const c = useColors();
  const { ws } = useWork();
  return (
    <NativeTabs key={ws.id} tintColor={c.link}>
      <NativeTabs.Trigger name="meetings">
        <NativeTabs.Trigger.Icon sf={{ default: "person.2", selected: "person.2.fill" }} md="group" />
        <NativeTabs.Trigger.Label>Meetings</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="telos">
        <NativeTabs.Trigger.Icon sf={{ default: "bubble.left", selected: "bubble.left.fill" }} md="chat_bubble" />
        <NativeTabs.Trigger.Label>Telos</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Icon sf={{ default: "gearshape", selected: "gearshape.fill" }} md="settings" />
        <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
