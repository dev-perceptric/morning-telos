-- Perceptric's own workspace gets the internal plan (015_internal_plan.sql): every agent and tool, with no AI limit.
-- Only the workspace named Perceptric whose owner has a perceptric.com email, so a customer's workspace with the same
-- name is never changed. Never set by Stripe. Safe to run twice.

update public.workspaces w
set plan = 'internal', status = 'active'
where w.name = 'Perceptric'
  and w.plan <> 'internal'
  and exists (
    select 1 from public.workspace_members m
    where m.workspace_id = w.id and m.role = 'owner' and lower(m.email) like '%@perceptric.com'
  );
