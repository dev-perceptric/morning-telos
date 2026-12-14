-- ─────────────── photos for customer websites ───────────────
-- The owner's own photos (uploaded on Archon's Pages tab, POST /api/sites/photos) and AI photos Archon makes with fal
-- (make_photo, src/lib/sites/photoTools.ts). The server resizes each one to 4 widths as WebP and AVIF
-- (src/lib/sites/photosServer.ts) and keeps them in the public "site-photos" bucket at
-- <workspace id>/<photo id>/<width>.<webp|avif>, so live sites can show them to anyone. Members read the list. Only the
-- server writes, after checking the file.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('site-photos', 'site-photos', true, 5242880, array['image/webp', 'image/avif'])
on conflict (id) do update
  set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.site_photos (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  src text not null check (src like 'https://%' and char_length(src) <= 500),
  alt text not null check (char_length(btrim(alt)) between 1 and 200),
  width int not null check (width between 1 and 10000),
  height int not null check (height between 1 and 10000),
  source text not null default 'upload' check (source in ('upload', 'ai')),
  prompt text not null default '' check (char_length(prompt) <= 1000),
  created_at timestamptz not null default now()
);
create index if not exists site_photos_ws_idx on public.site_photos (workspace_id, created_at desc);
alter table public.site_photos enable row level security;
revoke all on public.site_photos from anon, authenticated;
grant select on public.site_photos to authenticated;
drop policy if exists "site photos read" on public.site_photos;
create policy "site photos read" on public.site_photos for select using (public.has_role(workspace_id, 'viewer'));
