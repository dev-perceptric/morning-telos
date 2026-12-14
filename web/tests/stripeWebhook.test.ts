import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { planWebhook, WEBHOOK_EVENTS } from "../src/lib/stripeWebhook.ts";

const URL_ = "https://chat.morningtelos.com/api/billing/webhook";
const all = [...WEBHOOK_EVENTS];

test("no endpoint at our URL: make one", () => {
  assert.deepEqual(planWebhook([{ id: "we_old", url: "https://chat.morningtelos.com/hooks/stripe" }], URL_, true), { remove: [], create: true });
});

test("an endpoint at our URL but no saved secret: replace it, since its secret can't be read back", () => {
  assert.deepEqual(planWebhook([{ id: "we_1", url: URL_, enabled_events: all }], URL_, false), { remove: ["we_1"], create: true });
});

test("other apps' endpoints are never touched", () => {
  const plan = planWebhook([{ id: "we_other", url: "https://example.com/hook" }, { id: "we_1", url: URL_, enabled_events: all }], URL_, false);
  assert.deepEqual(plan.remove, ["we_1"]);
});

test("a working endpoint with a saved secret is kept as it is", () => {
  assert.deepEqual(planWebhook([{ id: "we_1", url: URL_, status: "enabled", enabled_events: all }], URL_, true), { remove: [], create: false });
  assert.deepEqual(planWebhook([{ id: "we_1", url: URL_, status: "enabled", enabled_events: ["*"] }], URL_, true), { remove: [], create: false });
});

test("a kept endpoint missing events, or turned off, gets the events and is turned on", () => {
  assert.deepEqual(planWebhook([{ id: "we_1", url: URL_, enabled_events: ["invoice.paid"] }], URL_, true), { remove: [], create: false, update: { id: "we_1", events: all } });
  assert.deepEqual(planWebhook([{ id: "we_1", url: URL_, status: "disabled", enabled_events: all }], URL_, true).update, { id: "we_1", events: all });
});

test("extra endpoints at our URL are removed, so Stripe sends each event once", () => {
  assert.deepEqual(planWebhook([{ id: "we_1", url: URL_, enabled_events: all }, { id: "we_2", url: URL_, enabled_events: all }], URL_, true), { remove: ["we_2"], create: false });
});

test("the webhook route handles exactly the events the setup asks Stripe for", () => {
  const route = readFileSync(new URL("../src/app/api/billing/webhook/route.ts", import.meta.url), "utf8");
  assert.ok(route.includes("new Set<string>(WEBHOOK_EVENTS)"), "the webhook route must build its event list from WEBHOOK_EVENTS");
});
