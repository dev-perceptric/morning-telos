-- ─────────────── publishing sites ───────────────
-- A site goes live when the owner approves Archon's publish_site (src/lib/sites/publish.ts). Publishing saves the
-- draft as a numbered version, and live_version says which one visitors see at https://<slug>.<SITES_DOMAIN>
-- (src/lib/sites/serve.ts). Rolling back points live_version at an older version. Taking the site offline clears it.
-- Only the server writes any of this.
alter table public.sites add column if not exists slug text unique check (slug is null or slug ~ '^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$');
alter table public.sites add column if not exists live_version int check (live_version is null or live_version > 0);
alter table public.sites add column if not exists published_at timestamptz;

-- Each published copy of the site: the name, theme, header, footer and pages exactly as they went live.
create table if not exists public.site_versions (
  id bigint generated always as identity primary key,
  site_id uuid not null,
  workspace_id uuid not null,
  version int not null check (version > 0),
  doc jsonb not null check (jsonb_typeof(doc) = 'object' and pg_column_size(doc) <= 4000000),
  created_at timestamptz not null default now(),
  foreign key (site_id, workspace_id) references public.sites (id, workspace_id) on delete cascade,
  unique (site_id, version)
);
alter table public.site_versions enable row level security;
revoke all on public.site_versions from anon, authenticated;
grant select on public.site_versions to authenticated;
drop policy if exists "site versions read" on public.site_versions;
create policy "site versions read" on public.site_versions for select using (public.has_role(workspace_id, 'viewer'));

-- Keep the 30 newest versions of a site, so old copies don't pile up. The live one always stays.
create or replace function public.site_versions_trim() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.site_versions v
  where v.site_id = new.site_id
    and v.version <= new.version - 30
    and v.version is distinct from (select s.live_version from public.sites s where s.id = new.site_id);
  return null;
end $$;
drop trigger if exists site_versions_trim on public.site_versions;
create trigger site_versions_trim after insert on public.site_versions for each row execute function public.site_versions_trim();

-- Contact forms on live sites add leads to Midas's list.
alter table public.leads drop constraint if exists leads_source_check;
alter table public.leads add constraint leads_source_check check (source in ('person', 'hermes', 'site'));

-- One row per form sent from a live site, to slow down spam (src/lib/sites/serve.ts). Server only: RLS on, no policies.
-- `who` is a hash of the sender's address, never the address itself. Rows older than a day are removed as new ones come.
create table if not exists public.site_form_log (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  who text not null check (char_length(who) <= 64),
  at timestamptz not null default now()
);
create index if not exists site_form_log_ws_idx on public.site_form_log (workspace_id, at);
create index if not exists site_form_log_who_idx on public.site_form_log (who, at);
alter table public.site_form_log enable row level security;
revoke all on public.site_form_log from anon, authenticated;

-- Saves the draft as the next version and makes it live, all at once. Keeps the site's slug once it has one.
-- Returns the new version number. Server only.
create or replace function public.site_publish(p_ws uuid, p_doc jsonb, p_slug text) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_site uuid;
  v_next int;
begin
  select s.id into v_site from public.sites s where s.workspace_id = p_ws for update;
  if v_site is null then raise exception 'no site'; end if;
  select coalesce(max(v.version), 0) + 1 into v_next from public.site_versions v where v.site_id = v_site;
  insert into public.site_versions (site_id, workspace_id, version, doc) values (v_site, p_ws, v_next, p_doc);
  update public.sites set slug = coalesce(slug, p_slug), live_version = v_next, published_at = now() where id = v_site;
  return v_next;
end $$;
revoke execute on function public.site_publish(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.site_publish(uuid, jsonb, text) to service_role;

-- Whether a site's form may take one more message: at most p_per_who from one sender in 10 minutes and p_per_site
-- for the whole site in an hour. Counts this one when it says yes, and clears the site's rows older than a day.
create or replace function public.site_form_allow(p_ws uuid, p_who text, p_per_who int, p_per_site int) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.site_form_log l where l.workspace_id = p_ws and l.at < now() - interval '1 day';
  if (select count(*) from public.site_form_log l where l.who = p_who and l.at > now() - interval '10 minutes') >= p_per_who then return false; end if;
  if (select count(*) from public.site_form_log l where l.workspace_id = p_ws and l.at > now() - interval '1 hour') >= p_per_site then return false; end if;
  insert into public.site_form_log (workspace_id, who) values (p_ws, left(p_who, 64));
  return true;
end $$;
revoke execute on function public.site_form_allow(uuid, text, int, int) from public, anon, authenticated;
grant execute on function public.site_form_allow(uuid, text, int, int) to service_role;

-- A message from a live site's contact form: a new open lead, or a note on the lead with that email. The newest
-- message goes first in the notes. Server only.
create or replace function public.site_form_lead(p_ws uuid, p_name text, p_email text, p_phone text, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.leads l
     set notes = left(p_note || case when l.notes = '' then '' else E'\n\n' || l.notes end, 4000),
         phone = coalesce(l.phone, nullif(p_phone, '')),
         last_contact = now(), updated_at = now()
   where l.workspace_id = p_ws and lower(l.email) = lower(p_email);
  if found then return; end if;
  insert into public.leads (workspace_id, name, email, phone, notes, source, last_contact, created_by)
  values (p_ws, p_name, lower(p_email), nullif(p_phone, ''), left(p_note, 4000), 'site', now(), null);
end $$;
revoke execute on function public.site_form_lead(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.site_form_lead(uuid, text, text, text, text) to service_role;
