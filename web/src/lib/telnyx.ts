// Sending a text through Telnyx's Messages API, and checking Telnyx's webhook signature, with fetch and node:crypto and
// no SDK. One Morning Telos number for every workspace (TELNYX_* in .env.example, src/lib/sms.ts telnyxConfig).
// Sending tries again on 429 and 5xx with a growing wait. Never logs a message's words or a whole phone number.
import { createPublicKey, verify } from "node:crypto";
import { maskPhone, type TelnyxConfig } from "./sms.ts";

const API = "https://api.telnyx.com/v2/messages";
const TRIES = 3;
const FIRST_WAIT_MS = 500;
/** Each wait is twice the one before. */
const GROWTH = 2;
const TIMEOUT_MS = 15_000;
const TOO_MANY = 429;
const CONFLICT = 409;
const SERVER_ERROR = 500;
const ERROR_CHARS = 200;
/** Telnyx's code for a number that replied STOP: it can't be texted until it replies START. */
export const TELNYX_STOPPED = "40300";
/**
 * Telnyx's docs also use 40300 for other refusals (like a number missing from the messaging profile), so a refusal
 * counts as STOP only when its words say so too.
 */
const STOP_HINTS: readonly string[] = ["stop", "block", "opted out", "opt-out", "unsubscribe"];

/** Telnyx's webhooks older (or newer) than this are refused, so an old one can't be sent again. */
export const WEBHOOK_TOLERANCE_S = 300;
const MS_PER_S = 1000;
const ED25519_KEY_BYTES = 32;
const ED25519_SIG_BYTES = 64;

export class TelnyxError extends Error {
  readonly status: number;
  readonly code: string | null;
  /** True when Telnyx says the number replied STOP. */
  readonly stopped: boolean;
  constructor(message: string, status: number, code: string | null, stopped = false) {
    super(message);
    this.name = "TelnyxError";
    this.status = status;
    this.code = code;
    this.stopped = stopped;
  }
}

/** True when a send failed because the number replied STOP. Callers save it as stopped. */
export const isStopError = (e: unknown) => e instanceof TelnyxError && e.stopped;

export type SendDeps = { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void> };
type TelnyxErrorItem = { code?: unknown; title?: unknown; detail?: unknown };

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const retryable = (status: number) => status === TOO_MANY || status >= SERVER_ERROR;
const words = (e: TelnyxErrorItem) => `${typeof e.title === "string" ? e.title : ""} ${typeof e.detail === "string" ? e.detail : ""}`;

/** Whether Telnyx's error list says the number replied STOP. */
export function stopIn(status: number, errors: TelnyxErrorItem[]): boolean {
  return errors.some((e) => {
    const said = words(e).toLowerCase();
    return (String(e.code ?? "") === TELNYX_STOPPED || status === CONFLICT) && STOP_HINTS.some((h) => said.includes(h));
  });
}

/** Sends one text and returns Telnyx's message id. Throws TelnyxError when Telnyx says no, after the retries. */
export async function sendSms(cfg: TelnyxConfig, to: string, text: string, deps: SendDeps = {}): Promise<string> {
  const net = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? wait;
  const body = JSON.stringify({ from: cfg.from, to, text, ...(cfg.messagingProfileId ? { messaging_profile_id: cfg.messagingProfileId } : {}) });
  const attempt = async (n: number): Promise<string> => {
    let res: Response;
    try {
      res = await net(API, {
        method: "POST",
        headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json", Accept: "application/json" },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      // A timeout may still have sent the text, so it isn't tried again: a person would get it twice.
      throw new TelnyxError(`Text to ${maskPhone(to)} failed: ${String((e as Error)?.message ?? e).slice(0, ERROR_CHARS)}`, 0, null);
    }
    const data = (await res.json().catch(() => ({}))) as { data?: { id?: unknown }; errors?: unknown };
    if (res.ok && typeof data.data?.id === "string") return data.data.id;
    if (retryable(res.status) && n + 1 < TRIES) {
      await sleep(FIRST_WAIT_MS * GROWTH ** n);
      return attempt(n + 1);
    }
    const errors = (Array.isArray(data.errors) ? data.errors : []) as TelnyxErrorItem[];
    const first = errors[0];
    const code = first && first.code !== undefined ? String(first.code) : null;
    // Telnyx's words name the error, never the words of the text. The number is masked.
    const said = first ? words(first).trim() : "";
    const why = said ? said.split(to).join(maskPhone(to)).slice(0, ERROR_CHARS) : `HTTP ${res.status}`;
    throw new TelnyxError(`Text to ${maskPhone(to)} failed (${code ?? res.status}): ${why}`, res.status, code, stopIn(res.status, errors));
  };
  return attempt(0);
}

/** The public key from the Telnyx portal (base64 of the raw 32 bytes) as a key node:crypto can check with, or null. */
export function telnyxKey(publicKey: string) {
  const raw = Buffer.from(publicKey, "base64");
  if (raw.length !== ED25519_KEY_BYTES) return null;
  try {
    return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") }, format: "jwk" });
  } catch {
    return null;
  }
}

/**
 * Telnyx's webhook check: an Ed25519 signature (header telnyx-signature-ed25519, base64) of "<timestamp>|<raw body>",
 * where the timestamp is the telnyx-timestamp header in seconds. Refused when it's more than 5 minutes off from now.
 */
export function verifyTelnyx(rawBody: string, signature: string | null, timestamp: string | null, publicKey: string, now: number): boolean {
  if (!signature || !timestamp || !publicKey) return false;
  const sent = Number(timestamp);
  if (!Number.isInteger(sent) || Math.abs(now / MS_PER_S - sent) > WEBHOOK_TOLERANCE_S) return false;
  const key = telnyxKey(publicKey);
  const sig = Buffer.from(signature, "base64");
  if (!key || sig.length !== ED25519_SIG_BYTES) return false;
  try {
    return verify(null, Buffer.from(`${timestamp}|${rawBody}`), key, sig);
  } catch {
    return false;
  }
}
