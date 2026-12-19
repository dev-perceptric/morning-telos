import { customerFor } from "@/lib/billing";
import { PACK_META } from "@/lib/creditTopup";
import { canBuyCredits, creditLookupKey, effectivePlan, isCreditPack } from "@/lib/plans";
import { routeError } from "@/lib/routeError";
import { adminClient, requireRole } from "@/lib/serverAuth";
import { originOf, PAYMENTS_OFF, priceFor, stripe, stripeReady } from "@/lib/stripe";

// Buy a top-up pack of AI credits: a one-time Stripe Checkout. Owner only, like picking a plan. The webhook adds the
// credits once the payment is in (src/lib/creditTopup.ts). Top-up credits never expire.
const BAD_REQUEST = 400;
const NOT_FOUND = 404;
const SERVER_ERROR = 500;
const UNAVAILABLE = 503;

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const auth = await requireRole(request, body.workspaceId, "owner");
  if ("denied" in auth) return auth.denied;
  if (!stripeReady()) return Response.json({ error: PAYMENTS_OFF }, { status: UNAVAILABLE });
  const db = adminClient();
  if (!db) return Response.json({ error: "Add SUPABASE_SECRET_KEY to the server's settings." }, { status: SERVER_ERROR });
  const pack = body.pack;
  if (!isCreditPack(pack)) return Response.json({ error: "Pick a pack of credits." }, { status: BAD_REQUEST });

  const { data: ws, error } = await db.from("workspaces").select("id, name, plan, status, trial_ends_at, stripe_customer_id").eq("id", body.workspaceId).maybeSingle();
  if (error) return routeError(error, "billing-credits", "We couldn't open checkout. Try again.");
  if (!ws) return Response.json({ error: "Workspace not found." }, { status: NOT_FOUND });
  if (!canBuyCredits(effectivePlan(ws).plan)) return Response.json({ error: "Pick a plan first. Then you can buy more credits." }, { status: BAD_REQUEST });

  try {
    const price = await priceFor(creditLookupKey(pack));
    const customer = await customerFor(db, ws, auth.user.email);
    const origin = originOf(request);
    const meta = { workspace_id: ws.id, [PACK_META]: pack };
    const session = await stripe<{ url: string }>("POST", "checkout/sessions", {
      mode: "payment",
      customer,
      client_reference_id: ws.id,
      line_items: [{ price: price.id, quantity: 1 }],
      billing_address_collection: "auto",
      customer_update: { address: "auto", name: "auto" },
      metadata: meta,
      payment_intent_data: { metadata: meta },
      success_url: `${origin}/billing?credits=done`,
      cancel_url: `${origin}/billing`,
    });
    return Response.json({ url: session.url });
  } catch (e) {
    return routeError(e, "billing-credits", "We couldn't open checkout. Try again.");
  }
}
