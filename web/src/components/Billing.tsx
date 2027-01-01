"use client";

// Billing, like the current app's Billing page (app/public/app.js renderBilling): the plan in force with this period's
// AI meter, then the plan. The owner picks how many credits it comes with (Stripe Checkout) or manages it (Stripe's portal); everyone else
// sees where things stand. Stripe sends people back to /billing.

import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { track } from "@/lib/analytics";
import { CREDIT_PACKS, creditsLine, effectivePlan, firstChargeAt, formatCredits, isPaidPlan, monthlyCredits, PACK_IDS, PAID_PLANS, planArrived, PLANS, type CreditPack, type CreditsView, type PaidPlan, type PlanState } from "@/lib/plans";
import { KEPT_LINE, removalLine, type Removal } from "@/lib/removal";
import { callApi, message } from "./nav";
import type { Workspace } from "./Settings";
import { ErrorText, Notice, PageHead, Section } from "./ui";

type Usage = { plan: string; daysLeft: number; used: number; allowance: number | null; percent: number; credits?: CreditsView; hasBilling: boolean; removal?: Removal | null };

/**
 * The one plan, with a pick of how many credits it comes with a month. Billing and the chat's limit message both show it.
 * `current` is the size the workspace pays for now, if any.
 */
export function PlanPicker({ current, busy, onChoose, small = false }: { current: PaidPlan | null; busy: boolean; onChoose: (p: PaidPlan) => void; small?: boolean }) {
  const [size, setSize] = useState<PaidPlan>(current ?? "base");
  const p = PLANS[size];
  return (
    <div className="plan-pick">
      <p className="text-[13.5px] font-semibold">Credits a month</p>
      <div className="seg" role="radiogroup" aria-label="Credits a month">
        {PAID_PLANS.map((id) => (
          <button key={id} type="button" role="radio" aria-checked={size === id} disabled={busy} onClick={() => setSize(id)}>
            {formatCredits(monthlyCredits(id))}
          </button>
        ))}
      </div>
      <p className="plan-price">
        <b>${p.price}</b> a month
      </p>
      {small ? null : (
        <p className="text-[13px] text-ink-3">
          Every feature, for your whole team. This size comes with {p.meetingNotes} meeting notes a month, {p.leadSearches} lead searches a day and {p.aiQuestions} tracked AI search questions.
        </p>
      )}
      {size === current ? (
        <span className="btn sm static">Current plan</span>
      ) : (
        <button type="button" className="btn primary sm" disabled={busy} onClick={() => onChoose(size)}>
          {busy ? "Opening..." : `${current ? "Switch to" : "Get"} ${formatCredits(monthlyCredits(size))} credits`}
        </button>
      )}
      {current && size !== current ? <p className="text-[13px] text-ink-3">We charge or credit the difference right away.</p> : null}
    </div>
  );
}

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

/** What the owner reads when they come back from paying. */
const PAID = {
  active: "Thanks! Your plan is active.",
  soon: "Thanks! We're setting up your plan. It usually takes a few seconds.",
  late: "Thanks for your payment! Your plan isn't showing yet. It can take a few minutes, so check back soon. There's no need to pay again.",
};

/** `embedded`: drawn inside Settings, which shows the title, so only the Manage billing button stays. */
export function BillingPage({ sb, ws, onChanged, embedded = false }: { sb: SupabaseClient; ws: Workspace; onChanged: () => void; embedded?: boolean }) {
  const owner = ws.role === "owner";
  const plan = effectivePlan(ws);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState("");
  const [usageError, setUsageError] = useState(false);
  const [busy, setBusy] = useState("");
  const [justPaid] = useState(() => new URLSearchParams(window.location.search).get("checkout") === "done");
  const [late, setLate] = useState(false);
  const [done, setDone] = useState(() => (new URLSearchParams(window.location.search).get("credits") === "done" ? "Thanks! Your new credits will show here in a moment." : ""));
  const notice = done || (justPaid ? (plan.paid ? PAID.active : late ? PAID.late : PAID.soon) : "");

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

  // Back from Stripe's checkout before we've heard about the payment: look until the plan is there.
  const waiting = justPaid && !plan.paid;
  useEffect(() => {
    if (!waiting) return;
    let live = true;
    const read = async () => {
      if (!live) return "";
      const u = await callApi<Usage>(sb, "/api/billing/usage", { workspaceId: ws.id });
      if (live) setUsage(u);
      return u.plan;
    };
    planArrived(read).then((here) => {
      if (!live) return;
      if (here) onChanged();
      else setLate(true);
    });
    return () => {
      live = false;
    };
  }, [sb, ws.id, waiting, onChanged]);

  const choose = async (p: PaidPlan) => {
    setBusy(p);
    setError("");
    try {
      const out = await callApi<{ url?: string; changed?: boolean }>(sb, "/api/billing/checkout", { workspaceId: ws.id, plan: p });
      track("plan_chosen", { plan: p });
      if (out.url) return window.location.assign(out.url);
      if (out.changed) {
        setDone(`You have ${PLANS[p].name} now.`);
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
          <PageHead title="Billing" sub="Your plan and how many AI credits Telos has left.">
            {manage}
          </PageHead>
        );
      })()}
      {notice ? <Notice>{notice}</Notice> : null}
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
                  ? "Pick a plan to keep Telos working."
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
            Top-up credits never expire. Telos uses them only after this month&apos;s credits run out.
          </p>
          {usage.credits.canBuy ? <BuyCredits sb={sb} ws={ws} /> : <p className="text-[13px] text-ink-3">Pick a plan first. Then you can buy more credits.</p>}
        </div>
      ) : null}
      <Section title="Your plan">
        {owner ? <FirstCharge ws={ws} /> : null}
        <div className="card pad">
          {owner ? (
            <PlanPicker key={plan.plan} current={isPaidPlan(plan.plan) ? plan.plan : null} busy={busy !== ""} onChoose={choose} />
          ) : (
            <p className="text-[13.5px] text-ink-3">The workspace owner can change the plan.</p>
          )}
        </div>
      </Section>
    </>
  );
}
