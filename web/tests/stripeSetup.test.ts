import assert from "node:assert/strict";
import test from "node:test";
import { PAID_PLANS } from "../src/lib/plans.ts";

type Row = Record<string, unknown> & { id: string; active: boolean };

test("stripe:setup makes the three sizes, points Stripe's portal at them, retires Starter and reprices top-ups", async () => {
  const products = new Map<string, Row>([
    ["morningtelos_starter", { id: "morningtelos_starter", active: true, name: "Morning Telos Starter" }],
    ["morningtelos_pro", { id: "morningtelos_pro", active: true, name: "Morning Telos Pro" }],
    ["morningtelos_credits", { id: "morningtelos_credits", active: true, name: "Morning Telos AI credits" }],
  ]);
  const prices: Row[] = [
    { id: "price_starter", active: true, lookup_key: "morningtelos_starter_month", unit_amount: 4900, recurring: { interval: "month" } },
    { id: "price_pro", active: true, lookup_key: "morningtelos_pro_month", unit_amount: 14900, recurring: { interval: "month" } },
    { id: "price_1000", active: true, lookup_key: "morningtelos_credits_1000", unit_amount: 1000, recurring: null },
  ];
  let portal: URLSearchParams | null = null;
  const ok = (x: unknown) => new Response(JSON.stringify(x), { status: 200 });
  const real = globalThis.fetch;
  const saved = { key: process.env.STRIPE_SECRET_KEY, url: process.env.WEBHOOK_URL };
  process.env.STRIPE_SECRET_KEY = "sk_test_fake";
  delete process.env.WEBHOOK_URL;
  globalThis.fetch = (async (input: string, init: { method: string; body?: URLSearchParams }) => {
    const url = new URL(input);
    const path = url.pathname.replace("/v1/", "");
    const [kind, id] = path.split("/");
    const body = init.body ?? new URLSearchParams();
    if (path === "billing_portal/configurations") return ok({ data: [{ id: "bpc_1", features: { subscription_update: { enabled: true } } }] });
    if (kind === "billing_portal") {
      portal = body;
      return ok({});
    }
    if (init.method === "GET" && kind === "prices" && !id) return ok({ data: prices.filter((p) => p.active && p.lookup_key === url.searchParams.get("lookup_keys[0]")).slice(-1) });
    if (init.method === "POST" && kind === "prices" && !id) {
      const row = { id: `price_new_${prices.length}`, active: true, lookup_key: body.get("lookup_key"), unit_amount: Number(body.get("unit_amount")), recurring: body.get("recurring[interval]") ? { interval: "month" } : null };
      prices.push(row);
      return ok(row);
    }
    if (init.method === "POST" && path === "products") {
      products.set(body.get("id")!, { id: body.get("id")!, active: true, name: body.get("name") });
      return ok({});
    }
    const row = kind === "prices" ? prices.find((p) => p.id === id) : products.get(id);
    if (!row) return new Response(JSON.stringify({ error: { message: "No such thing" } }), { status: 404 });
    if (init.method === "POST") Object.assign(row, body.has("active") ? { active: body.get("active") === "true" } : {}, body.has("name") ? { name: body.get("name") } : {});
    return ok(row);
  }) as unknown as typeof fetch;
  try {
    await import("../scripts/stripe-setup.mjs" as string);
  } finally {
    globalThis.fetch = real;
    if (saved.key === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = saved.key;
    if (saved.url !== undefined) process.env.WEBHOOK_URL = saved.url;
  }
  const live = (key: string) => prices.filter((p) => p.active && p.lookup_key === key).at(-1)?.unit_amount;
  assert.deepEqual(["base", "pro", "max"].map((p) => live(`morningtelos_${p}_month`)), [5900, 14900, 29500]);
  assert.deepEqual([live("morningtelos_credits_1000"), live("morningtelos_credits_5000")], [2000, 9000]);
  assert.equal(products.get("morningtelos_pro")!.name, "Morning Telos, 10,000 credits a month");
  assert.deepEqual([prices[0].active, products.get("morningtelos_starter")!.active], [false, false], "Starter is retired");
  assert.ok(portal, "the portal was updated");
  const sold = (portal as URLSearchParams);
  assert.deepEqual(PAID_PLANS.map((_, i) => sold.get(`features[subscription_update][products][${i}][product]`)), PAID_PLANS.map((p) => `morningtelos_${p}`));
  assert.equal(sold.get("features[subscription_update][products][1][prices][0]"), "price_pro");
  assert.equal([...sold.keys()].some((k) => k.includes("[products][3]")), false);
});
