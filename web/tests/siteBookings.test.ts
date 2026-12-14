// Booking requests on Cleo's Meetings tab (src/lib/sites/bookings.ts) with a fake gate and database.
import assert from "node:assert/strict";
import test from "node:test";
import type { Email } from "../src/lib/emailKit.ts";
import { bookingsRoute, isBookingId, type BookingDeps, type BookingRow } from "../src/lib/sites/bookings.ts";
import { ROLE_RANK, type Role } from "../src/lib/workspace.ts";
import type { Gate } from "../src/lib/workspaceRoutes.ts";

const OK = 200;
const BAD = 400;
const DENIED = 403;
const NOT_FOUND = 404;
const ID = "0b7c3a4e-1f2d-4e5f-8a9b-0c1d2e3f4a5b";
const NOW = new Date("2027-03-14T17:00:00Z");
const MEETING_MIN = 30;

function gateAs(role: Role): Gate {
  return async (min) => (ROLE_RANK[role] < ROLE_RANK[min] ? { ok: false, status: DENIED, error: `You need ${min} access in this workspace to do that.` } : { ok: true, userId: "me", email: "me@example.com" });
}

const ROW: BookingRow = { id: ID, starts_at: "2027-03-15T14:00:00.000Z", minutes: MEETING_MIN, name: "Ana", email: "ana@example.com", phone: "", note: "", status: "requested", created_at: "2027-03-14T12:00:00.000Z" };

function fake() {
  const box = { rows: [{ ...ROW }], mails: [] as { to: string; mail: Email }[], since: "" };
  const deps: BookingDeps = {
    list: async (_ws, since) => {
      box.since = since;
      return box.rows;
    },
    decide: async (ws, id, status) => {
      const r = box.rows.find((x) => x.id === id && x.status === "requested");
      if (ws !== "w1" || !r) return null;
      r.status = status;
      return { ...r };
    },
    workspace: async () => ({ name: "Lopez & Sons", timezone: "America/Chicago" }),
    send: async (to, mail) => {
      box.mails.push({ to, mail });
      return true;
    },
    now: () => NOW,
  };
  return { deps, box };
}

test("members see the requests with the time in plain words", async () => {
  const { deps, box } = fake();
  const out = await bookingsRoute("GET", "w1", {}, gateAs("viewer"), deps);
  assert.equal(out.status, OK);
  const list = (out.body as { bookings: { when: string }[] }).bookings;
  assert.equal(list[0].when, "Monday, March 15 at 9:00 AM");
  assert.equal(box.since, "2027-03-13T17:00:00.000Z");
});

test("an editor confirms a request and the visitor gets an email", async () => {
  const { deps, box } = fake();
  const out = await bookingsRoute("POST", "w1", { id: ID, action: "confirm" }, gateAs("editor"), deps);
  assert.equal(out.status, OK);
  assert.equal(box.rows[0].status, "confirmed");
  assert.equal(box.mails[0].to, "ana@example.com");
  assert.ok(box.mails[0].mail.subject.includes("You're booked with Lopez & Sons"));
  const again = await bookingsRoute("POST", "w1", { id: ID, action: "decline" }, gateAs("editor"), deps);
  assert.equal(again.status, NOT_FOUND);
});

test("a decline tells the visitor to pick another time", async () => {
  const { deps, box } = fake();
  await bookingsRoute("POST", "w1", { id: ID, action: "decline" }, gateAs("admin"), deps);
  assert.equal(box.rows[0].status, "declined");
  assert.ok(box.mails[0].mail.html.includes("pick another time"));
});

test("viewers can't answer, and bad input is refused", async () => {
  const { deps, box } = fake();
  assert.equal((await bookingsRoute("POST", "w1", { id: ID, action: "confirm" }, gateAs("viewer"), deps)).status, DENIED);
  assert.equal((await bookingsRoute("POST", "w1", { id: ID, action: "maybe" }, gateAs("editor"), deps)).status, BAD);
  assert.equal((await bookingsRoute("POST", "w1", { id: "1 or 1=1", action: "confirm" }, gateAs("editor"), deps)).status, BAD);
  assert.equal((await bookingsRoute("POST", "w2", { id: ID, action: "confirm" }, gateAs("editor"), deps)).status, NOT_FOUND);
  assert.equal(box.rows[0].status, "requested");
  assert.equal(box.mails.length, 0);
  assert.equal(isBookingId(ID.toUpperCase()), true);
});
