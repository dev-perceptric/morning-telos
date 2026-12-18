-- Morning Telos migration 045: Midas sends LinkedIn invites and messages, through approvals (step 3 of 3 of LinkedIn
-- outreach, ported from Omniscient's 215). Morning Telos has no workflow engine, so each approved invite or message is
-- one row in linkedin_sends that the worker runs (src/lib/linkedin/send.ts), with Omniscient's step rules:
--   * Nothing goes out unless LINKEDIN_LIVE and workspaces.linkedin_live are both on. Otherwise the send ends
--     'skipped' as a dry run that says what it would have sent.
--   * Weekday work hours in the account's time zone, the day's caps with warm-up, the week's invite cap, and 5 to 8
--     minutes between two sends from one account (next_send_at; next_action_at stays the request gap).
--   * A try is written 'sending' before it goes, so a worker that dies mid-send leaves it 'unknown': never sent again.
--     Usage is counted only once LinkedIn took a send. A message that went is saved in lead_messages with by_hand false.
--   * The invite brake (linkedin_invite_pause, linkedin_invite_refused) and notices to the owner (linkedin_notice).
--   * The accept sweep, the daily withdraw job and the daily canary (src/lib/linkedin/jobs.ts).
-- Tables:
--   linkedin_sends     each invite or message Midas was cleared to send. Members read; only the server writes.
--   linkedin_senders   the account that reached a lead first; later sends keep it. Members read.
--   linkedin_refusals  invites LinkedIn refused, for the brake (3 different leads in 24 hours). Server only.
--   linkedin_accounts  gains next_send_at, pending_invites, pending_checked_at, last_withdraw_at, last_canary_at.
--   linkedin_accounts_list  gains this week's messages, the pending invites and the invites waiting for an answer.
-- linkedin_record_messages (044) now knows Midas's own sends and invite notes from a message typed by hand, and a
-- message typed by hand (in the last 2 days) or a reply stops the messages still queued for that lead.
-- Every function here is server only. Safe to run again.

-- ─────────────── accounts ───────────────
alter table public.linkedin_accounts add column if not exists next_send_at timestamptz;
alter table public.linkedin_accounts add column if not exists pending_invites int;
alter table public.linkedin_accounts add column if not exists pending_checked_at timestamptz;
alter table public.linkedin_accounts add column if not exists last_withdraw_at timestamptz;
alter table public.linkedin_accounts add column if not exists last_canary_at timestamptz;
grant select (pending_invites, pending_checked_at, invite_pause_step) on public.linkedin_accounts to authenticated;

-- ─────────────── sends ───────────────
create table if not exists public.linkedin_sends (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  lead_id uuid not null references public.leads (id) on delete cascade,
  -- The approval the owner gave, or none when Midas is on autopilot.
  approval_id bigint references public.approvals (id) on delete set null,
  kind text not null check (kind in ('invite', 'message')),
  -- The invite note (200 letters at most, may be empty) or the message, already filled in.
  body text not null default '' check (char_length(body) <= 8000 and (kind = 'message' or char_length(body) <= 200)),
  -- Who approved it. Their own LinkedIn sends it when it can.
  requested_by uuid references auth.users (id) on delete set null,
  account_id uuid references public.linkedin_accounts (id) on delete set null,
  -- queued: waiting for its turn (wake_at). sending: going now. sent: LinkedIn took it. done: nothing to send (already
  -- connected). skipped: a dry run, or nothing to send to. failed, stopped: it won't go. unknown: it may have gone.
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'done', 'skipped', 'failed', 'stopped', 'unknown')),
  reason text check (reason is null or char_length(reason) <= 300),
  dry boolean not null default false,
  attempts int not null default 0,
  wake_at timestamptz not null default now(),
  -- The worker that holds it, and until when.
  claim uuid,
  locked_until timestamptz,
  member_id text check (member_id is null or char_length(member_id) <= 200),
  invite_id text check (invite_id is null or char_length(invite_id) <= 300),
  message_id text check (message_id is null or char_length(message_id) <= 300),
  conversation text check (conversation is null or char_length(conversation) <= 300),
  accepted_at timestamptz,
  withdrawn_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists linkedin_sends_due_idx on public.linkedin_sends (wake_at) where status = 'queued';
create index if not exists linkedin_sends_lead_idx on public.linkedin_sends (workspace_id, lead_id, created_at desc);
create index if not exists linkedin_sends_account_idx on public.linkedin_sends (account_id, kind, status) where account_id is not null;
alter table public.linkedin_sends enable row level security;
drop policy if exists "linkedin sends read" on public.linkedin_sends;
create policy "linkedin sends read" on public.linkedin_sends for select using (public.has_role(workspace_id, 'viewer'));
revoke all on public.linkedin_sends from anon, authenticated;
grant select on public.linkedin_sends to authenticated;

create table if not exists public.linkedin_senders (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  lead_id uuid not null references public.leads (id) on delete cascade,
  account_id uuid not null references public.linkedin_accounts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (workspace_id, lead_id)
);
alter table public.linkedin_senders enable row level security;
drop policy if exists "linkedin senders read" on public.linkedin_senders;
create policy "linkedin senders read" on public.linkedin_senders for select using (public.has_role(workspace_id, 'viewer'));
revoke all on public.linkedin_senders from anon, authenticated;
grant select on public.linkedin_senders to authenticated;

create table if not exists public.linkedin_refusals (
  account_id uuid not null references public.linkedin_accounts (id) on delete cascade,
  lead_id uuid not null,
  at timestamptz not null default now()
);
create index if not exists linkedin_refusals_account_idx on public.linkedin_refusals (account_id, at);
alter table public.linkedin_refusals enable row level security; -- no policies: server only
revoke all on public.linkedin_refusals from anon, authenticated;

grant select, insert, update, delete on public.linkedin_sends, public.linkedin_senders, public.linkedin_refusals to service_role;

-- ─────────────── what Settings reads ───────────────
drop view if exists public.linkedin_accounts_list;
create view public.linkedin_accounts_list with (security_invoker = true) as
select a.id, a.workspace_id, a.user_id, a.name as display_name, a.profile_url, a.status, a.state_reason, a.connected_on,
  a.invites_paused_until, a.invite_pause_step, a.limits, a.warm_from, a.last_sync_at, a.pending_invites,
  coalesce((select u.invites from public.linkedin_usage u where u.account_id = a.id and u.day = (now() at time zone a.timezone)::date), 0) as invites_today,
  coalesce((select u.messages from public.linkedin_usage u where u.account_id = a.id and u.day = (now() at time zone a.timezone)::date), 0) as messages_today,
  coalesce((select sum(u.invites) from public.linkedin_usage u where u.account_id = a.id and u.day > (now() at time zone a.timezone)::date - 7), 0)::int as invites_week,
  coalesce((select sum(u.messages) from public.linkedin_usage u where u.account_id = a.id and u.day > (now() at time zone a.timezone)::date - 7), 0)::int as messages_week,
  (select count(*) from public.linkedin_sends x where x.account_id = a.id and x.kind = 'invite' and x.status = 'sent' and x.accepted_at is null and x.withdrawn_at is null)::int as invites_waiting,
  (select count(*) from public.linkedin_sends x where x.workspace_id = a.workspace_id and x.status in ('queued', 'sending') and (x.account_id = a.id or x.account_id is null))::int as queued
from public.linkedin_accounts a;
revoke all on public.linkedin_accounts_list from anon, authenticated;
grant select on public.linkedin_accounts_list to authenticated, service_role;

-- ─────────────── helpers ───────────────
-- Today in a time zone, or in UTC when Postgres doesn't know the zone.
create or replace function public.linkedin_local_day(p_tz text) returns date
language plpgsql stable set search_path = '' as $$
begin
  return (now() at time zone coalesce(nullif(p_tz, ''), 'UTC'))::date;
exception when others then
  return (now() at time zone 'UTC')::date;
end;
$$;

-- One account as the worker reads it: its state, limits, time zone and today's use.
create or replace function public.linkedin_account_json(a public.linkedin_accounts) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when a.id is null then null else jsonb_build_object(
    'id', a.id, 'user_id', a.user_id, 'name', a.name, 'status', a.status, 'limits', a.limits, 'warm_from', a.warm_from,
    'invites_paused_until', a.invites_paused_until, 'invite_pause_step', a.invite_pause_step, 'timezone', a.timezone, 'next_send_at', a.next_send_at,
    'invites_today', coalesce((select u.invites from public.linkedin_usage u where u.account_id = a.id and u.day = public.linkedin_local_day(a.timezone)), 0),
    'messages_today', coalesce((select u.messages from public.linkedin_usage u where u.account_id = a.id and u.day = public.linkedin_local_day(a.timezone)), 0)) end;
$$;

-- Spaces in a row squashed to one, so a note LinkedIn wrapped still matches the one we sent.
create or replace function public.linkedin_squash(p text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g');
$$;

-- ─────────────── queueing ───────────────
-- Queues one invite or message to a lead, after the owner approved it (or Midas is on autopilot). Refused when the
-- lead isn't in the workspace or has no LinkedIn profile, the words are too long, or the same kind already waits for
-- this lead (an invite also while one is out and not answered).
create or replace function public.linkedin_send_queue(p_ws uuid, p_lead uuid, p_kind text, p_body text, p_approval bigint, p_by uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  l public.leads;
  body text := btrim(coalesce(p_body, ''));
  new_id uuid;
begin
  if p_kind not in ('invite', 'message') then raise exception 'Unknown LinkedIn send'; end if;
  select * into l from public.leads where id = p_lead and workspace_id = p_ws;
  if l.id is null then raise exception 'That lead was not found'; end if;
  if public.linkedin_profile_key(l.linkedin) is null and l.linkedin_member_id is null then raise exception 'This lead has no LinkedIn profile'; end if;
  if p_kind = 'invite' and char_length(body) > 200 then raise exception 'An invite note is 200 letters at most'; end if;
  if p_kind = 'message' and (body = '' or char_length(body) > 8000) then raise exception 'A message needs 1 to 8,000 letters'; end if;
  perform pg_advisory_xact_lock(hashtext('linkedin_send:' || p_lead::text));
  if exists (select 1 from public.linkedin_sends x where x.lead_id = p_lead and x.kind = p_kind and x.status in ('queued', 'sending')) then
    raise exception 'A LinkedIn % to this lead is already waiting', p_kind;
  end if;
  if p_kind = 'invite' and exists (select 1 from public.linkedin_sends x where x.lead_id = p_lead and x.kind = 'invite'
      and ((x.status = 'sent' and x.withdrawn_at is null) or x.status = 'unknown' or x.accepted_at is not null)) then
    raise exception 'This lead already has a LinkedIn invite';
  end if;
  insert into public.linkedin_sends (workspace_id, lead_id, approval_id, kind, body, requested_by)
  values (p_ws, p_lead, p_approval, p_kind, body, p_by) returning linkedin_sends.id into new_id;
  return new_id;
end;
$$;

-- The sends due now, each claimed by one worker for 10 minutes. A send whose try never said how it went (the worker
-- died after it was written 'sending') may have reached LinkedIn: it turns 'unknown' and is never sent again. Its
-- claim stays, so that worker can still record it sent if it comes back.
create or replace function public.linkedin_send_claim(p_limit int default 5) returns table (send_id uuid, claim_id uuid)
language plpgsql security definer set search_path = '' as $$
begin
  update public.linkedin_sends set status = 'unknown', reason = 'Not sure it went on LinkedIn, so it wasn''t sent again', updated_at = now()
   where status = 'sending' and locked_until < now();
  return query
  with due as (
    select x.id from public.linkedin_sends x
     where x.status = 'queued' and x.wake_at <= now() and (x.locked_until is null or x.locked_until < now())
     order by x.wake_at
     limit least(greatest(coalesce(p_limit, 5), 1), 50)
     for update skip locked
  )
  update public.linkedin_sends x set claim = gen_random_uuid(), locked_until = now() + interval '10 minutes', updated_at = now()
    from due where x.id = due.id
  returning x.id, x.claim;
end;
$$;

-- What the worker needs for one claimed send: the send, the lead, the workspace's switch, the approver's account (else
-- the owner's), the account that reached this lead first, every live account, and the ids and invite notes of what
-- Midas already sent this lead. Null when the claim isn't this worker's or the send isn't queued.
create or replace function public.linkedin_send_load(p_send uuid, p_claim uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.linkedin_sends;
  l public.leads;
  who uuid;
begin
  select * into s from public.linkedin_sends where id = p_send;
  if s.id is null or s.claim is distinct from p_claim or s.status <> 'queued' then return null; end if;
  select * into l from public.leads where id = s.lead_id;
  who := coalesce(s.requested_by, (select m.user_id from public.workspace_members m where m.workspace_id = s.workspace_id and m.role = 'owner' limit 1));
  return jsonb_build_object(
    'send', jsonb_build_object('id', s.id, 'workspace_id', s.workspace_id, 'lead_id', s.lead_id, 'kind', s.kind, 'body', s.body,
      'attempts', s.attempts, 'created_at', s.created_at),
    'lead', jsonb_build_object('name', l.name, 'linkedin', public.linkedin_profile_key(l.linkedin), 'member_id', l.linkedin_member_id),
    'live', coalesce((select w.linkedin_live from public.workspaces w where w.id = s.workspace_id), false),
    'mine', (select public.linkedin_account_json(x) from public.linkedin_accounts x where x.workspace_id = s.workspace_id and x.user_id = who and x.status <> 'off'
             order by x.created_at limit 1),
    'sticky', (select public.linkedin_account_json(x) from public.linkedin_senders ls join public.linkedin_accounts x on x.id = ls.account_id
               where ls.workspace_id = s.workspace_id and ls.lead_id = s.lead_id),
    'team', coalesce((select jsonb_agg(public.linkedin_account_json(x) order by x.created_at) from public.linkedin_accounts x
                      where x.workspace_id = s.workspace_id and x.status = 'live' and exists (select 1 from public.linkedin_sessions z where z.account_id = x.id)), '[]'::jsonb),
    'ours', coalesce((select jsonb_agg(m.external_id) from public.lead_messages m
                      where m.workspace_id = s.workspace_id and m.lead_id = s.lead_id and m.direction = 'out' and not m.by_hand), '[]'::jsonb),
    'notes', coalesce((select jsonb_agg(x.body) from public.linkedin_sends x
                       where x.workspace_id = s.workspace_id and x.lead_id = s.lead_id and x.kind = 'invite' and x.body <> '' and x.status in ('sent', 'sending', 'unknown')), '[]'::jsonb)
  );
end;
$$;

-- ─────────────── one try ───────────────
-- Before an invite or message goes, in one statement under the account's lock: the claim is still this worker's, the
-- send still queued, the account live with a session (a restricted one sends nothing), invites not paused, today's cap
-- and the week's invite cap not reached (sends in flight count), and the gap since the last send passed. Then it is
-- written 'sending' and the lead stays with this account. States: go, later (at), cap, week, paused (at), account,
-- stopped, lost.
create or replace function public.linkedin_send_begin(p_send uuid, p_claim uuid, p_account uuid, p_cap int, p_week_cap int, p_gap_ms int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.linkedin_sends;
  acc public.linkedin_accounts;
  d date;
  used int;
  flying int;
begin
  select * into s from public.linkedin_sends where id = p_send for update;
  if s.id is null or s.claim is distinct from p_claim then return jsonb_build_object('state', 'lost'); end if;
  if s.status <> 'queued' then return jsonb_build_object('state', 'stopped', 'status', s.status); end if;
  select * into acc from public.linkedin_accounts where id = p_account and workspace_id = s.workspace_id for update;
  if acc.id is null or acc.status <> 'live' or not exists (select 1 from public.linkedin_sessions z where z.account_id = acc.id) then
    return jsonb_build_object('state', 'account', 'status', acc.status);
  end if;
  if s.kind = 'invite' and acc.invites_paused_until is not null and acc.invites_paused_until > now() then
    return jsonb_build_object('state', 'paused', 'at', acc.invites_paused_until);
  end if;
  d := public.linkedin_local_day(acc.timezone);
  select count(*) into flying from public.linkedin_sends x where x.account_id = acc.id and x.status = 'sending' and x.kind = s.kind;
  select case when s.kind = 'invite' then u.invites else u.messages end into used from public.linkedin_usage u where u.account_id = acc.id and u.day = d;
  if coalesce(used, 0) + flying >= greatest(coalesce(p_cap, 0), 0) then return jsonb_build_object('state', 'cap'); end if;
  if s.kind = 'invite' and coalesce(p_week_cap, 0) > 0 then
    select coalesce(sum(u.invites), 0) into used from public.linkedin_usage u where u.account_id = acc.id and u.day > d - 7;
    if used + flying >= p_week_cap then return jsonb_build_object('state', 'week'); end if;
  end if;
  if acc.next_send_at is not null and acc.next_send_at > now() then return jsonb_build_object('state', 'later', 'at', acc.next_send_at); end if;
  update public.linkedin_accounts set next_send_at = now() + make_interval(secs => greatest(0, coalesce(p_gap_ms, 0)) / 1000.0) where id = acc.id;
  update public.linkedin_sends set status = 'sending', account_id = acc.id, locked_until = now() + interval '10 minutes', updated_at = now() where id = s.id;
  insert into public.linkedin_senders (workspace_id, lead_id, account_id) values (s.workspace_id, s.lead_id, acc.id) on conflict do nothing;
  return jsonb_build_object('state', 'go', 'account', acc.id);
end;
$$;

-- How a send ended. Only the worker holding it writes it. 'sent' only follows 'sending' (or 'unknown' from a worker
-- that came back), and counts in the account's usage for its own day; an invite that went clears the brake, and a
-- message that went is saved with the lead's LinkedIn messages as Midas's own (by_hand false). p_accepted marks an
-- invite accepted (the lead was already connected).
create or replace function public.linkedin_send_end(p_send uuid, p_claim uuid, p_status text, p_reason text default null, p_account uuid default null,
  p_member text default null, p_message_id text default null, p_invite_id text default null, p_conversation text default null,
  p_accepted boolean default false, p_dry boolean default false) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  s public.linkedin_sends;
  acc public.linkedin_accounts;
  l public.leads;
begin
  if p_status not in ('sent', 'done', 'skipped', 'failed', 'stopped', 'unknown') then raise exception 'Unknown send status'; end if;
  select * into s from public.linkedin_sends where id = p_send for update;
  if s.id is null or s.claim is distinct from p_claim then return false; end if;
  if p_status = 'sent' and s.status not in ('sending', 'unknown') then return false; end if;
  if p_status <> 'sent' and s.status not in ('queued', 'sending') then return false; end if;
  update public.linkedin_sends set status = p_status, reason = left(p_reason, 300), dry = coalesce(p_dry, false),
    account_id = coalesce(p_account, account_id), member_id = coalesce(left(p_member, 200), member_id),
    message_id = coalesce(left(p_message_id, 300), message_id), invite_id = coalesce(left(p_invite_id, 300), invite_id),
    conversation = coalesce(left(p_conversation, 300), conversation),
    accepted_at = case when p_accepted then now() else accepted_at end,
    sent_at = case when p_status = 'sent' then now() else sent_at end,
    claim = null, locked_until = null, updated_at = now()
   where id = s.id;
  if p_member is not null then
    update public.leads set linkedin_member_id = left(p_member, 200) where id = s.lead_id and linkedin_member_id is null;
  end if;
  if p_status <> 'sent' then return true; end if;
  select * into acc from public.linkedin_accounts where id = coalesce(p_account, s.account_id);
  if acc.id is not null then
    insert into public.linkedin_usage (account_id, workspace_id, day, invites, messages)
    values (acc.id, s.workspace_id, public.linkedin_local_day(acc.timezone), case when s.kind = 'invite' then 1 else 0 end, case when s.kind = 'message' then 1 else 0 end)
    on conflict (account_id, day) do update set invites = public.linkedin_usage.invites + excluded.invites, messages = public.linkedin_usage.messages + excluded.messages;
    if s.kind = 'invite' then
      update public.linkedin_accounts set invites_paused_until = null, invite_pause_step = 0 where id = acc.id and (invites_paused_until is not null or invite_pause_step <> 0);
    end if;
  end if;
  if s.kind = 'message' and p_message_id is not null then
    select * into l from public.leads where id = s.lead_id;
    insert into public.lead_messages (workspace_id, lead_id, channel, direction, by_hand, external_id, conversation, linkedin_account_id, user_id, name, profile_url, body, sent_at)
    values (s.workspace_id, s.lead_id, 'linkedin', 'out', false, left(p_message_id, 300), left(p_conversation, 300), acc.id, acc.user_id, left(l.name, 200),
            public.linkedin_profile_key(l.linkedin), left(s.body, 4000), now())
    on conflict (workspace_id, channel, external_id) do update set by_hand = false;
  end if;
  update public.leads set last_contact = now() where id = s.lead_id;
  return true;
end;
$$;

-- Waits: the send goes back in the queue until p_wake, with why (shown on the lead) and how many tries it used.
create or replace function public.linkedin_send_park(p_send uuid, p_claim uuid, p_wake timestamptz, p_reason text default null, p_attempts int default null) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.linkedin_sends set wake_at = greatest(coalesce(p_wake, now()), now()), reason = left(p_reason, 300), attempts = coalesce(p_attempts, attempts),
    claim = null, locked_until = null, updated_at = now()
   where id = p_send and claim = p_claim and status = 'queued';
  return found;
end;
$$;

-- A send LinkedIn clearly refused (nothing went): back to queued, still claimed, so the worker can wait or end it.
-- The lead isn't kept with this account unless something else from it reached them.
create or replace function public.linkedin_send_abort(p_send uuid, p_claim uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  s public.linkedin_sends;
begin
  update public.linkedin_sends set status = 'queued', updated_at = now() where id = p_send and claim = p_claim and status = 'sending' returning * into s;
  if s.id is null then return false; end if;
  delete from public.linkedin_senders ls where ls.workspace_id = s.workspace_id and ls.lead_id = s.lead_id and ls.account_id = s.account_id
    and not exists (select 1 from public.linkedin_sends x where x.lead_id = s.lead_id and x.account_id = s.account_id and x.id <> s.id
                    and x.status in ('sent', 'done', 'sending', 'unknown'));
  return true;
end;
$$;

-- ─────────────── the invite brake ───────────────
-- Pauses an account's invites until p_until, unless a pause is still running. True when it started one.
create or replace function public.linkedin_invite_pause(p_account uuid, p_until timestamptz, p_step int) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.linkedin_accounts set invites_paused_until = p_until, invite_pause_step = greatest(0, coalesce(p_step, 1))
   where id = p_account and (invites_paused_until is null or invites_paused_until <= now());
  return found;
end;
$$;

-- An invite LinkedIn refused for now: how many different leads it refused on this account in the last 24 hours.
create or replace function public.linkedin_invite_refused(p_account uuid, p_lead uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  delete from public.linkedin_refusals where account_id = p_account and at < now() - interval '2 days';
  if p_lead is not null then insert into public.linkedin_refusals (account_id, lead_id) values (p_account, p_lead); end if;
  select count(distinct lead_id) into n from public.linkedin_refusals where account_id = p_account and at > now() - interval '24 hours';
  return n;
end;
$$;

-- Tells the workspace about an account: a line in the activity on Home from Midas, once a day for the same words.
-- Returns the emails of the person who connected it and the workspace's owners and admins when it was new, so the
-- server emails them too; nothing when it was already said today.
create or replace function public.linkedin_notice(p_account uuid, p_text text) returns setof text
language plpgsql security definer set search_path = '' as $$
declare
  acc public.linkedin_accounts;
  words text := left(btrim(coalesce(p_text, '')), 500);
begin
  select * into acc from public.linkedin_accounts where id = p_account;
  if acc.id is null or words = '' then return; end if;
  if exists (select 1 from public.activity a where a.workspace_id = acc.workspace_id and a.text = words and a.created_at > now() - interval '24 hours') then return; end if;
  insert into public.activity (workspace_id, agent, text) values (acc.workspace_id, 'sales', words);
  return query
  select distinct m.email from public.workspace_members m
   where m.workspace_id = acc.workspace_id and m.email is not null and (m.user_id = acc.user_id or m.role in ('owner', 'admin'));
end;
$$;

-- One account's sealed session and IP, for the worker to send or sweep with. Nothing when it has no session.
create or replace function public.linkedin_open(p_account uuid) returns table (
  id uuid, workspace_id uuid, user_id uuid, member_id text, name text, user_agent text, timezone text, last_sync_at timestamptz,
  sealed text, cookie_revision int, proxy_id uuid, proxy_host text, proxy_port int, proxy_country text)
language sql stable security definer set search_path = '' as $$
  select a.id, a.workspace_id, a.user_id, a.member_id, a.name, a.user_agent, a.timezone, a.last_sync_at,
    s.sealed, s.cookie_revision, p.id, p.host, p.port, p.country
  from public.linkedin_accounts a
  join public.linkedin_sessions s on s.account_id = a.id
  left join public.linkedin_proxies p on p.id = a.proxy_id and p.account_id = a.id
  where a.id = p_account and a.status <> 'off';
$$;

-- ─────────────── the accept sweep ───────────────
-- Accounts due an accept sweep, in workspaces with LinkedIn on: live, with a session, swept 2 hours ago, or 12 when no
-- invite from it waits for an answer. Each is claimed by moving last_accept_sweep_at, so two workers don't sweep it.
create or replace function public.linkedin_accept_claim(p_limit int default 2) returns setof uuid
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with due as (
    select a.id from public.linkedin_accounts a
    join public.workspaces w on w.id = a.workspace_id and w.linkedin_live
    where a.status = 'live'
      and exists (select 1 from public.linkedin_sessions s where s.account_id = a.id)
      and (a.last_accept_sweep_at is null or a.last_accept_sweep_at < now() - case
        when exists (select 1 from public.linkedin_sends x where x.account_id = a.id and x.kind = 'invite' and x.status = 'sent'
                     and x.accepted_at is null and x.withdrawn_at is null and x.sent_at > now() - interval '60 days')
        then interval '2 hours' else interval '12 hours' end)
    order by a.last_accept_sweep_at nulls first
    limit least(greatest(coalesce(p_limit, 2), 1), 20)
    for update of a skip locked
  )
  update public.linkedin_accounts a set last_accept_sweep_at = now() from due where a.id = due.id returning a.id;
end;
$$;

-- The member ids this account's invites still wait on.
create or replace function public.linkedin_invites_waiting(p_account uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select distinct x.member_id from public.linkedin_sends x
  where x.account_id = p_account and x.kind = 'invite' and x.status = 'sent' and x.accepted_at is null and x.withdrawn_at is null and x.member_id is not null;
$$;

-- Invites the sweep saw accepted: marked on the send, and a line in the activity for each lead. How many.
create or replace function public.linkedin_accepts_record(p_account uuid, p_members text[]) returns int
language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  with hit as (
    update public.linkedin_sends x set accepted_at = now(), updated_at = now()
     where x.account_id = p_account and x.kind = 'invite' and x.status = 'sent' and x.accepted_at is null
       and x.member_id = any (coalesce(p_members, '{}'))
    returning x.workspace_id, x.lead_id
  ), noted as (
    insert into public.activity (workspace_id, agent, text)
    select hit.workspace_id, 'sales', left(l.name || ' accepted your LinkedIn invite.', 500) from hit join public.leads l on l.id = hit.lead_id
    returning 1
  )
  select count(*) into n from noted;
  return n;
end;
$$;

-- ─────────────── the withdraw job ───────────────
-- Accounts due the daily withdraw job: live, with a session, in workspaces with LinkedIn on, last run a day ago.
create or replace function public.linkedin_withdraw_claim(p_limit int default 2) returns table (account_id uuid, withdraw_days int, withdrawn_today int)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with due as (
    select a.id from public.linkedin_accounts a
    join public.workspaces w on w.id = a.workspace_id and w.linkedin_live
    where a.status = 'live'
      and exists (select 1 from public.linkedin_sessions s where s.account_id = a.id)
      and (a.last_withdraw_at is null or a.last_withdraw_at < now() - interval '23 hours')
    order by a.last_withdraw_at nulls first
    limit least(greatest(coalesce(p_limit, 2), 1), 20)
    for update of a skip locked
  ), claimed as (
    update public.linkedin_accounts a set last_withdraw_at = now() from due where a.id = due.id returning a.*
  )
  select c.id, least(60, greatest(14, coalesce((c.limits ->> 'withdraw_days')::int, 28))),
    coalesce((select u.withdrawals from public.linkedin_usage u where u.account_id = c.id and u.day = public.linkedin_local_day(c.timezone)), 0)
  from claimed c;
end;
$$;

-- The member ids of this account's invites sent before p_days ago and still not accepted or withdrawn.
create or replace function public.linkedin_withdraw_due(p_account uuid, p_days int) returns setof text
language sql stable security definer set search_path = '' as $$
  select distinct x.member_id from public.linkedin_sends x
  where x.account_id = p_account and x.kind = 'invite' and x.status = 'sent' and x.accepted_at is null and x.withdrawn_at is null
    and x.member_id is not null and x.sent_at < now() - make_interval(days => greatest(coalesce(p_days, 28), 1));
$$;

-- One invite withdrawn: counted in the day's withdrawals and marked on its send.
create or replace function public.linkedin_withdrawn(p_account uuid, p_member text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  acc public.linkedin_accounts;
begin
  select * into acc from public.linkedin_accounts where id = p_account;
  if acc.id is null then return; end if;
  insert into public.linkedin_usage (account_id, workspace_id, day, withdrawals) values (acc.id, acc.workspace_id, public.linkedin_local_day(acc.timezone), 1)
  on conflict (account_id, day) do update set withdrawals = public.linkedin_usage.withdrawals + 1;
  update public.linkedin_sends set withdrawn_at = now(), updated_at = now()
   where account_id = p_account and kind = 'invite' and status = 'sent' and member_id = p_member and withdrawn_at is null;
end;
$$;

-- How many invites the account has pending on LinkedIn, as the withdraw job last counted them.
create or replace function public.linkedin_pending_set(p_account uuid, p_count int) returns void
language sql security definer set search_path = '' as $$
  update public.linkedin_accounts set pending_invites = greatest(0, p_count), pending_checked_at = now() where id = p_account;
$$;

-- The canary account is due its daily check: true once a day, when this call took it.
create or replace function public.linkedin_canary_due(p_account uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.linkedin_accounts set last_canary_at = now() where id = p_account and (last_canary_at is null or last_canary_at < now() - interval '23 hours');
  return found;
end;
$$;

-- ─────────────── messages (044), knowing Midas's own ───────────────
-- As in 044, plus: an 'out' message is Midas's own (by_hand false) when it is one he sent, an invite note he sent this
-- lead (LinkedIn files it into the thread once it's accepted), or arrives while a send to this lead is going out. A
-- message the owner typed by hand in the last 2 days, or a reply from the lead, stops the messages still queued for
-- that lead from before it.
create or replace function public.linkedin_record_messages(p_account uuid, p_msgs jsonb, p_synced_to timestamptz default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  acc public.linkedin_accounts;
  m jsonb;
  member text;
  url text;
  who uuid;
  dir text;
  hand boolean;
  sent timestamptz;
  got uuid;
  saved int := 0;
  unmatched int := 0;
  typed int := 0;
begin
  select * into acc from public.linkedin_accounts where id = p_account;
  if acc.id is null then raise exception 'LinkedIn account not found'; end if;
  if jsonb_typeof(p_msgs) = 'array' then
    for m in select * from jsonb_array_elements(p_msgs) limit 2000 loop
      if coalesce(m ->> 'id', '') = '' then continue; end if;
      member := nullif(left(btrim(coalesce(m ->> 'member_id', '')), 200), '');
      url := public.linkedin_profile_key(m ->> 'profile_url');
      who := public.linkedin_lead(acc.workspace_id, member, url);
      if who is null then
        unmatched := unmatched + 1;
        continue;
      end if;
      dir := case when m ->> 'direction' = 'out' then 'out' else 'in' end;
      begin
        sent := coalesce(nullif(m ->> 'at', '')::timestamptz, now());
      exception when others then
        sent := now();
      end;
      hand := dir = 'out' and not exists (
        select 1 from public.linkedin_sends x where x.workspace_id = acc.workspace_id and x.lead_id = who
          and (x.message_id = m ->> 'id' or x.status = 'sending'
               or (x.kind = 'invite' and x.body <> '' and public.linkedin_squash(x.body) = public.linkedin_squash(m ->> 'text'))));

      insert into public.lead_messages (workspace_id, lead_id, channel, direction, by_hand, external_id, conversation, linkedin_account_id, user_id, name, profile_url, body, sent_at)
      values (acc.workspace_id, who, 'linkedin', dir, hand, left(m ->> 'id', 300), left(m ->> 'conversation', 300), acc.id, acc.user_id,
              nullif(left(btrim(coalesce(m ->> 'name', '')), 200), ''), url, left(coalesce(m ->> 'text', ''), 4000), sent)
      on conflict (workspace_id, channel, external_id) do nothing
      returning id into got;

      if member is not null then
        update public.leads set linkedin_member_id = member where id = who and linkedin_member_id is null;
      end if;
      if got is null then continue; end if;
      update public.leads set last_contact = greatest(coalesce(last_contact, sent), sent) where id = who;
      saved := saved + 1;
      if hand then typed := typed + 1; end if;
      if dir = 'in' or (hand and sent > now() - interval '2 days') then
        update public.linkedin_sends set status = 'stopped', claim = null, locked_until = null, updated_at = now(),
          reason = case when dir = 'in' then 'They replied on LinkedIn' else 'You wrote to them on LinkedIn yourself' end
         where workspace_id = acc.workspace_id and lead_id = who and kind = 'message' and status = 'queued' and created_at < sent;
      end if;
      got := null;
    end loop;
  end if;
  if p_synced_to is not null then
    update public.linkedin_accounts set last_sync_at = greatest(coalesce(last_sync_at, p_synced_to), p_synced_to), sync_claimed_until = null where id = acc.id;
  end if;
  return jsonb_build_object('saved', saved, 'unmatched', unmatched, 'by_hand', typed);
end;
$$;

-- ─────────────── who may call what ───────────────
revoke execute on function public.linkedin_local_day(text) from public, anon, authenticated;
revoke execute on function public.linkedin_account_json(public.linkedin_accounts) from public, anon, authenticated;
revoke execute on function public.linkedin_squash(text) from public, anon, authenticated;
revoke execute on function public.linkedin_send_queue(uuid, uuid, text, text, bigint, uuid) from public, anon, authenticated;
revoke execute on function public.linkedin_send_claim(int) from public, anon, authenticated;
revoke execute on function public.linkedin_send_load(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.linkedin_send_begin(uuid, uuid, uuid, int, int, int) from public, anon, authenticated;
revoke execute on function public.linkedin_send_end(uuid, uuid, text, text, uuid, text, text, text, text, boolean, boolean) from public, anon, authenticated;
revoke execute on function public.linkedin_send_park(uuid, uuid, timestamptz, text, int) from public, anon, authenticated;
revoke execute on function public.linkedin_send_abort(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.linkedin_invite_pause(uuid, timestamptz, int) from public, anon, authenticated;
revoke execute on function public.linkedin_invite_refused(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.linkedin_notice(uuid, text) from public, anon, authenticated;
revoke execute on function public.linkedin_open(uuid) from public, anon, authenticated;
revoke execute on function public.linkedin_accept_claim(int) from public, anon, authenticated;
revoke execute on function public.linkedin_invites_waiting(uuid) from public, anon, authenticated;
revoke execute on function public.linkedin_accepts_record(uuid, text[]) from public, anon, authenticated;
revoke execute on function public.linkedin_withdraw_claim(int) from public, anon, authenticated;
revoke execute on function public.linkedin_withdraw_due(uuid, int) from public, anon, authenticated;
revoke execute on function public.linkedin_withdrawn(uuid, text) from public, anon, authenticated;
revoke execute on function public.linkedin_pending_set(uuid, int) from public, anon, authenticated;
revoke execute on function public.linkedin_canary_due(uuid) from public, anon, authenticated;
revoke execute on function public.linkedin_record_messages(uuid, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.linkedin_local_day(text), public.linkedin_account_json(public.linkedin_accounts), public.linkedin_squash(text),
  public.linkedin_send_queue(uuid, uuid, text, text, bigint, uuid), public.linkedin_send_claim(int), public.linkedin_send_load(uuid, uuid),
  public.linkedin_send_begin(uuid, uuid, uuid, int, int, int), public.linkedin_send_end(uuid, uuid, text, text, uuid, text, text, text, text, boolean, boolean),
  public.linkedin_send_park(uuid, uuid, timestamptz, text, int), public.linkedin_send_abort(uuid, uuid), public.linkedin_invite_pause(uuid, timestamptz, int),
  public.linkedin_invite_refused(uuid, uuid), public.linkedin_notice(uuid, text), public.linkedin_open(uuid), public.linkedin_accept_claim(int),
  public.linkedin_invites_waiting(uuid), public.linkedin_accepts_record(uuid, text[]), public.linkedin_withdraw_claim(int), public.linkedin_withdraw_due(uuid, int),
  public.linkedin_withdrawn(uuid, text), public.linkedin_pending_set(uuid, int), public.linkedin_canary_due(uuid),
  public.linkedin_record_messages(uuid, jsonb, timestamptz) to service_role;
