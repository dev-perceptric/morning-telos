-- Run the Arrowsterr and Capybaroar setup once more for every workspace with a plan in force and a failed service,
-- unless a setup run is already waiting. A run that gave up keeps done_at empty with its attempts used up, so it doesn't count.
-- (033 does the same for databases that ran an earlier copy of this file.) Perceptric's Arrowsterr setup gave up because an old brand from a deleted
-- workspace held its website; that brand now belongs to the right workspace, so the next run can finish.
insert into public.jobs (kind, workspace_id, payload, run_at)
select 'provision', w.id, '{}'::jsonb, now()
  from public.workspaces w
 where public.effective_plan(w.plan, w.status, w.trial_ends_at) <> 'expired'
   and exists (select 1 from public.services s where s.workspace_id = w.id and s.status = 'failed')
   and not exists (select 1 from public.jobs j where j.workspace_id = w.id and j.kind = 'provision' and j.done_at is null and j.attempts < j.max_attempts);
