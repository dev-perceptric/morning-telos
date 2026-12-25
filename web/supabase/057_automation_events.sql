-- Morning Telos migration 057: automations that start from an app connected on the Integrations page.
-- Run after the migration numbered before it. Safe to run again.
--
-- Archon's automations can use the apps the business connected through Composio (src/lib/automations/apps.ts). When
-- one starts from such an app, like a new Gmail message, Composio watches the app and sends each event to
-- /api/automations/event, which passes it on to the automation.
--
-- automation_triggers  server only (row level security on, no policies): which Composio trigger starts which
--                      automation, while it is on. Two automations with the same start can share one Composio trigger.
-- automation_events    server only: events already passed on, so one that Composio sends twice runs once. The event
--                      route clears a flow's rows once they are two days old.

create table if not exists public.automation_triggers (
  flow_id text primary key check (flow_id ~ '^[A-Za-z0-9_-]{8,64}$'),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  toolkit text not null check (toolkit ~ '^[a-z0-9_]{1,60}$'),
  trigger_id text not null check (char_length(trigger_id) between 1 and 200),
  created_at timestamptz not null default now()
);
create index if not exists automation_triggers_trigger on public.automation_triggers (trigger_id);
create index if not exists automation_triggers_workspace on public.automation_triggers (workspace_id);
alter table public.automation_triggers enable row level security;
revoke all on public.automation_triggers from anon, authenticated;

create table if not exists public.automation_events (
  flow_id text not null references public.automation_triggers (flow_id) on delete cascade,
  event_id text not null check (char_length(event_id) between 1 and 200),
  created_at timestamptz not null default now(),
  primary key (flow_id, event_id)
);
alter table public.automation_events enable row level security;
revoke all on public.automation_events from anon, authenticated;
