-- Morning Telos migration 042: Midas finds new leads on MoltSets (src/lib/moltsets.ts, src/lib/prospectTools.ts).
--   lead_searches   how many MoltSets searches each workspace ran a day, so each plan's daily cap holds
--                   (src/lib/plans.ts leadSearches). Server only.
--   lead_search_take  counts one search if the workspace is under its cap that day; false when it isn't.

create table if not exists public.lead_searches (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  day date not null,
  searches int not null default 0 check (searches >= 0),
  primary key (workspace_id, day)
);
alter table public.lead_searches enable row level security; -- no policies: server only
revoke all on public.lead_searches from anon, authenticated;
grant select, insert, update on public.lead_searches to service_role;

create or replace function public.lead_search_take(p_ws uuid, p_day date, p_max int) returns boolean
language plpgsql set search_path = '' as $$
declare
  n int;
begin
  insert into public.lead_searches (workspace_id, day, searches) values (p_ws, p_day, 0) on conflict do nothing;
  select searches into n from public.lead_searches where workspace_id = p_ws and day = p_day for update;
  if n >= p_max then return false; end if;
  update public.lead_searches set searches = searches + 1 where workspace_id = p_ws and day = p_day;
  return true;
end;
$$;
revoke execute on function public.lead_search_take(uuid, date, int) from public, anon, authenticated;
grant execute on function public.lead_search_take(uuid, date, int) to service_role;
