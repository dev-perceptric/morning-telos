-- Morning Telos migration 054: better chats. Short smart chat names, names people set themselves, pinned chats and
-- each chat's AI use. Run after the migration numbered before it. Safe to run again.
--
-- Who can do what:
--   threads.title_set_by_user  set by the database whenever a person renames a chat (the trigger below), so the
--                              smart name (src/lib/chatTitle.ts) never writes over a name someone chose.
--   threads.title_smart_at     when the server named the chat. Server only: people can't change it.
--   thread_pins                each person's own pinned chats. Every member can pin chats in their own workspace and
--                              sees only their own pins.
--   ai_usage by thread         still server only. POST /api/chat/usage sums one chat's use for its members.

-- ─────────────── chat names ───────────────
alter table public.threads add column if not exists title_set_by_user boolean not null default false;
alter table public.threads add column if not exists title_smart_at timestamptz;

-- A person who renames a chat (an API role, not the server) marks the name as theirs. The column itself isn't
-- granted to people, so only this trigger sets it for them.
create or replace function public.threads_mark_renamed() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.title is distinct from old.title and current_user in ('authenticated', 'anon') then
    new.title_set_by_user := true;
  end if;
  return new;
end;
$$;
drop trigger if exists threads_mark_renamed on public.threads;
create trigger threads_mark_renamed before update of title on public.threads
  for each row execute function public.threads_mark_renamed();

-- Sorting chats by when they started, for the Recent list's "Sort by created".
create index if not exists threads_ws_created_idx on public.threads (workspace_id, created_at desc);

-- ─────────────── pins ───────────────
create table if not exists public.thread_pins (
  user_id uuid not null references auth.users (id) on delete cascade,
  thread_id uuid not null,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, thread_id),
  -- A pin always sits in its chat's own workspace, and goes when the chat goes.
  foreign key (thread_id, workspace_id) references public.threads (id, workspace_id) on delete cascade
);
create index if not exists thread_pins_ws_user_idx on public.thread_pins (workspace_id, user_id, created_at desc);
alter table public.thread_pins enable row level security;
revoke all on public.thread_pins from anon, authenticated;
grant select, insert, delete on public.thread_pins to authenticated;

drop policy if exists "thread pins read own" on public.thread_pins;
create policy "thread pins read own" on public.thread_pins for select
  using (user_id = auth.uid() and public.has_role(workspace_id, 'viewer'));
drop policy if exists "thread pins add own" on public.thread_pins;
create policy "thread pins add own" on public.thread_pins for insert
  with check (user_id = auth.uid() and public.has_role(workspace_id, 'viewer'));
drop policy if exists "thread pins remove own" on public.thread_pins;
create policy "thread pins remove own" on public.thread_pins for delete
  using (user_id = auth.uid() and public.has_role(workspace_id, 'viewer'));

-- ─────────────── a chat's AI use ───────────────
create index if not exists ai_usage_thread_idx on public.ai_usage (thread_id) where thread_id is not null;

-- One chat's AI use in US dollars, by teammate (agent null: picking who answers and naming the chat). Server only.
create or replace function public.ai_thread_usage(p_ws uuid, p_thread uuid) returns table (agent text, usd numeric)
language sql stable set search_path = '' as $$
  select u.agent, sum(u.cost_usd) from public.ai_usage u
  where u.workspace_id = p_ws and u.thread_id = p_thread
  group by u.agent
$$;
revoke execute on function public.ai_thread_usage(uuid, uuid) from public, anon, authenticated;
grant execute on function public.ai_thread_usage(uuid, uuid) to service_role;
