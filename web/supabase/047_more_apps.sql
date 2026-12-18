-- Morning Telos migration 047: more apps the AI team works in, through Composio. Notes and files (Notion, Google Drive,
-- Google Sheets), projects (Asana, Trello, Linear), bookkeeping (QuickBooks) and ads (Meta Ads, Google Ads, Facebook).
-- Safe to run again. Only the list of apps a workspace can connect grows. Who reads app_connections and how stays as
-- 016 set it.
--
-- The toolkit list matches TOOLKITS in src/lib/composio/catalog.ts. tests/apps.test.ts fails when they drift.
alter table public.app_connections drop constraint if exists app_connections_toolkit_check;
alter table public.app_connections add constraint app_connections_toolkit_check check (toolkit in ('gmail', 'outlook', 'googlecalendar', 'calendly', 'hubspot', 'pipedrive', 'salesforce', 'slack', 'zendesk', 'help_scout', 'notion', 'googledrive', 'googlesheets', 'asana', 'trello', 'linear', 'quickbooks', 'metaads', 'googleads', 'facebook', 'framer', 'webflow', 'wordpress_com', 'shopify'));
