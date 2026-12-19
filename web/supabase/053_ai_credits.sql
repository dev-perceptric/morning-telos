-- Morning Telos migration 053: AI credits and top-ups. People see the AI allowance as credits (src/lib/plans.ts: one
-- credit is $0.005 of AI cost). A plan's monthly credits reset each billing period and don't roll over. Top-up credits,
-- bought in packs through Stripe Checkout, never expire and are used only after the monthly credits run out.
-- Inside, everything stays in US dollars of AI cost, like ai_usage. Run after 052_mcp.sql. Safe to run again.
--
-- Who can do what: both tables and all four functions are server only (RLS on, no policies, no rights for the API
-- roles). Members see their workspace's balance through POST /api/billing/usage, which checks their role first.

-- ─────────────── what each call took from the top-up balance ───────────────
-- cost_usd is still the whole cost of the call. topup_usd is the part paid from top-up credits; the rest came from the
-- month's credits. ai_spend (below) counts only the month's part.
alter table public.ai_usage add column if not exists topup_usd numeric(12, 6) not null default 0 check (topup_usd >= 0 and topup_usd <= cost_usd);

-- ─────────────── balance ───────────────
-- One row per workspace that ever bought a top-up: the US dollars of AI its top-up credits still pay for.
create table if not exists public.ai_credit_balances (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  usd numeric(12, 6) not null default 0 check (usd >= 0),
  updated_at timestamptz not null default now()
);
alter table public.ai_credit_balances enable row level security; -- no policies: server only
revoke all on public.ai_credit_balances from anon, authenticated;
grant select, insert, update on public.ai_credit_balances to service_role;

-- ─────────────── ledger ───────────────
-- Every change to a balance: a top-up (plus, with the Stripe Checkout session id as ref, so a pack is added once) or a
-- call paid from top-ups (minus, with the ai_usage row). A deleted workspace's rows stay, like ai_usage.
create table if not exists public.ai_credit_ledger (
  id bigint generated always as identity primary key,
  workspace_id uuid references public.workspaces (id) on delete set null,
  kind text not null check (kind in ('topup', 'spend')),
  usd numeric(12, 6) not null check ((kind = 'topup' and usd > 0) or (kind = 'spend' and usd < 0)),
  credits int check (credits is null or credits > 0),
  ref text unique check (ref is null or char_length(ref) between 1 and 200),
  usage_id bigint references public.ai_usage (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists ai_credit_ledger_ws_at_idx on public.ai_credit_ledger (workspace_id, created_at desc);
alter table public.ai_credit_ledger enable row level security; -- no policies: server only
revoke all on public.ai_credit_ledger from anon, authenticated;
grant select, insert on public.ai_credit_ledger to service_role;

-- ─────────────── the month's spend ───────────────
-- US dollars of the month's credits a workspace used since a time. The part of a call paid from top-ups doesn't count,
-- so buying a top-up never makes the month look more used. Same name and arguments as 011_ai_team.sql.
create or replace function public.ai_spend(p_ws uuid, p_since timestamptz) returns numeric
language sql stable set search_path = '' as $$
  select coalesce(sum(u.cost_usd - u.topup_usd), 0) from public.ai_usage u where u.workspace_id = p_ws and u.created_at >= p_since
$$;
revoke execute on function public.ai_spend(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.ai_spend(uuid, timestamptz) to service_role;

-- US dollars of AI a workspace's top-up credits still pay for. 0 when it never bought any.
create or replace function public.ai_topup_balance(p_ws uuid) returns numeric
language sql stable set search_path = '' as $$
  select coalesce((select b.usd from public.ai_credit_balances b where b.workspace_id = p_ws), 0)
$$;
revoke execute on function public.ai_topup_balance(uuid) from public, anon, authenticated;
grant execute on function public.ai_topup_balance(uuid) to service_role;

-- ─────────────── adding a top-up ───────────────
-- Adds a paid pack to the balance once. p_ref is the Stripe Checkout session id: a second call with the same ref adds
-- nothing and returns false. Also false for a workspace that no longer exists. Called by the Stripe webhook.
create or replace function public.ai_credit_topup(p_ws uuid, p_usd numeric, p_credits int, p_ref text) returns boolean
language plpgsql set search_path = '' as $$
declare
  added int;
begin
  if p_usd is null or p_usd <= 0 or coalesce(p_ref, '') = '' then
    raise exception 'A top-up needs an amount and a reference.';
  end if;
  if not exists (select 1 from public.workspaces w where w.id = p_ws) then
    return false;
  end if;
  insert into public.ai_credit_ledger (workspace_id, kind, usd, credits, ref) values (p_ws, 'topup', p_usd, p_credits, p_ref)
    on conflict (ref) do nothing;
  get diagnostics added = row_count;
  if added = 0 then
    return false;
  end if;
  insert into public.ai_credit_balances (workspace_id, usd) values (p_ws, p_usd)
    on conflict (workspace_id) do update set usd = public.ai_credit_balances.usd + excluded.usd, updated_at = now();
  return true;
end;
$$;
revoke execute on function public.ai_credit_topup(uuid, numeric, int, text) from public, anon, authenticated;
grant execute on function public.ai_credit_topup(uuid, numeric, int, text) to service_role;

-- ─────────────── metering a call ───────────────
-- Saves one Claude call's ai_usage row (p_row: its columns as JSON) and pays for it: from the month's credits first
-- (p_allowance US dollars since p_since, both from src/lib/meter.ts meterCap), then from the top-up balance. Whatever the
-- top-ups can't cover stays on the month, which is then over its allowance and stops the next turn.
-- One workspace's calls are metered one at a time (an advisory lock for the transaction), so two calls that finish
-- together can't both spend the same credits. Returns the US dollars taken from top-ups.
create or replace function public.ai_record_usage(p_row jsonb, p_since timestamptz, p_allowance numeric) returns numeric
language plpgsql set search_path = '' as $$
declare
  v_ws uuid := nullif(p_row ->> 'workspace_id', '')::uuid;
  v_cost numeric := round(greatest(coalesce((p_row ->> 'cost_usd')::numeric, 0), 0), 6);
  v_used numeric;
  v_room numeric;
  v_balance numeric;
  v_take numeric := 0;
  v_id bigint;
begin
  if v_ws is not null and v_cost > 0 then
    perform pg_advisory_xact_lock(hashtextextended('ai_meter:' || v_ws::text, 0));
    select coalesce(sum(u.cost_usd - u.topup_usd), 0) into v_used
      from public.ai_usage u where u.workspace_id = v_ws and u.created_at >= p_since;
    v_room := greatest(coalesce(p_allowance, 0) - v_used, 0);
    if v_cost > v_room then
      select b.usd into v_balance from public.ai_credit_balances b where b.workspace_id = v_ws for update;
      v_take := round(least(coalesce(v_balance, 0), v_cost - v_room), 6);
    end if;
  end if;
  insert into public.ai_usage (workspace_id, thread_id, agent, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, topup_usd)
  values (
    v_ws,
    nullif(p_row ->> 'thread_id', '')::uuid,
    nullif(p_row ->> 'agent', ''),
    p_row ->> 'model',
    coalesce((p_row ->> 'input_tokens')::int, 0),
    coalesce((p_row ->> 'output_tokens')::int, 0),
    coalesce((p_row ->> 'cache_read_tokens')::int, 0),
    coalesce((p_row ->> 'cache_write_tokens')::int, 0),
    v_cost,
    v_take
  )
  returning id into v_id;
  if v_take > 0 then
    update public.ai_credit_balances set usd = usd - v_take, updated_at = now() where workspace_id = v_ws;
    insert into public.ai_credit_ledger (workspace_id, kind, usd, usage_id) values (v_ws, 'spend', -v_take, v_id);
  end if;
  return v_take;
end;
$$;
revoke execute on function public.ai_record_usage(jsonb, timestamptz, numeric) from public, anon, authenticated;
grant execute on function public.ai_record_usage(jsonb, timestamptz, numeric) to service_role;
