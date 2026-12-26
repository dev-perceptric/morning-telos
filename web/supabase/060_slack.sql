-- Morning Telos migration 060: messaging the team in Slack. An admin taps Add to Slack in Settings, which installs our
-- one Slack app in their Slack and saves that Slack's bot token, sealed. Then each member links their own Slack account
-- and messages @Morning Telos, in a direct message or a channel. Run after 059_spaces.sql. Safe to run again. Nothing
-- changes until SLACK_* is set on the server (src/lib/slackApi.ts slackConfig).
--
-- How a message flows: Slack calls POST /api/slack/events (src/lib/slackInbound.ts), signed. The route finds the
-- workspace by the Slack team's id and the member by their Slack user id, queues one slack_in job with queue_slack(),
-- and runs it right after it answers Slack. The worker runs it instead if the server stopped in between.
--
-- One customer never reaches another's data: a Slack team belongs to one workspace, and every row below names both,
-- tied together by a foreign key.
--
-- Who can do what: every table is server only (RLS on, no policies, no rights for the API roles). Settings reads
-- through POST /api/slack/link, which never sends the token.

-- ─────────────── the installs ───────────────
create table if not exists public.slack_teams (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  team_id text not null unique check (team_id ~ '^T[A-Z0-9]{2,20}$'),
  team_name text not null check (char_length(team_name) <= 200),
  bot_user text not null check (bot_user ~ '^[UW][A-Z0-9]{2,20}$'),
  app_id text not null check (app_id ~ '^A[A-Z0-9]{2,20}$'),
  -- The bot token, sealed for this team (src/lib/sealing.ts). Never the token itself.
  token_sealed text not null check (token_sealed !~ '^xox'),
  installed_by uuid references auth.users (id) on delete set null,
  installed_at timestamptz not null default now(),
  unique (team_id, workspace_id)
);
alter table public.slack_teams enable row level security; -- no policies: server only
revoke all on public.slack_teams from anon, authenticated;
grant select, insert, update, delete on public.slack_teams to service_role;

-- ─────────────── the linked people ───────────────
-- One Slack account per member and one member per Slack account, in each Slack team. thread_*: the chat their direct
-- messages go to now.
create table if not exists public.slack_people (
  team_id text not null,
  workspace_id uuid not null,
  slack_user text not null check (slack_user ~ '^[UW][A-Z0-9]{2,20}$'),
  user_id uuid not null references auth.users (id) on delete cascade,
  thread_id uuid,
  thread_at timestamptz,
  linked_at timestamptz not null default now(),
  primary key (team_id, slack_user),
  unique (team_id, user_id),
  foreign key (team_id, workspace_id) references public.slack_teams (team_id, workspace_id) on delete cascade,
  foreign key (thread_id, workspace_id) references public.threads (id, workspace_id) on delete set null (thread_id)
);
alter table public.slack_people enable row level security; -- no policies: server only
revoke all on public.slack_people from anon, authenticated;
grant select, insert, update, delete on public.slack_people to service_role;

-- ─────────────── a channel's threads ───────────────
-- The app's chat for each Slack thread in a channel. root_ts: the thread's first message.
create table if not exists public.slack_threads (
  team_id text not null,
  workspace_id uuid not null,
  channel text not null check (channel ~ '^[CG][A-Z0-9]{2,20}$'),
  root_ts text not null check (root_ts ~ '^[0-9]{1,12}\.[0-9]{1,8}$'),
  thread_id uuid not null,
  primary key (team_id, channel, root_ts),
  foreign key (team_id, workspace_id) references public.slack_teams (team_id, workspace_id) on delete cascade,
  foreign key (thread_id, workspace_id) references public.threads (id, workspace_id) on delete cascade
);
alter table public.slack_threads enable row level security; -- no policies: server only
revoke all on public.slack_threads from anon, authenticated;
grant select, insert, update, delete on public.slack_threads to service_role;

-- ─────────────── one-time codes ───────────────
-- 'install': the state Slack hands back after Add to Slack. 'link': what a member sends our bot to link their account.
-- As a SHA-256 hash, never the code. One of each at a time per member, good for a few minutes, used once.
create table if not exists public.slack_codes (
  code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  kind text not null check (kind in ('install', 'link')),
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  expires_at timestamptz not null,
  unique (user_id, kind)
);
alter table public.slack_codes enable row level security; -- no policies: server only
revoke all on public.slack_codes from anon, authenticated;
grant select, insert, update, delete on public.slack_codes to service_role;

-- ─────────────── incoming events ───────────────
-- Each event once, by Slack's event id, since Slack sends an event again when we answer late. reply_ts: the "On it"
-- message the answer replaces. Once it's set, a job that runs again never runs the team twice. answered_at: the answer is
-- in Slack. message: the Slack message itself, since editing one can send it again as a new event.
create table if not exists public.slack_events (
  event_id text primary key check (event_id ~ '^Ev[A-Za-z0-9]{2,40}$'),
  workspace_id uuid references public.workspaces (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  message text unique,
  reply_ts text,
  answered_at timestamptz,
  received_at timestamptz not null default now()
);
create index if not exists slack_events_user_idx on public.slack_events (user_id, received_at);
alter table public.slack_events enable row level security; -- no policies: server only
revoke all on public.slack_events from anon, authenticated;
grant select, insert, update, delete on public.slack_events to service_role;

-- ─────────────── functions (server only) ───────────────
-- Starts a code, replacing the member's last one of that kind. 'ok', or 'not_allowed': installing takes an admin,
-- linking takes an editor and a Slack to link to.
create or replace function public.slack_code_start(p_kind text, p_user uuid, p_ws uuid, p_hash text, p_minutes int)
returns text
language plpgsql set search_path = '' as $$
begin
  if not exists (
    select 1 from public.workspace_members m
     where m.workspace_id = p_ws and m.user_id = p_user
       and (m.role in ('owner', 'admin') or (p_kind = 'link' and m.role = 'editor'))
  ) then return 'not_allowed'; end if;
  if p_kind = 'link' and not exists (select 1 from public.slack_teams t where t.workspace_id = p_ws) then return 'not_allowed'; end if;
  delete from public.slack_codes where user_id = p_user and kind = p_kind;
  insert into public.slack_codes (code_hash, kind, user_id, workspace_id, expires_at)
  values (p_hash, p_kind, p_user, p_ws, now() + make_interval(mins => p_minutes));
  return 'ok';
end $$;

-- Uses an install code: saves this Slack for the code's workspace, and links the admin who installed it. The status is
-- 'ok', 'missing' (no such code, or used already), 'expired', 'not_allowed' (no longer an admin) or 'taken' (this Slack
-- belongs to another workspace, which has to disconnect it first). Another Slack the workspace had is replaced.
create or replace function public.slack_install(p_hash text, p_team text, p_name text, p_bot text, p_app text, p_sealed text, p_slack_user text)
returns text
language plpgsql set search_path = '' as $$
declare c public.slack_codes;
begin
  perform pg_advisory_xact_lock(hashtext('slack_team:' || p_team));
  delete from public.slack_codes where code_hash = p_hash and kind = 'install' returning * into c;
  if c.user_id is null then return 'missing'; end if;
  if c.expires_at <= now() then return 'expired'; end if;
  if not exists (select 1 from public.workspace_members m where m.workspace_id = c.workspace_id and m.user_id = c.user_id and m.role in ('owner', 'admin')) then
    return 'not_allowed';
  end if;
  if exists (select 1 from public.slack_teams t where t.team_id = p_team and t.workspace_id <> c.workspace_id) then return 'taken'; end if;
  delete from public.slack_teams where workspace_id = c.workspace_id and team_id <> p_team;
  insert into public.slack_teams (workspace_id, team_id, team_name, bot_user, app_id, token_sealed, installed_by)
  values (c.workspace_id, p_team, left(p_name, 200), p_bot, p_app, p_sealed, c.user_id)
  on conflict (workspace_id) do update set team_name = excluded.team_name, bot_user = excluded.bot_user, app_id = excluded.app_id,
    token_sealed = excluded.token_sealed, installed_by = excluded.installed_by, installed_at = now();
  delete from public.slack_people where team_id = p_team and (user_id = c.user_id or slack_user = p_slack_user);
  insert into public.slack_people (team_id, workspace_id, slack_user, user_id) values (p_team, c.workspace_id, p_slack_user, c.user_id);
  return 'ok';
end $$;

-- Uses a link code sent from a Slack account. The status is 'ok', 'missing', 'expired', or 'not_allowed' (no longer an
-- editor, or the code is for another workspace than the one this Slack belongs to), or 'seen' when Slack sent it again.
create or replace function public.slack_link(p_event text, p_hash text, p_team text, p_slack_user text)
returns text
language plpgsql set search_path = '' as $$
declare c public.slack_codes; n int;
begin
  insert into public.slack_events (event_id) values (p_event) on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then return 'seen'; end if;
  perform pg_advisory_xact_lock(hashtext('slack_team:' || p_team));
  delete from public.slack_codes where code_hash = p_hash and kind = 'link' returning * into c;
  if c.user_id is null then return 'missing'; end if;
  if c.expires_at <= now() then return 'expired'; end if;
  if not exists (select 1 from public.slack_teams t where t.team_id = p_team and t.workspace_id = c.workspace_id)
     or not exists (select 1 from public.workspace_members m where m.workspace_id = c.workspace_id and m.user_id = c.user_id and m.role in ('owner', 'admin', 'editor')) then
    return 'not_allowed';
  end if;
  delete from public.slack_people where team_id = p_team and (user_id = c.user_id or slack_user = p_slack_user);
  insert into public.slack_people (team_id, workspace_id, slack_user, user_id) values (p_team, c.workspace_id, p_slack_user, c.user_id);
  return 'ok';
end $$;

-- Marks an event as handled. True the first time, false when Slack sent it again.
create or replace function public.slack_seen(p_event text) returns boolean
language plpgsql set search_path = '' as $$
declare n int;
begin
  insert into public.slack_events (event_id) values (p_event) on conflict do nothing;
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- Queues the slack_in job for one message, once, and returns the job's id. Null when Slack sent it again. p_thread is
-- the Slack thread the answer goes in, or null for a plain direct message.
create or replace function public.queue_slack(p_event text, p_team text, p_ws uuid, p_user uuid, p_slack_user text, p_channel text, p_ts text, p_thread text, p_dm boolean, p_body text)
returns bigint
language plpgsql set search_path = '' as $$
declare n int; job bigint;
begin
  insert into public.slack_events (event_id, workspace_id, user_id, message) values (p_event, p_ws, p_user, p_team || ':' || p_channel || ':' || p_ts) on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then return null; end if;
  insert into public.jobs (kind, workspace_id, payload, max_attempts)
  values ('slack_in', p_ws, jsonb_build_object('event_id', p_event, 'team_id', p_team, 'user_id', p_user, 'slack_user', p_slack_user,
    'channel', p_channel, 'thread_ts', p_thread, 'dm', p_dm, 'body', left(coalesce(p_body, ''), 8000)), 3)
  returning id into job;
  return job;
end $$;

-- True while an earlier message of the same conversation (a person's direct messages, or one channel thread) is still
-- waiting or running, so the team answers one at a time and in order.
create or replace function public.slack_waits(p_job bigint) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.jobs me join public.jobs j on j.kind = 'slack_in' and j.id < me.id and j.workspace_id = me.workspace_id
     where me.id = p_job and j.done_at is null and (j.attempts < j.max_attempts or j.locked_until > now())
       and j.payload->>'team_id' = me.payload->>'team_id' and j.payload->>'dm' = me.payload->>'dm'
       and case when me.payload->>'dm' = 'true' then j.payload->>'slack_user' = me.payload->>'slack_user'
           else j.payload->>'channel' = me.payload->>'channel' and j.payload->>'thread_ts' = me.payload->>'thread_ts' end
  );
$$;

revoke execute on function public.slack_code_start(text, uuid, uuid, text, int) from public, anon, authenticated;
revoke execute on function public.slack_install(text, text, text, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.slack_link(text, text, text, text) from public, anon, authenticated;
revoke execute on function public.slack_seen(text) from public, anon, authenticated;
revoke execute on function public.queue_slack(text, text, uuid, uuid, text, text, text, text, boolean, text) from public, anon, authenticated;
revoke execute on function public.slack_waits(bigint) from public, anon, authenticated;
grant execute on function public.slack_code_start(text, uuid, uuid, text, int) to service_role;
grant execute on function public.slack_install(text, text, text, text, text, text, text) to service_role;
grant execute on function public.slack_link(text, text, text, text) to service_role;
grant execute on function public.slack_seen(text) to service_role;
grant execute on function public.queue_slack(text, text, uuid, uuid, text, text, text, text, boolean, text) to service_role;
grant execute on function public.slack_waits(bigint) to service_role;
