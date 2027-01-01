// Supabase's sign-in makes a one-time secret and its SHA-256. React Native has neither crypto call, so the phone's own
// (expo-crypto) stand in. Without this it falls back to weaker ones.
import * as Crypto from "expo-crypto";
import { Platform } from "react-native";

if (Platform.OS !== "web" && !globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: {
      getRandomValues: Crypto.getRandomValues,
      randomUUID: Crypto.randomUUID,
      subtle: { digest: (_: string, data: BufferSource) => Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, data) },
    },
  });
}
