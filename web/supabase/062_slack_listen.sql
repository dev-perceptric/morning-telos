-- Morning Telos migration 062: a reply in a Slack thread is judged by what it says (src/lib/slackListen.ts), not by who
-- wrote it, so 061's column and function go. Run after 061_slack_threads.sql. Safe to run again.
drop function if exists public.slack_follows(text, uuid, text, text, text);
alter table public.slack_threads drop column if exists with_user;
