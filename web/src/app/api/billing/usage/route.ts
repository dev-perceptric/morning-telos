import { topupBalance } from "@/lib/aiUsageDb";
import { removalOf } from "@/lib/closeout";
import { creditsResetAt, spendWindowStart } from "@/lib/meter";
import { canBuyCredits, creditsOf, effectivePlan } from "@/lib/plans";
import { adminClient, requireRole } from "@/lib/serverAuth";

// How much of this period's AI allowance the workspace used, for the Billing page's meter, in credits (src/lib/plans.ts)
// and in dollars, plus the top-up credits left. Anyone in the workspace may read it. AI spend (ai_usage) and top-ups
// (ai_credit_balances) are server only, so this route reads them with the server key, for this workspace only.
// Never returns the Stripe ids: just whether billing is set up, so the owner sees Manage billing.
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const auth = await requireRole(request, body.workspaceId, "viewer");
  if ("denied" in auth) return auth.denied;
  const db = adminClient();
  if (!db) return Response.json({ error: "Add SUPABASE_SECRET_KEY to the server's settings." }, { status: 500 });
  const { data: ws } = await db.from("workspaces").select("plan, status, trial_ends_at, period_start, created_at, stripe_customer_id").eq("id", body.workspaceId).maybeSingle();
  if (!ws) return Response.json({ error: "That workspace was not found." }, { status: 404 });
  const plan = effectivePlan(ws);
  const since = spendWindowStart(ws);
  const { data: spent, error } = await db.rpc("ai_spend", { p_ws: body.workspaceId, p_since: since });
  const topupUsd = error ? 0 : await topupBalance(db, body.workspaceId).catch(() => null);
  if (error || topupUsd === null) return Response.json({ error: "We couldn't read your AI use. Try again." }, { status: 500 });
  const spentUsd = Number(spent ?? 0);
  const used = Math.round(spentUsd * 100) / 100;
  // The internal plan has no real limit, so no meter.
  const allowance = plan.plan === "internal" ? null : plan.aiAllowance;
  const percent = allowance ? Math.min(100, Math.round((spentUsd / allowance) * 100)) : 0;
  const credits = {
    monthly: allowance === null ? null : creditsOf(allowance),
    monthlyLeft: allowance === null ? null : creditsOf(allowance - spentUsd),
    topup: creditsOf(topupUsd),
    resetsAt: creditsResetAt(ws),
    canBuy: canBuyCredits(plan.plan),
    trial: plan.trialCredits,
  };
  // With no plan, what will be deleted and when. The page works without it.
  const removal =
    plan.plan === "expired"
      ? await removalOf(db, body.workspaceId).then(
          (r) => r.removal,
          (e) => (console.error("What's left to delete wasn't read:", e instanceof Error ? e.message : e), null),
        )
      : null;
  return Response.json({ plan: plan.plan, daysLeft: plan.daysLeft, status: plan.status, used, allowance, percent, since, credits, hasBilling: Boolean(ws.stripe_customer_id), removal });
}
