-- Billing events that finish, and campaigns that send each email once (issue 210). Safe to run twice.

-- ─────────────── each Stripe event, until it's done ───────────────
-- The webhook sets done_at when it has finished an event. Only a finished event counts as one already handled, so an
-- event cut off halfway runs again when Stripe resends it (src/app/api/billing/webhook/route.ts).
alter table public.stripe_events add column if not exists done_at timestamptz;
