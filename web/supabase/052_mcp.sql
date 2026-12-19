-- Morning Telos migration 052: the MCP server. A person adds https://chat.morningtelos.com/api/mcp to Claude, ChatGPT,
-- Cursor or any MCP app as a custom connector. The app registers itself, sends the person to /connect to sign in and
-- pick a workspace, and gets a token that acts as that person in that workspace only (src/lib/mcp, src/lib/oauth.ts).
-- Copied from Omniscient's 127_mcp_oauth.sql. Omniscient hands out API keys; Morning Telos has none, so the tokens get
-- their own table. Run after 051_telegram.sql. Safe to run again.
--
-- Who can do what: all three tables are server only (RLS on, no policies, no rights for the API roles). Settings,
-- Connected apps lists and removes a person's own connections through POST /api/oauth/connections.

-- ─────────────── apps (dynamic client registration) ───────────────
create table if not exists public.oauth_clients (
  id text primary key check (id ~ '^mtc_[A-Za-z0-9_-]{20,40}$'),
  name text not null check (char_length(name) between 1 and 80),
  redirect_uris text[] not null check (cardinality(redirect_uris) between 1 and 10),
  created_at timestamptz not null default now()
);
alter table public.oauth_clients enable row level security; -- no policies: server only
revoke all on public.oauth_clients from anon, authenticated;
grant select, insert, delete on public.oauth_clients to service_role;

-- ─────────────── one-time codes ───────────────
-- The code the consent page hands back to the app, as a SHA-256 hash, never the code itself. Good for 10 minutes, once.
create table if not exists public.oauth_codes (
  hash text primary key check (hash ~ '^[0-9a-f]{64}$'),
  client_id text not null references public.oauth_clients (id) on delete cascade,
  redirect_uri text not null,
  code_challenge text not null check (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz
);
create index if not exists oauth_codes_expires on public.oauth_codes (expires_at);
alter table public.oauth_codes enable row level security; -- no policies: server only
revoke all on public.oauth_codes from anon, authenticated;
grant select, insert, update, delete on public.oauth_codes to service_role;

-- ─────────────── tokens ───────────────
-- One row per connected app: it acts as user_id in workspace_id, and only while they are still a member there. The
-- access token (an hour) and the refresh token (30 days from its last use) are SHA-256 hashes. Each renewal replaces
-- both; prev_refresh_hash catches an old refresh token used again. thread_id: the chat ask_employee writes to, so
-- messages close together stay in one chat, like a Telegram chat's (051_telegram.sql).
create table if not exists public.oauth_tokens (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  client_id text references public.oauth_clients (id) on delete set null,
  client_name text not null check (char_length(client_name) between 1 and 80),
  access_hash text not null unique check (access_hash ~ '^[0-9a-f]{64}$'),
  refresh_hash text unique check (refresh_hash ~ '^[0-9a-f]{64}$'),
  prev_refresh_hash text,
  expires_at timestamptz not null,
  refresh_expires_at timestamptz not null,
  refreshed_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  thread_id uuid,
  thread_at timestamptz,
  foreign key (thread_id, workspace_id) references public.threads (id, workspace_id) on delete set null (thread_id)
);
create index if not exists oauth_tokens_member_idx on public.oauth_tokens (workspace_id, user_id);
create index if not exists oauth_tokens_prev_idx on public.oauth_tokens (prev_refresh_hash);
alter table public.oauth_tokens enable row level security; -- no policies: server only
revoke all on public.oauth_tokens from anon, authenticated;
grant select, insert, update, delete on public.oauth_tokens to service_role;
