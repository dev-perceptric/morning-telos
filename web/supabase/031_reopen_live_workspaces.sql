-- Turn the Arrowsterr and Capybaroar setup back on for every workspace that has a plan in force but whose brands were
-- shut down when an earlier plan ended. A plan set straight in the database (030_perceptric_internal.sql) or by the
-- Staff console before it ran afterPlanChange skipped this step, so Theseus, Archon and Leo had no brand keys.
-- Same steps as reopenServices in src/lib/closeout.ts: cancel the waiting key and brand removals first, set the
-- services back to pending, then queue one provision job, which makes fresh brand keys.
with live as (
  select distinct w.id
    from public.workspaces w
    join public.services s on s.workspace_id = w.id
   where public.effective_plan(w.plan, w.status, w.trial_ends_at) <> 'expired'
     and s.status in ('removing', 'removed')
),
canceled as (
  update public.jobs j
     set done_at = now(), last_error = 'Canceled: the plan came back.', locked_until = null
   where j.workspace_id in (select id from live)
     and j.kind in ('revoke_keys', 'remove_brand')
     and j.done_at is null
  returning j.id
),
reset as (
  update public.services s
     set status = 'pending', last_error = null, updated_at = now()
   where s.workspace_id in (select id from live)
     and s.status in ('removing', 'removed')
  returning s.workspace_id
)
insert into public.jobs (kind, workspace_id, payload, run_at)
select 'provision', id, '{}'::jsonb, now() from live;
