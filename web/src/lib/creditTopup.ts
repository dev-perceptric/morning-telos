// Top-up packs bought through Stripe Checkout (one-time payments, mode "payment"). POST /api/billing/credits opens the
// Checkout; the webhook reads the paid session here and adds the credits once (ai_credit_topup in
// supabase/053_ai_credits.sql, keyed on the Checkout session id).

import { CREDIT_PACKS, isCreditPack, packUsd, type CreditPack } from "./plans.ts";
import type { StripeEvent } from "./stripe.ts";

/** The metadata key the Checkout session carries the pack in. The workspace is in workspace_id, like the plans. */
export const PACK_META = "credit_pack";

/** Checkout events that can finish a top-up: a card is paid when the session completes, a bank debit later. */
const PAID_EVENTS = new Set(["checkout.session.completed", "checkout.session.async_payment_succeeded"]);

/** True for any Checkout event about a one-time payment. Those are top-ups, never a plan. */
export function isPaymentCheckout(event: StripeEvent): boolean {
  return event.type.startsWith("checkout.session.") && event.data.object.mode === "payment";
}

export type Topup = { workspaceId: string; pack: CreditPack; credits: number; usd: number; ref: string };

/**
 * The top-up a webhook event pays for, or null. Only a paid one-time Checkout session with our metadata counts:
 * a session still waiting on a bank debit adds nothing until checkout.session.async_payment_succeeded.
 */
export function topupOf(event: StripeEvent): Topup | null {
  if (!PAID_EVENTS.has(event.type) || !isPaymentCheckout(event)) return null;
  const o = event.data.object;
  if (o.payment_status !== "paid" || typeof o.id !== "string" || !o.id) return null;
  const meta = (o.metadata ?? {}) as Record<string, unknown>;
  const ws = [meta.workspace_id, o.client_reference_id].find((v): v is string => typeof v === "string" && v !== "") ?? "";
  const pack = meta[PACK_META];
  if (!ws || !isCreditPack(pack)) return null;
  return { workspaceId: ws, pack, credits: CREDIT_PACKS[pack].credits, usd: packUsd(pack), ref: o.id };
}
