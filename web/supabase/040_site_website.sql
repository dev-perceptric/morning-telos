-- ─────────────── a live site becomes the workspace's website ───────────────
-- When a site first goes live, its address becomes the workspace's website if it had none, so Arrowsterr starts
-- tracking it (009_website_gate.sql queues the setup). When the owner's own domain goes live, it takes the place of
-- our address. A website the owner typed is never changed. Called by the server (src/lib/teamTools.ts publishDeps and
-- src/lib/sites/domainsServer.ts) with the server key.
create or replace function public.site_claim_website(p_ws uuid, p_host text, p_replace text default null)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.workspaces w set website = lower(p_host)
   where w.id = p_ws
     and coalesce(w.website, '') is distinct from lower(p_host)
     and (coalesce(btrim(w.website), '') = '' or (p_replace is not null and lower(w.website) = lower(p_replace)));
  return found;
end;
$$;
revoke execute on function public.site_claim_website(uuid, text, text) from public, anon, authenticated;
grant execute on function public.site_claim_website(uuid, text, text) to service_role;
