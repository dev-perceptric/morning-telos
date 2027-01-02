-- Morning Telos migration 074: deletes what the Inbox saved. The Inbox page and its sync are gone.
-- Run after 073_all_apps.sql. Safe to run again.
--
-- A mailbox takes its mail_threads with it, and its trigger (058_mailboxes.sql) queues a mailbox_drop job, so the
-- worker removes the person's sign-in at Composio too. The workspace's own Gmail or Outlook is in app_connections
-- (016_app_connections.sql) and isn't touched.
delete from public.mailboxes;
-- Reads that were still waiting. Nothing runs them now.
delete from public.jobs where kind = 'mailbox_sync';
