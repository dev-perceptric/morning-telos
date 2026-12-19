// Reading a paid top-up pack from a Stripe webhook event (src/lib/creditTopup.ts). No Stripe: the events are made here.
import assert from "node:assert/strict";
import test from "node:test";
import { isPaymentCheckout, PACK_META, topupOf } from "../src/lib/creditTopup.ts";
import { WEBHOOK_EVENTS } from "../src/lib/stripeWebhook.ts";

const session = (o: Record<string, unknown> = {}) => ({
  id: "cs_test_1",
  object: "checkout.session",
  mode: "payment",
  payment_status: "paid",
  client_reference_id: "ws1",
  metadata: { workspace_id: "ws1", [PACK_META]: "1000" },
  ...o,
});
const ev = (type: string, object: Record<string, unknown>) => ({ id: "evt_1", type, data: { object } });

test("a paid one-time Checkout with our metadata adds its pack, keyed on the session id", () => {
  assert.deepEqual(topupOf(ev("checkout.session.completed", session())), { workspaceId: "ws1", pack: "1000", credits: 1000, usd: 5, ref: "cs_test_1" });
  assert.deepEqual(topupOf(ev("checkout.session.completed", session({ metadata: { workspace_id: "ws1", [PACK_META]: "5000" } })))?.usd, 25);
  // A bank debit is paid later, on its own event.
  assert.equal(topupOf(ev("checkout.session.completed", session({ payment_status: "unpaid" }))), null);
  assert.equal(topupOf(ev("checkout.session.async_payment_succeeded", session()))?.credits, 1000);
  assert.ok(WEBHOOK_EVENTS.includes("checkout.session.async_payment_succeeded"));
});

test("anything else adds nothing: a plan's Checkout, another pack, no workspace, a failed payment", () => {
  assert.equal(topupOf(ev("checkout.session.completed", session({ mode: "subscription" }))), null);
  assert.equal(topupOf(ev("checkout.session.completed", session({ metadata: { workspace_id: "ws1", [PACK_META]: "999999" } }))), null);
  assert.equal(topupOf(ev("checkout.session.completed", session({ metadata: { [PACK_META]: "1000" }, client_reference_id: null }))), null);
  assert.equal(topupOf(ev("checkout.session.completed", session({ metadata: {} }))), null);
  assert.equal(topupOf(ev("checkout.session.async_payment_failed", session())), null);
  assert.equal(topupOf(ev("checkout.session.completed", session({ id: "" }))), null);
  // The workspace id from the session when the metadata has none.
  assert.equal(topupOf(ev("checkout.session.completed", session({ metadata: { [PACK_META]: "1000" } })))?.workspaceId, "ws1");
});

test("isPaymentCheckout: one-time Checkout events only, never a subscription or an invoice", () => {
  assert.equal(isPaymentCheckout(ev("checkout.session.completed", session())), true);
  assert.equal(isPaymentCheckout(ev("checkout.session.async_payment_failed", session())), true);
  assert.equal(isPaymentCheckout(ev("checkout.session.completed", session({ mode: "subscription" }))), false);
  assert.equal(isPaymentCheckout(ev("invoice.paid", { mode: "payment" })), false);
});
