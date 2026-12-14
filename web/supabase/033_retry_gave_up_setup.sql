-- 032 skipped workspaces whose setup run gave up: such a run keeps done_at empty, so it looked like one still waiting.
-- For every workspace with a plan in force and a failed service, start its setup runs that gave up again, the same
-- way 006_jobs.sql says to retry a job by hand.
update public.jobs j
   set attempts = 0, run_at = now(), locked_until = null
  from public.workspaces w
 where j.workspace_id = w.id
   and j.kind = 'provision'
   and j.done_at is null
   and j.attempts >= j.max_attempts
   and public.effective_plan(w.plan, w.status, w.trial_ends_at) <> 'expired'
   and exists (select 1 from public.services s where s.workspace_id = w.id and s.status = 'failed');
