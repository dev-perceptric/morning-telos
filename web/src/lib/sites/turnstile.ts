// Cloudflare Turnstile for the forms on customers' live sites (serve.ts). The keys are separate from the app's own
// sign-up check (TURNSTILE_SITE_KEY), since this widget's hostname is our site domain.
/**
 * Turnstile's keys for site forms. Its free plan covers a few hostnames, so only our own site domain (a wildcard)
 * gets the check; customers' own domains rely on the hidden field and the rate limits.
 */
export function turnstileKeys(env: NodeJS.ProcessEnv = process.env): { site: string; secret: string } {
  const site = env.SITES_TURNSTILE_SITE_KEY?.trim() ?? "";
  const secret = env.SITES_TURNSTILE_SECRET_KEY?.trim() ?? "";
  return site && secret ? { site, secret } : { site: "", secret: "" };
}

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const VERIFY_MS = 5000;

/** Asks Turnstile whether a token is good. Throws when Turnstile doesn't answer. */
export async function verifyTurnstile(token: string, secret: string, ip: string, f: typeof fetch = fetch): Promise<boolean> {
  const body = new URLSearchParams({ secret, response: token, ...(ip && ip !== "unknown" ? { remoteip: ip } : {}) });
  const res = await f(SITEVERIFY, { method: "POST", body, signal: AbortSignal.timeout(VERIFY_MS) });
  if (!res.ok) throw new Error(`Turnstile answered ${res.status}.`);
  const out = (await res.json()) as { success?: unknown };
  return out.success === true;
}
