// Open times for a live site's booking section (src/lib/sites/bookingSlots.ts).
import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_BOOKING } from "../src/lib/booking.ts";
import { isOpen, MAX_DAYS, openSlots, whenText, zonedTime, zoneOf } from "../src/lib/sites/bookingSlots.ts";

const ZONE = "America/Chicago";
/** Sunday, March 14, 2027 at noon in Chicago. The clocks moved forward that morning. */
const SUNDAY_NOON = new Date("2027-03-14T17:00:00Z");
const MONDAY_UTC = Date.parse("2027-03-15T00:00:00Z");
const NINE_AM = 540;
const PER_DAY = 11;
const ONE_DAY = [1];
const LATE = new Date("2027-03-15T21:30:00Z");

test("9 AM in Chicago lands on the right hour on each side of the clock change", () => {
  assert.equal(new Date(zonedTime(MONDAY_UTC, NINE_AM, ZONE)).toISOString(), "2027-03-15T14:00:00.000Z");
  assert.equal(new Date(zonedTime(Date.parse("2027-03-12T00:00:00Z"), NINE_AM, ZONE)).toISOString(), "2027-03-12T15:00:00.000Z");
});

test("weekdays 9 to 5 give 11 times a day, starting with the next weekday", () => {
  const days = openSlots(DEFAULT_BOOKING, ZONE, SUNDAY_NOON);
  assert.equal(days.length, MAX_DAYS);
  assert.equal(days[0].label, "Monday, March 15");
  assert.equal(days[0].slots.length, PER_DAY);
  assert.equal(days[0].slots[0].label, "9:00 AM");
  assert.equal(days[0].slots[1].label, "9:45 AM");
  assert.equal(days.map((d) => d.label).includes("Saturday, March 20"), false);
});

test("times taken and times too soon are left out", () => {
  const taken = new Set(["2027-03-15T14:00:00.000Z"]);
  const days = openSlots({ ...DEFAULT_BOOKING, days: ONE_DAY }, ZONE, SUNDAY_NOON, taken);
  assert.equal(days[0].slots[0].label, "9:45 AM");
  assert.equal(isOpen(days, "2027-03-15T14:00:00.000Z"), false);
  assert.equal(isOpen(days, "2027-03-15T14:45:00.000Z"), true);
  const late = openSlots({ ...DEFAULT_BOOKING, days: ONE_DAY }, ZONE, LATE);
  assert.equal(late[0].label, "Monday, March 22");
});

test("a bad time zone falls back, and the time reads in plain words", () => {
  assert.equal(zoneOf("Not/AZone"), ZONE);
  assert.equal(zoneOf("Europe/Paris"), "Europe/Paris");
  assert.equal(whenText("2027-03-15T14:00:00.000Z", ZONE), "Monday, March 15 at 9:00 AM");
});
