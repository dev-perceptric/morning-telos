// Make Morning Telos's products and prices in Stripe: STRIPE_SECRET_KEY=sk_... npm run stripe:setup
// Run it once with the test key and once with the live key. Safe to run again: it only adds what is missing,
// and moves a lookup key to a new price when a plan's price changed in src/lib/plans.ts.
// Customers already paying keep their old price until you move them in Stripe.
//
// With WEBHOOK_URL set, it also makes sure Stripe has one webhook at that URL with the events the app handles
// (src/lib/stripeWebhook.ts). WEBHOOK_ID is the endpoint whose signing secret the server saved. Any other endpoint at the
// URL is replaced, because Stripe shows a secret only when it makes one. A new endpoint's id and secret are printed on
// their own lines as STRIPE_WEBHOOK_ID=we_... and STRIPE_WEBHOOK_SECRET=whsec_... for deploy/deploy-web.sh to save.
// The app image runs it on every deploy (deploy/deploy-web.sh).
// Copied from Omniscient's and Arrowsterr's scripts/stripe-setup.mjs (Arrowsterr's REST client, no stripe package).

import { CREDIT_PACKS, PACK_IDS, PAID_PLANS, PLANS, creditLookupKey, lookupKey, packCents, priceCents } from "../src/lib/plans.ts";
import { planWebhook, WEBHOOK_EVENTS } from "../src/lib/stripeWebhook.ts";

const key = (process.env.STRIPE_SECRET_KEY ?? "").trim();
if (!key) {
  console.error("Set STRIPE_SECRET_KEY first.");
  process.exit(1);
}

function encode(params, prefix = "", out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    const name = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") encode(v, name, out);
    else out.append(name, String(v));
  }
  return out;
}

async function stripe(method, path, params = {}) {
  const body = encode(params);
  const res = await fetch(`https://api.stripe.com/v1/${path}${method === "GET" && body.size ? `?${body}` : ""}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: method === "GET" ? undefined : body,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${data.error?.message ?? res.status}`);
  return data;
}

const planPrices = {};
for (const id of PAID_PLANS) {
  const plan = PLANS[id];
  const productId = `morningtelos_${id}`;
  const product = await stripe("GET", `products/${productId}`).catch(() => null);
  // The name people see at checkout and on invoices, like "Morning Telos, 4,000 credits a month".
  const name = `Morning Telos, ${plan.name}`;
  if (!product) {
    await stripe("POST", "products", { id: productId, name, metadata: { plan: id } });
    console.log("Made product", productId);
  } else if (!product.active || product.name !== name) {
    await stripe("POST", `products/${productId}`, { active: true, name });
  }
  const interval = "month";
  const lk = lookupKey(id, interval);
  const cents = priceCents(id);
  const { data } = await stripe("GET", "prices", { lookup_keys: [lk], active: true, limit: 1 });
  if (data[0]?.unit_amount === cents && data[0]?.recurring?.interval === interval) {
    planPrices[productId] = data[0].id;
    console.log(`${lk}: $${cents / 100} ok`);
    continue;
  }
  const price = await stripe("POST", "prices", {
    product: productId,
    currency: "usd",
    unit_amount: cents,
    recurring: { interval },
    lookup_key: lk,
    transfer_lookup_key: true,
    tax_behavior: "exclusive",
    metadata: { plan: id, interval },
  });
  planPrices[productId] = price.id;
  console.log(`${lk}: $${cents / 100} ${data[0] ? "updated" : "made"}`);
}

// Stripe's customer portal lets people switch plans too, so it must offer the sizes above and nothing older.
// A problem here is only reported, so the top-ups and the webhook below still get set up.
try {
  const portals = await stripe("GET", "billing_portal/configurations", { is_default: true, active: true, limit: 1 });
  if (portals.data[0]?.features.subscription_update.enabled) {
    const products = Object.entries(planPrices).map(([product, id]) => ({ product, prices: [id] }));
    await stripe("POST", `billing_portal/configurations/${portals.data[0].id}`, { features: { subscription_update: { enabled: true, default_allowed_updates: ["price"], products } } });
    console.log(`Portal: offers ${products.length} sizes`);
  }
  // The old Starter plan is no longer sold.
  for (const [path, id] of [["prices", (await stripe("GET", "prices", { lookup_keys: ["morningtelos_starter_month"], active: true, limit: 1 })).data[0]?.id], ["products", "morningtelos_starter"]]) {
    const old = id && (await stripe("GET", `${path}/${id}`).catch(() => null));
    if (!old?.active) continue;
    await stripe("POST", `${path}/${id}`, { active: false });
    console.log(`Retired ${id}`);
  }
} catch (e) {
  console.error("Portal or old plan not updated:", e.message);
}

// Top-up packs of AI credits: one product, one one-time price per pack (src/lib/plans.ts CREDIT_PACKS). Bought through
// POST /api/billing/credits, added by the webhook (src/lib/creditTopup.ts).
const creditsProduct = "morningtelos_credits";
const made = await stripe("GET", `products/${creditsProduct}`).catch(() => null);
if (!made) {
  await stripe("POST", "products", { id: creditsProduct, name: "Morning Telos AI credits", metadata: { kind: "credits" } });
  console.log("Made product", creditsProduct);
} else if (!made.active) {
  await stripe("POST", `products/${creditsProduct}`, { active: true });
}
for (const pack of PACK_IDS) {
  const lk = creditLookupKey(pack);
  const cents = packCents(pack);
  const { data } = await stripe("GET", "prices", { lookup_keys: [lk], active: true, limit: 1 });
  if (data[0]?.unit_amount === cents && !data[0]?.recurring) {
    console.log(`${lk}: $${cents / 100} ok`);
    continue;
  }
  await stripe("POST", "prices", {
    product: creditsProduct,
    currency: "usd",
    unit_amount: cents,
    lookup_key: lk,
    transfer_lookup_key: true,
    tax_behavior: "exclusive",
    metadata: { credit_pack: pack, credits: CREDIT_PACKS[pack].credits },
  });
  console.log(`${lk}: $${cents / 100} ${data[0] ? "updated" : "made"}`);
}

const webhookUrl = (process.env.WEBHOOK_URL ?? "").trim();
if (webhookUrl) {
  const endpoints = [];
  let after;
  for (;;) {
    const page = await stripe("GET", "webhook_endpoints", { limit: 100, starting_after: after });
    endpoints.push(...page.data);
    if (!page.has_more || page.data.length === 0) break;
    after = page.data[page.data.length - 1].id;
  }
  const plan = planWebhook(endpoints, webhookUrl, (process.env.WEBHOOK_ID ?? "").trim());
  for (const id of plan.remove) {
    await stripe("DELETE", `webhook_endpoints/${id}`);
    console.log(`Webhook: removed ${id}`);
  }
  if (plan.update) {
    await stripe("POST", `webhook_endpoints/${plan.update.id}`, { enabled_events: plan.update.events, disabled: false });
    console.log(`Webhook: ${plan.update.id} now has the app's events and is on`);
  }
  if (plan.create) {
    const made = await stripe("POST", "webhook_endpoints", { url: webhookUrl, enabled_events: [...WEBHOOK_EVENTS], description: "Morning Telos app billing" });
    console.log(`Webhook: made ${made.id} for ${webhookUrl}`);
    console.log(`STRIPE_WEBHOOK_ID=${made.id}`);
    console.log(`STRIPE_WEBHOOK_SECRET=${made.secret}`);
  } else if (!plan.update) {
    console.log(`Webhook: ${webhookUrl} ok`);
  }
}
console.log("Done.");
