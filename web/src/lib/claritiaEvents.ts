// What Claritia tells us about emails that didn't arrive (src/app/api/email/events/route.ts). Pure, no server imports.
import { createHmac, timingSafeEqual } from "node:crypto";
import { HOOK_WINDOW } from "./standardWebhooks.ts";

/** True when the claritia-signature header, t=<seconds>,v1=<hex HMAC of "t.body">, was made with our secret. */
export function signedByClaritia(header: string | null, body: string, secret: string | undefined, nowSeconds = Date.now() / 1000): boolean {
  const [, t, sig] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header ?? "") ?? [];
  const key = secret?.trim();
  if (!key || !t || !sig || Math.abs(nowSeconds - Number(t)) > HOOK_WINDOW) return false;
  return timingSafeEqual(Buffer.from(sig, "hex"), createHmac("sha256", key).update(`${t}.${body}`).digest());
}

/** One line for the log, without the address. Null when it isn't news about an email. */
export function undelivered(e: unknown): string | null {
  const { type, data } = (e ?? {}) as { type?: unknown; data?: { id?: unknown; email?: unknown } };
  if (typeof type !== "string" || !["email.bounced", "email.complained", "email.suppressed", "email.failed"].includes(type)) return null;
  return `An email didn't arrive: ${type.slice(6)}, ${String(data?.email ?? "unknown")}, Claritia id ${String(data?.id ?? "unknown")}`;
}
