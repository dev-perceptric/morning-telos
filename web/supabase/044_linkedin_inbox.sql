-- Morning Telos migration 044: LinkedIn inboxes, read only (step 2 of 3 of LinkedIn outreach, ported from Omniscient's
-- 214). The worker reads each live LinkedIn account's recent messages (linkedinSync, src/lib/linkedin/sync.ts) and keeps
-- the ones with the workspace's own leads, so a lead's LinkedIn reply shows on Midas's Leads tab and in his find_leads.
-- Nothing is sent on LinkedIn yet: Midas's invite and message tools come in step 3.
--   leads.linkedin            the lead's LinkedIn profile link, in one shape (src/lib/linkedin/ids.ts profileKey).
--   leads.linkedin_member_id  LinkedIn's id for the lead (ACoAA...), learned the first time a message matches. Cleared
--                             when the profile link changes.
--   linkedin_profile_key(v)   the same shape in SQL: https://www.linkedin.com/in/<slug>, lower case. Null for anything
--                             else, and for a link whose slug is only a member id.
--   lead_messages             each LinkedIn message with a lead, once per workspace. direction 'in' is the lead
--                             writing; 'out' is the owner. by_hand is true for an 'out' message the owner typed in
--                             LinkedIn themselves (step 3 saves Midas's own sends with by_hand false before the sync
--                             sees them, so the sync can tell them apart and stop Midas when the owner takes over).
--                             Members read; only the server writes.
--   linkedin_lead(ws, member, url)     the lead a LinkedIn person is: by member id, then by profile link. Server only.
--   linkedin_record_messages(account, msgs, synced_to)  saves a batch read through one account. Server only.
--   linkedin_sync_claim(limit)         the accounts due a read, claimed for 10 minutes. Server only.
-- Reading only happens in workspaces whose linkedin_live switch is on (linkedin_set_live, admins, 043).
-- Safe to run again.

-- ─────────────── profile links ───────────────
-- The slug after linkedin.com/in/: accepts "HTTPS://LinkedIn.com/in/Jane-Doe/?trk=1" (gives "Jane-Doe"); refuses
-- "https://www.linkedin.com/company/acme". https://regex101.com/?regex=linkedin%5C.com%2Fin%2F(%5B%5E%2F%3F%23%5Cs%5D%2B)&testString=linkedin.com%2Fin%2Fjane-doe
create or replace function public.linkedin_profile_key(v text) returns text
language sql immutable set search_path = '' as $$
  select case when x.slug is null or x.slug ~ '^ACo' then null else 'https://www.linkedin.com/in/' || lower(rtrim(x.slug, '/')) end
  from (select substring(btrim(coalesce(v, '')) from '(?i)linkedin\.com/in/([^/?#[:space:]]+)') as slug) x;
$$;

-- ─────────────── leads ───────────────
alter table public.leads add column if not exists linkedin text check (linkedin is null or char_length(linkedin) <= 300);
alter table public.leads add column if not exists linkedin_member_id text check (linkedin_member_id is null or char_length(linkedin_member_id) <= 200);
create index if not exists leads_ws_linkedin_key_idx on public.leads (workspace_id, public.linkedin_profile_key(linkedin)) where linkedin is not null;
create index if not exists leads_ws_linkedin_member_idx on public.leads (workspace_id, linkedin_member_id) where linkedin_member_id is not null;

-- A new profile link is a new person on LinkedIn: the member id learned for the old one goes.
create or replace function public.leads_linkedin_changed() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.linkedin is distinct from old.linkedin and new.linkedin_member_id is not distinct from old.linkedin_member_id then
    new.linkedin_member_id := null;
  end if;
  return new;
end;
$$;
drop trigger if exists leads_linkedin_changed on public.leads;
create trigger leads_linkedin_changed before update of linkedin on public.leads for each row execute function public.leads_linkedin_changed();

-- ─────────────── messages ───────────────
create table if not exists public.lead_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  lead_id uuid not null references public.leads (id) on delete cascade,
  channel text not null default 'linkedin' check (channel in ('linkedin')),
  direction text not null check (direction in ('in', 'out')),
  -- An 'out' message the owner typed in LinkedIn by hand. Midas's own sends (step 3) are saved with false.
  by_hand boolean not null default false,
  -- LinkedIn's message urn: the sync reads with a 10-minute overlap, so each is saved once.
  external_id text not null check (char_length(external_id) between 1 and 300),
  conversation text check (conversation is null or char_length(conversation) <= 300),
  -- The LinkedIn it came through, and the person who connected it.
  linkedin_account_id uuid references public.linkedin_accounts (id) on delete set null,
  user_id uuid references auth.users (id) on delete set null,
  -- The lead as LinkedIn names them.
  name text check (name is null or char_length(name) <= 200),
  profile_url text check (profile_url is null or char_length(profile_url) <= 300),
  body text not null check (char_length(body) <= 4000),
  sent_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, channel, external_id)
);
create index if not exists lead_messages_lead_idx on public.lead_messages (lead_id, sent_at desc);
create index if not exists lead_messages_ws_idx on public.lead_messages (workspace_id, direction, sent_at desc);
alter table public.lead_messages enable row level security;
drop policy if exists "lead messages read" on public.lead_messages;
create policy "lead messages read" on public.lead_messages for select using (public.has_role(workspace_id, 'viewer'));
revoke all on public.lead_messages from anon, authenticated;
grant select on public.lead_messages to authenticated;
grant select, insert, update, delete on public.lead_messages to service_role;

-- ─────────────── matching ───────────────
-- The lead a LinkedIn person is in this workspace: by member id, then by profile link. The oldest when two match.
create or replace function public.linkedin_lead(p_ws uuid, p_member text, p_url text) returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select l.id from public.leads l where p_member is not null and l.workspace_id = p_ws and l.linkedin_member_id = p_member order by l.created_at limit 1),
    (select l.id from public.leads l
      where public.linkedin_profile_key(p_url) is not null and l.workspace_id = p_ws and l.linkedin is not null
        and public.linkedin_profile_key(l.linkedin) = public.linkedin_profile_key(p_url)
      order by l.created_at limit 1));
$$;

-- Saves LinkedIn messages read through one account. Each: {id, conversation, direction 'in'|'out', member_id,
-- profile_url, name, text, at}, where member_id, profile_url and name are the other person's. A message with no lead
-- behind it is skipped, as is one already saved. The lead's member id is learned, and last_contact moves to the
-- newest message. With p_synced_to, the account's last_sync_at moves to it and its claim ends.
-- Returns {saved, unmatched, by_hand}.
create or replace function public.linkedin_record_messages(p_account uuid, p_msgs jsonb, p_synced_to timestamptz default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  acc public.linkedin_accounts;
  m jsonb;
  member text;
  url text;
  who uuid;
  dir text;
  sent timestamptz;
  got uuid;
  saved int := 0;
  unmatched int := 0;
  hand int := 0;
begin
  select * into acc from public.linkedin_accounts where id = p_account;
  if acc.id is null then raise exception 'LinkedIn account not found'; end if;
  if jsonb_typeof(p_msgs) = 'array' then
    for m in select * from jsonb_array_elements(p_msgs) limit 2000 loop
      if coalesce(m ->> 'id', '') = '' then continue; end if;
      member := nullif(left(btrim(coalesce(m ->> 'member_id', '')), 200), '');
      url := public.linkedin_profile_key(m ->> 'profile_url');
      who := public.linkedin_lead(acc.workspace_id, member, url);
      if who is null then
        unmatched := unmatched + 1;
        continue;
      end if;
      dir := case when m ->> 'direction' = 'out' then 'out' else 'in' end;
      begin
        sent := coalesce(nullif(m ->> 'at', '')::timestamptz, now());
      exception when others then
        sent := now();
      end;

      insert into public.lead_messages (workspace_id, lead_id, channel, direction, by_hand, external_id, conversation, linkedin_account_id, user_id, name, profile_url, body, sent_at)
      values (acc.workspace_id, who, 'linkedin', dir, dir = 'out', left(m ->> 'id', 300), left(m ->> 'conversation', 300), acc.id, acc.user_id,
              nullif(left(btrim(coalesce(m ->> 'name', '')), 200), ''), url, left(coalesce(m ->> 'text', ''), 4000), sent)
      on conflict (workspace_id, channel, external_id) do nothing
      returning id into got;

      -- Learn the member id, so the next message matches even if the link was written another way.
      if member is not null then
        update public.leads set linkedin_member_id = member where id = who and linkedin_member_id is null;
      end if;
      if got is null then continue; end if;
      update public.leads set last_contact = greatest(coalesce(last_contact, sent), sent) where id = who;
      saved := saved + 1;
      if dir = 'out' then hand := hand + 1; end if;
      got := null;
    end loop;
  end if;
  if p_synced_to is not null then
    update public.linkedin_accounts set last_sync_at = greatest(coalesce(last_sync_at, p_synced_to), p_synced_to), sync_claimed_until = null where id = acc.id;
  end if;
  return jsonb_build_object('saved', saved, 'unmatched', unmatched, 'by_hand', hand);
end;
$$;

-- ─────────────── the sync's claim ───────────────
-- The accounts due a read, oldest read first, each claimed for 10 minutes: live, with a session, in a workspace whose
-- LinkedIn switch is on, and read 5 minutes ago or longer. An account that sent nothing in 14 days and connected over
-- 14 days ago is read every 60 minutes instead. With the session and the account's own IP.
create or replace function public.linkedin_sync_claim(p_limit int default 2) returns table (
  id uuid, workspace_id uuid, user_id uuid, member_id text, name text, user_agent text, timezone text, last_sync_at timestamptz,
  sealed text, cookie_revision int, proxy_id uuid, proxy_host text, proxy_port int, proxy_country text)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with due as (
    select a.id from public.linkedin_accounts a
    join public.workspaces w on w.id = a.workspace_id and w.linkedin_live
    join public.linkedin_sessions s on s.account_id = a.id
    where a.status = 'live'
      and (a.sync_claimed_until is null or a.sync_claimed_until < now())
      and (a.last_sync_at is null or a.last_sync_at < now() - case
        when a.connected_on > current_date - 14
          or exists (select 1 from public.linkedin_usage u where u.account_id = a.id and u.day > current_date - 14 and u.invites + u.messages > 0)
        then interval '5 minutes' else interval '60 minutes' end)
    order by a.last_sync_at nulls first
    limit least(greatest(coalesce(p_limit, 2), 1), 50)
    for update of a skip locked
  ), claimed as (
    update public.linkedin_accounts a set sync_claimed_until = now() + interval '10 minutes' from due where a.id = due.id returning a.*
  )
  select c.id, c.workspace_id, c.user_id, c.member_id, c.name, c.user_agent, c.timezone, c.last_sync_at,
    s.sealed, s.cookie_revision, p.id, p.host, p.port, p.country
  from claimed c
  join public.linkedin_sessions s on s.account_id = c.id
  left join public.linkedin_proxies p on p.id = c.proxy_id and p.account_id = c.id;
end;
$$;

-- ─────────────── who may call what ───────────────
revoke execute on function public.leads_linkedin_changed() from public, anon, authenticated;
revoke execute on function public.linkedin_lead(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.linkedin_record_messages(uuid, jsonb, timestamptz) from public, anon, authenticated;
revoke execute on function public.linkedin_sync_claim(int) from public, anon, authenticated;
grant execute on function public.linkedin_lead(uuid, text, text), public.linkedin_record_messages(uuid, jsonb, timestamptz),
  public.linkedin_sync_claim(int) to service_role;
