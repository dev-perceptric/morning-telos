-- ─────────────── booking requests from live sites ───────────────
-- A visitor picks an open time in a site's booking section (src/lib/sites/bookingSlots.ts) and asks for it. The owner
-- or an editor confirms or declines it on Cleo's Meetings tab, and the visitor gets an email either way
-- (src/app/api/sites/bookings). A time that's asked for or confirmed isn't offered again. Members read them. Only
-- the server writes.
create table if not exists public.site_bookings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  starts_at timestamptz not null,
  minutes int not null check (minutes between 5 and 480),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  email text not null check (char_length(email) <= 200 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  phone text not null default '' check (char_length(phone) <= 40),
  note text not null default '' check (char_length(note) <= 2000),
  status text not null default 'requested' check (status in ('requested', 'confirmed', 'declined')),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
-- One request a time: a declined one frees the time again.
create unique index if not exists site_bookings_time_idx on public.site_bookings (workspace_id, starts_at) where status <> 'declined';
create index if not exists site_bookings_ws_idx on public.site_bookings (workspace_id, starts_at desc);
alter table public.site_bookings enable row level security;
revoke all on public.site_bookings from anon, authenticated;
grant select on public.site_bookings to authenticated;
drop policy if exists "site bookings read" on public.site_bookings;
create policy "site bookings read" on public.site_bookings for select using (public.has_role(workspace_id, 'viewer'));

-- At most 500 open requests a workspace, so a robot can't fill the calendar.
create or replace function public.site_bookings_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.site_bookings b where b.workspace_id = new.workspace_id and b.status = 'requested') >= 500 then
    raise exception 'This workspace has 500 booking requests waiting.';
  end if;
  return new;
end $$;
drop trigger if exists site_bookings_limit on public.site_bookings;
create trigger site_bookings_limit before insert on public.site_bookings for each row execute function public.site_bookings_limit();
