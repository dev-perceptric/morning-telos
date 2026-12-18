-- Morning Telos migration 043: connect LinkedIn (step 1 of 3 of LinkedIn outreach, ported from Omniscient's 213 and
-- the parts of its 214 that the client needs; src/lib/linkedin/). Each person connects their own LinkedIn in Settings,
-- LinkedIn by pasting two cookies (li_at and JSESSIONID). The server checks them with one /me read through a static IP
-- of that account's own, seals them and saves them here. Nothing else is read or sent on LinkedIn yet: the inbox sync
-- and Midas's invite and message tools (through approvals) come next and build on these tables.
--   workspaces.linkedin_live    the workspace's own switch, off. With it or the server's LINKEDIN_LIVE off, nothing is
--                                ever sent (src/lib/linkedin/live.ts). Changed only through linkedin_set_live (admins).
--   workspaces.linkedin_limits  the workspace's limits, copied onto each account it connects (linkedin_set_limits).
--   linkedin_proxies   the static IPs. One account per IP, a 30-minute hold while a connect runs, and a 30-day rest after
--                      a disconnect before another account gets it. Server only; staff add and remove them in /staff.
--   linkedin_accounts  one per connected LinkedIn. Members read the columns without anything private (column grants):
--                      the browser's user agent, the IP and the pacing columns stay with the server.
--   linkedin_sessions  the sealed cookie jar per account (src/lib/linkedin/seal.ts). Server only.
--   linkedin_usage     what each account sent on each of its local days. Members read it; the server writes it.
--   linkedin_accounts_list  the view Settings reads: each account with today's and this week's use.
-- Functions:
--   linkedin_proxy_hold, linkedin_proxy_release, linkedin_account_save, linkedin_account_mark, linkedin_pace,
--   linkedin_defer (server only); linkedin_account_disconnect (the person who connected it, or an admin);
--   linkedin_set_live, linkedin_set_limits (admins); staff_linkedin_ip_add, staff_linkedin_ip_remove (staff, through
--   the server). A person removed from a workspace has their LinkedIn there disconnected; a deleted account's IP rests.
-- Safe to run again.

-- ─────────────── the workspace switch and limits ───────────────
alter table public.workspaces add column if not exists linkedin_live boolean not null default false;
alter table public.workspaces add column if not exists linkedin_limits jsonb not null
  default '{"invites_day": 15, "invites_week": 80, "messages_day": 40, "withdraw_days": 28}';

-- ─────────────── static IPs ───────────────
create table if not exists public.linkedin_proxies (
  id uuid primary key default gen_random_uuid(),
  -- An IP address or host name only: it goes into LINKEDIN_ISP_PROXY_URL's {host}.
  host text not null check (host ~ '^[A-Za-z0-9.:-]{1,253}$'),
  port int not null check (port between 1 and 65535),
  country text not null check (country ~ '^[A-Z]{2}$'),
  -- A connect in progress holds the IP until this time; whoever holds it is held_by.
  held_until timestamptz,
  held_by uuid references auth.users (id) on delete set null,
  -- Freed by a disconnect at this time; the IP rests 30 days before another account gets it.
  released_at timestamptz,
  account_id uuid,
  created_at timestamptz not null default now(),
  unique (host, port)
);
alter table public.linkedin_proxies enable row level security; -- no policies: server only
revoke all on public.linkedin_proxies from anon, authenticated;

-- ─────────────── accounts ───────────────
create table if not exists public.linkedin_accounts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  -- The person who connected it. Their LinkedIn, sending as them.
  user_id uuid not null references auth.users (id) on delete cascade,
  -- LinkedIn's member id (ACoAA...), from /me.
  member_id text not null check (char_length(member_id) between 1 and 200),
  name text check (name is null or char_length(name) <= 200),
  profile_url text check (profile_url is null or char_length(profile_url) <= 500),
  -- live: connected. reconnect: LinkedIn signed it out. restricted: LinkedIn asked for a security check.
  -- paused: held by the workspace. off: disconnected (kept so what it sent keeps its sender).
  status text not null default 'live' check (status in ('live', 'reconnect', 'paused', 'restricted', 'off')),
  state_reason text check (state_reason is null or char_length(state_reason) <= 300),
  state_at timestamptz,
  proxy_id uuid references public.linkedin_proxies (id) on delete set null,
  -- The browser's own user agent: LinkedIn ties a session to the browser it came from.
  user_agent text check (user_agent is null or char_length(user_agent) <= 1024),
  timezone text not null default 'UTC',
  connected_on date,
  -- Invites warm up from this day (src/lib/linkedin/limits.ts warmCap).
  warm_from date,
  limits jsonb not null default '{}'::jsonb,
  -- The invite brake (Midas's tools): invites wait until this time.
  invites_paused_until timestamptz,
  invite_pause_step int not null default 0,
  -- The next request slot, shared by every server process (linkedin_pace).
  next_action_at timestamptz,
  -- The inbox sync and the accept sweep.
  last_sync_at timestamptz,
  sync_claimed_until timestamptz,
  last_accept_sweep_at timestamptz,
  created_at timestamptz not null default now(),
  unique (workspace_id, member_id)
);
create index if not exists linkedin_accounts_user_idx on public.linkedin_accounts (workspace_id, user_id);

do $$ begin
  alter table public.linkedin_proxies add constraint linkedin_proxies_account_fk foreign key (account_id) references public.linkedin_accounts (id) on delete set null;
exception when duplicate_object then null; end $$;
create unique index if not exists linkedin_proxies_one_account on public.linkedin_proxies (account_id) where account_id is not null;

alter table public.linkedin_accounts enable row level security;
drop policy if exists "linkedin accounts read" on public.linkedin_accounts;
create policy "linkedin accounts read" on public.linkedin_accounts for select using (public.has_role(workspace_id, 'viewer'));
-- Members see who is connected and how it's going. The user agent, the IP and the pacing columns stay with the server,
-- and every change goes through the functions below.
revoke all on public.linkedin_accounts from anon, authenticated;
grant select (id, workspace_id, user_id, member_id, name, profile_url, status, state_reason, state_at, timezone, connected_on,
  warm_from, limits, invites_paused_until, last_sync_at, created_at) on public.linkedin_accounts to authenticated;

-- ─────────────── sessions ───────────────
create table if not exists public.linkedin_sessions (
  account_id uuid primary key references public.linkedin_accounts (id) on delete cascade,
  -- li_at, JSESSIONID and the cookies LinkedIn sets later, sealed with the app's keyring for "linkedin:<account id>".
  sealed text not null,
  cookie_revision int not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.linkedin_sessions enable row level security; -- no policies: server only
revoke all on public.linkedin_sessions from anon, authenticated;

-- ─────────────── daily use ───────────────
create table if not exists public.linkedin_usage (
  account_id uuid not null references public.linkedin_accounts (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  -- The account's own local day.
  day date not null,
  invites int not null default 0 check (invites >= 0),
  messages int not null default 0 check (messages >= 0),
  withdrawals int not null default 0 check (withdrawals >= 0),
  primary key (account_id, day)
);
alter table public.linkedin_usage enable row level security;
drop policy if exists "linkedin usage read" on public.linkedin_usage;
create policy "linkedin usage read" on public.linkedin_usage for select using (public.has_role(workspace_id, 'viewer'));
revoke all on public.linkedin_usage from anon, authenticated;
grant select on public.linkedin_usage to authenticated;

-- ─────────────── what Settings reads ───────────────
-- One row per account with today's and this week's use. security_invoker: the caller's own RLS and column rights apply.
drop view if exists public.linkedin_accounts_list;
create view public.linkedin_accounts_list with (security_invoker = true) as
select a.id, a.workspace_id, a.user_id, a.name as display_name, a.profile_url, a.status, a.state_reason, a.connected_on,
  a.invites_paused_until, a.limits, a.warm_from, a.last_sync_at,
  coalesce((select u.invites from public.linkedin_usage u where u.account_id = a.id and u.day = (now() at time zone a.timezone)::date), 0) as invites_today,
  coalesce((select u.messages from public.linkedin_usage u where u.account_id = a.id and u.day = (now() at time zone a.timezone)::date), 0) as messages_today,
  coalesce((select sum(u.invites) from public.linkedin_usage u where u.account_id = a.id and u.day > (now() at time zone a.timezone)::date - 7), 0)::int as invites_week
from public.linkedin_accounts a;
revoke all on public.linkedin_accounts_list from anon, authenticated;
grant select on public.linkedin_accounts_list to authenticated;

grant select, insert, update, delete on public.linkedin_proxies, public.linkedin_accounts, public.linkedin_sessions, public.linkedin_usage to service_role;
grant select on public.linkedin_accounts_list to service_role;

-- ─────────────── IPs ───────────────
-- Holds a free IP for a connect: only if no account has it, no other connect holds it and it isn't resting. True when
-- this person now holds it. The server picks which IP (nearest country, src/lib/linkedin/proxyPool.ts).
create or replace function public.linkedin_proxy_hold(p_proxy uuid, p_user uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.linkedin_proxies set held_until = now() + interval '30 minutes', held_by = p_user
   where id = p_proxy and account_id is null
     and (held_until is null or held_until < now() or held_by = p_user)
     and (released_at is null or released_at < now() - interval '30 days');
  return found;
end;
$$;

-- Gives back an IP a connect held but didn't use: no rest, because no account ever went through it.
create or replace function public.linkedin_proxy_release(p_proxy uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.linkedin_proxies set held_until = null, held_by = null where id = p_proxy and held_by = p_user and account_id is null;
end;
$$;

-- ─────────────── connect and disconnect ───────────────
-- Saves a connect that passed the /me check: the account, its IP and its sealed cookies, together. p_account is the id
-- the cookies were sealed for (the account this LinkedIn already has here, or a new one); any other is refused, so a
-- sealed jar never lands on another row. A reconnect keeps the IP the account already had and gives back the one it
-- held, and warms up again when it was signed out, restricted or off. A LinkedIn a teammate already connected is
-- refused, as is a second LinkedIn for the same person.
create or replace function public.linkedin_account_save(p_account uuid, p_ws uuid, p_user uuid, p_member_id text, p_name text,
  p_profile_url text, p_user_agent text, p_timezone text, p_proxy uuid, p_sealed text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  acc public.linkedin_accounts;
  tz text := coalesce(nullif(p_timezone, ''), 'UTC');
  today date;
  keep uuid;
begin
  if not exists (select 1 from public.workspace_members m where m.workspace_id = p_ws and m.user_id = p_user and public.role_rank(m.role) >= public.role_rank('editor')) then
    raise exception 'Not an editor in this workspace';
  end if;
  if p_account is null or coalesce(p_member_id, '') = '' or coalesce(p_sealed, '') = '' then raise exception 'Missing LinkedIn member or session'; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = tz) then tz := 'UTC'; end if;
  today := (now() at time zone tz)::date;

  select * into acc from public.linkedin_accounts where workspace_id = p_ws and member_id = p_member_id for update;
  if acc.id is not null and acc.id <> p_account then raise exception 'LinkedIn account changed. Try again'; end if;
  if acc.id is not null and acc.user_id <> p_user and acc.status <> 'off' then raise exception 'A teammate already connected this LinkedIn'; end if;
  if exists (select 1 from public.linkedin_accounts a where a.workspace_id = p_ws and a.user_id = p_user and a.member_id <> p_member_id and a.status <> 'off') then
    raise exception 'Disconnect your other LinkedIn first';
  end if;

  if acc.id is null then
    insert into public.linkedin_accounts (id, workspace_id, user_id, member_id, name, profile_url, status, user_agent, timezone, connected_on, warm_from, limits)
    values (p_account, p_ws, p_user, p_member_id, left(p_name, 200), left(p_profile_url, 500), 'live', p_user_agent, tz, today, today,
      (select coalesce(w.linkedin_limits, '{}'::jsonb) from public.workspaces w where w.id = p_ws))
    returning * into acc;
  else
    update public.linkedin_accounts set user_id = p_user, name = left(p_name, 200), profile_url = left(p_profile_url, 500), status = 'live',
      state_reason = null, state_at = now(), user_agent = p_user_agent, timezone = tz, connected_on = coalesce(connected_on, today),
      warm_from = case when acc.status in ('reconnect', 'restricted', 'off') then today else warm_from end
     where id = acc.id returning * into acc;
  end if;

  -- The IP: the one the account had, if it still has it; else the one this connect holds.
  keep := (select p.id from public.linkedin_proxies p where p.id = acc.proxy_id and p.account_id = acc.id);
  if keep is null and p_proxy is not null then
    update public.linkedin_proxies set account_id = acc.id, held_until = null, held_by = null, released_at = null
     where id = p_proxy and account_id is null and held_by = p_user returning id into keep;
    if keep is null then raise exception 'The IP for this connect is no longer held'; end if;
  elsif p_proxy is not null and p_proxy is distinct from keep then
    perform public.linkedin_proxy_release(p_proxy, p_user);
  end if;
  update public.linkedin_accounts set proxy_id = keep where id = acc.id;

  insert into public.linkedin_sessions (account_id, sealed, cookie_revision, updated_at) values (acc.id, p_sealed, 1, now())
  on conflict (account_id) do update set sealed = excluded.sealed, cookie_revision = public.linkedin_sessions.cookie_revision + 1, updated_at = now();
  return acc.id;
end;
$$;

-- Turns one account off: its sealed cookies go, its IP is freed to rest 30 days, and the row stays as 'off' so what it
-- sent keeps its sender. No checks: only the functions and trigger below call it.
create or replace function public.linkedin_account_off(p_account uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.linkedin_sessions where account_id = p_account;
  update public.linkedin_proxies set account_id = null, held_until = null, held_by = null, released_at = now() where account_id = p_account;
  update public.linkedin_accounts set status = 'off', state_reason = null, state_at = now(), proxy_id = null, user_agent = null, next_action_at = null
   where id = p_account;
end;
$$;

-- Disconnects a LinkedIn: the person who connected it, or an owner or admin of its workspace.
create or replace function public.linkedin_account_disconnect(p_account uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  acc public.linkedin_accounts;
begin
  select * into acc from public.linkedin_accounts where id = p_account for update;
  if acc.id is null or not public.has_role(acc.workspace_id, 'viewer') then raise exception 'LinkedIn account not found'; end if;
  if acc.user_id <> auth.uid() and not public.has_role(acc.workspace_id, 'admin') then
    raise exception 'Only the person who connected this LinkedIn, or an admin, can disconnect it';
  end if;
  perform public.linkedin_account_off(acc.id);
end;
$$;

-- Someone who leaves a workspace, or is removed, takes their LinkedIn with them: it is turned off there.
create or replace function public.linkedin_member_gone() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  acc uuid;
begin
  for acc in select a.id from public.linkedin_accounts a where a.workspace_id = old.workspace_id and a.user_id = old.user_id and a.status <> 'off' loop
    perform public.linkedin_account_off(acc);
  end loop;
  return old;
end;
$$;
drop trigger if exists workspace_members_linkedin_gone on public.workspace_members;
create trigger workspace_members_linkedin_gone after delete on public.workspace_members for each row execute function public.linkedin_member_gone();

-- An account that is deleted (its workspace or person deleted) frees its IP to rest, the same as a disconnect.
create or replace function public.linkedin_account_deleted() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.linkedin_proxies set account_id = null, held_until = null, held_by = null, released_at = now() where account_id = old.id;
  return old;
end;
$$;
drop trigger if exists linkedin_accounts_deleted on public.linkedin_accounts;
create trigger linkedin_accounts_deleted before delete on public.linkedin_accounts for each row execute function public.linkedin_account_deleted();

-- ─────────────── what the server marks ───────────────
-- An account whose session ended (reconnect) or that LinkedIn held (restricted). True when it changed.
create or replace function public.linkedin_account_mark(p_account uuid, p_status text, p_reason text default null) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('reconnect', 'restricted') then raise exception 'Unknown LinkedIn state %', p_status; end if;
  update public.linkedin_accounts set status = p_status, state_reason = left(p_reason, 300), state_at = now(), sync_claimed_until = null
   where id = p_account and status in ('live', 'paused');
  return found;
end;
$$;

-- Takes one account's next request slot: waits nothing, or the milliseconds until its slot, and moves next_action_at on
-- by p_gap_ms. Under the row lock, so every server process shares one gap. -1, taking nothing, when the slot is
-- further off than p_max_wait_ms (the account is resting after a 429).
create or replace function public.linkedin_pace(p_account uuid, p_gap_ms int, p_max_wait_ms int) returns int
language plpgsql security definer set search_path = '' as $$
declare
  nxt timestamptz;
  slot timestamptz;
  ms int;
begin
  select next_action_at into nxt from public.linkedin_accounts where id = p_account for update;
  if not found then return -1; end if;
  slot := greatest(clock_timestamp(), coalesce(nxt, clock_timestamp()));
  ms := ceil(extract(epoch from (slot - clock_timestamp())) * 1000)::int;
  if ms > greatest(coalesce(p_max_wait_ms, 0), 0) then return -1; end if;
  update public.linkedin_accounts set next_action_at = slot + make_interval(secs => greatest(coalesce(p_gap_ms, 0), 0) / 1000.0) where id = p_account;
  return greatest(ms, 0);
end;
$$;

-- Rests an account after a 429 or 999: no request before now + p_ms.
create or replace function public.linkedin_defer(p_account uuid, p_ms int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.linkedin_accounts set next_action_at = greatest(coalesce(next_action_at, now()), now() + make_interval(secs => greatest(coalesce(p_ms, 0), 0) / 1000.0))
   where id = p_account;
end;
$$;

-- ─────────────── admins ───────────────
-- The workspace's live switch. Off, Midas's LinkedIn sends only log what they would send.
create or replace function public.linkedin_set_live(p_ws uuid, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_role(p_ws, 'admin') then raise exception 'Only owners and admins can turn on LinkedIn sending'; end if;
  update public.workspaces set linkedin_live = coalesce(p_on, false) where id = p_ws;
end;
$$;

-- The workspace's LinkedIn limits, for every account in it. Each number is held to its safe range
-- (src/lib/linkedin/limits.ts LIMIT_SPECS).
create or replace function public.linkedin_set_limits(p_ws uuid, p_limits jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  merged jsonb;
  num int;
  rng record;
begin
  if not public.has_role(p_ws, 'admin') then raise exception 'Only owners and admins can change LinkedIn limits'; end if;
  select coalesce(w.linkedin_limits, '{}'::jsonb) into merged from public.workspaces w where w.id = p_ws;
  for rng in select * from (values ('invites_day', 1, 25), ('invites_week', 1, 100), ('messages_day', 1, 80), ('withdraw_days', 14, 60)) v(k, lo, hi) loop
    if p_limits ? rng.k then
      begin
        num := (p_limits ->> rng.k)::int;
      exception when others then
        raise exception 'Limits must be whole numbers';
      end;
      merged := merged || jsonb_build_object(rng.k, least(rng.hi, greatest(rng.lo, num)));
    end if;
  end loop;
  update public.workspaces set linkedin_limits = merged where id = p_ws;
  update public.linkedin_accounts set limits = limits || merged where workspace_id = p_ws;
  return merged;
end;
$$;

-- ─────────────── staff ───────────────
alter table public.staff_actions drop constraint if exists staff_actions_action_check;
alter table public.staff_actions add constraint staff_actions_action_check
  check (action in ('set_plan', 'extend_trial', 'retry_job', 'take_down_site', 'restore_site', 'close_report', 'linkedin_ip_add', 'linkedin_ip_remove'));

-- Adds a static IP to the pool. Null when it is already there.
create or replace function public.staff_linkedin_ip_add(p_staff uuid, p_email text, p_host text, p_port int, p_country text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  new_id uuid;
  d jsonb;
begin
  insert into public.linkedin_proxies (host, port, country) values (p_host, p_port, upper(p_country))
  on conflict (host, port) do nothing returning id into new_id;
  if new_id is null then return null; end if;
  d := jsonb_build_object('id', new_id, 'host', p_host, 'port', p_port, 'country', upper(p_country));
  insert into public.staff_actions (staff_user_id, staff_email, action, details) values (p_staff, p_email, 'linkedin_ip_add', d);
  return d;
end;
$$;

-- Removes a static IP no account uses and no connect holds. Null when it is in use, held or not there.
create or replace function public.staff_linkedin_ip_remove(p_staff uuid, p_email text, p_proxy uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare
  gone public.linkedin_proxies;
  d jsonb;
begin
  delete from public.linkedin_proxies where id = p_proxy and account_id is null and (held_until is null or held_until < now())
  returning * into gone;
  if gone.id is null then return null; end if;
  d := jsonb_build_object('id', gone.id, 'host', gone.host, 'port', gone.port, 'country', gone.country);
  insert into public.staff_actions (staff_user_id, staff_email, action, details) values (p_staff, p_email, 'linkedin_ip_remove', d);
  return d;
end;
$$;

-- ─────────────── who may call what ───────────────
revoke execute on function public.linkedin_proxy_hold(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.linkedin_proxy_release(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.linkedin_account_save(uuid, uuid, uuid, text, text, text, text, text, uuid, text) from public, anon, authenticated;
revoke execute on function public.linkedin_account_off(uuid) from public, anon, authenticated;
revoke execute on function public.linkedin_member_gone() from public, anon, authenticated;
revoke execute on function public.linkedin_account_deleted() from public, anon, authenticated;
revoke execute on function public.linkedin_account_mark(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.linkedin_pace(uuid, int, int) from public, anon, authenticated;
revoke execute on function public.linkedin_defer(uuid, int) from public, anon, authenticated;
revoke execute on function public.staff_linkedin_ip_add(uuid, text, text, int, text) from public, anon, authenticated;
revoke execute on function public.staff_linkedin_ip_remove(uuid, text, uuid) from public, anon, authenticated;
revoke execute on function public.linkedin_account_disconnect(uuid) from public, anon;
revoke execute on function public.linkedin_set_live(uuid, boolean) from public, anon;
revoke execute on function public.linkedin_set_limits(uuid, jsonb) from public, anon;
grant execute on function public.linkedin_account_disconnect(uuid), public.linkedin_set_live(uuid, boolean), public.linkedin_set_limits(uuid, jsonb) to authenticated;
grant execute on function public.linkedin_proxy_hold(uuid, uuid), public.linkedin_proxy_release(uuid, uuid),
  public.linkedin_account_save(uuid, uuid, uuid, text, text, text, text, text, uuid, text), public.linkedin_account_off(uuid),
  public.linkedin_account_mark(uuid, text, text), public.linkedin_pace(uuid, int, int), public.linkedin_defer(uuid, int),
  public.staff_linkedin_ip_add(uuid, text, text, int, text), public.staff_linkedin_ip_remove(uuid, text, uuid) to service_role;
