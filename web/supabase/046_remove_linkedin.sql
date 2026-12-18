-- LinkedIn outreach is gone. 043, 044 and 045 ran on production before it was taken out; this removes what they made.
-- On a new database those files are not there, so every step here finds nothing and does nothing.

-- Approvals Midas left for LinkedIn sends, and staff log rows for the LinkedIn IP list.
delete from public.approvals where product = 'linkedin';
delete from public.staff_actions where action in ('linkedin_ip_add', 'linkedin_ip_remove');
alter table public.staff_actions drop constraint if exists staff_actions_action_check;
alter table public.staff_actions add constraint staff_actions_action_check
  check (action in ('set_plan', 'extend_trial', 'retry_job', 'take_down_site', 'restore_site', 'close_report'));

drop trigger if exists workspace_members_linkedin_gone on public.workspace_members;
drop trigger if exists leads_linkedin_changed on public.leads;

drop view if exists public.linkedin_accounts_list;
drop table if exists public.linkedin_sends cascade;
drop table if exists public.linkedin_senders cascade;
drop table if exists public.linkedin_refusals cascade;
drop table if exists public.lead_messages cascade;
drop table if exists public.linkedin_usage cascade;
drop table if exists public.linkedin_sessions cascade;
drop table if exists public.linkedin_proxies cascade;
drop table if exists public.linkedin_accounts cascade;

alter table public.leads drop column if exists linkedin;
alter table public.leads drop column if exists linkedin_member_id;
alter table public.workspaces drop column if exists linkedin_live;
alter table public.workspaces drop column if exists linkedin_limits;

-- Every LinkedIn function, by name, whatever its arguments.
do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and (p.proname like 'linkedin\_%' or p.proname in ('staff_linkedin_ip_add', 'staff_linkedin_ip_remove', 'leads_linkedin_changed'))
  loop
    execute format('drop function if exists %s cascade', f);
  end loop;
end
$$;
