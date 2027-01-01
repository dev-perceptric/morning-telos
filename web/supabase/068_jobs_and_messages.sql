-- Morning Telos migration 068: background jobs that end the way they should, and one answer for each message. Run after
-- 065_phones.sql. Safe to run again. It only adds to what's there, so the app version before it keeps working.
--
--   jobs             run_id names one run of a job. A run saves its result only while the job still has its run_id
--                    (src/lib/jobsServer.ts). fail_lost_jobs() ends a job whose last try stopped with the server.
--   texts, Telegram  started_at, reply, sending_at and answered_at say how far an answer got (src/lib/channelTurn.ts), and
--   and email        message_waits() keeps one person's messages in order, as slack_waits() does for Slack.
--   slack_events     answer: a finished answer that isn't in Slack yet.

-- ─────────────── jobs ───────────────
alter table public.jobs add column if not exists run_id uuid;

-- The same as in 006_jobs.sql, and each claim gets its own run_id.
create or replace function public.claim_jobs(n int, lease interval default interval '5 minutes')
returns setof public.jobs language sql set search_path = '' as $$
  update public.jobs j set locked_until = now() + lease, attempts = j.attempts + 1, run_id = gen_random_uuid()
  where j.id in (
    select id from public.jobs
    where done_at is null and run_at <= now() and (locked_until is null or locked_until < now()) and attempts < max_attempts
    order by run_at, id
    limit greatest(n, 0)
    for update skip locked
  )
  returning j.*;
$$;
revoke execute on function public.claim_jobs(int, interval) from public, anon, authenticated;
grant execute on function public.claim_jobs(int, interval) to service_role;

-- Jobs lost before this file ran: closed with no note, since nobody is waiting for them anymore.
update public.jobs set locked_until = null, last_error = coalesce(last_error, 'The server stopped while this was running.')
 where done_at is null and attempts >= max_attempts and locked_until < now() - interval '1 day';

create index if not exists jobs_held_idx on public.jobs (locked_until) where done_at is null and locked_until is not null;

-- Jobs whose last try never finished, because the server stopped. Each one is marked as failed, once, and returned so the
-- worker can tell us. A routine and a goal check-in also get a note their owner sees. They don't run again on their own,
-- since the lost run may already have done part of the work. A result from the lost run no longer counts.
create or replace function public.fail_lost_jobs() returns setof public.jobs
language plpgsql set search_path = '' as $$
declare j public.jobs;
begin
  for j in
    update public.jobs set locked_until = null, run_id = null, last_error = 'The server stopped while this was running.'
     where id in (
       select id from public.jobs
        where done_at is null and attempts >= max_attempts and locked_until < now()
        for update skip locked
     )
    returning *
  loop
    if j.kind = 'run_routine' then
      -- Not when the routine ran again since.
      update public.routines r
         set last_note = 'Stopped partway: our server restarted during this run. It won''t run again on its own, so nothing happens twice. Check the last chat, then press Run now if you still need it.'
       where r.workspace_id = j.workspace_id and r.id::text = j.payload ->> 'routine'
         and (r.last_run_at is null or to_char(r.last_run_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') <= j.payload ->> 'slot');
    elsif j.kind = 'goal_checkin' then
      insert into public.messages (thread_id, workspace_id, role, agent, content)
      select g.thread_id, g.workspace_id, 'agent', 'chief',
             'I didn''t finish this week''s check-in, because our server restarted partway. I won''t start it again on my own, so nothing happens twice. Ask me for it here whenever you like.'
        from public.goals g
       where g.workspace_id = j.workspace_id and g.id::text = j.payload ->> 'goal' and g.thread_id is not null;
    end if;
    return next j;
  end loop;
end $$;
revoke execute on function public.fail_lost_jobs() from public, anon, authenticated;
grant execute on function public.fail_lost_jobs() to service_role;

-- ─────────────── how far an answer got (server only) ───────────────
-- started_at: the team's turn began, so it never runs again for this message. reply: the finished answer, until it's sent.
-- sending_at: the answer is on its way. If it stays set, we can't tell whether it arrived, so it isn't sent again.
-- answered_at: the answer went out.
alter table public.sms_inbound add column if not exists started_at timestamptz, add column if not exists reply jsonb,
  add column if not exists sending_at timestamptz, add column if not exists answered_at timestamptz;
alter table public.telegram_updates add column if not exists started_at timestamptz, add column if not exists reply jsonb,
  add column if not exists sending_at timestamptz, add column if not exists answered_at timestamptz;
alter table public.team_email_inbound add column if not exists started_at timestamptz, add column if not exists reply jsonb,
  add column if not exists sending_at timestamptz, add column if not exists answered_at timestamptz;
grant update on public.sms_inbound to service_role;
grant update on public.telegram_updates to service_role;
grant update on public.team_email_inbound to service_role;

alter table public.slack_events add column if not exists answer text;

-- One email can go to two workspaces' addresses, and each team answers it. Until now an email id was queued once in all.
alter table public.team_email_inbound drop constraint if exists team_email_inbound_pkey;
create unique index if not exists team_email_inbound_email_ws_idx on public.team_email_inbound (email_id, workspace_id);

-- Which received email brought a Message-ID in, so a job that runs again knows its own email from a second copy of it.
alter table public.team_email_messages add column if not exists email_id text check (email_id is null or char_length(email_id) <= 100);

-- True while an earlier text (or Telegram message) from the same person is still waiting or running, so the team answers
-- one at a time, in order, in one chat.
create or replace function public.message_waits(p_job bigint) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.jobs me join public.jobs j on j.kind = me.kind and j.id < me.id and j.workspace_id = me.workspace_id
     where me.id = p_job and me.kind in ('sms_in', 'telegram_in')
       and j.done_at is null and (j.attempts < j.max_attempts or j.locked_until > now())
       and j.payload ->> 'user_id' = me.payload ->> 'user_id'
  );
$$;
revoke execute on function public.message_waits(bigint) from public, anon, authenticated;
grant execute on function public.message_waits(bigint) to service_role;
