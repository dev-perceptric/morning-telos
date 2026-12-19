-- Morning Telos migration 056: Archon the Connector's automations, on our own self-hosted Activepieces.
-- Run after the migration numbered before it. Safe to run again.
--
-- Each workspace gets its own Activepieces user, made by the server the first time the workspace needs it
-- (src/lib/automations/tenant.ts). In Activepieces Community Edition each user has a personal project, and
-- Activepieces itself refuses one user's calls to another user's project. The server signs in as the workspace's own
-- user for every call. It never uses a shared admin login for a customer.
--
-- automation_accounts  server only (row level security on, no policies): the workspace's Activepieces login, sealed
--                      with SEALING_KEYS (src/lib/sealing.ts, AAD "<workspace id>:activepieces"), and the user and
--                      project ids. One row per workspace. It goes with its workspace.

create table if not exists public.automation_accounts (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  sealed_login text not null check (sealed_login ~ '^v2\.[A-Za-z0-9_-]{1,32}\.' and char_length(sealed_login) <= 2000),
  ap_user_id text not null check (ap_user_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  ap_project_id text not null unique check (ap_project_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.automation_accounts enable row level security;
revoke all on public.automation_accounts from anon, authenticated;
