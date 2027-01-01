-- Morning Telos migration 065: phones that get alerts from the iPhone app (mobile/).
-- Run once in Supabase → SQL Editor, after 064_one_plan.sql. Safe to run again.
--
-- One row per phone: the address Expo's push service gave it, and whose it is. A phone belongs to a person, like
-- their sign-in, so there's no workspace_id: each alert is about one mailbox, and goes only to that mailbox's person.
-- Everyone sees and removes only their own. The worker reads them with the service role (src/lib/push.ts).
create table if not exists public.phones (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  token text not null unique check (token ~ '^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]{10,100}\]$'),
  created_at timestamptz not null default now()
);
create index if not exists phones_user_idx on public.phones (user_id);

alter table public.phones enable row level security;
revoke all on public.phones from anon, authenticated;
grant select, delete on public.phones to authenticated;
grant select, insert, update, delete on public.phones to service_role;
drop policy if exists phones_mine on public.phones;
create policy phones_mine on public.phones for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists phones_remove on public.phones;
create policy phones_remove on public.phones for delete to authenticated using (user_id = (select auth.uid()));

-- Saves the phone as the signed-in person's. A phone someone else used before moves to them, so the last person's
-- alerts stop there. Each person keeps their 10 newest phones.
create or replace function public.push_register(p_token text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Please sign in again.';
  end if;
  insert into public.phones (user_id, token) values (me, p_token)
  on conflict (token) do update set user_id = excluded.user_id, created_at = now();
  delete from public.phones where user_id = me and id not in (select id from public.phones where user_id = me order by created_at desc, id limit 10);
end;
$$;
revoke execute on function public.push_register(text) from public, anon;
grant execute on function public.push_register(text) to authenticated;
