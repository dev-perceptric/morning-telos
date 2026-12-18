-- Morning Telos migration 051: messaging the team on Telegram. A member taps Connect Telegram in Settings, which opens
-- our bot with a one-time code. When they tap Start, the bot links that Telegram chat to the member and the workspace.
-- Then they message the bot to reach their AI team, get the answer there, and can turn on alerts there too (instead
-- of texts, or as well). Run after 050_sms_telnyx.sql. Safe to run again. Nothing changes until TELEGRAM_* is set on
-- the server (src/lib/telegramApi.ts telegramConfig).
--
-- How a message flows: Telegram calls POST /api/telegram/inbound (src/lib/telegramInbound.ts) with our secret header.
-- The route finds the member by their linked chat and queues one telegram_in job with queue_telegram(). The job
-- (src/lib/telegramServer.ts) runs the team's turn in the member's Telegram chat in the app and sends the answer back.
-- A bot can't message anyone first, so only linked chats ever get a message.
--
-- Who can do what:
--   telegram_chats       a member reads only their own row, in a workspace they're still in. Only the server writes it,
--                        when the bot gets /start with a good code (telegram_link) and through Settings.
--   telegram_link_codes, telegram_updates
--                        server only: RLS on, no policies, no rights for the API roles.

-- ─────────────── linked chats ───────────────
-- One Telegram chat per member and one member per chat. workspace_id: where their messages go, one they edit in.
-- alerts_via: where alerts go when the member also linked a phone ('sms', 'telegram' or 'both'). alert_*: the alerts
-- they turned on here, all off at first. The cursors work like sms_phones' (049_sms.sql).
create table if not exists public.telegram_chats (
  user_id uuid primary key references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  chat_id bigint not null unique,
  username text check (username is null or username ~ '^[A-Za-z0-9_]{1,32}$'),
  time_zone text not null default 'America/Chicago' check (char_length(time_zone) between 1 and 64),
  alerts_via text not null default 'both' check (alerts_via in ('sms', 'telegram', 'both')),
  alert_approvals boolean not null default false,
  alert_notes boolean not null default false,
  alert_morning boolean not null default false,
  linked_at timestamptz not null default now(),
  approvals_seen_at timestamptz not null default now(),
  approvals_sent_at timestamptz,
  notes_seen_at timestamptz not null default now(),
  morning_sent_on date,
  thread_id uuid,
  thread_at timestamptz,
  updated_at timestamptz not null default now(),
  foreign key (thread_id, workspace_id) references public.threads (id, workspace_id) on delete set null (thread_id)
);
create index if not exists telegram_chats_ws_idx on public.telegram_chats (workspace_id);
alter table public.telegram_chats enable row level security;
revoke all on public.telegram_chats from anon, authenticated;
grant select on public.telegram_chats to authenticated;
grant select, insert, update, delete on public.telegram_chats to service_role;

drop policy if exists "telegram chats own" on public.telegram_chats;
create policy "telegram chats own" on public.telegram_chats for select
  using (user_id = auth.uid() and public.has_role(workspace_id, 'viewer'));

-- ─────────────── link codes (server only) ───────────────
-- The code in the Connect Telegram link, as a SHA-256 hash (src/lib/telegramApi.ts linkCodeHash), never the code
-- itself. One at a time per member, good for a few minutes, used once.
create table if not exists public.telegram_link_codes (
  code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  time_zone text not null default 'America/Chicago' check (char_length(time_zone) between 1 and 64),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.telegram_link_codes enable row level security; -- no policies: server only
revoke all on public.telegram_link_codes from anon, authenticated;
grant select, insert, update, delete on public.telegram_link_codes to service_role;

-- Starts a code for p_user in p_ws, replacing any code they had. 'ok', or 'not_member' (not an editor or up there).
create or replace function public.telegram_code_start(p_user uuid, p_ws uuid, p_hash text, p_zone text, p_minutes int)
returns text
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.workspace_members m where m.workspace_id = p_ws and m.user_id = p_user and m.role in ('owner', 'admin', 'editor')) then
    return 'not_member';
  end if;
  delete from public.telegram_link_codes where user_id = p_user;
  insert into public.telegram_link_codes (code_hash, user_id, workspace_id, time_zone, expires_at)
  values (p_hash, p_user, p_ws, p_zone, now() + make_interval(mins => p_minutes));
  return 'ok';
end $$;
revoke execute on function public.telegram_code_start(uuid, uuid, text, text, int) from public, anon, authenticated;
grant execute on function public.telegram_code_start(uuid, uuid, text, text, int) to service_role;

-- Uses a code: links chat p_chat to the code's member and workspace. The code is gone after, used or not.
-- Returns {status, user_id, workspace_id}. status is 'ok', or why not: 'missing' (no such code, or used already),
-- 'expired', 'not_member' (no longer an editor or up there). A chat linked to another member moves to this one.
create or replace function public.telegram_link(p_hash text, p_chat bigint, p_username text)
returns jsonb
language plpgsql set search_path = '' as $$
declare c public.telegram_link_codes;
begin
  perform pg_advisory_xact_lock(hashtext('telegram_chat:' || p_chat::text));
  delete from public.telegram_link_codes where code_hash = p_hash returning * into c;
  if c.user_id is null then return jsonb_build_object('status', 'missing'); end if;
  if c.expires_at <= now() then return jsonb_build_object('status', 'expired'); end if;
  if not exists (select 1 from public.workspace_members m where m.workspace_id = c.workspace_id and m.user_id = c.user_id and m.role in ('owner', 'admin', 'editor')) then
    return jsonb_build_object('status', 'not_member');
  end if;
  delete from public.telegram_chats where chat_id = p_chat and user_id <> c.user_id;
  insert into public.telegram_chats (user_id, workspace_id, chat_id, username, time_zone)
  values (c.user_id, c.workspace_id, p_chat, p_username, c.time_zone)
  on conflict (user_id) do update set workspace_id = excluded.workspace_id, chat_id = excluded.chat_id, username = excluded.username,
    time_zone = excluded.time_zone, linked_at = now(), approvals_seen_at = now(), notes_seen_at = now(), thread_id = null,
    thread_at = null, updated_at = now();
  return jsonb_build_object('status', 'ok', 'user_id', c.user_id, 'workspace_id', c.workspace_id);
end $$;
revoke execute on function public.telegram_link(text, bigint, text) from public, anon, authenticated;
grant execute on function public.telegram_link(text, bigint, text) to service_role;

-- ─────────────── incoming updates (server only) ───────────────
-- Each update once, by Telegram's update_id, so a webhook sent twice is handled once.
create table if not exists public.telegram_updates (
  update_id bigint primary key check (update_id >= 0),
  workspace_id uuid references public.workspaces (id) on delete set null,
  user_id uuid references auth.users (id) on delete set null,
  received_at timestamptz not null default now()
);
create index if not exists telegram_updates_user_idx on public.telegram_updates (user_id, received_at);
alter table public.telegram_updates enable row level security; -- no policies: server only
revoke all on public.telegram_updates from anon, authenticated;
grant select, insert, delete on public.telegram_updates to service_role;

-- Marks an update as handled. True the first time, false when Telegram sent it again.
create or replace function public.telegram_seen(p_update bigint) returns boolean
language plpgsql set search_path = '' as $$
declare n int;
begin
  insert into public.telegram_updates (update_id) values (p_update) on conflict do nothing;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke execute on function public.telegram_seen(bigint) from public, anon, authenticated;
grant execute on function public.telegram_seen(bigint) to service_role;

-- Queues the telegram_in job for one message, once. True when this call queued it. The words ride in the job.
create or replace function public.queue_telegram(p_update bigint, p_ws uuid, p_user uuid, p_chat bigint, p_body text) returns boolean
language plpgsql set search_path = '' as $$
declare n int;
begin
  insert into public.telegram_updates (update_id, workspace_id, user_id) values (p_update, p_ws, p_user) on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then return false; end if;
  insert into public.jobs (kind, workspace_id, payload, max_attempts)
  values ('telegram_in', p_ws, jsonb_build_object('update_id', p_update, 'user_id', p_user, 'chat_id', p_chat, 'body', left(coalesce(p_body, ''), 4096)), 3);
  return true;
end $$;
revoke execute on function public.queue_telegram(bigint, uuid, uuid, bigint, text) from public, anon, authenticated;
grant execute on function public.queue_telegram(bigint, uuid, uuid, bigint, text) to service_role;

-- ─────────────── alerts (server only) ───────────────
-- Claims the hourly approvals message for a member: true, and the time saved, only when none went in the last p_gap.
create or replace function public.telegram_claim_approvals_alert(p_user uuid, p_gap interval) returns boolean
language plpgsql set search_path = '' as $$
declare n int;
begin
  update public.telegram_chats set approvals_sent_at = now(), approvals_seen_at = now()
   where user_id = p_user and (approvals_sent_at is null or approvals_sent_at <= now() - p_gap);
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke execute on function public.telegram_claim_approvals_alert(uuid, interval) from public, anon, authenticated;
grant execute on function public.telegram_claim_approvals_alert(uuid, interval) to service_role;

-- One telegram_alerts job per 5 minutes while anyone has a Telegram alert on, even when two worker ticks queue at once.
create unique index if not exists jobs_telegram_alerts_idx on public.jobs ((payload ->> 'slot')) where kind = 'telegram_alerts';

create or replace function public.queue_telegram_alerts(p_now timestamptz default now()) returns int
language sql set search_path = '' as $$
  with slot (s) as (
    select to_char(date_trunc('hour', p_now at time zone 'utc'), 'YYYY-MM-DD"T"HH24') || ':'
      || lpad((floor(extract(minute from p_now at time zone 'utc') / 5) * 5)::int::text, 2, '0')
  ),
  added as (
    insert into public.jobs (kind, workspace_id, payload, max_attempts)
    select 'telegram_alerts', null, jsonb_build_object('slot', t.s), 1
      from slot t
     where exists (select 1 from public.telegram_chats where alerts_via <> 'sms' and (alert_approvals or alert_notes or alert_morning))
    on conflict ((payload ->> 'slot')) where kind = 'telegram_alerts' do nothing
    returning 1
  )
  select count(*)::int from added;
$$;
revoke execute on function public.queue_telegram_alerts(timestamptz) from public, anon, authenticated;
grant execute on function public.queue_telegram_alerts(timestamptz) to service_role;
