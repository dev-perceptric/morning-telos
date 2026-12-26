-- Morning Telos migration 058: each person's own inbox, kept private to them.
-- Run once in Supabase → SQL Editor, after 057_automation_events.sql. Safe to run again.
--
-- The workspace's Gmail or Outlook in app_connections (016) is the business's: every teammate uses it and an admin
-- connects it. A mailbox here is one person's own. The worker reads it every five minutes, sorts new mail with labels
-- (the inbox organizer) and leaves reply drafts in the thread (the draft writer). It never sends or deletes email.
-- Nobody else in the workspace can read a mailbox or its mail, the owner included. A person can put one email's
-- summary on a client's Space (059), and that copy is what the team sees.
--
--   mailboxes     one per person and workspace: which account, what's on, and when it's read next
--   mail_threads  one row per email thread: who, the subject, a one-line summary, its label and the draft. No bodies.

-- ─────────────── mailboxes ───────────────
create table if not exists public.mailboxes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  user_id uuid not null,
  toolkit text not null check (toolkit in ('gmail', 'outlook')),
  composio_account text not null check (composio_account ~ '^[A-Za-z0-9_-]{4,100}$'),
  address text check (address is null or char_length(address) <= 200),
  status text not null default 'active' check (status in ('active', 'reconnect')),
  organize boolean not null default true,
  drafts boolean not null default true,
  -- How the person writes, learned from their sent mail.
  voice text check (voice is null or char_length(voice) <= 2000),
  voice_at timestamptz,
  -- Gmail's label ids by our label key.
  labels jsonb not null default '{}'::jsonb,
  synced_to timestamptz,
  synced_at timestamptz,
  next_sync_at timestamptz not null default now(),
  failures int not null default 0 check (failures >= 0),
  last_error text check (last_error is null or char_length(last_error) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, user_id),
  -- For mail_threads: a thread's workspace and person are always its mailbox's.
  unique (id, workspace_id, user_id),
  -- Someone who leaves the workspace takes their mailbox with them.
  foreign key (workspace_id, user_id) references public.workspace_members (workspace_id, user_id) on delete cascade
);
create index if not exists jobs_mailbox_sync_idx on public.jobs (created_at) where kind = 'mailbox_sync';
create index if not exists mailboxes_due_idx on public.mailboxes (next_sync_at) where status = 'active';

alter table public.mailboxes enable row level security;
revoke all on public.mailboxes from anon, authenticated;
-- The Composio account stays on the server. The person turns the two features on and off, or disconnects.
grant select (id, workspace_id, user_id, toolkit, address, status, organize, drafts, voice, synced_at, last_error, created_at) on public.mailboxes to authenticated;
grant update (organize, drafts) on public.mailboxes to authenticated;
grant delete on public.mailboxes to authenticated;
grant select, insert, update, delete on public.mailboxes to service_role;
drop policy if exists mailboxes_mine on public.mailboxes;
create policy mailboxes_mine on public.mailboxes for select to authenticated using (user_id = (select auth.uid()) and public.has_role(workspace_id, 'viewer'));
drop policy if exists mailboxes_change on public.mailboxes;
create policy mailboxes_change on public.mailboxes for update to authenticated using (user_id = (select auth.uid()) and public.has_role(workspace_id, 'editor')) with check (user_id = (select auth.uid()));
drop policy if exists mailboxes_remove on public.mailboxes;
create policy mailboxes_remove on public.mailboxes for delete to authenticated using (user_id = (select auth.uid()));

-- However a mailbox goes (disconnected, the person left, the workspace was deleted), its sign-in is removed at
-- Composio too. The job names no workspace, so it outlives a deleted one.
create or replace function public.queue_mailbox_drop() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.jobs (kind, payload) values ('mailbox_drop', jsonb_build_object('account', old.composio_account));
  return old;
end;
$$;
revoke execute on function public.queue_mailbox_drop() from public, anon, authenticated;
drop trigger if exists mailboxes_drop on public.mailboxes;
create trigger mailboxes_drop after delete on public.mailboxes for each row execute function public.queue_mailbox_drop();

-- ─────────────── mail_threads ───────────────
create table if not exists public.mail_threads (
  id uuid primary key default gen_random_uuid(),
  mailbox_id uuid not null,
  workspace_id uuid not null,
  user_id uuid not null,
  external_id text not null check (char_length(external_id) between 1 and 500),
  -- The newest message read, so the same one is never sorted or answered twice.
  message_id text not null check (char_length(message_id) between 1 and 500),
  person_name text not null default '' check (char_length(person_name) <= 200),
  person_email text not null default '' check (char_length(person_email) <= 200),
  subject text not null default '' check (char_length(subject) <= 300),
  summary text not null default '' check (char_length(summary) <= 300),
  label text not null check (label in ('reply', 'waiting', 'meeting', 'fyi', 'update', 'marketing', 'done')),
  draft text check (draft is null or char_length(draft) <= 8000),
  -- Why there's no draft on an email that needs a reply: there was one already, or it couldn't be written.
  draft_state text not null default 'none' check (draft_state in ('none', 'ready', 'yours', 'failed')),
  url text check (url is null or (url ~ '^https://' and char_length(url) <= 1000)),
  last_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (mailbox_id, external_id),
  foreign key (mailbox_id, workspace_id, user_id) references public.mailboxes (id, workspace_id, user_id) on delete cascade
);
create index if not exists mail_threads_mine_idx on public.mail_threads (mailbox_id, last_at desc);

alter table public.mail_threads enable row level security;
revoke all on public.mail_threads from anon, authenticated;
grant select on public.mail_threads to authenticated;
grant select, insert, update, delete on public.mail_threads to service_role;
drop policy if exists mail_threads_mine on public.mail_threads;
create policy mail_threads_mine on public.mail_threads for select to authenticated using (user_id = (select auth.uid()) and public.has_role(workspace_id, 'viewer'));

-- ─────────────── the worker's mailbox_sync jobs ───────────────
-- Up to p_max mailboxes that are due, longest wait first, in workspaces on a plan. Moving next_sync_at here is what
-- keeps two ticks from queueing the same one. A failed sync moves it further (src/lib/mailSync.ts).
create or replace function public.queue_mailbox_syncs(p_max int default 5, p_now timestamptz default now()) returns int
language sql set search_path = '' as $$
  with due as (
    select m.id
      from public.mailboxes m
      join public.workspaces w on w.id = m.workspace_id
     where m.status = 'active' and m.next_sync_at <= p_now and (m.organize or m.drafts)
       and (w.plan = 'internal' or public.effective_plan(w.plan, w.status, w.trial_ends_at) <> 'expired')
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
