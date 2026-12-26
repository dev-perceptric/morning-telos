// Google's ID tokens, checked with node:crypto and no SDK: the signature (RS256, against Google's published keys), who
// made it and that it hasn't run out. The caller checks who it's for (aud) and whose it is (email).
import { createPublicKey, verify, type JsonWebKey } from "node:crypto";

const KEYS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const KEEP_MS = 3_600_000;
/** An unknown key id reads the keys again, at most this often. */
const AGAIN_MS = 60_000;
const SKEW_S = 60;
const MS_PER_S = 1000;

export type GoogleKey = JsonWebKey & { kid?: string };
export type GoogleClaims = { aud: string; email: string };

const part = (s: string): Record<string, unknown> => {
  const v: unknown = JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
};

/** What a genuine, current token with a confirmed email says, or null. */
export function readGoogleToken(token: string, keys: GoogleKey[], now: number): GoogleClaims | null {
  try {
    const [head, body, sig] = token.split(".");
    const h = part(head);
    const key = keys.find((k) => k.kid === h.kid && k.kty === "RSA");
    if (h.alg !== "RS256" || !key) return null;
    if (!verify("RSA-SHA256", Buffer.from(`${head}.${body}`), createPublicKey({ key, format: "jwk" }), Buffer.from(sig, "base64url"))) return null;
    const c = part(body);
    const s = now / MS_PER_S;
    if (!ISSUERS.includes(String(c.iss)) || !(Number(c.exp) > s - SKEW_S) || !(Number(c.iat) < s + SKEW_S)) return null;
    if (c.email_verified !== true || typeof c.email !== "string" || typeof c.aud !== "string") return null;
    return { aud: c.aud, email: c.email.toLowerCase() };
  } catch {
    return null;
  }
}

let kept: { keys: GoogleKey[]; at: number } | null = null;

/** Google's keys, read once an hour, or sooner when a token names one we don't have. */
export async function googleKeys(token: string, fetcher: typeof fetch = fetch, now = Date.now()): Promise<GoogleKey[]> {
  let kid: unknown;
  try {
    kid = part(token.split(".")[0]).kid;
  } catch {
    return [];
  }
  const age = kept ? now - kept.at : Infinity;
  if (kept && age < KEEP_MS && (kept.keys.some((k) => k.kid === kid) || age < AGAIN_MS)) return kept.keys;
  const res = await fetcher(KEYS_URL, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Google's keys weren't read (${res.status}).`);
  kept = { keys: ((await res.json()) as { keys?: GoogleKey[] }).keys ?? [], at: now };
  return kept.keys;
}
