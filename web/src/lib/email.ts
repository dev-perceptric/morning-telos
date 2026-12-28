// Sends email through Claritia, our own email service, once scripts/emails.sh has put its key on the server. Until then,
// and when Claritia can't be reached, it goes through Resend. The caller passes the keys, the sender and fetch, so tests
// can pass fakes and nothing here reads the environment.
import type { Email } from "./emailKit.ts";

export const DEFAULT_FROM = "Morning Telos <meet@morningtelos.com>";
export const RESEND_URL = "https://api.resend.com/emails";

export const CLARITIA_URL = "https://app.tryclaritia.com";

export type ResendDeps = { key: string; from: string; fetch: typeof fetch };
/** `key` is Resend's. With `claritia` set, that goes first and Resend is only for when it can't be reached. */
export type MailDeps = ResendDeps & { claritia?: { key: string; url: string } };

/** How this server sends email, from its settings. */
export function mailSettings(env: Record<string, string | undefined>, fetcher: typeof fetch = fetch): MailDeps {
  const key = env.CLARITIA_API_KEY?.trim();
  return {
    key: env.RESEND_API_KEY?.trim() ?? "",
    from: env.EMAIL_FROM?.trim() || DEFAULT_FROM,
    fetch: fetcher,
    ...(key ? { claritia: { key, url: env.CLARITIA_URL?.trim().replace(/\/+$/, "") || CLARITIA_URL } } : {}),
  };
}
export const canSend = (d: MailDeps) => Boolean(d.key || d.claritia);

const TIMEOUT_MS = 15_000;
// Supabase waits about 5 seconds for a sign-in email, so Resend needs to hear quickly when Claritia is away.
const CLARITIA_WITH_BACKUP_MS = 3_000;

/**
 * More for one email: who replies go to, a key so a retry never sends twice, and extra headers on the email itself
 * (List-Unsubscribe for emails people can turn off). `group` is the name Claritia's Logs keep it under.
 */
export type EmailExtra = { group?: "account" | "workspace" | "lifecycle"; replyTo?: string | null; idempotencyKey?: string; headers?: Record<string, string> };

type Built = Pick<Email, "subject" | "html" | "text">;

/** Claritia refused the email. Trying Resend instead would get around a limit or a pause, so nothing does. */
class Refused extends Error {}

/** One email to one person. The address it comes from is set in Claritia (scripts/emails.sh); its name comes from here. */
async function throughClaritia(to: string, mail: Built, d: MailDeps & { claritia: { key: string; url: string } }, extra: EmailExtra) {
  const name = /^\s*"?([^"<]+?)"?\s*</.exec(d.from)?.[1];
  const res = await d.fetch(`${d.claritia.url}/api/v1/emails/send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${d.claritia.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      email: extra.group ?? "account",
      ...(name ? { from_name: name } : {}),
      to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      // A sign-in link that comes twice is better than one that never does.
      ...(extra.group === "account" ? { retry_unclear: true } : {}),
      ...(extra.idempotencyKey ? { idempotency_key: extra.idempotencyKey.slice(0, 200) } : {}),
      ...(extra.replyTo ? { reply_to: extra.replyTo } : {}),
      ...(extra.headers && Object.keys(extra.headers).length ? { headers: extra.headers } : {}),
    }),
    signal: AbortSignal.timeout(d.key ? CLARITIA_WITH_BACKUP_MS : TIMEOUT_MS),
  });
  if (res.ok) return;
  const said = `Claritia returned ${res.status}: ${(await res.text()).slice(0, 200)}`;
  throw res.status >= 500 ? new Error(said) : new Refused(said);
}

/** Send an email: its HTML and its plain-text copy. False when email isn't set up. Throws when it can't be sent. */
export async function sendBuilt(to: string[], mail: Built, d: MailDeps, extra: EmailExtra = {}): Promise<boolean> {
  if (!canSend(d) || !to.length) return false;
  if (d.claritia) {
    let left = to;
    try {
      for (const address of to) {
        await throughClaritia(address, mail, { ...d, claritia: d.claritia }, extra);
        left = left.slice(1);
      }
      return true;
    } catch (e) {
      if (e instanceof Refused || !d.key) throw e;
      console.error(`Claritia couldn't be reached, so an email goes through Resend: ${e instanceof Error ? e.message : String(e)}`);
      to = left;
    }
  }
  const res = await d.fetch(RESEND_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${d.key}`,
      "Content-Type": "application/json",
      ...(extra.idempotencyKey ? { "Idempotency-Key": extra.idempotencyKey.slice(0, 256) } : {}),
    },
    body: JSON.stringify({
      from: d.from || DEFAULT_FROM,
      to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      ...(extra.replyTo ? { reply_to: extra.replyTo } : {}),
      ...(extra.headers && Object.keys(extra.headers).length ? { headers: extra.headers } : {}),
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Resend returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return true;
}

// ─────────────── received email (the email door, src/lib/teamEmailInbound.ts) ───────────────

export const RESEND_RECEIVING_URL = "https://api.resend.com/emails/receiving";

/** The parts of a received email we read. Resend's GET /emails/receiving/{id}. */
export type ReceivedEmail = {
  id: string;
  from: string;
  to: string[];
  cc: string[];
  received_for: string[];
  subject: string;
  text: string | null;
  html: string | null;
  headers: Record<string, unknown>;
  message_id: string | null;
  authentication: { spf?: string | null; dkim?: string | null; dmarc?: string | null } | null;
  attachments: { id: string; filename: string; content_type: string; size?: number }[];
};

const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** Reads one received email: its text, HTML, headers and attachment names. Throws when Resend says no. */
export async function getReceivedEmail(id: string, d: Pick<ResendDeps, "key" | "fetch">): Promise<ReceivedEmail> {
  if (!d.key) throw new Error("RESEND_API_KEY is not set.");
  if (!/^[A-Za-z0-9-]{1,100}$/.test(id)) throw new Error("That is not a Resend email id.");
  const res = await d.fetch(`${RESEND_RECEIVING_URL}/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${d.key}` }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Resend returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const e = (await res.json()) as Record<string, unknown>;
  const auth = e.authentication && typeof e.authentication === "object" ? (e.authentication as ReceivedEmail["authentication"]) : null;
  return {
    id: String(e.id ?? id),
    from: String(e.from ?? ""),
    to: strs(e.to),
    cc: strs(e.cc),
    received_for: strs(e.received_for),
    subject: typeof e.subject === "string" ? e.subject : "",
    text: typeof e.text === "string" ? e.text : null,
    html: typeof e.html === "string" ? e.html : null,
    headers: e.headers && typeof e.headers === "object" && !Array.isArray(e.headers) ? (e.headers as Record<string, unknown>) : {},
    message_id: typeof e.message_id === "string" ? e.message_id : null,
    authentication: auth,
    attachments: (Array.isArray(e.attachments) ? e.attachments : [])
      .filter((a): a is Record<string, unknown> => Boolean(a) && typeof a === "object")
      .map((a) => ({ id: String(a.id ?? ""), filename: String(a.filename ?? "file"), content_type: String(a.content_type ?? ""), size: typeof a.size === "number" ? a.size : undefined })),
  };
}

/** A received email's attachment with a link to download it (Resend's link lasts an hour). */
export type ReceivedAttachment = { id: string; filename: string; content_type: string; content_disposition: string | null; size: number; download_url: string };

/** Lists a received email's attachments with their download links. Throws when Resend says no. */
export async function listReceivedAttachments(id: string, d: Pick<ResendDeps, "key" | "fetch">): Promise<ReceivedAttachment[]> {
  if (!d.key) throw new Error("RESEND_API_KEY is not set.");
  if (!/^[A-Za-z0-9-]{1,100}$/.test(id)) throw new Error("That is not a Resend email id.");
  const res = await d.fetch(`${RESEND_RECEIVING_URL}/${encodeURIComponent(id)}/attachments?limit=100`, { headers: { Authorization: `Bearer ${d.key}` }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Resend returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { data?: unknown };
  return (Array.isArray(body.data) ? body.data : [])
    .filter((a): a is Record<string, unknown> => Boolean(a) && typeof a === "object")
    .map((a) => ({
      id: String(a.id ?? ""),
      filename: String(a.filename ?? "file"),
      content_type: String(a.content_type ?? ""),
      content_disposition: typeof a.content_disposition === "string" ? a.content_disposition : null,
      size: Number(a.size) || 0,
      download_url: String(a.download_url ?? ""),
    }));
}
