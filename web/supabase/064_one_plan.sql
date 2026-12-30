-- Morning Telos migration 064: one plan, sold in three sizes of monthly credits (src/lib/plans.ts): base, pro and max.
-- The old Starter plan is gone, and any workspace on it moves to base, which has more credits. Run after
-- 063_more_one_click_apps.sql. Safe to run again.
alter table public.workspaces drop constraint if exists workspaces_plan_check;
update public.workspaces set plan = 'base' where plan = 'starter';
alter table public.workspaces add constraint workspaces_plan_check check (plan in ('trial', 'base', 'pro', 'max', 'internal'));

-- Same rule as effectivePlan() in src/lib/plans.ts: internal first, then a paid plan, then the trial, then expired.
create or replace function public.effective_plan(p_plan text, p_status text, p_trial_ends_at timestamptz) returns text
language sql stable set search_path = '' as $$
  select case
    when p_plan = 'internal' then 'internal'
    when p_plan in ('base', 'pro', 'max') and p_status in ('trialing', 'active', 'past_due') then p_plan
    when p_trial_ends_at > now() then 'trial'
    else 'expired'
  end
$$;
