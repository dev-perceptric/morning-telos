-- ─────────────── sites ───────────────
-- The website Archon builds on our own site builder (src/lib/sites/). One site a workspace: its name, theme, header
-- and footer here, its pages in site_pages. Each page is a list of sections picked from a fixed catalog
-- (src/lib/sites/catalog.ts) and checked by src/lib/sites/schema.ts before it is saved.
-- Members read, so the Pages tab can show the preview. Only the server writes: Archon's site tools check every change
-- and the workspace before they save. Publishing comes later, with its own tables.
create table if not exists public.sites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.workspaces (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  theme jsonb not null check (jsonb_typeof(theme) = 'object' and pg_column_size(theme) <= 8000),
  header jsonb not null check (jsonb_typeof(header) = 'object' and pg_column_size(header) <= 16000),
  footer jsonb not null check (jsonb_typeof(footer) = 'object' and pg_column_size(footer) <= 16000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, workspace_id)
);
alter table public.sites enable row level security;
revoke all on public.sites from anon, authenticated;
grant select on public.sites to authenticated;
drop policy if exists "sites read" on public.sites;
create policy "sites read" on public.sites for select using (public.has_role(workspace_id, 'viewer'));

create table if not exists public.site_pages (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null,
  workspace_id uuid not null,
  -- "/" or "/" and a short lowercase name, like /services. Same rule as PATH_RE in src/lib/sites/schema.ts.
  path text not null check (path ~ '^/([a-z0-9][a-z0-9-]{0,39})?$'),
  title text not null check (char_length(btrim(title)) between 1 and 60),
  description text not null default '' check (char_length(description) <= 160),
  sections jsonb not null check (jsonb_typeof(sections) = 'array' and jsonb_array_length(sections) between 1 and 20 and pg_column_size(sections) <= 200000),
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- The page's workspace is always its site's workspace.
  foreign key (site_id, workspace_id) references public.sites (id, workspace_id) on delete cascade,
  unique (site_id, path)
);
create index if not exists site_pages_site_idx on public.site_pages (site_id, position);
alter table public.site_pages enable row level security;
revoke all on public.site_pages from anon, authenticated;
grant select on public.site_pages to authenticated;
drop policy if exists "site pages read" on public.site_pages;
create policy "site pages read" on public.site_pages for select using (public.has_role(workspace_id, 'viewer'));

-- At most 20 pages a site, the same as MAX_PAGES in src/lib/sites/catalog.ts.
create or replace function public.site_pages_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.site_pages p where p.site_id = new.site_id) >= 20 then
    raise exception 'This site has 20 pages. Remove one first.';
  end if;
  return new;
end $$;
drop trigger if exists site_pages_limit on public.site_pages;
create trigger site_pages_limit before insert on public.site_pages for each row execute function public.site_pages_limit();
