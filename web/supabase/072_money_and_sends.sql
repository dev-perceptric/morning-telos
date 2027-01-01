-- Billing events that finish, campaigns that send each email once, and approvals that remember what the owner saw
-- (issue 210). Safe to run twice.

-- ─────────────── each Stripe event, until it's done ───────────────
-- The webhook sets done_at when it has finished an event. Only a finished event counts as one already handled, so an
-- event cut off halfway runs again when Stripe resends it (src/app/api/billing/webhook/route.ts).
alter table public.stripe_events add column if not exists done_at timestamptz;

-- ─────────────── campaigns: one email per person, and a stop that works ───────────────
-- 'sending' is saved before the email goes out, and becomes 'sent' or 'failed' after. One that stays 'sending' got no
-- clear answer from the inbox: it's never sent again, and a person checks it on the Campaigns tab.
alter table public.campaign_sends drop constraint if exists campaign_sends_status_check;
alter table public.campaign_sends add constraint campaign_sends_status_check check (status in ('sending', 'sent', 'failed'));
create index if not exists campaign_sends_sending_idx on public.campaign_sends (workspace_id, at) where status = 'sending';

-- Members see who a campaign went to. The error stays on the server.
grant select (campaign_id, contact_id, workspace_id, status, at) on public.campaign_sends to authenticated;
drop policy if exists "campaign sends read" on public.campaign_sends;
create policy "campaign sends read" on public.campaign_sends for select using (public.has_role(workspace_id, 'viewer'));

-- When the sender last looked at a campaign, so everyone gets a turn.
alter table public.campaigns add column if not exists checked_at timestamptz;

-- A draft can be edited or canceled. A scheduled or sending one can be canceled or moved back to drafts, which stops
-- it: the sender checks before each email. Sent and canceled ones stay as they are.
drop policy if exists "campaigns change" on public.campaigns;
create policy "campaigns change" on public.campaigns for update
  using (public.has_role(workspace_id, 'editor') and status in ('draft', 'scheduled', 'sending'))
  with check (public.has_role(workspace_id, 'editor') and status in ('draft', 'canceled'));

-- Campaigns whose time has come: one from each workspace before anyone's second, and the longest unchecked first.
-- A workspace with an email still on its way, or one that got no answer, waits 10 minutes. Server only.
create or replace function public.due_campaigns(p_n int)
returns table (id uuid, workspace_id uuid, subject text, body text, list text, status text, from_app text)
language sql stable security definer set search_path = '' as $$
  select d.id, d.workspace_id, d.subject, d.body, d.list, d.status, d.from_app
    from (
      select k.*, row_number() over (partition by k.workspace_id order by k.checked_at nulls first, k.send_at, k.id) as turn
        from public.campaigns k
       where k.status in ('scheduled', 'sending')
         and k.send_at <= now()
         and not exists (
           select 1 from public.campaign_sends s
            where s.workspace_id = k.workspace_id and s.status = 'sending' and s.at > now() - interval '10 minutes')
    ) d
   order by d.turn, d.checked_at nulls first, d.send_at, d.id
   limit greatest(0, least(p_n, 500))
$$;
revoke execute on function public.due_campaigns(int) from public, anon, authenticated;
grant execute on function public.due_campaigns(int) to service_role;

-- Marks one person as being sent a campaign. True only once, while the campaign is sending and they're still
-- subscribed, so two rounds at the same time never email them twice. Server only.
create or replace function public.claim_campaign_send(p_campaign uuid, p_contact uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  insert into public.campaign_sends (campaign_id, contact_id, workspace_id, status)
  select k.id, c.id, k.workspace_id, 'sending'
    from public.campaigns k
    join public.contacts c on c.id = p_contact and c.workspace_id = k.workspace_id
   where k.id = p_campaign and k.status = 'sending' and c.unsubscribed_at is null
  on conflict do nothing;
  return found;
end $$;
revoke execute on function public.claim_campaign_send(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_campaign_send(uuid, uuid) to service_role;

-- Saves how one email went and adds it to the campaign's count, together. Server only.
create or replace function public.settle_campaign_send(p_campaign uuid, p_contact uuid, p_status text, p_error text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.campaign_sends s set status = p_status, error = left(p_error, 300), at = now()
   where s.campaign_id = p_campaign and s.contact_id = p_contact and s.status = 'sending';
  if not found then return; end if;
  update public.campaigns k
     set sent_count = k.sent_count + (p_status = 'sent')::int,
         failed_count = k.failed_count + (p_status = 'failed')::int,
         updated_at = now()
   where k.id = p_campaign;
end $$;
revoke execute on function public.settle_campaign_send(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.settle_campaign_send(uuid, uuid, text, text) to service_role;

-- A workspace's mailing lists with how many people on each can get email. Runs as the caller, so members only see
-- their own workspace's.
create or replace function public.contact_lists(p_ws uuid)
returns table (list text, people int)
language sql stable set search_path = '' as $$
  select c.list, count(*)::int from public.contacts c
   where c.workspace_id = p_ws and c.unsubscribed_at is null
   group by c.list
   order by 2 desc, 1
$$;
revoke execute on function public.contact_lists(uuid) from public, anon;
grant execute on function public.contact_lists(uuid) to authenticated, service_role;

-- ─────────────── approvals: what the owner saw ───────────────
-- A fingerprint of the automation when the approval was asked for. If it has changed by the time the approval runs,
-- nothing runs and the owner is asked again (src/lib/automations/tools.ts). Empty for everything else.
alter table public.approvals add column if not exists seen text check (seen is null or char_length(seen) <= 100);
