"use client";

// Billing, like the current app's Billing page (app/public/app.js renderBilling): the plan in force with this period's
// AI meter, then the plans. The owner picks a plan (Stripe Checkout) or manages it (Stripe's portal); everyone else
// sees where things stand. Stripe sends people back to /billing.

import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { track } from "@/lib/analytics";
import { CREDIT_PACKS, creditsLine, effectivePlan, firstChargeAt, formatCredits, monthlyCredits, PACK_IDS, PAID_PLANS, PLANS, type CreditPack, type CreditsView, type PaidPlan, type PlanState } from "@/lib/plans";
import { KEPT_LINE, removalLine, type Removal } from "@/lib/removal";
import { callApi, message } from "./nav";
import type { Workspace } from "./Settings";
import { ErrorText, Notice, PageHead, Section } from "./ui";

type Usage = { plan: string; daysLeft: number; used: number; allowance: number | null; percent: number; credits?: CreditsView; hasBilling: boolean; removal?: Removal | null };

const BLURB: Record<PaidPlan, string> = {
  starter: `Your full AI team with ${formatCredits(monthlyCredits("starter"))} AI credits a month.`,
  pro: `Your full AI team with ${formatCredits(monthlyCredits("pro"))} AI credits a month.`,
};

/** The two top-up buttons. Owner only (the route checks too). Opens Stripe Checkout for a one-time payment. */
export function BuyCredits({ sb, ws, small = false }: { sb: SupabaseClient; ws: Workspace; small?: boolean }) {
  const [busy, setBusy] = useState<CreditPack | "">("");
  const [error, setError] = useState("");
  if (ws.role !== "owner") return <p className="text-[13px] text-ink-3">Ask the workspace owner to buy more credits.</p>;
  const buy = async (pack: CreditPack) => {
    setBusy(pack);
    setError("");
    try {
      const out = await callApi<{ url: string }>(sb, "/api/billing/credits", { workspaceId: ws.id, pack });
      track("credits_chosen", { pack });
      return window.location.assign(out.url);
    } catch (e) {
      setError(message(e));
    }
    setBusy("");
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {PACK_IDS.map((p) => (
          <button key={p} type="button" className={`btn${small ? " sm" : ""}`} disabled={busy !== ""} onClick={() => buy(p)}>
            {busy === p ? "Opening..." : `Buy ${formatCredits(CREDIT_PACKS[p].credits)} credits for $${CREDIT_PACKS[p].price}`}
          </button>
        ))}
      </div>
      {error ? <ErrorText>{error}</ErrorText> : null}
    </div>
  );
}

/** "January 14, 2027" */
const longDate = (d: Date) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
/** A plan picked during the trial, before its first payment. */
const pickedInTrial = (p: PlanState) => p.paid && p.plan !== "internal" && p.status === "trialing";

/** By the plan buttons: the day of the first payment, while there are free days left. Nothing otherwise. */
export function FirstCharge({ ws }: { ws: Workspace }) {
  const plan = effectivePlan(ws);
  const at = plan.plan === "internal" ? null : pickedInTrial(plan) ? new Date(ws.trial_ends_at) : firstChargeAt(ws);
  return at ? <p className="mb-2 text-[13px] text-ink-3">You won&apos;t be charged until {longDate(at)}.</p> : null;
}

/** `embedded`: drawn inside Settings, which shows the title, so only the Manage billing button stays. */
export function BillingPage({ sb, ws, onChanged, embedded = false }: { sb: SupabaseClient; ws: Workspace; onChanged: () => void; embedded?: boolean }) {
  const owner = ws.role === "owner";
  const plan = effectivePlan(ws);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState("");
  const [usageError, setUsageError] = useState(false);
  const [busy, setBusy] = useState("");
  const [done, setDone] = useState(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("checkout") === "done") return "Thanks! Your plan is active.";
    return q.get("credits") === "done" ? "Thanks! Your new credits will show here in a moment." : "";
  });

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.has("checkout") || q.has("credits")) window.history.replaceState(null, "", window.location.pathname);
    let live = true;
    callApi<Usage>(sb, "/api/billing/usage", { workspaceId: ws.id })
      .then((u) => live && setUsage(u))
      .catch(() => live && setUsageError(true));
    return () => {
      live = false;
    };
  }, [sb, ws.id]);

  const choose = async (p: PaidPlan) => {
    setBusy(p);
    setError("");
    try {
      const out = await callApi<{ url?: string; changed?: boolean }>(sb, "/api/billing/checkout", { workspaceId: ws.id, plan: p });
      track("plan_chosen", { plan: p });
      if (out.url) return window.location.assign(out.url);
      if (out.changed) {
        setDone(`You're on ${PLANS[p].name} now.`);
        onChanged();
      }
    } catch (e) {
      setError(message(e));
    }
    setBusy("");
  };
  const portal = async () => {
    setBusy("portal");
    setError("");
    try {
      const out = await callApi<{ url: string }>(sb, "/api/billing/portal", { workspaceId: ws.id });
      window.location.assign(out.url);
    } catch (e) {
      setError(message(e));
      setBusy("");
    }
  };

  const name = plan.plan === "trial" ? "Free trial" : plan.plan === "internal" ? "Morning Telos team" : plan.plan === "expired" ? "No plan" : PLANS[plan.plan].name;
  const badge = pickedInTrial(plan) ? `Free until ${longDate(new Date(ws.trial_ends_at))}` : plan.plan === "trial" ? `${plan.daysLeft} day${plan.daysLeft === 1 ? "" : "s"} left` : plan.plan === "expired" ? "Ended" : (plan.status ?? "active").replace(/_/g, " ");

  return (
    <>
      {(() => {
        const manage =
          owner && usage?.hasBilling ? (
            <button type="button" className="btn" onClick={portal} disabled={busy !== ""}>
              {busy === "portal" ? "Opening..." : "Manage billing"}
            </button>
          ) : null;
        return embedded ? (
          manage ? <div className="set-act">{manage}</div> : null
        ) : (
          <PageHead title="Billing" sub="Your plan and how many AI credits your team has left.">
            {manage}
          </PageHead>
        );
      })()}
      {done ? <Notice>{done}</Notice> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      <div className="card pad">
        <div className="sh mb-1">
          <h2>{name}</h2>
          <span className={`status${plan.plan === "expired" || plan.status === "past_due" ? " wait" : ""}`}>{badge}</span>
        </div>
        {plan.plan === "internal" ? (
          <p className="text-[13.5px] text-ink-3">No limits for the Morning Telos team.</p>
        ) : (
          <>
            <div className="meter">
              <i style={{ width: `${usage?.percent ?? 0}%` }} />
            </div>
            <p className="text-[13px] text-ink-3">{usage?.credits
                ? creditsLine(usage.plan, usage.credits)
                : plan.plan === "expired"
                  ? "Pick a plan to keep your team working."
                  : usageError
                    ? "We couldn't read your AI use right now. Try again later."
                    : "Checking your AI use..."}</p>
            {plan.plan === "expired" && usage?.removal ? (
              <p className="mt-2 text-[13px] text-ink-3">
                {removalLine(usage.removal)} {KEPT_LINE} Pick a plan before then to keep it all.
              </p>
            ) : null}
          </>
        )}
      </div>
      {usage?.credits && usage.plan !== "internal" ? (
        <div className="card pad mt-3" id="credits">
          <div className="sh mb-1">
            <h2>Top-up credits</h2>
            <span className="status">{formatCredits(usage.credits.topup)} left</span>
          </div>
          <p className="mb-3 text-[13px] text-ink-3">
            Top-up credits never expire. Your team uses them only after this month&apos;s credits run out.
          </p>
          {usage.credits.canBuy ? <BuyCredits sb={sb} ws={ws} /> : <p className="text-[13px] text-ink-3">Pick a plan first. Then you can buy more credits.</p>}
        </div>
      ) : null}
      <Section title="Plans">
        {owner ? <FirstCharge ws={ws} /> : null}
        <div className="plans">
          {PAID_PLANS.map((p) => {
            const current = plan.plan === p;
            return (
              <div key={p} className={`card plan${current ? " cur" : ""}`}>
                <h3>{PLANS[p].name}</h3>
                <span className="price">${PLANS[p].price}/month</span>
                <p>{BLURB[p]}</p>
                {current ? (
                  <span className="btn sm static">Current plan</span>
                ) : owner ? (
                  <button type="button" className="btn primary sm" onClick={() => choose(p)} disabled={busy !== ""}>
                    {busy === p ? "Opening..." : `Choose ${PLANS[p].name}`}
                  </button>
                ) : (
                  <span className="hint-s mt-2">The workspace owner can pick a plan.</span>
                )}
              </div>
            );
          })}
        </div>
      </Section>
    </>
  );
}
