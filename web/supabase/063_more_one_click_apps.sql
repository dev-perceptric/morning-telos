-- Morning Telos migration 063: many more one-click apps (src/lib/composio/more.ts). The list of apps lives in the code
-- (TOOLKITS in src/lib/composio/catalog.ts): only the server writes this table, and it refuses an app that isn't in
-- that list. So the database now checks the shape of an app's id, and a new app needs no migration. Run after
-- 062_slack_listen.sql. Safe to run again.
alter table public.app_connections drop constraint if exists app_connections_toolkit_check;
alter table public.app_connections add constraint app_connections_toolkit_check check (toolkit ~ '^[a-z][a-z0-9_]{0,39}$');
