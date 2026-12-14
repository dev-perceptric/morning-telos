// Booking requests from live sites (038_site_bookings.sql), as Cleo's Meetings tab shows them: GET lists the ones
// still to come for any member, and POST {id, action: "confirm" | "decline"} answers one for an editor. The visitor
// gets an email either way. A declined time opens again on the site. The wiring is in src/app/api/sites/bookings.
import type { Email } from "../emailKit.ts";
import { bookingAnswerEmail } from "../emails.ts";
import type { Gate } from "../workspaceRoutes.ts";
import { whenText } from "./bookingSlots.ts";

export type BookingStatus = "requested" | "confirmed" | "declined";
export type BookingRow = { id: string; starts_at: string; minutes: number; name: string; email: string; phone: string; note: string; status: BookingStatus; created_at: string };
export type BookingView = BookingRow & { when: string };

export type BookingDeps = {
  /** Requests that start after `since`, soonest first. */
  list: (ws: string, since: string) => Promise<BookingRow[]>;
  /** Sets the answer on a request that's still waiting. Null when there's no such request, or it was answered. */
  decide: (ws: string, id: string, status: Exclude<BookingStatus, "requested">) => Promise<BookingRow | null>;
  /** The workspace's name and time zone. */
  workspace: (ws: string) => Promise<{ name: string; timezone: string }>;
  /** Sends one email. False when email isn't set up. */
  send: (to: string, mail: Email) => Promise<boolean>;
  now: () => Date;
};

export type RouteOut = { status: number; body: unknown };

const HTTP_OK = 200;
const HTTP_BAD = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_NOT_ALLOWED = 405;
/** Show requests from the last day too, so one answered this morning doesn't vanish. */
const PAST_MS = 86_400_000;
const ID_RE_EXAMPLE = "0b7c3a4e-1f2d-4e5f-8a9b-0c1d2e3f4a5b";
// A uuid, like "0b7c3a4e-1f2d-4e5f-8a9b-0c1d2e3f4a5b". https://regex101.com/r/7xMhQe/1
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ANSWERS = { confirm: "confirmed", decline: "declined" } as const;

const fail = (status: number, error: string): RouteOut => ({ status, body: { error } });

/** Whether a string is a uuid, like a booking or photo id. */
export const isUuid = (v: unknown): v is string => typeof v === "string" && v.length === ID_RE_EXAMPLE.length && ID_RE.test(v);

export async function bookingsRoute(method: string, ws: string, body: Record<string, unknown>, gate: Gate, deps: BookingDeps): Promise<RouteOut> {
  const allowed = await gate(method === "GET" ? "viewer" : "editor");
  if (!allowed.ok) return fail(allowed.status, allowed.error);
  const w = await deps.workspace(ws);
  const view = (r: BookingRow): BookingView => ({ ...r, when: whenText(r.starts_at, w.timezone) });
  if (method === "GET") {
    const rows = await deps.list(ws, new Date(deps.now().getTime() - PAST_MS).toISOString());
    return { status: HTTP_OK, body: { bookings: rows.map(view) } };
  }
  if (method !== "POST") return fail(HTTP_NOT_ALLOWED, "Not allowed.");
  const action = body.action === "confirm" || body.action === "decline" ? body.action : null;
  if (!action) return fail(HTTP_BAD, "Say confirm or decline.");
  if (!isUuid(body.id)) return fail(HTTP_BAD, "That booking isn't right.");
  const row = await deps.decide(ws, body.id, ANSWERS[action]);
  if (!row) return fail(HTTP_NOT_FOUND, "That request was already answered, or it's gone.");
  const when = whenText(row.starts_at, w.timezone);
  const sent = await deps.send(row.email, bookingAnswerEmail({ name: row.name, business: w.name, when, confirmed: action === "confirm" }));
  return { status: HTTP_OK, body: { booking: view(row), sent } };
}
