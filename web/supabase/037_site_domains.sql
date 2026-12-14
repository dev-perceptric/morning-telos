-- ─────────────── custom domains ───────────────
-- An owner connects their own domain, like www.lopezplumbing.com, to the site Archon built. The domain is a Cloudflare
-- for SaaS custom hostname on the site domain's zone (src/lib/sites/domains.ts). The owner adds two DNS records at
-- their registrar, the worker checks every few minutes, and the site shows on the domain once Cloudflare says it's
-- active (src/lib/sites/serve.ts). One domain a site. Members read it. Only the server writes, after checking the
-- person is an admin (src/app/api/sites/domain).
create table if not exists public.site_domains (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique,
  site_id uuid not null,
  hostname text not null unique check (hostname ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$' and char_length(hostname) <= 253),
  cf_id text not null default '' check (char_length(cf_id) <= 64),
  state text not null default 'waiting' check (state in ('waiting', 'checking', 'fix', 'live')),
  problem text not null default '' check (char_length(problem) <= 300),
  txt_name text not null default '' check (char_length(txt_name) <= 300),
  txt_value text not null default '' check (char_length(txt_value) <= 300),
  checked_at timestamptz,
  live_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (site_id, workspace_id) references public.sites (id, workspace_id) on delete cascade
);
create index if not exists site_domains_check_idx on public.site_domains (state, checked_at);
alter table public.site_domains enable row level security;
revoke all on public.site_domains from anon, authenticated;
grant select on public.site_domains to authenticated;
drop policy if exists "site domains read" on public.site_domains;
create policy "site domains read" on public.site_domains for select using (public.has_role(workspace_id, 'viewer'));
