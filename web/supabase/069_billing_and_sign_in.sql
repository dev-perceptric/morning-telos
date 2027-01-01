-- Deletes that go through the server, and a corrected website that starts setup again (issue 214). Safe to run twice.

-- ─────────────── deleting a workspace ───────────────
-- Only the server deletes a workspace (POST /api/workspace/delete), for its owner: it cancels the paid plan, closes
-- open checkouts and removes the brands first.
drop policy if exists "ws delete" on public.workspaces;
revoke delete on public.workspaces from authenticated, anon;

-- ─────────────── a new website starts Arrowsterr's setup ───────────────
-- Same as 009_website_gate.sql, for a setup that failed too: a mistyped website is a common reason, and correcting it
-- should be all it takes.
create or replace function public.website_added() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(btrim(new.website), '') = '' then return new; end if;
  update public.services set status = 'pending', last_error = null, updated_at = now()
   where workspace_id = new.id and product = 'arrowsterr' and status in ('waiting', 'failed');
  if found and not exists (
    select 1 from public.jobs j where j.kind = 'provision' and j.workspace_id = new.id and j.done_at is null and j.attempts < j.max_attempts
       and (j.locked_until is null or j.locked_until < now()) -- one running now may have read the old website
  ) then
    insert into public.jobs (kind, workspace_id) values ('provision', new.id);
  end if;
  return new;
end;
$$;
revoke execute on function public.website_added() from public, anon, authenticated;
