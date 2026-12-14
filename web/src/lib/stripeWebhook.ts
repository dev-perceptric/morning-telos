// The Stripe webhook the app needs: its events, and what scripts/stripe-setup.mjs must change in Stripe to have one.
// No imports, so the setup script can load it in the app image (deploy/deploy-web.sh runs it there).

/** The billing events the webhook route handles (src/app/api/billing/webhook/route.ts). */
export const WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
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
 * Stripe shows a signing secret only when the endpoint is made. So when the server has no secret saved
 * (`secretKnown` false), any endpoint already at the URL can't be checked against, and is replaced.
 */
export function planWebhook(endpoints: Endpoint[], url: string, secretKnown: boolean): WebhookPlan {
  const ours = endpoints.filter((e) => e.url === url);
  if (!secretKnown || ours.length === 0) return { remove: ours.map((e) => e.id), create: true };
  const [keep, ...extra] = ours;
  const events = [...WEBHOOK_EVENTS];
  const has = new Set(keep.enabled_events ?? []);
  const needsUpdate = keep.status === "disabled" || !(has.has("*") || events.every((e) => has.has(e)));
  return { remove: extra.map((e) => e.id), create: false, ...(needsUpdate ? { update: { id: keep.id, events } } : {}) };
}
