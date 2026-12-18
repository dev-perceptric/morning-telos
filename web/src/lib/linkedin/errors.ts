// Adapted from Omentir (https://github.com/vanshyadav1408/Omentir), MIT License, Copyright (c) the Omentir authors.
// What a LinkedIn answer means for the account. Only our fixed kind and the HTTP status ever leave here: LinkedIn's body
// can echo cookies, so it is never logged, stored or shown.

/**
 * reconnect: the session is gone (401, a csrf 403, a redirect to sign-in) and the rep connects again.
 * restricted: LinkedIn asked for a security check, or answered 999 on a session that was fine.
 * rate_limited: 429 (or this account is resting after one); wait and try later.
 * unreachable: no connection was ever opened, so nothing reached LinkedIn.
 * unconfigured: no static IP is set up where one is needed.
 * not_connected: a message to someone the rep isn't connected to (a 403 on a send).
 * cannot_resend: LinkedIn refused an invite for now (already invited, the person blocks invites, or the weekly limit).
 * invalid_recipient: the person on a send can't be found or reached.
 * not_found: what a read asked for doesn't exist.
 * too_long: the invite note or message is longer than LinkedIn takes.
 * bad_request: LinkedIn refused the request as asked (400, 422).
 * incomplete: LinkedIn's paging didn't move on, so a history can't be read in full. Never read as "nothing there".
 * failed: anything else.
 * Every kind is a clear answer: nothing was sent. A send LinkedIn may have taken is LinkedInUnconfirmed instead.
 */
export type LinkedInErrorKind =
  | "reconnect"
  | "restricted"
  | "rate_limited"
  | "unreachable"
  | "unconfigured"
  | "not_connected"
  | "cannot_resend"
  | "invalid_recipient"
  | "not_found"
  | "too_long"
  | "bad_request"
  | "incomplete"
  | "failed";

export class LinkedInError extends Error {
  readonly kind: LinkedInErrorKind;
  readonly status: number;
  constructor(kind: LinkedInErrorKind, status = 0) {
    super(`LinkedIn: ${kind}${status ? ` (${status})` : ""}`);
    this.name = "LinkedInError";
    this.kind = kind;
    this.status = status;
  }
}

/**
 * A send that may have gone out: a timeout, a dropped connection or a 5xx after a write left, or LinkedIn took it
 * without saying its id. Never retried on its own (the email engine's `unknown`); a person checks the conversation.
 */
export class LinkedInUnconfirmed extends Error {
  constructor(message = "LinkedIn didn't confirm the result. Check the conversation before sending again.") {
    super(message);
    this.name = "LinkedInUnconfirmed";
  }
}

const BAD_REQUEST = 400;
const UNPROCESSABLE = 422;
const NOT_FOUND = 404;
const SERVER_ERROR_MIN = 500;
const UNAUTHORIZED = 401;
const FORBIDDEN = 403;
const TOO_MANY = 429;
const LINKEDIN_BLOCKED = 999;
const REDIRECT_MIN = 300;
const REDIRECT_MAX = 399;

// A redirect to LinkedIn's sign-in or security check: accepts "/checkpoint/challenge", "https://www.linkedin.com/login";
// refuses "/feed/", "/in/dana".
// https://regex101.com/?regex=%2F(%3F%3Alogin%7Cuas%2Flogin%7Ccheckpoint%7Cauthwall%7Csignup)&testString=%2Fcheckpoint%2Fchallenge
const SESSION_REDIRECT = /\/(?:login|uas\/login|checkpoint|authwall|signup)/i;
// A csrf refusal in a 403 body: accepts "CSRF check failed"; refuses "Forbidden".
// https://regex101.com/?regex=csrf&testString=CSRF%20check%20failed
const CSRF = /csrf/i;

export const isSessionRedirect = (location: string | null | undefined) => !!location && SESSION_REDIRECT.test(location);

// An invite LinkedIn won't take now: accepts "CANT_RESEND_YET", "FUSE_LIMIT_EXCEEDED", "WEEKLY_LIMIT"; refuses "NOT_FOUND".
// https://regex101.com/?regex=RESEND%7CFUSE_LIMIT%7CWEEKLY%7CQUOTA&testString=CANT_RESEND_YET
const RESEND = /RESEND|FUSE_LIMIT|WEEKLY|QUOTA/;
// Too much text: accepts "MESSAGE_TOO_LONG", "MAX_CHARACTER_COUNT"; refuses "INVALID_INVITEE".
// https://regex101.com/?regex=TOO_LONG%7CCHARACTER&testString=MESSAGE_TOO_LONG
const TOO_LONG = /TOO_LONG|CHARACTER/;
// Nobody to send to: accepts "INVALID_INVITEE", "MEMBER_NOT_FOUND", "UNREACHABLE"; refuses "CANT_RESEND_YET".
// https://regex101.com/?regex=NOT_FOUND%7CINVALID_INVITEE%7CUNREACHABLE&testString=INVALID_INVITEE
const NOBODY = /NOT_FOUND|INVALID_INVITEE|UNREACHABLE/;
// A profile LinkedIn hides: accepts "This profile can't be accessed"; refuses "Forbidden".
// https://regex101.com/?regex=profile%20can't%20be%20accessed&testString=This%20profile%20can't%20be%20accessed
const HIDDEN_PROFILE = /profile can't be accessed/i;

/** LinkedIn's own error code in a JSON body (code or serviceErrorCode, at the top or under data), upper case. */
function bodyCode(body: string): string {
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const data = parsed.data && typeof parsed.data === "object" ? (parsed.data as Record<string, unknown>) : {};
    return String(parsed.code ?? data.code ?? parsed.serviceErrorCode ?? data.serviceErrorCode ?? "").toUpperCase();
  } catch {
    return "";
  }
}

/** The kind of a LinkedIn answer that wasn't a success, from its status, its Location, its body and whether it was a send. */
export function errorKindOf(status: number, location: string | null, body: string, write = false): LinkedInErrorKind {
  if (status >= REDIRECT_MIN && status <= REDIRECT_MAX) {
    if (location?.includes("checkpoint")) return "restricted";
    return isSessionRedirect(location) ? "reconnect" : "failed";
  }
  if (status === UNAUTHORIZED) return "reconnect";
  if (status === FORBIDDEN && CSRF.test(body)) return "reconnect";
  if (status === TOO_MANY) return "rate_limited";
  if (status === LINKEDIN_BLOCKED) return "restricted";
  const code = bodyCode(body);
  if (RESEND.test(code)) return "cannot_resend";
  if (TOO_LONG.test(code)) return "too_long";
  if (status === NOT_FOUND || NOBODY.test(code) || (status === FORBIDDEN && HIDDEN_PROFILE.test(body))) return write ? "invalid_recipient" : "not_found";
  if (status === FORBIDDEN) return write ? "not_connected" : "failed";
  if (status === BAD_REQUEST || status === UNPROCESSABLE) return "bad_request";
  return "failed";
}

/** A send LinkedIn may have taken: a 5xx (not 999) after a write left. */
export const ambiguousWrite = (status: number) => status >= SERVER_ERROR_MIN && status !== LINKEDIN_BLOCKED;

/** True when no connection was opened (refused, no DNS), so the request can't have reached LinkedIn. */
export function neverConnected(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  return code === "ECONNREFUSED" || cause === "ECONNREFUSED" || cause === "ENOTFOUND";
}

/** What the rep reads when a connect fails, by kind. */
export const CONNECT_MESSAGE: Record<LinkedInErrorKind, string> = {
  reconnect: "LinkedIn didn't accept these cookies. Sign in to LinkedIn in Chrome, copy them again and try again.",
  restricted: "LinkedIn asked for a security check. Open LinkedIn in Chrome, finish it, then try again.",
  rate_limited: "LinkedIn is busy. Try again in a few minutes.",
  unreachable: "Couldn't reach LinkedIn. Try again.",
  unconfigured: "LinkedIn isn't set up on Morning Telos yet. Try again later.",
  not_connected: "Couldn't check your LinkedIn. Try again.",
  cannot_resend: "Couldn't check your LinkedIn. Try again.",
  invalid_recipient: "Couldn't check your LinkedIn. Try again.",
  not_found: "Couldn't check your LinkedIn. Try again.",
  too_long: "Couldn't check your LinkedIn. Try again.",
  bad_request: "Couldn't check your LinkedIn. Try again.",
  incomplete: "Couldn't check your LinkedIn. Try again.",
  failed: "Couldn't check your LinkedIn. Try again.",
};
