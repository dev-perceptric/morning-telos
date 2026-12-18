-- Morning Telos migration 050: texts now come through Telnyx (src/lib/telnyx.ts), not Twilio. Run after 049_sms.sql.
-- Safe to run again.
--
-- sms_inbound.message_sid keeps its name, but now holds Telnyx's message id: a lowercase UUID like
-- 84cca175-9755-4859-b67f-4730d7f58aa3. 049 only took Twilio's ids (SM and 32 hex digits). Both are taken, so rows
-- already saved stay valid. Each text is still queued once, by this id.
alter table public.sms_inbound drop constraint if exists sms_inbound_message_sid_check;
alter table public.sms_inbound add constraint sms_inbound_message_sid_check
  check (message_sid ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or message_sid ~ '^[A-Z]{2}[0-9a-f]{32}$');
comment on column public.sms_inbound.message_sid is 'The provider''s message id: Telnyx''s UUID (049 named it for Twilio).';
