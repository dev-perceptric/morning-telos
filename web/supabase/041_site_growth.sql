-- Morning Telos migration 041: the website keeps growing, and stays safe to host (issue #120).
--   site_photos.bytes   how much room each photo's sizes take, for the storage limit of each plan (src/lib/plans.ts).
--                       source 'site' marks photos brought over from the owner's old website (import_site).
--   sites.taken_down_at our team took the site down from the Staff console. Visitors see that it isn't available, and
--                       Archon can't publish it again until staff restore it.
--   sites.weekly_routine_at  when the weekly page routine was added (site_weekly_routine), so it's added only once.
--                       An owner who deletes it doesn't get it back.
--   routines.kind       'site_weekly' for that routine. One of each kind a workspace.
--   site_visits         page views a day for each live site, counted by the server (members read).
--   site_reports        "Report this site" from a visitor. Server only; staff read them in the Staff console.
--   staff_take_down_site, staff_restore_site and staff_close_report: staff changes, each with its staff_actions row.

-- ─────────────── photos ───────────────
alter table public.site_photos add column if not exists bytes int not null default 0 check (bytes >= 0);
alter table public.site_photos drop constraint if exists site_photos_source_check;
alter table public.site_photos add constraint site_photos_source_check check (source in ('upload', 'ai', 'site'));

-- ─────────────── sites ───────────────
alter table public.sites add column if not exists taken_down_at timestamptz;
alter table public.sites add column if not exists taken_down_reason text check (taken_down_reason is null or char_length(taken_down_reason) <= 500);
alter table public.sites add column if not exists weekly_routine_at timestamptz;

-- ─────────────── the weekly page routine ───────────────
alter table public.routines add column if not exists kind text check (kind is null or kind in ('site_weekly'));
create unique index if not exists routines_kind_idx on public.routines (workspace_id, kind) where kind is not null;

-- Adds Theseus's weekly page routine the first time a site is published, owned by the workspace's owner. False when
-- it was added before (even if the owner deleted it since) or the workspace has no site.
create or replace function public.site_weekly_routine(p_ws uuid, p_title text, p_instruction text, p_day int, p_at text)
returns boolean
language plpgsql set search_path = '' as $$
declare
  owner_id uuid;
begin
  update public.sites set weekly_routine_at = now() where workspace_id = p_ws and weekly_routine_at is null;
  if not found then return false; end if;
  select m.user_id into owner_id from public.workspace_members m where m.workspace_id = p_ws and m.role = 'owner' order by m.created_at limit 1;
  insert into public.routines (workspace_id, agent, title, instruction, days, at_time, created_by, kind)
  values (p_ws, 'seo', p_title, p_instruction, array[p_day], p_at, owner_id, 'site_weekly')
  on conflict do nothing;
  return true;
end;
$$;
revoke execute on function public.site_weekly_routine(uuid, text, text, int, text) from public, anon, authenticated;
grant execute on function public.site_weekly_routine(uuid, text, text, int, text) to service_role;

-- ─────────────── visits ───────────────
create table if not exists public.site_visits (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  day date not null,
  views int not null default 0 check (views >= 0),
  primary key (workspace_id, day)
);
alter table public.site_visits enable row level security;
revoke all on public.site_visits from anon, authenticated;
grant select on public.site_visits to authenticated;
drop policy if exists "site visits read" on public.site_visits;
create policy "site visits read" on public.site_visits for select using (public.has_role(workspace_id, 'viewer'));

-- Adds p_n views to a day. The server counts views in memory and sends them in batches.
create or replace function public.site_count_visits(p_ws uuid, p_day date, p_n int) returns void
language sql set search_path = '' as $$
  insert into public.site_visits (workspace_id, day, views) values (p_ws, p_day, greatest(p_n, 0))
  on conflict (workspace_id, day) do update set views = public.site_visits.views + greatest(excluded.views, 0);
$$;
revoke execute on function public.site_count_visits(uuid, date, int) from public, anon, authenticated;
grant execute on function public.site_count_visits(uuid, date, int) to service_role;

-- ─────────────── reports ───────────────
create table if not exists public.site_reports (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  host text not null check (char_length(host) between 1 and 253),
  reason text not null check (reason in ('scam', 'sensitive', 'spam', 'copy', 'other')),
  details text not null default '' check (char_length(details) <= 2000),
  email text not null default '' check (char_length(email) <= 200),
  who text not null check (char_length(who) <= 100),
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create index if not exists site_reports_open_idx on public.site_reports (created_at desc) where status = 'open';
create index if not exists site_reports_ws_idx on public.site_reports (workspace_id, id desc);
create index if not exists site_reports_who_idx on public.site_reports (who, created_at);
alter table public.site_reports enable row level security; -- no policies: server only
revoke all on public.site_reports from anon, authenticated;
grant select, insert, update on public.site_reports to service_role;

-- Saves a report unless the sender sent p_per_who in the last hour, or the site got p_per_site today. False then.
create or replace function public.site_report_add(p_ws uuid, p_host text, p_reason text, p_details text, p_email text, p_who text, p_per_who int, p_per_site int)
returns boolean
language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('site_report:' || p_ws::text));
  if (select count(*) from public.site_reports r where r.who = p_who and r.created_at > now() - interval '1 hour') >= p_per_who then return false; end if;
  if (select count(*) from public.site_reports r where r.workspace_id = p_ws and r.created_at > now() - interval '1 day') >= p_per_site then return false; end if;
  insert into public.site_reports (workspace_id, host, reason, details, email, who) values (p_ws, p_host, p_reason, p_details, p_email, p_who);
  return true;
end;
$$;
revoke execute on function public.site_report_add(uuid, text, text, text, text, text, int, int) from public, anon, authenticated;
grant execute on function public.site_report_add(uuid, text, text, text, text, text, int, int) to service_role;

-- ─────────────── staff ───────────────
alter table public.staff_actions drop constraint if exists staff_actions_action_check;
alter table public.staff_actions add constraint staff_actions_action_check
  check (action in ('set_plan', 'extend_trial', 'retry_job', 'take_down_site', 'restore_site', 'close_report'));

-- Takes the workspace's site down and closes its open reports. Null when it has no site or it's already down.
create or replace function public.staff_take_down_site(p_staff uuid, p_email text, p_ws uuid, p_reason text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  d jsonb;
  closed int;
begin
  update public.sites set taken_down_at = now(), taken_down_reason = left(btrim(p_reason), 500)
   where workspace_id = p_ws and taken_down_at is null;
  if not found then return null; end if;
  update public.site_reports set status = 'closed', closed_at = now() where workspace_id = p_ws and status = 'open';
  get diagnostics closed = row_count;
  d := jsonb_build_object('reason', left(btrim(p_reason), 500), 'reports_closed', closed);
  insert into public.staff_actions (staff_user_id, staff_email, workspace_id, action, details) values (p_staff, p_email, p_ws, 'take_down_site', d);
  return d;
end;
$$;
revoke execute on function public.staff_take_down_site(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.staff_take_down_site(uuid, text, uuid, text) to service_role;

-- Lets the site show again. Null when it isn't down.
create or replace function public.staff_restore_site(p_staff uuid, p_email text, p_ws uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare
  d jsonb;
  was text;
begin
  select taken_down_reason into was from public.sites where workspace_id = p_ws and taken_down_at is not null for update;
  if not found then return null; end if;
  update public.sites set taken_down_at = null, taken_down_reason = null where workspace_id = p_ws;
  d := jsonb_build_object('reason', was);
  insert into public.staff_actions (staff_user_id, staff_email, workspace_id, action, details) values (p_staff, p_email, p_ws, 'restore_site', d);
  return d;
end;
$$;
revoke execute on function public.staff_restore_site(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.staff_restore_site(uuid, text, uuid) to service_role;

-- Closes one open report with no change to the site. Null when it isn't an open report in this workspace.
create or replace function public.staff_close_report(p_staff uuid, p_email text, p_ws uuid, p_report bigint) returns jsonb
language plpgsql set search_path = '' as $$
declare
  d jsonb;
  r record;
begin
  update public.site_reports set status = 'closed', closed_at = now()
   where id = p_report and workspace_id = p_ws and status = 'open'
  returning reason, host into r;
  if not found then return null; end if;
  d := jsonb_build_object('report', p_report, 'reason', r.reason, 'host', r.host);
  insert into public.staff_actions (staff_user_id, staff_email, workspace_id, action, details) values (p_staff, p_email, p_ws, 'close_report', d);
  return d;
end;
$$;
revoke execute on function public.staff_close_report(uuid, text, uuid, bigint) from public, anon, authenticated;
grant execute on function public.staff_close_report(uuid, text, uuid, bigint) to service_role;
