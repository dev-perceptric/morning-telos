-- Morning Telos migration 061: replies in a Slack thread the team is already in, without mentioning it again. Run after
-- 060_slack.sql. Safe to run again.
--
-- with_user: the person the team is talking to in the thread. Their next reply gets an answer. It's emptied as soon as
-- someone else writes there, so the team never joins a talk between people until it's mentioned again
-- (src/lib/slackInbound.ts). Nobody else's words are saved.
alter table public.slack_threads add column if not exists with_user text check (with_user ~ '^[UW][A-Z0-9]{2,20}$');

-- Someone wrote in a channel's thread without mentioning us. True when it's the person the team is talking to.
create or replace function public.slack_follows(p_team text, p_ws uuid, p_channel text, p_root text, p_slack_user text) returns boolean
language plpgsql set search_path = '' as $$
begin
  update public.slack_threads set with_user = null
   where team_id = p_team and workspace_id = p_ws and channel = p_channel and root_ts = p_root and with_user <> p_slack_user;
  return exists (
    select 1 from public.slack_threads
     where team_id = p_team and workspace_id = p_ws and channel = p_channel and root_ts = p_root and with_user = p_slack_user
  );
end $$;
revoke execute on function public.slack_follows(text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.slack_follows(text, uuid, text, text, text) to service_role;
