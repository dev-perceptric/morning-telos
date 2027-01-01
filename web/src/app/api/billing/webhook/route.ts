import { subscriptionOf, syncSubscription } from "@/lib/billing";
import { afterPlanChange } from "@/lib/closeoutDb";
import { isPaymentCheckout, topupOf } from "@/lib/creditTopup";
import { adminClient } from "@/lib/serverAuth";
import { getSubscription, readEvent, type Subscription } from "@/lib/stripe";
import { WEBHOOK_EVENTS } from "@/lib/stripeWebhook";

// Stripe calls this on every billing change. scripts/stripe-setup.mjs makes the webhook in Stripe for
// https://chat.morningtelos.com/api/billing/webhook with these events (deploy/deploy-web.sh runs it and saves the signing
// secret as STRIPE_WEBHOOK_SECRET). Copied from Arrowsterr's and Omniscient's billing webhook.
const EVENTS = new Set<string>(WEBHOOK_EVENTS);

export async function POST(request: Request) {
  const raw = await request.text();
  const event = readEvent(raw, request.headers.get("stripe-signature"));
  if (!event) return Response.json({ error: "Bad signature." }, { status: 400 });
  if (!EVENTS.has(event.type)) return Response.json({ received: true, skipped: event.type });
  const db = adminClient();
  if (!db) return Response.json({ error: "Add SUPABASE_SECRET_KEY to the server's settings." }, { status: 500 });

  // Each event once. Stripe resends until it gets a 2xx, so a failure below removes the mark. One that was marked but
  // never finished (the server stopped) runs again: everything below is safe to do twice.
  const { error: dupe } = await db.from("stripe_events").insert({ id: event.id, type: event.type });
  if (dupe) {
    if (dupe.code !== "23505") return Response.json({ error: dupe.message }, { status: 500 });
    const { data: seen, error } = await db.from("stripe_events").select("done_at").eq("id", event.id).maybeSingle();
    if (error) return Response.json({ error: error.message }, { status: 500 });
    if (seen?.done_at) return Response.json({ received: true, duplicate: true });
  }
  const finish = async () => {
    const { error } = await db.from("stripe_events").update({ done_at: new Date().toISOString() }).eq("id", event.id);
    if (error) throw new Error(error.message);
    return Response.json({ received: true });
  };

  try {
    // A one-time Checkout is a top-up pack, never a plan: add its credits once (keyed on the session id) and stop.
    if (isPaymentCheckout(event)) {
      const t = topupOf(event);
      if (t) {
        const { data: added, error } = await db.rpc("ai_credit_topup", { p_ws: t.workspaceId, p_usd: t.usd, p_credits: t.credits, p_ref: t.ref });
        if (error) throw new Error(error.message);
        if (added !== true) console.warn(`Stripe top-up ${t.ref} for workspace ${t.workspaceId} added nothing (already added, or the workspace is gone).`);
      }
      return await finish();
    }
    const subId = subscriptionOf(event);
    if (subId) {
      // Events can arrive out of order, so read the subscription as it is now. A deleted one can't be read, so its event copy is used.
      const sub = event.type === "customer.subscription.deleted" ? (event.data.object as unknown as Subscription) : await getSubscription(subId);
      if (event.type === "checkout.session.completed" && !sub.metadata?.workspace_id) {
        const ws = event.data.object.client_reference_id;
        if (typeof ws === "string") sub.metadata = { ...sub.metadata, workspace_id: ws };
      }
      const ws = await syncSubscription(db, sub);
      // A subscription that ended revokes the brand keys and queues the brands' removal; one that came back within
      // 30 days stops the removal and makes fresh keys (src/lib/closeout.ts). Partner problems never fail this.
      if (ws) await afterPlanChange(db, ws);
    }
    return await finish();
  } catch (e) {
    await db.from("stripe_events").delete().eq("id", event.id);
    const message = e instanceof Error ? e.message : String(e);
    console.error("Stripe webhook failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
