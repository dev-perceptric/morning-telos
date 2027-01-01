-- Morning Telos migration 071: room to grow. Run after the migration numbered before it. Safe to run again. It only adds
-- to what's there, so the app version before it keeps working.
--
--   indexes   deleting a chat, an approval or a contact no longer reads whole tables.
--   routines  one that couldn't start on time still runs within 3 hours, once. After that it's skipped, with a note its
--             owner sees on the Routines page.
--   jobs      clear_old_jobs() removes finished jobs after 30 days.

-- ─────────────── indexes ───────────────
-- Each one is on a column that points at another table. When a row there is deleted, Postgres looks for what points at it.
create index if not exists activity_approval_idx on public.activity (approval_id) where approval_id is not null;
create index if not exists activity_thread_idx on public.activity (thread_id) where thread_id is not null;
create index if not exists memories_thread_idx on public.memories (thread_id) where thread_id is not null;
create index if not exists ai_credit_ledger_usage_idx on public.ai_credit_ledger (usage_id) where usage_id is not null;
create index if not exists meetings_follow_up_idx on public.meetings (follow_up_approval) where follow_up_approval is not null;
create index if not exists campaign_sends_contact_idx on public.campaign_sends (contact_id);
create index if not exists slack_threads_thread_idx on public.slack_threads (thread_id);

-- ─────────────── routines that couldn't start on time ───────────────
-- The last scheduled time that was skipped because we got to it too late. Only the server writes it.
alter table public.routines add column if not exists missed_at timestamptz;

-- How late a routine may still start. An 8:00 plan for the day still helps at 11:00, and much later it gets in the way.
-- It's well under a day, so a late run never meets the next one.
create or replace function public.routine_window() returns interval
language sql immutable set search_path = '' as $$ select interval '3 hours' $$;
revoke execute on function public.routine_window() from public, anon, authenticated;
grant execute on function public.routine_window() to service_role;

-- Every scheduled time in the last week that a routine hasn't run for. The rules are the ones in
-- 014_routines_skills_memory.sql: in the workspace's time zone, on the routine's days, after its last change.
create or replace function public.open_routine_slots(p_now timestamptz default now())
returns table (routine_id uuid, workspace_id uuid, slot timestamptz, tz text)
language sql stable set search_path = '' as $$
  with zones as materialized (select z.name from pg_catalog.pg_timezone_names z)
  select r.id, r.workspace_id, s.slot, zone.tz
    from public.routines r
    join public.workspaces w on w.id = r.workspace_id
    left join zones z on z.name = w.timezone
    cross join lateral (select coalesce(z.name, 'America/Chicago') as tz) zone
    cross join generate_series(0, 7) ago
    cross join lateral (select (p_now at time zone zone.tz)::date - ago as day) d
    cross join lateral (select ((d.day + r.at_time::time) at time zone zone.tz) as slot) s
   where r.enabled
     and extract(dow from d.day)::int = any (r.days)
     and s.slot <= p_now
     and s.slot > p_now - interval '7 days'
     and r.updated_at <= s.slot
     and (r.last_run_at is null or r.last_run_at < s.slot)
$$;
revoke execute on function public.open_routine_slots(timestamptz) from public, anon, authenticated;
grant execute on function public.open_routine_slots(timestamptz) to service_role;

create or replace function public.due_routines(p_now timestamptz default now())
returns table (routine_id uuid, workspace_id uuid, slot timestamptz)
language sql stable set search_path = '' as $$
  select o.routine_id, o.workspace_id, o.slot
    from public.open_routine_slots(p_now) o
   where o.slot > p_now - public.routine_window()
   order by o.slot, o.routine_id
$$;
revoke execute on function public.due_routines(timestamptz) from public, anon, authenticated;
grant execute on function public.due_routines(timestamptz) to service_role;

-- As in 014, and it ends the runs that are too late: one that waited in the queue past the window, and a scheduled time
-- nobody queued, because the worker was down. Each leaves one note, which the routine's next run clears.
create or replace function public.queue_routine_runs(p_now timestamptz default now()) returns int
language plpgsql set search_path = '' as $$
declare n int;
begin
  with waited as (
    -- A run staff started again later has a later run_at, so it stays.
    update public.jobs j set done_at = p_now, last_error = 'Skipped: it waited too long to start.'
     where j.id in (
       select q.id from public.jobs q
        where q.kind = 'run_routine' and q.done_at is null and q.attempts = 0
          and (q.payload ->> 'slot')::timestamptz <= p_now - public.routine_window()
          and q.run_at < (q.payload ->> 'slot')::timestamptz + public.routine_window()
        for update skip locked
     )
    returning j.payload ->> 'routine' as routine, (j.payload ->> 'slot')::timestamptz as slot
  ),
  missed as (
    select x.id, max(x.slot) as slot from (
      select w.routine::uuid as id, w.slot from waited w
      union all
      select o.routine_id, o.slot from public.open_routine_slots(p_now) o where o.slot <= p_now - public.routine_window()
    ) x group by x.id
  )
  update public.routines r
     set missed_at = m.slot,
         last_note = 'Skipped on ' || to_char(m.slot at time zone t.tz, 'FMDay') || ' at ' || to_char(m.slot at time zone t.tz, 'FMHH12:MI AM')
           || ': we were running behind, and couldn''t start it within 3 hours. It runs again at its next time. Press Run it now if you still need this one.'
    from missed m, public.workspaces w
    cross join lateral (
      select coalesce((select z.name from pg_catalog.pg_timezone_names z where z.name = w.timezone limit 1), 'America/Chicago') as tz
    ) t
   where r.id = m.id and w.id = r.workspace_id and r.enabled
     and (r.missed_at is null or r.missed_at < m.slot)
     and (r.last_run_at is null or r.last_run_at <= m.slot);

  with added as (
    insert into public.jobs (kind, workspace_id, payload, max_attempts, run_at)
    select 'run_routine', d.workspace_id,
           jsonb_build_object('routine', d.routine_id, 'slot', to_char(d.slot at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')), 1, p_now
      from public.due_routines(p_now) d
    on conflict do nothing
    returning (payload ->> 'routine')::uuid as id, (payload ->> 'slot')::timestamptz as slot
  ),
  marked as (
    update public.routines r set last_run_at = a.slot from added a where r.id = a.id returning r.id
  )
  select count(*)::int into n from added;
  return n;
end $$;
revoke execute on function public.queue_routine_runs(timestamptz) from public, anon, authenticated;
grant execute on function public.queue_routine_runs(timestamptz) to service_role;

-- ─────────────── old jobs ───────────────
-- Finished jobs go after 30 days: done ones, and ones that gave up. A few at a time, so the worker never waits on it.
-- These stay:
--   provision, scan_website, learn_brand   the setup steps look at them to see what a workspace already had, and
--                                          Knowledge shows the last scan.
--   revoke_keys, remove_brand, delete_files, mailbox_drop that gave up   somebody still has to finish that work.
-- What keeps a thing from running twice looks at most a week back (open_routine_slots), so 30 days is plenty.
create index if not exists jobs_finished_idx on public.jobs (done_at)
  where done_at is not null and kind not in ('provision', 'scan_website', 'learn_brand');

create or replace function public.clear_old_jobs(p_max int default 1000, p_now timestamptz default now()) returns int
language plpgsql set search_path = '' as $$
declare n int;
declare m int;
begin
  delete from public.jobs where id in (
    select id from public.jobs
     where done_at is not null and kind not in ('provision', 'scan_website', 'learn_brand')
       and done_at < p_now - interval '30 days'
     order by done_at limit greatest(p_max, 0)
     for update skip locked
  );
  get diagnostics n = row_count;
  delete from public.jobs where id in (
    select id from public.jobs
     where done_at is null and run_at < p_now - interval '30 days' and attempts >= max_attempts
       and (locked_until is null or locked_until < p_now)
       and kind not in ('provision', 'scan_website', 'learn_brand', 'revoke_keys', 'remove_brand', 'delete_files', 'mailbox_drop')
     order by run_at limit greatest(p_max - n, 0)
     for update skip locked
  );
  get diagnostics m = row_count;
  return n + m;
end $$;
revoke execute on function public.clear_old_jobs(int, timestamptz) from public, anon, authenticated;
grant execute on function public.clear_old_jobs(int, timestamptz) to service_role;
