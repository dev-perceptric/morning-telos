import type { SupabaseClient } from "@supabase/supabase-js";
import { closeCheckout, closeOldCheckouts, customerFor, liveSubscription, syncSubscription } from "@/lib/billing";
import { firstChargeAt, isPaidPlan, lookupKey, PAID_STATUSES, type PaidPlan } from "@/lib/plans";
import { adminClient, requireRole } from "@/lib/serverAuth";
import { originOf, priceFor, PAYMENTS_OFF, stripe, stripeReady, type Subscription } from "@/lib/stripe";
import { routeError } from "@/lib/routeError";

// Pick or change a plan. Owner only. Copied from Arrowsterr's checkout route.
// With no subscription yet, this opens Stripe Checkout, and days left in the trial stay free (a first plan only). With one, it switches the plan and charges or credits the difference. A switch that costs more waits for its payment.
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const auth = await requireRole(request, body.workspaceId, "owner");
  if ("denied" in auth) return auth.denied;
  if (!stripeReady()) return Response.json({ error: PAYMENTS_OFF }, { status: 503 });
  const db = adminClient();
  if (!db) return Response.json({ error: "Add SUPABASE_SECRET_KEY to the server's settings." }, { status: 500 });
  const plan = body.plan;
  if (!isPaidPlan(plan)) return Response.json({ error: "Pick how many credits you want a month." }, { status: 400 });

  const { data: ws, error } = await db.from("workspaces").select("id, name, plan, status, trial_ends_at, stripe_customer_id, stripe_subscription_id").eq("id", body.workspaceId).maybeSingle();
  if (error) return routeError(error, "billing-checkout", "We couldn't open checkout. Try again.");
  if (!ws) return Response.json({ error: "Workspace not found." }, { status: 404 });

  try {
    const price = await priceFor(lookupKey(plan));
    const origin = originOf(request);

    // Already paying: swap the price on the live subscription. Stripe is asked, because its message about a new
    // subscription can arrive late. When it can't answer, this stops, so nobody ends up with two.
    const paying = await liveSubscription(ws.id, ws);
    if (paying) return await change(db, ws.id, paying, price.id, plan);

    const customer = await customerFor(db, ws, auth.user.email);
    const firstCharge = firstChargeAt(ws);
    const session = await stripe<{ id: string; url: string }>("POST", "checkout/sessions", {
      mode: "subscription",
      customer,
      client_reference_id: ws.id,
      line_items: [{ price: price.id, quantity: 1 }],
      allow_promotion_codes: true,
      billing_address_collection: "auto",
      customer_update: { address: "auto", name: "auto" },
      subscription_data: { metadata: { workspace_id: ws.id }, ...(firstCharge ? { trial_end: Math.floor(firstCharge.getTime() / 1000) } : {}) },
      metadata: { workspace_id: ws.id },
      success_url: `${origin}/billing?checkout=done`,
      cancel_url: `${origin}/billing`,
    });
    // Only this checkout stays open. One paid in another tab in the meantime counts: this one closes and that plan changes.
    await closeOldCheckouts(customer, session.id);
    const paid = await liveSubscription(ws.id, { ...ws, stripe_customer_id: customer });
    if (paid) {
      await closeCheckout(session.id);
      return await change(db, ws.id, paid, price.id, plan);
    }
    return Response.json({ url: session.url });
  } catch (e) {
    return routeError(e, "billing-checkout", "We couldn't open checkout. Try again.");
  }
}

const ON_HOLD = "Your plan is on hold until its last bill is paid. Choose Manage billing to pay it, then pick your plan here.";
const NOT_PAID = "Your payment didn't go through, so your plan stays the same. Choose Manage billing to check your card, then try again.";

/**
 * Swap the price on a live subscription, and save the plan Stripe has after it. When the difference can't be charged,
 * Stripe keeps the old plan (docs.stripe.com/billing/subscriptions/pending-updates) and the owner goes to the bill's
 * own page to pay it. Paid there, the switch happens and the webhook hears about it.
 */
async function change(db: SupabaseClient, workspaceId: string, sub: Subscription, price: string, plan: PaidPlan) {
  if (!PAID_STATUSES.includes(sub.status)) return Response.json({ error: ON_HOLD }, { status: 409 });
  const item = sub.items.data[0];
  // A downgrade scheduled from the portal would switch the plan back at the end of the period. Picking a plan here replaces it.
  const schedule = typeof sub.schedule === "string" ? sub.schedule : sub.schedule?.id;
  if (schedule) await stripe("POST", `subscription_schedules/${schedule}/release`);
  const updated = await stripe<Subscription & { latest_invoice?: { hosted_invoice_url?: string | null } | null }>("POST", `subscriptions/${sub.id}`, {
    items: [{ id: item.id, price }],
    proration_behavior: "always_invoice",
    payment_behavior: "pending_if_incomplete",
    expand: ["latest_invoice"],
  });
  await syncSubscription(db, updated);
  if (updated.pending_update) {
    const url = updated.latest_invoice?.hosted_invoice_url;
    return url ? Response.json({ url }) : Response.json({ error: NOT_PAID }, { status: 402 });
  }
  // On its own: these can't wait for a payment, so they're only changed once the plan has.
  await stripe("POST", `subscriptions/${sub.id}`, { cancel_at_period_end: false, metadata: { workspace_id: workspaceId } });
  return Response.json({ changed: true, plan });
}
