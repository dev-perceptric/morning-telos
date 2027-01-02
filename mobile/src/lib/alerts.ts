// This phone's alerts address (web/supabase/065_phones.sql). Alerts were about Inbox replies, which are gone, so all
// that's left is taking back an address an earlier version saved.
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { sb } from "./supabase";

const KEY = "phone-token";

export async function forgetPhone() {
  const token = await AsyncStorage.getItem(KEY);
  if (!token) return;
  const { error } = await sb.from("phones").delete().eq("token", token);
  // With no connection, giving up the phone's address still stops alerts: the next one bounces and the server drops it.
  if (error) await Notifications.unregisterForNotificationsAsync();
  await AsyncStorage.removeItem(KEY);
}
