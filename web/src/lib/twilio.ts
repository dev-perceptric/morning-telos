// Sending a text through Twilio's Messages API, with fetch and no SDK. One Morning Telos account and number for every
// workspace (TWILIO_* in .env.example, src/lib/sms.ts twilioConfig). Tries again on 429 and 5xx with a growing wait.
// Never logs a message's words or a whole phone number.
import { createHmac, timingSafeEqual } from "node:crypto";
import { maskPhone, type TwilioConfig } from "./sms.ts";

const API = "https://api.twilio.com/2010-04-01";
const TRIES = 3;
const FIRST_WAIT_MS = 500;
/** Each wait is twice the one before. */
const GROWTH = 2;
const TIMEOUT_MS = 15_000;
const TOO_MANY = 429;
const SERVER_ERROR = 500;
const ERROR_CHARS = 200;
/** Twilio's code for a number that replied STOP: it can't be texted until it replies START. */
export const TWILIO_STOPPED = 21610;

export class TwilioError extends Error {
  readonly status: number;
  readonly code: number | null;
  constructor(message: string, status: number, code: number | null) {
    super(message);
    this.name = "TwilioError";
    this.status = status;
    this.code = code;
  }
}

export type SendDeps = { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void> };

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const retryable = (status: number) => status === TOO_MANY || status >= SERVER_ERROR;

/** Sends one text and returns Twilio's message SID. Throws TwilioError when Twilio says no, after the retries. */
export async function sendSms(cfg: TwilioConfig, to: string, body: string, deps: SendDeps = {}): Promise<string> {
  const net = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? wait;
  const form = new URLSearchParams({ To: to, Body: body });
  if (cfg.messagingServiceSid) form.set("MessagingServiceSid", cfg.messagingServiceSid);
  else if (cfg.from) form.set("From", cfg.from);
  const auth = Buffer.from(`${cfg.accountSid}:${cfg.authToken}`).toString("base64");
  const attempt = async (n: number): Promise<string> => {
    let res: Response;
    try {
      res = await net(`${API}/Accounts/${cfg.accountSid}/Messages.json`, {
        method: "POST",
        headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString(),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      // A timeout may still have sent the text, so it isn't tried again: a person would get it twice.
      throw new TwilioError(`Text to ${maskPhone(to)} failed: ${String((e as Error)?.message ?? e).slice(0, ERROR_CHARS)}`, 0, null);
    }
    const data = (await res.json().catch(() => ({}))) as { sid?: unknown; code?: unknown; message?: unknown };
    if (res.ok && typeof data.sid === "string") return data.sid;
    if (retryable(res.status) && n + 1 < TRIES) {
      await sleep(FIRST_WAIT_MS * GROWTH ** n);
      return attempt(n + 1);
    }
    const code = typeof data.code === "number" ? data.code : null;
    // Twilio's message names the error, never the words of the text.
    const why = typeof data.message === "string" ? data.message.split(to).join(maskPhone(to)).slice(0, ERROR_CHARS) : `HTTP ${res.status}`;
    throw new TwilioError(`Text to ${maskPhone(to)} failed (${code ?? res.status}): ${why}`, res.status, code);
  };
  return attempt(0);
}

/**
 * Twilio's X-Twilio-Signature check: base64 HMAC-SHA1, keyed with the auth token, of the full URL Twilio called and
 * then each POST field's name and value, sorted by name. `urls` lists the addresses the request may have been sent to
 * (the public one from APP_URL, and the one the proxy says), since the app sits behind a proxy.
 */
export function verifyTwilio(urls: string[], params: [string, string][], signature: string | null, authToken: string): boolean {
  if (!signature || !authToken) return false;
  const byName = (a: string, b: string) => Number(a > b) - Number(a < b);
  const sorted = [...params].sort(([a, av], [b, bv]) => byName(a, b) || byName(av, bv));
  const tail = sorted.map(([k, v]) => `${k}${v}`).join("");
  const got = Buffer.from(signature, "base64");
  return urls.some((url) => {
    const want = createHmac("sha1", authToken).update(`${url}${tail}`).digest();
    return got.length === want.length && timingSafeEqual(got, want);
  });
}
