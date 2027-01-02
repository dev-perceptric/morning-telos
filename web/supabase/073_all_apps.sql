-- Morning Telos migration 073: every app on Composio (src/lib/composio/beta.ts). Some of their ids start with a number
-- or an underscore, and a few are longer than 40 characters, so the shape check from 063_more_one_click_apps.sql gets
-- wider. Run after 072_money_and_sends.sql. Safe to run again.
alter table public.app_connections drop constraint if exists app_connections_toolkit_check;
alter table public.app_connections add constraint app_connections_toolkit_check check (toolkit ~ '^[a-z0-9_]{1,80}$');
-- An app's change waits in approvals under the app's id, so that check (013_approvals.sql) gets wider too.
alter table public.approvals drop constraint if exists approvals_product_check;
alter table public.approvals add constraint approvals_product_check check (product ~ '^[a-z0-9_]{1,80}$');

-- Shopify, Webflow, Framer and WordPress.com can be connected again, for Telos to work in. Connections left from the
-- old website builder (removed in 055_remove_site_builder.sql) were made for something else, so their owners sign in
-- again before Telos can use them. Newer ones aren't touched.
update public.app_connections
   set status = 'reconnect', updated_at = now()
 where toolkit in ('framer', 'webflow', 'wordpress_com', 'shopify')
   and status = 'active'
   and updated_at < '2027-01-02';
