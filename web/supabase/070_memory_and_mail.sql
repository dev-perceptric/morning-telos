-- Morning Telos migration 070: memory keeps facts apart in every language, and a mail draft can be outdated.
-- Run once in Supabase → SQL Editor, after 058_mailboxes.sql. Safe to run again.
-- fact_key is now the fact in lowercase with punctuation and spaces tidied, and with the letters of every alphabet
-- kept (014 kept only a to z). Two facts that had different keys before still have different keys, so the unique index
-- fits the rows already saved. The app never writes or reads the column itself (src/lib/memory.ts factKey is its twin).
-- The punctuation is listed here, so the key is the same whatever the database's locale.
alter table public.memories drop column if exists fact_key;
alter table public.memories add column fact_key text generated always as (
  btrim(regexp_replace(
    lower(fact),
    '[\u0001-\u002f\u003a-\u0060\u007b-\u00a9\u00ab-\u00b1\u00b4\u00b6-\u00b8\u00bb\u00bf\u00d7\u00f7\u2000-\u206f\u3000-\u3003\u3008-\u3020\uff01-\uff0f\uff1a-\uff20\uff61-\uff65]+',
    ' ',
    'g'
  ))
) stored;
create unique index if not exists memories_fact_idx on public.memories (workspace_id, fact_key);

-- A reply draft can also be outdated: Telos wrote it before the thread's newest email came in (src/lib/mailSync.ts).
alter table public.mail_threads drop constraint if exists mail_threads_draft_state_check;
alter table public.mail_threads add constraint mail_threads_draft_state_check check (draft_state in ('none', 'ready', 'outdated', 'yours', 'failed'));
