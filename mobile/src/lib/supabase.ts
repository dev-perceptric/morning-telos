import "./polyfills";
import { createClient } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";
import { AppState, Platform } from "react-native";
import { inPieces } from "./chunks";
import { SUPABASE_KEY, SUPABASE_URL } from "./env";

// Readable after the phone's first unlock, and never copied to another device.
const opts = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const keychain = inPieces({
  get: (k) => SecureStore.getItemAsync(k, opts),
  set: (k, v) => SecureStore.setItemAsync(k, v, opts),
  remove: (k) => SecureStore.deleteItemAsync(k, opts),
});

export const configured = Boolean(SUPABASE_URL && SUPABASE_KEY);

export const sb = createClient(SUPABASE_URL || "https://not-set.invalid", SUPABASE_KEY || "not-set", {
  auth: { flowType: "pkce", detectSessionInUrl: false, persistSession: true, autoRefreshToken: true, ...(Platform.OS === "web" ? {} : { storage: keychain }) },
});

// The sign-in is renewed only while the app is open.
if (Platform.OS !== "web") {
  AppState.addEventListener("change", (s) => void (s === "active" ? sb.auth.startAutoRefresh() : sb.auth.stopAutoRefresh()));
}
