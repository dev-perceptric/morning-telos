import { NativeTabs } from "expo-router/native-tabs";
import { useWork } from "@/lib/app";
import { InboxProvider, useInbox } from "@/lib/inbox";
import { useColors } from "@/lib/theme";

// Another workspace starts over: its inbox, meetings and chats are its own.
export default function Layout() {
  const { ws } = useWork();
  return (
    <InboxProvider key={ws.id}>
      <Tabs />
    </InboxProvider>
  );
}

function Tabs() {
  const c = useColors();
  const { threads } = useInbox();
  const waiting = threads?.filter((t) => t.label === "reply").length ?? 0;
  return (
    <NativeTabs tintColor={c.link}>
      <NativeTabs.Trigger name="inbox">
        <NativeTabs.Trigger.Icon sf={{ default: "tray", selected: "tray.fill" }} md="inbox" />
        <NativeTabs.Trigger.Label>Inbox</NativeTabs.Trigger.Label>
        {waiting ? <NativeTabs.Trigger.Badge>{waiting > 99 ? "99+" : String(waiting)}</NativeTabs.Trigger.Badge> : null}
      </NativeTabs.Trigger>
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
