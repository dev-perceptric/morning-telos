-- Morning Telos migration 066: the inbox sync remembers what it hasn't finished (src/lib/mailSync.ts).
-- Run once in Supabase → SQL Editor, after 065_phones.sql. Safe to run again.
--
--   mailboxes     the stretch of mail still to read, when there was more than one read takes, and when the trash was
--                 last looked through. The browser can't read either one.
--   mail_threads  which label is really on the thread in the inbox, what failed and is tried again, and a mark of the
--                 draft Telos left, so it can tell its own draft from the person's. No email text.

alter table public.mailboxes
  add column if not exists gap_from timestamptz,
  add column if not exists gap_to timestamptz,
  add column if not exists trash_checked_at timestamptz;

-- Threads labeled before this have the label we saved, on the message we saved. Only the first run fills it in.
do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'mail_threads' and column_name = 'inbox_label') then
    alter table public.mail_threads add column inbox_label text, add column inbox_message text;
    update public.mail_threads set inbox_label = label, inbox_message = message_id;
  end if;
end $$;
alter table public.mail_threads
  add column if not exists retry_label boolean not null default false,
  add column if not exists retry_draft boolean not null default false,
  add column if not exists tries int not null default 0,
  add column if not exists draft_id text,
  add column if not exists draft_mark text;
create index if not exists mail_threads_retry_idx on public.mail_threads (mailbox_id) where retry_label or retry_draft;

-- ─────────────── the worker's mailbox_sync jobs ───────────────
-- As in 058, and an inbox whose last job is still waiting or running isn't queued again. So a long queue never holds
-- the same inbox twice.
create index if not exists jobs_mailbox_open_idx on public.jobs ((payload ->> 'mailbox')) where kind = 'mailbox_sync' and done_at is null;

create or replace function public.queue_mailbox_syncs(p_max int default 5, p_now timestamptz default now()) returns int
language sql set search_path = '' as $$
  with due as (
    select m.id
      from public.mailboxes m
      join public.workspaces w on w.id = m.workspace_id
     where m.status = 'active' and m.next_sync_at <= p_now and (m.organize or m.drafts)
       and (w.plan = 'internal' or public.effective_plan(w.plan, w.status, w.trial_ends_at) <> 'expired')
       and not exists (
         select 1 from public.jobs j
          where j.kind = 'mailbox_sync' and j.done_at is null and j.payload ->> 'mailbox' = m.id::text
            and (j.attempts < j.max_attempts or j.locked_until > p_now)
       )
     order by m.next_sync_at
     limit greatest(p_max, 0)
     for update of m skip locked
  ),
  taken as (
    update public.mailboxes m set next_sync_at = p_now + interval '5 minutes' from due where m.id = due.id returning m.id, m.workspace_id
  ),
  added as (
    insert into public.jobs (kind, workspace_id, payload, max_attempts)
    select 'mailbox_sync', t.workspace_id, jsonb_build_object('mailbox', t.id), 1 from taken t
    returning 1
  ),
  -- A mailbox makes 288 jobs a day, so finished ones go after a day.
  old as (
    delete from public.jobs j where j.kind = 'mailbox_sync' and j.created_at < p_now - interval '1 day'
  )
  select count(*)::int from added;
$$;
revoke execute on function public.queue_mailbox_syncs(int, timestamptz) from public, anon, authenticated;
grant execute on function public.queue_mailbox_syncs(int, timestamptz) to service_role;
