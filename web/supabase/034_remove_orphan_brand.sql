-- Remove the Capybaroar brand left behind by a deleted Perceptric workspace (made Nov 18). Its close never ran, so it
-- still had a live brand key and no removal job. It holds no channels, posts or media. The remove_brand job deletes
-- it through Capybaroar's partner API like any other removal, and skips it if a workspace holds the brand now.
-- The Arrowsterr brand of that workspace was handed to the current Perceptric workspace, so it stays.
insert into public.jobs (kind, workspace_id, payload, run_at, max_attempts)
select 'remove_brand', null,
       jsonb_build_object('product', 'capybaroar', 'brand_id', '3ae8f1bc-7ca4-4be9-b7c4-7b115e3b92d5', 'workspace_id', '0369730c-5f58-4fb1-a05d-af408ac10578'),
       now(), 12
 where not exists (select 1 from public.workspaces where id = '0369730c-5f58-4fb1-a05d-af408ac10578')
   and not exists (
     select 1 from public.jobs
      where kind = 'remove_brand' and done_at is null and attempts < max_attempts
        and payload ->> 'brand_id' = '3ae8f1bc-7ca4-4be9-b7c4-7b115e3b92d5'
   );
