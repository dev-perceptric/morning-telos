-- Morning Telos migration 049: texting the team. A member links their mobile number in Settings, texts the one
-- Morning Telos number to reach their AI team, gets the answer by text, and can turn on alerts by text. Only members
-- who verified their own number are ever texted, never customers or leads. Run after 048_meeting_notes.sql. Safe to
-- run again. Nothing changes until TWILIO_* is set on the server (src/lib/sms.ts twilioConfig).
--
-- How a text flows: Twilio calls POST /api/sms/inbound (src/lib/smsInbound.ts). The route checks Twilio's signature,
-- finds the member by their verified number, and queues one sms_in job with queue_sms(). The job
-- (src/lib/smsServer.ts) runs the team's turn in the member's text chat and texts the answer back.
--
-- Who can do what:
--   sms_phones     a member reads only their own row. Only the server writes it, after the code check
--                  (sms_code_check) and through the Settings route (POST /api/sms/phone).
--   sms_codes, sms_code_sends, sms_stops, sms_inbound, sms_drops, sms_usage
--                  server only: RLS on, no policies, no rights for the API roles.

-- ─────────────── linked phones ───────────────
-- One verified number per member and one member per number. workspace_id: where their texts go, one they edit in.
-- time_zone: for quiet hours (9 pm to 8 am). alert_*: the alerts they turned on, all off at first.
-- approvals_seen_at, notes_seen_at: alerts cover what came after these. approvals_texted_at: the last approvals text,
-- at most one an hour. morning_sent_on: the member's local date of the last morning summary.
-- welcomed_at: when the first text (with "Msg & data rates may apply") went. thread_id: the chat texts go to now.
create table if not exists public.sms_phones (
  user_id uuid primary key references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  phone text not null unique check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  time_zone text not null default 'America/Chicago' check (char_length(time_zone) between 1 and 64),
  alert_approvals boolean not null default false,
  alert_notes boolean not null default false,
  alert_morning boolean not null default false,
  verified_at timestamptz not null default now(),
  welcomed_at timestamptz,
  approvals_seen_at timestamptz not null default now(),
  approvals_texted_at timestamptz,
  notes_seen_at timestamptz not null default now(),
  morning_sent_on date,
  thread_id uuid,
  thread_at timestamptz,
  updated_at timestamptz not null default now(),
  foreign key (thread_id, workspace_id) references public.threads (id, workspace_id) on delete set null (thread_id)
);
create index if not exists sms_phones_ws_idx on public.sms_phones (workspace_id);
alter table public.sms_phones enable row level security;
revoke all on public.sms_phones from anon, authenticated;
grant select on public.sms_phones to authenticated;
grant select, insert, update, delete on public.sms_phones to service_role;

drop policy if exists "sms phones own" on public.sms_phones;
create policy "sms phones own" on public.sms_phones for select using (user_id = auth.uid());

-- ─────────────── codes (server only) ───────────────
-- The code a member is verifying, as an HMAC (src/lib/sms.ts codeHash), never the code itself. One at a time.
create table if not exists public.sms_codes (
  user_id uuid primary key references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  time_zone text not null default 'America/Chicago' check (char_length(time_zone) between 1 and 64),
  tries int not null default 0 check (tries >= 0),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.sms_codes enable row level security; -- no policies: server only
revoke all on public.sms_codes from anon, authenticated;
grant select, insert, update, delete on public.sms_codes to service_role;

-- Every code sent, so a member gets at most a few an hour and a number a few a day.
create table if not exists public.sms_code_sends (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users (id) on delete cascade,
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  sent_at timestamptz not null default now()
);
create index if not exists sms_code_sends_user_idx on public.sms_code_sends (user_id, sent_at);
create index if not exists sms_code_sends_phone_idx on public.sms_code_sends (phone, sent_at);
alter table public.sms_code_sends enable row level security; -- no policies: server only
revoke all on public.sms_code_sends from anon, authenticated;
grant select, insert, delete on public.sms_code_sends to service_role;

-- Starts a code for p_user and p_phone in p_ws. Returns 'ok', or why not: 'not_member' (not an editor or up there),
-- 'taken' (another member has the number), 'too_many' (p_per_hour codes for this member in the last hour, or
-- p_per_day for this number in the last day), 'stopped' (the number replied STOP).
create or replace function public.sms_code_start(p_user uuid, p_ws uuid, p_phone text, p_hash text, p_zone text, p_minutes int, p_per_hour int, p_per_day int)
returns text
language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('sms_code:' || p_phone));
  if not exists (select 1 from public.workspace_members m where m.workspace_id = p_ws and m.user_id = p_user and m.role in ('owner', 'admin', 'editor')) then
    return 'not_member';
  end if;
  if exists (select 1 from public.sms_phones where phone = p_phone and user_id <> p_user) then return 'taken'; end if;
  if exists (select 1 from public.sms_stops where phone = p_phone) then return 'stopped'; end if;
  if (select count(*) from public.sms_code_sends where user_id = p_user and sent_at > now() - interval '1 hour') >= p_per_hour
     or (select count(*) from public.sms_code_sends where phone = p_phone and sent_at > now() - interval '1 day') >= p_per_day then
    return 'too_many';
  end if;
  insert into public.sms_code_sends (user_id, phone) values (p_user, p_phone);
  insert into public.sms_codes (user_id, workspace_id, phone, code_hash, time_zone, tries, expires_at)
  values (p_user, p_ws, p_phone, p_hash, p_zone, 0, now() + make_interval(mins => p_minutes))
  on conflict (user_id) do update set workspace_id = excluded.workspace_id, phone = excluded.phone, code_hash = excluded.code_hash,
    time_zone = excluded.time_zone, tries = 0, expires_at = excluded.expires_at, created_at = now();
  return 'ok';
end $$;
revoke execute on function public.sms_code_start(uuid, uuid, text, text, text, int, int, int) from public, anon, authenticated;
grant execute on function public.sms_code_start(uuid, uuid, text, text, text, int, int, int) to service_role;

-- Checks a typed code. Returns 'ok' and links the number (the member's row is made or moved to it), or why not:
-- 'missing', 'expired', 'locked' (p_tries wrong tries), 'wrong', 'taken' (someone linked it meanwhile),
-- 'not_member'. Two checks at once never both pass.
create or replace function public.sms_code_check(p_user uuid, p_hash text, p_tries int)
returns text
language plpgsql set search_path = '' as $$
declare c public.sms_codes;
begin
  select * into c from public.sms_codes where user_id = p_user for update;
  if c.user_id is null then return 'missing'; end if;
  if c.expires_at <= now() then return 'expired'; end if;
  if c.tries >= p_tries then return 'locked'; end if;
  if c.code_hash <> p_hash then
    update public.sms_codes set tries = tries + 1 where user_id = p_user;
    return case when c.tries + 1 >= p_tries then 'locked' else 'wrong' end;
  end if;
  if not exists (select 1 from public.workspace_members m where m.workspace_id = c.workspace_id and m.user_id = p_user and m.role in ('owner', 'admin', 'editor')) then
    return 'not_member';
  end if;
  if exists (select 1 from public.sms_phones where phone = c.phone and user_id <> p_user) then return 'taken'; end if;
  delete from public.sms_codes where user_id = p_user;
  insert into public.sms_phones (user_id, workspace_id, phone, time_zone)
  values (p_user, c.workspace_id, c.phone, c.time_zone)
  on conflict (user_id) do update set workspace_id = excluded.workspace_id, phone = excluded.phone, time_zone = excluded.time_zone,
    verified_at = now(), welcomed_at = null, approvals_seen_at = now(), notes_seen_at = now(), thread_id = null, thread_at = null,
    updated_at = now();
  return 'ok';
end $$;
revoke execute on function public.sms_code_check(uuid, text, int) from public, anon, authenticated;
grant execute on function public.sms_code_check(uuid, text, int) to service_role;

-- ─────────────── STOP (server only) ───────────────
-- Numbers that replied STOP. Nothing is texted to them until they reply START. Twilio blocks them too.
create table if not exists public.sms_stops (
  phone text primary key check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  stopped_at timestamptz not null default now()
);
alter table public.sms_stops enable row level security; -- no policies: server only
revoke all on public.sms_stops from anon, authenticated;
grant select, insert, delete on public.sms_stops to service_role;

create or replace function public.sms_stop(p_phone text) returns void
language sql set search_path = '' as $$
  insert into public.sms_stops (phone) values (p_phone) on conflict (phone) do update set stopped_at = now();
$$;
create or replace function public.sms_start(p_phone text) returns void
language sql set search_path = '' as $$
  delete from public.sms_stops where phone = p_phone;
$$;
revoke execute on function public.sms_stop(text) from public, anon, authenticated;
revoke execute on function public.sms_start(text) from public, anon, authenticated;
grant execute on function public.sms_stop(text) to service_role;
grant execute on function public.sms_start(text) to service_role;

-- ─────────────── incoming texts (server only) ───────────────
-- Each text once, by Twilio's MessageSid, so a webhook sent twice queues one job.
create table if not exists public.sms_inbound (
  message_sid text primary key check (message_sid ~ '^[A-Z]{2}[0-9a-f]{32}$'),
  workspace_id uuid references public.workspaces (id) on delete set null,
  user_id uuid references auth.users (id) on delete set null,
  received_at timestamptz not null default now()
);
create index if not exists sms_inbound_user_idx on public.sms_inbound (user_id, received_at);
alter table public.sms_inbound enable row level security; -- no policies: server only
revoke all on public.sms_inbound from anon, authenticated;
grant select, insert, delete on public.sms_inbound to service_role;

-- Queues the sms_in job for one text, once. True when this call queued it. The words ride in the job until it runs.
create or replace function public.queue_sms(p_sid text, p_ws uuid, p_user uuid, p_body text) returns boolean
language plpgsql set search_path = '' as $$
declare n int;
begin
  insert into public.sms_inbound (message_sid, workspace_id, user_id) values (p_sid, p_ws, p_user) on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then return false; end if;
  insert into public.jobs (kind, workspace_id, payload, max_attempts)
  values ('sms_in', p_ws, jsonb_build_object('message_sid', p_sid, 'user_id', p_user, 'body', left(coalesce(p_body, ''), 1600)), 3);
  return true;
end $$;
revoke execute on function public.queue_sms(text, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.queue_sms(text, uuid, uuid, text) to service_role;

-- Texts dropped with no answer, counted per UTC day and reason. No number or words are kept.
create table if not exists public.sms_drops (
  day date not null,
  reason text not null check (reason ~ '^[a-z][a-z_]{0,29}$'),
  count int not null default 0 check (count >= 0),
  primary key (day, reason)
);
alter table public.sms_drops enable row level security; -- no policies: server only
revoke all on public.sms_drops from anon, authenticated;
grant select on public.sms_drops to service_role;

create or replace function public.count_sms_drop(p_reason text) returns void
language sql set search_path = '' as $$
  insert into public.sms_drops (day, reason, count) values ((now() at time zone 'utc')::date, p_reason, 1)
  on conflict (day, reason) do update set count = public.sms_drops.count + 1;
$$;
revoke execute on function public.count_sms_drop(text) from public, anon, authenticated;
grant execute on function public.count_sms_drop(text) to service_role;

-- ─────────────── daily caps (server only) ───────────────
-- Text segments sent per workspace, member and UTC day: answers, alerts and the welcome text. Codes aren't counted
-- here (sms_code_sends limits them).
create table if not exists public.sms_usage (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  segments int not null default 0 check (segments >= 0),
  primary key (workspace_id, user_id, day)
);
alter table public.sms_usage enable row level security; -- no policies: server only
revoke all on public.sms_usage from anon, authenticated;
grant select, insert, update on public.sms_usage to service_role;

-- Counts p_units segments if the member stays under p_member_max and the workspace under p_ws_max (its plan's daily
-- cap, src/lib/plans.ts textSegments) that day; false, counting nothing, when either would be passed.
create or replace function public.sms_take(p_ws uuid, p_user uuid, p_day date, p_units int, p_member_max int, p_ws_max int) returns boolean
language plpgsql set search_path = '' as $$
declare
  mine int;
  ours int;
begin
  perform pg_advisory_xact_lock(hashtext('sms_usage:' || p_ws::text));
  select coalesce(sum(segments), 0) into ours from public.sms_usage where workspace_id = p_ws and day = p_day;
  select coalesce(sum(segments), 0) into mine from public.sms_usage where user_id = p_user and day = p_day;
  if p_units < 1 or mine + p_units > p_member_max or ours + p_units > p_ws_max then return false; end if;
  insert into public.sms_usage (workspace_id, user_id, day, segments) values (p_ws, p_user, p_day, p_units)
  on conflict (workspace_id, user_id, day) do update set segments = public.sms_usage.segments + p_units;
  return true;
end $$;
revoke execute on function public.sms_take(uuid, uuid, date, int, int, int) from public, anon, authenticated;
grant execute on function public.sms_take(uuid, uuid, date, int, int, int) to service_role;

-- ─────────────── alerts (server only) ───────────────
-- Claims the hourly approvals text for a member: true, and the time saved, only when none went in the last p_gap.
create or replace function public.sms_claim_approvals_alert(p_user uuid, p_gap interval) returns boolean
language plpgsql set search_path = '' as $$
declare n int;
begin
  update public.sms_phones set approvals_texted_at = now(), approvals_seen_at = now()
   where user_id = p_user and (approvals_texted_at is null or approvals_texted_at <= now() - p_gap);
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke execute on function public.sms_claim_approvals_alert(uuid, interval) from public, anon, authenticated;
grant execute on function public.sms_claim_approvals_alert(uuid, interval) to service_role;

-- One sms_alerts job per 5 minutes while anyone has an alert on, even when two worker ticks queue at once.
create unique index if not exists jobs_sms_alerts_idx on public.jobs ((payload ->> 'slot')) where kind = 'sms_alerts';

create or replace function public.queue_sms_alerts(p_now timestamptz default now()) returns int
language sql set search_path = '' as $$
  with slot (s) as (
    select to_char(date_trunc('hour', p_now at time zone 'utc'), 'YYYY-MM-DD"T"HH24') || ':'
      || lpad((floor(extract(minute from p_now at time zone 'utc') / 5) * 5)::int::text, 2, '0')
  ),
  added as (
    insert into public.jobs (kind, workspace_id, payload, max_attempts)
    select 'sms_alerts', null, jsonb_build_object('slot', t.s), 1
      from slot t
     where exists (select 1 from public.sms_phones where alert_approvals or alert_notes or alert_morning)
    on conflict ((payload ->> 'slot')) where kind = 'sms_alerts' do nothing
    returning 1
  )
  select count(*)::int from added;
$$;
revoke execute on function public.queue_sms_alerts(timestamptz) from public, anon, authenticated;
grant execute on function public.queue_sms_alerts(timestamptz) to service_role;
