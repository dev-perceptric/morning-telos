-- Morning Telos migration 067: a deleted workspace takes its files and its job text with it.
-- Run after the migration numbered before it. Safe to run again.
--
-- Files live in Supabase Storage under <workspace id>/... (022_chat_files.sql, 039_site_photos.sql), and jobs outlive
-- their workspace so the brand removal can run 30 days later (008_cancel.sql). So deleting a workspace now also:
--   jobs    deletes its jobs, which can hold a message's words. revoke_keys and remove_brand stay: they hold only ids.
--   files   queues one delete_files job. The server removes the files itself right after the delete, and the job does
--           it again 10 minutes later, for storage that was down or a file that was still uploading (src/lib/closeoutDb.ts).
-- It runs on the delete itself, so it holds however the workspace is deleted.
-- At the end it does the same once for workspaces deleted before this file.
--
-- Files are removed through the storage API, never here: a row deleted in SQL would leave the file itself behind.

create or replace function public.clear_deleted_workspace() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.jobs where workspace_id = old.id and kind not in ('revoke_keys', 'remove_brand');
  insert into public.jobs (kind, payload, run_at, max_attempts)
  values ('delete_files', jsonb_build_object('workspace_id', old.id), now() + interval '10 minutes', 50);
  return old;
end $$;
revoke execute on function public.clear_deleted_workspace() from public, anon, authenticated;
drop trigger if exists workspaces_clear on public.workspaces;
create trigger workspaces_clear before delete on public.workspaces for each row execute function public.clear_deleted_workspace();

-- The next files a deleted workspace left behind. Always empty while the workspace exists.
create or replace function public.deleted_workspace_files(p_ws uuid, p_limit int default 500) returns table (bucket_id text, name text)
language sql stable security definer set search_path = '' as $$
  select o.bucket_id, o.name from storage.objects o
   where o.bucket_id in ('chat-files', 'site-photos')
     and split_part(o.name, '/', 1) = p_ws::text
     and not exists (select 1 from public.workspaces w where w.id = p_ws)
   order by o.bucket_id, o.name
   limit greatest(p_limit, 0)
$$;
revoke execute on function public.deleted_workspace_files(uuid, int) from public, anon, authenticated;
grant execute on function public.deleted_workspace_files(uuid, int) to service_role;

-- ─────────────── workspaces deleted before this file ───────────────
-- Every one of these kinds is queued with a workspace, so one without a workspace belonged to a deleted one.
delete from public.jobs
 where workspace_id is null
   and kind in ('provision', 'scan_website', 'learn_brand', 'run_routine', 'goal_checkin', 'team_email', 'sms_in', 'telegram_in', 'slack_in', 'meeting_sync', 'mailbox_sync');

-- An hour from now, so the version of the app that knows this job is running by then.
insert into public.jobs (kind, payload, run_at, max_attempts)
select 'delete_files', jsonb_build_object('workspace_id', f.ws), now() + interval '1 hour', 50
  from (select distinct public.chat_file_workspace(o.name) ws from storage.objects o where o.bucket_id in ('chat-files', 'site-photos')) f
 where f.ws is not null
   and not exists (select 1 from public.workspaces w where w.id = f.ws)
   and not exists (select 1 from public.jobs j where j.kind = 'delete_files' and j.done_at is null and j.payload ->> 'workspace_id' = f.ws::text);
