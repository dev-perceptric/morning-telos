// The Stripe webhook the app needs: its events, and what scripts/stripe-setup.mjs must change in Stripe to have one.
// No imports, so the setup script can load it in the app image (deploy/deploy-web.sh runs it there).

/** The billing events the webhook route handles (src/app/api/billing/webhook/route.ts). */
export const WEBHOOK_EVENTS = [
  "checkout.session.completed",
  // A top-up paid by bank debit is paid later than its Checkout (src/lib/creditTopup.ts).
  "checkout.session.async_payment_succeeded",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  // A bigger plan whose payment was late went through.
  "customer.subscription.pending_update_applied",
  "invoice.paid",
  "invoice.payment_failed",
] as const;

export type Endpoint = { id: string; url: string; status?: string; enabled_events?: string[] };

export type WebhookPlan = {
  /** Endpoints at our URL to delete before making a new one. */
  remove: string[];
  /** Make a new endpoint (its signing secret is shown once, when it's made). */
  create: boolean;
  /** An endpoint to keep, with the events it must have. */
  update?: { id: string; events: string[] };
};

/**
 * What to change so Stripe has one working webhook at `url`.
 * Stripe shows a signing secret only when the endpoint is made, so the server saves the secret with the endpoint's id
 * (`savedId`). Only that endpoint's secret is known. Any other endpoint at the URL can't be checked against and is
 * replaced: a secret saved without an id, or for an endpoint that's gone, belongs to no endpoint we can trust.
 */
export function planWebhook(endpoints: Endpoint[], url: string, savedId: string): WebhookPlan {
  const ours = endpoints.filter((e) => e.url === url);
  const keep = savedId ? ours.find((e) => e.id === savedId) : undefined;
  if (!keep) return { remove: ours.map((e) => e.id), create: true };
  const extra = ours.filter((e) => e.id !== keep.id).map((e) => e.id);
  const events = [...WEBHOOK_EVENTS];
  const has = new Set(keep.enabled_events ?? []);
  const needsUpdate = keep.status === "disabled" || !(has.has("*") || events.every((e) => has.has(e)));
  return { remove: extra, create: false, ...(needsUpdate ? { update: { id: keep.id, events } } : {}) };
}
