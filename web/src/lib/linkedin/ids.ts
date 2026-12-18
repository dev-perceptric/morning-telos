// Adapted from Omentir (https://github.com/vanshyadav1408/Omentir), MIT License, Copyright (c) the Omentir authors.
// LinkedIn ids as Morning Telos keeps them. Every operation takes the account it acts for, so ids here don't carry the
// account (Omentir's own_<member> prefix): a message id is LinkedIn's message urn, a conversation id its urn. An
// invitation id carries its shared secret too, because withdrawing needs both. Pure.

const DOT = ".";

/** The id an invitation is listed and withdrawn by: `<invitationId>.<sharedSecret>`. */
export const invitationIdOf = (invitationId: string, sharedSecret: string) => `${invitationId}${DOT}${sharedSecret}`;

export function parseInvitationId(value: string): { invitationId: string; sharedSecret: string } | null {
  const dot = value.indexOf(DOT);
  if (dot <= 0 || dot === value.length - 1) return null;
  return { invitationId: value.slice(0, dot), sharedSecret: value.slice(dot + 1) };
}

// A member id the way LinkedIn writes it in urns: accepts "ACoAAB1", "AEMAA-x_1"; refuses "dana-demo", "AC".
// https://regex101.com/?regex=%5E(%3F%3AACo%7CACw%7CAE)%5BA-Za-z0-9_-%5D%2B%24&testString=ACoAAB1
const MEMBER_ID = /^(?:ACo|ACw|AE)[A-Za-z0-9_-]+$/;
export const looksLikeMemberId = (value: string) => MEMBER_ID.test(value);

// The thread part of a conversation urn: accepts "urn:li:msg_conversation:(urn:li:fsd_profile:ACo1,2-abc=)" (gives
// "2-abc="); refuses "urn:li:msg_conversation:x".
// https://regex101.com/?regex=%2C(%5B%5E%2C)%5D%2B)%5C)%24&testString=urn%3Ali%3Amsg_conversation%3A(urn%3Ali%3Afsd_profile%3AACo1%2C2-abc%3D)
const THREAD = /,([^,)]+)\)$/;

/** The conversation on linkedin.com, for "Open on LinkedIn". Null when the urn isn't one. */
export function conversationUrl(conversationUrn: string | null | undefined): string | null {
  const thread = conversationUrn?.match(THREAD)?.[1];
  return thread ? `https://www.linkedin.com/messaging/thread/${encodeURIComponent(thread)}/` : null;
}

// One /in/ or /company/ path: accepts "/in/dana-demo/", "/company/acme"; refuses "/feed/", "/in/".
// https://regex101.com/?regex=%5E%5C%2F(in%7Ccompany)%5C%2F(%5B%5E%2F%5D%2B)&testString=%2Fin%2Fdana-demo%2F
const PROFILE_PATH = /^\/(in|company)\/([^/]+)/;
// A slug that is a member id in disguise: accepts "ACoAAB1"; refuses "dana-demo".
// https://regex101.com/?regex=%5EACo&testString=ACoAAB1
const MEMBER_SLUG = /^ACo/;

/**
 * A LinkedIn profile link in one shape, the one contact_points and Do not contact keep: https://www.linkedin.com/in/<slug>,
 * the slug decoded and lower case. A link whose slug is only a member id (LinkedIn's messaging hands those out) is no
 * profile link. Null when it isn't one.
 */
export function profileKey(value: unknown): string | null {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw.includes("://") ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (host !== "linkedin.com" && !host.endsWith(".linkedin.com")) return null;
  const match = url.pathname.match(PROFILE_PATH);
  if (!match || match[1] !== "in") return null;
  let slug = match[2]!;
  try {
    slug = decodeURIComponent(slug);
  } catch {
    // A broken escape stays as written.
  }
  if (MEMBER_SLUG.test(slug)) return null;
  return `https://www.linkedin.com/in/${slug.toLowerCase()}`;
}

/** https://www.linkedin.com/in/<slug> or /company/<slug>, with nothing after it; null for any other link. */
export function cleanProfileUrl(value: unknown): string | undefined {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return undefined;
  try {
    const match = new URL(raw, "https://www.linkedin.com").pathname.match(PROFILE_PATH);
    return match ? `https://www.linkedin.com/${match[1]}/${match[2]}` : undefined;
  } catch {
    return undefined;
  }
}

export const profileUrlFor = (publicIdentifier: string | undefined) => (publicIdentifier ? `https://www.linkedin.com/in/${publicIdentifier}` : undefined);

/** Where "Open on LinkedIn" goes for a saved LinkedIn message (the inbox sync, coming next): its conversation, else the profile. */
export function linkedinLinkOf(meta: unknown): string | null {
  const m = meta && typeof meta === "object" ? (meta as Record<string, unknown>) : {};
  const conversation = typeof m.conversation === "string" ? conversationUrl(m.conversation) : null;
  return conversation ?? profileKey(m.profile_url);
}
