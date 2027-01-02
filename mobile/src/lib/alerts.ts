// Alerts on this phone: a reply is ready to check. The phone's address is saved with push_register (web/supabase/065_phones.sql).
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { sb } from "./supabase";

const KEY = "phone-token";
export type AlertState = "on" | "off" | "blocked";

export async function alertState(): Promise<AlertState> {
  if (Platform.OS === "web") return "off";
  const p = await Notifications.getPermissionsAsync();
  if (!p.granted) return p.canAskAgain ? "off" : "blocked";
  return (await AsyncStorage.getItem(KEY)) ? "on" : "off";
}

/** Asks the phone (once), then saves its address. Call it only from a press. */
export async function turnOn(): Promise<AlertState> {
  const p = await Notifications.requestPermissionsAsync();
  if (!p.granted) return p.canAskAgain ? "off" : "blocked";
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) throw new Error("Alerts aren't set up in this version of the app yet.");
  const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
  const { error } = await sb.rpc("push_register", { p_token: data });
  if (error) throw new Error("That didn't save. Try again.");
  await AsyncStorage.setItem(KEY, data);
  return "on";
}

export async function forgetPhone() {
  const token = await AsyncStorage.getItem(KEY);
  if (!token) return;
  const { error } = await sb.from("phones").delete().eq("token", token);
  // With no connection, giving up the phone's address still stops alerts: the next one bounces and the server drops it.
  if (error) await Notifications.unregisterForNotificationsAsync();
  await AsyncStorage.removeItem(KEY);
}
