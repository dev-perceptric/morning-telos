-- Morning Telos migration 055: website building is gone. The app no longer builds, hosts or publishes sites, and
-- Archon no longer works in Framer, Webflow, WordPress.com, Shopify or a self-hosted WordPress site. Run after the
-- migration numbered before it. Safe to run again.
--
-- Nothing is dropped and no table changes: the site tables (035_sites.sql to 041_site_growth.sql), the website
-- builder apps (019_website_builders.sql) and the WordPress logins (020_wordpress.sql) keep their rows. This only
-- stops the work that would still run:
--   routines   Theseus's "Weekly website page" routine (kind 'site_weekly', 041_site_growth.sql) is turned off, so it
--              no longer asks for a page on a site that doesn't exist. The owner can still see and delete it.
--   approvals  changes still waiting for the owner's OK on a site (our own builder, a site builder app or a
--              self-hosted WordPress site) are closed as failed with a short note, so nobody can approve work the
--              app can no longer do.

update public.routines
   set enabled = false, updated_at = now()
 where kind = 'site_weekly' and enabled;

update public.approvals
   set status = 'failed',
       result = 'Website building was removed from Morning Telos, so this change was not made.',
       decided_at = now(),
       finished_at = now()
 where status = 'pending'
   and product in ('site', 'wordpress', 'framer', 'webflow', 'wordpress_com', 'shopify');
