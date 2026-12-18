-- Morning Telos migration 048: meeting notes, copied from Omniscient's call notes (call_notes, call_checks).
-- No bot joins a call. Notes come from a transcript Google Meet or Zoom already made (read through Composio), a
-- transcript file or recording someone uploads, or a notetaker's summary email sent to the team address
-- (src/lib/meetingNotes.ts). The transcript itself is never stored, only the notes.
--
--   meetings             one row per meeting with notes. Members read; editors delete; only the server writes.
--   meeting_checks       server only. Which Meet and Zoom recordings were checked for a transcript and how often, so
--                        each is checked every 30 minutes, at most 8 times (src/lib/meetingSync.ts).
--   meeting_note_counts  server only. AI meeting notes per workspace and month, so each plan's cap holds
--                        (src/lib/plans.ts meetingNotes). meeting_notes_take counts one if the workspace is under it.
--   queue_meeting_checks the worker calls it every minute: one meeting_sync job per workspace with Google Meet or
--                        Zoom connected, at most once every half hour.
-- Safe to run again.

-- ─────────────── Google Meet and Zoom on the Apps page ───────────────
-- The toolkit list matches TOOLKITS in src/lib/composio/catalog.ts. tests/apps.test.ts fails when they drift.
alter table public.app_connections drop constraint if exists app_connections_toolkit_check;
alter table public.app_connections add constraint app_connections_toolkit_check check (toolkit in ('gmail', 'outlook', 'googlecalendar', 'calendly', 'googlemeet', 'zoom', 'hubspot', 'pipedrive', 'salesforce', 'slack', 'zendesk', 'help_scout', 'notion', 'googledrive', 'googlesheets', 'asana', 'trello', 'linear', 'quickbooks', 'metaads', 'googleads', 'facebook', 'framer', 'webflow', 'wordpress_com', 'shopify'));

-- ─────────────── meetings ───────────────
-- source: where the notes came from. external_id: the transcript or email it came from, so it is read once.
-- attendees: [{ name, email }]. todos: [{ text, who, due }]. follow_up: { to, subject, body }, the email drafted for
-- the people on the call. follow_up_approval: that email waiting for the owner's OK in Approvals.
-- lead_id: the lead on Midas's list whose email was on the call.
create table if not exists public.meetings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  started_at timestamptz,
  source text not null check (source in ('meet', 'zoom', 'teams', 'upload', 'audio', 'notetaker')),
  external_id text check (external_id is null or char_length(external_id) between 1 and 300),
  attendees jsonb not null default '[]'::jsonb check (jsonb_typeof(attendees) = 'array' and jsonb_array_length(attendees) <= 50),
  summary text not null default '' check (char_length(summary) <= 1000),
  notes text not null default '' check (char_length(notes) <= 8000),
  todos jsonb not null default '[]'::jsonb check (jsonb_typeof(todos) = 'array' and jsonb_array_length(todos) <= 50),
  follow_up jsonb check (follow_up is null or jsonb_typeof(follow_up) = 'object'),
  follow_up_approval bigint references public.approvals (id) on delete set null,
  lead_id uuid references public.leads (id) on delete set null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists meetings_external_idx on public.meetings (workspace_id, source, external_id) where external_id is not null;
create index if not exists meetings_ws_idx on public.meetings (workspace_id, created_at desc);
create index if not exists meetings_lead_idx on public.meetings (lead_id) where lead_id is not null;
alter table public.meetings enable row level security;
revoke all on public.meetings from anon, authenticated;
grant select, delete on public.meetings to authenticated;
grant select, insert, update, delete on public.meetings to service_role;

drop policy if exists "meetings read" on public.meetings;
create policy "meetings read" on public.meetings for select using (public.has_role(workspace_id, 'viewer'));
drop policy if exists "meetings delete" on public.meetings;
create policy "meetings delete" on public.meetings for delete using (public.has_role(workspace_id, 'editor'));

-- ─────────────── meeting_checks ───────────────
create table if not exists public.meeting_checks (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  source text not null check (source in ('meet', 'zoom', 'teams')),
  external_id text not null check (char_length(external_id) between 1 and 300),
  attempts int not null default 0 check (attempts >= 0),
  checked_at timestamptz not null default now(),
  primary key (workspace_id, source, external_id)
);
alter table public.meeting_checks enable row level security; -- no policies: server only
revoke all on public.meeting_checks from anon, authenticated;
grant select, insert, update, delete on public.meeting_checks to service_role;

-- ─────────────── meeting_note_counts ───────────────
create table if not exists public.meeting_note_counts (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  month date not null,
  notes int not null default 0 check (notes >= 0),
  primary key (workspace_id, month)
);
alter table public.meeting_note_counts enable row level security; -- no policies: server only
revoke all on public.meeting_note_counts from anon, authenticated;
grant select, insert, update on public.meeting_note_counts to service_role;

create or replace function public.meeting_notes_take(p_ws uuid, p_month date, p_max int) returns boolean
language plpgsql set search_path = '' as $$
declare
  n int;
begin
  insert into public.meeting_note_counts (workspace_id, month, notes) values (p_ws, p_month, 0) on conflict do nothing;
  select notes into n from public.meeting_note_counts where workspace_id = p_ws and month = p_month for update;
  if n >= p_max then return false; end if;
  update public.meeting_note_counts set notes = notes + 1 where workspace_id = p_ws and month = p_month;
  return true;
end;
$$;
revoke execute on function public.meeting_notes_take(uuid, date, int) from public, anon, authenticated;
grant execute on function public.meeting_notes_take(uuid, date, int) to service_role;

-- ─────────────── the worker's meeting_sync jobs ───────────────
-- One per workspace and half hour, for workspaces on a plan with Google Meet or Zoom connected and working.
-- One meeting_sync job per workspace and half hour, even when two worker ticks queue at once.
create unique index if not exists jobs_meeting_sync_idx on public.jobs (workspace_id, (payload ->> 'slot')) where kind = 'meeting_sync';

create or replace function public.queue_meeting_checks(p_now timestamptz default now()) returns int
language sql set search_path = '' as $$
  with slot (s) as (
    select to_char(p_now at time zone 'utc', 'YYYY-MM-DD"T"HH24') || case when extract(minute from p_now at time zone 'utc') >= 30 then ':30' else ':00' end
  ),
  due as (
    select distinct c.workspace_id
      from public.app_connections c
      join public.workspaces w on w.id = c.workspace_id
     where c.toolkit in ('googlemeet', 'zoom') and c.status = 'active'
       and (w.plan = 'internal' or public.effective_plan(w.plan, w.status, w.trial_ends_at) <> 'expired')
  ),
  added as (
    insert into public.jobs (kind, workspace_id, payload, max_attempts)
    select 'meeting_sync', d.workspace_id, jsonb_build_object('slot', t.s), 1
      from due d cross join slot t
    on conflict (workspace_id, (payload ->> 'slot')) where kind = 'meeting_sync' do nothing
    returning 1
  )
  select count(*)::int from added;
$$;
revoke execute on function public.queue_meeting_checks(timestamptz) from public, anon, authenticated;
grant execute on function public.queue_meeting_checks(timestamptz) to service_role;
