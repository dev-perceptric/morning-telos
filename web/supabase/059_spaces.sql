-- Morning Telos migration 059: Spaces, one shared page per client.
-- Run once in Supabase → SQL Editor, after 058_mailboxes.sql. Safe to run again.
--
-- A Space brings together what the team knows about one client: who they are, notes, to-dos, the emails people chose
-- to share, and the meetings and leads that match its email addresses or website. Every member reads them; editors
-- and up change them. The team reads them with find_spaces (src/lib/spaceTools.ts).
--
--   spaces       the client: a name, what to know about them, their website's domain and their email addresses
--   space_items  notes, to-dos and shared emails on a Space

-- ─────────────── spaces ───────────────
create table if not exists public.spaces (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  about text not null default '' check (char_length(about) <= 4000),
  -- Lower case, like "acme.com". Never a free email service's (src/lib/spaces.ts), or everyone on Gmail would match.
  domain text check (domain is null or (domain = lower(domain) and char_length(domain) between 3 and 200)),
  emails text[] not null default '{}' check (cardinality(emails) <= 50),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- For space_items: an item's workspace is always its Space's.
  unique (id, workspace_id)
);
create index if not exists spaces_ws_idx on public.spaces (workspace_id, updated_at desc);

alter table public.spaces enable row level security;
revoke all on public.spaces from anon, authenticated;
grant select, delete on public.spaces to authenticated;
grant insert (workspace_id, name, about, domain, emails) on public.spaces to authenticated;
grant update (name, about, domain, emails, updated_at) on public.spaces to authenticated;
grant select, insert, update, delete on public.spaces to service_role;
drop policy if exists spaces_read on public.spaces;
create policy spaces_read on public.spaces for select to authenticated using (public.has_role(workspace_id, 'viewer'));
drop policy if exists spaces_add on public.spaces;
create policy spaces_add on public.spaces for insert to authenticated with check (public.has_role(workspace_id, 'editor'));
drop policy if exists spaces_change on public.spaces;
create policy spaces_change on public.spaces for update to authenticated using (public.has_role(workspace_id, 'editor')) with check (public.has_role(workspace_id, 'editor'));
drop policy if exists spaces_remove on public.spaces;
create policy spaces_remove on public.spaces for delete to authenticated using (public.has_role(workspace_id, 'editor'));

-- ─────────────── space_items ───────────────
create table if not exists public.space_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  space_id uuid not null,
  kind text not null check (kind in ('note', 'todo', 'email')),
  -- A to-do's text, or an email's subject.
  title text not null default '' check (char_length(title) <= 300),
  body text not null default '' check (char_length(body) <= 8000),
  -- Who does a to-do, or who an email is with.
  who text check (who is null or char_length(who) <= 200),
  done boolean not null default false,
  -- When it happened: now for a note, the email's own time for an email.
  at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  check (kind = 'note' or title <> ''),
  check (kind <> 'note' or body <> ''),
  foreign key (space_id, workspace_id) references public.spaces (id, workspace_id) on delete cascade
);
create index if not exists space_items_space_idx on public.space_items (space_id, at desc);

alter table public.space_items enable row level security;
revoke all on public.space_items from anon, authenticated;
grant select, delete on public.space_items to authenticated;
grant insert (workspace_id, space_id, kind, title, body, who, at) on public.space_items to authenticated;
grant update (title, body, who, done) on public.space_items to authenticated;
grant select, insert, update, delete on public.space_items to service_role;
drop policy if exists space_items_read on public.space_items;
create policy space_items_read on public.space_items for select to authenticated using (public.has_role(workspace_id, 'viewer'));
drop policy if exists space_items_add on public.space_items;
create policy space_items_add on public.space_items for insert to authenticated with check (public.has_role(workspace_id, 'editor'));
drop policy if exists space_items_change on public.space_items;
create policy space_items_change on public.space_items for update to authenticated using (public.has_role(workspace_id, 'editor')) with check (public.has_role(workspace_id, 'editor'));
drop policy if exists space_items_remove on public.space_items;
create policy space_items_remove on public.space_items for delete to authenticated using (public.has_role(workspace_id, 'editor'));

-- A new note, to-do or email moves its Space to the top of the list.
create or replace function public.space_touched() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.spaces set updated_at = now() where id = new.space_id;
  return new;
end;
$$;
revoke execute on function public.space_touched() from public, anon, authenticated;
drop trigger if exists space_items_touch on public.space_items;
create trigger space_items_touch after insert on public.space_items for each row execute function public.space_touched();

-- ─────────────── what matches a Space ───────────────
-- An email address belongs to a Space when it's on its list, or at its website's domain.
create or replace function public.space_has_email(s public.spaces, p_email text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(lower(p_email) = any (s.emails) or split_part(lower(p_email), '@', 2) = s.domain, false);
$$;

-- The Space's meetings and leads, newest first. They run as the caller, so row level security still decides.
create or replace function public.space_meetings(p_space uuid) returns setof public.meetings
language sql stable set search_path = '' as $$
  select m.* from public.spaces s join public.meetings m on m.workspace_id = s.workspace_id
   where s.id = p_space and exists (select 1 from jsonb_array_elements(m.attendees) a where public.space_has_email(s, a ->> 'email'))
   order by coalesce(m.started_at, m.created_at) desc limit 50;
$$;
create or replace function public.space_leads(p_space uuid) returns setof public.leads
language sql stable set search_path = '' as $$
  select l.* from public.spaces s join public.leads l on l.workspace_id = s.workspace_id
   where s.id = p_space and public.space_has_email(s, l.email)
   order by l.updated_at desc limit 50;
$$;
revoke execute on function public.space_has_email(public.spaces, text), public.space_meetings(uuid), public.space_leads(uuid) from public, anon;
grant execute on function public.space_has_email(public.spaces, text), public.space_meetings(uuid), public.space_leads(uuid) to authenticated, service_role;
