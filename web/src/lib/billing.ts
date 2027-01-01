import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { planOfLookup } from "./plans";
import { getSubscription, stripe, type StripeEvent, type Subscription } from "./stripe";

// Keeps each workspace's plan in step with its Stripe subscription. Copied from Arrowsterr's billing.ts
// and Omniscient's applySubscription.

const MS_PER_SECOND = 1_000;
const iso = (unix: number | null | undefined) => (unix ? new Date(unix * MS_PER_SECOND).toISOString() : null);
const idOf = (x: string | { id: string } | null | undefined) => (typeof x === "string" ? x : (x?.id ?? null));
const gone = (status: string) => status === "canceled" || status === "incomplete_expired";

/** The subscription an event is about, if any. */
export function subscriptionOf(event: StripeEvent): string | null {
  const o = event.data.object;
  if (event.type === "checkout.session.completed") return idOf(o.subscription as string | { id: string } | null);
  if (event.type.startsWith("invoice.")) {
    const parent = o.parent as { subscription_details?: { subscription?: string | { id: string } } } | null;
    return idOf((o.subscription as string | { id: string } | null | undefined) ?? parent?.subscription_details?.subscription);
  }
  return typeof o.id === "string" ? o.id : null;
}

/** What Stripe says when the customer or subscription no longer exists there, so there is nothing left to cancel. */
const NOT_IN_STRIPE = ["No such customer", "No such subscription"];
const notInStripe = (e: unknown) => NOT_IN_STRIPE.some((m) => String(e instanceof Error ? e.message : e).includes(m));

/** Stripe lists at most this many subscriptions per call. One customer is one workspace, so one call is enough. */
const LIST_LIMIT = 100;

export type BillingIds = { stripe_customer_id: string | null; stripe_subscription_id: string | null };

/** Every subscription that still bills this workspace: all of its customer's, or the saved one when there's no customer. */
async function liveSubscriptions(ws: BillingIds): Promise<Subscription[]> {
  try {
    if (ws.stripe_customer_id) {
      // Stripe lists every subscription that isn't canceled yet.
      const { data } = await stripe<{ data: Subscription[] }>("GET", "subscriptions", { customer: ws.stripe_customer_id, limit: LIST_LIMIT });
      return data;
    }
    return ws.stripe_subscription_id ? [await getSubscription(ws.stripe_subscription_id)] : [];
  } catch (e) {
    if (notInStripe(e)) return [];
    throw e;
  }
}

/** The ones that haven't ended. A subscription marked for another workspace is never this one's to change or cancel. */
const billing = async (workspaceId: string, ws: BillingIds) =>
  (await liveSubscriptions(ws)).filter((s) => !gone(s.status) && (!s.metadata?.workspace_id || s.metadata.workspace_id === workspaceId));

/**
 * Close every open checkout page, then cancel, right away, every subscription that still bills a workspace. The delete
 * route calls this before it deletes anything, so a deleted workspace never charges again. Returns the ids it canceled, and throws when Stripe can't do
 * it, so the delete stops and can be tried again. A workspace that never paid makes no call to Stripe.
 */
export async function cancelPlans(workspaceId: string, ws: BillingIds): Promise<string[]> {
  if (!ws.stripe_customer_id && !ws.stripe_subscription_id) return [];
  // The pages first: one that was paid a moment ago has its subscription by now, and is canceled with the rest.
  if (ws.stripe_customer_id) {
    await closeOldCheckouts(ws.stripe_customer_id).catch((e) => {
      if (!notInStripe(e)) throw e;
    });
  }
  const mine = await billing(workspaceId, ws);
  await Promise.all(
    mine.map((s) => stripe("DELETE", `subscriptions/${s.id}`, { cancellation_details: { comment: "The workspace was deleted." } }, `cancel-${s.id}`)),
  );
  return mine.map((s) => s.id);
}

/**
 * The subscription that bills this workspace now: the saved one, or the newest on its customer when that one has ended
 * or was never saved. Null only when Stripe says there is none. Throws when Stripe can't be read.
 */
export async function liveSubscription(workspaceId: string, ws: BillingIds): Promise<Subscription | null> {
  const mine = await billing(workspaceId, ws);
  return mine.find((s) => s.id === ws.stripe_subscription_id) ?? mine.sort((a, b) => b.created - a.created)[0] ?? null;
}

/** When the workspace's saved subscription was made, so an older one can't replace it. 0 when it has ended. */
async function currentCreated(subId: string) {
  const sub = await getSubscription(subId).catch((e) => {
    if (notInStripe(e)) return null;
    throw e;
  });
  return sub && !gone(sub.status) ? sub.created : 0;
}

/**
 * Close the customer's other open plan checkouts, so only the newest (`keep`) can be paid. With none to keep, closes
 * every checkout, top-ups too. Throws when one can't be closed: it may have just been paid.
 */
export async function closeOldCheckouts(customer: string, keep?: string): Promise<void> {
  const { data } = await stripe<{ data: { id: string; mode: string }[] }>("GET", "checkout/sessions", { customer, status: "open", limit: LIST_LIMIT });
  await Promise.all(data.filter((c) => !keep || (c.mode === "subscription" && c.id !== keep)).map((c) => closeCheckout(c.id)));
}

export const closeCheckout = (id: string) => stripe("POST", `checkout/sessions/${id}/expire`);

/** How many times a subscription may change while it's being saved before Stripe is asked to send the event again. */
const SYNC_TRIES = 5;
/** The parts of a subscription that are saved. */
const savedParts = (s: Subscription) => JSON.stringify([s.status, s.items.data[0]?.price.id, s.items.data[0]?.current_period_start ?? s.current_period_start, s.trial_end]);

/**
 * Write a subscription's plan, status and billing month to its workspace. Called from the webhook with the
 * subscription as Stripe has it now. Two events can be handled at once, so it's read again after the save, and saved
 * again if it changed: the last one saved is always how Stripe has it. Returns the workspace id, or null when no
 * workspace matches.
 */
export async function syncSubscription(db: SupabaseClient, event: Subscription): Promise<string | null> {
  let sub = event;
  for (let i = 0; i < SYNC_TRIES; i++) {
    const ws = await saveSubscription(db, sub);
    // An ended subscription never changes again.
    if (!ws || gone(sub.status)) return ws;
    const live = await getSubscription(sub.id);
    if (savedParts(live) === savedParts(sub)) return ws;
    sub = { ...live, metadata: { ...sub.metadata, ...live.metadata } };
  }
  throw new Error(`Subscription ${event.id} kept changing while it was saved.`);
}

async function saveSubscription(db: SupabaseClient, event: Subscription): Promise<string | null> {
  let sub = event;
  const customer = idOf(sub.customer);
  const lookup = db.from("workspaces").select("id, plan, stripe_customer_id, stripe_subscription_id");
  const { data: ws, error: readError } = await (sub.metadata?.workspace_id ? lookup.eq("id", sub.metadata.workspace_id) : lookup.eq("stripe_customer_id", customer ?? "")).maybeSingle();
  if (readError) throw new Error(readError.message);
  if (!ws) return null;
  // A subscription never moves to a workspace that already belongs to another Stripe customer.
  if (ws.stripe_customer_id && customer && ws.stripe_customer_id !== customer) {
    console.error(`Subscription ${sub.id} is for customer ${customer}, but workspace ${ws.id} has ${ws.stripe_customer_id}. Left as it is.`);
    return null;
  }
  let ended = gone(sub.status);
  // An older subscription changing or ending never undoes the workspace's current one.
  if (ws.stripe_subscription_id && ws.stripe_subscription_id !== sub.id && (ended || sub.created < (await currentCreated(ws.stripe_subscription_id)))) return ws.id;
  // The current one ended. If the customer has another that still bills, the workspace is on that one now.
  const other = ended ? await liveSubscription(ws.id, { stripe_customer_id: customer, stripe_subscription_id: null }) : null;
  if (other && other.id !== sub.id) {
    sub = other;
    ended = false;
  }
  const item = sub.items.data[0];
  const match = planOfLookup(item?.price.lookup_key);
  // A price with no Morning Telos lookup key keeps the plan as it is, so nobody gets a plan they didn't pay for.
  if (!ended && !match) console.error(`Subscription ${sub.id} has a price with no Morning Telos lookup key. Plan left as ${ws.plan}.`);
  const start = iso(item?.current_period_start ?? sub.current_period_start);
  const { error } = await db
    .from("workspaces")
    .update({
      plan: match?.plan ?? ws.plan,
      status: sub.status,
      stripe_customer_id: customer,
      stripe_subscription_id: ended ? null : sub.id,
      ...(start && !ended ? { period_start: start } : {}),
      // Picked in the last two days of the trial, a plan starts a little after it: the day shown is Stripe's.
      ...(sub.status === "trialing" && sub.trial_end ? { trial_ends_at: iso(sub.trial_end) } : {}),
    })
    .eq("id", ws.id);
  // Throwing makes the webhook answer 500, so Stripe sends the event again.
  if (error) throw new Error(error.message);
  return ws.id;
}

/**
 * The workspace's Stripe customer, made the first time it pays for anything (a plan or a top-up). The idempotency key
 * means two clicks at once still make one customer.
 */
export async function customerFor(db: SupabaseClient, ws: { id: string; name: string; stripe_customer_id: string | null }, email: string | undefined): Promise<string> {
  if (ws.stripe_customer_id) return ws.stripe_customer_id;
  const made = await stripe<{ id: string }>("POST", "customers", { email, name: ws.name, metadata: { workspace_id: ws.id } }, `customer-${ws.id}`);
  const { error } = await db.from("workspaces").update({ stripe_customer_id: made.id }).eq("id", ws.id);
  if (error) throw new Error(error.message);
  return made.id;
}
