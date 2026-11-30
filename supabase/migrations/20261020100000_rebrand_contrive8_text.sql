-- =====================================================================================================
-- REBRAND: CONTRIVER -> CONTRIVE8 (user-facing text that is produced by database functions)
-- =====================================================================================================
-- Only these exact phrases are changed, and only inside the text of existing functions in the public schema:
--   'CONTRIVER member'  ->  'CONTRIVE8 member'   (name shown for someone with no name set)
--   'CONTRIVER mentor'  ->  'CONTRIVE8 mentor'   (same, for mentors; also the "verified ... mentor" notification)
--   'CONTRIVER Team'    ->  'CONTRIVE8 Team'     (the name shown on admin replies in the feedback centre)
--   'use CONTRIVER again' -> 'use CONTRIVE8 again' (account-restored notification)
-- "CONTRIVER AI" never matches any of them, so the AI module keeps its name.
--
-- Nothing is dropped or deleted and no row is touched: notifications already sent keep the text they were sent with.
-- Each function is re-created from its own current definition (CREATE OR REPLACE keeps its owner and grants).
-- Safe to run more than once: after the first run no function contains the old phrases, so it does nothing.
-- Rollback: there is nothing to undo for data. To restore the old wording, swap the pairs below and run it again.
-- =====================================================================================================
DO $$
DECLARE
  f record; def text; fixed text; n int := 0;
  pairs text[][] := ARRAY[
    ['CONTRIVER member',    'CONTRIVE8 member'],
    ['CONTRIVER mentor',    'CONTRIVE8 mentor'],
    ['CONTRIVER Team',      'CONTRIVE8 Team'],
    ['use CONTRIVER again', 'use CONTRIVE8 again']
  ];
  i int;
BEGIN
  FOR f IN
    SELECT p.oid, p.proname FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
    WHERE ns.nspname = 'public' AND p.prokind = 'f'
      AND (p.prosrc LIKE '%CONTRIVER member%' OR p.prosrc LIKE '%CONTRIVER mentor%' OR p.prosrc LIKE '%CONTRIVER Team%' OR p.prosrc LIKE '%use CONTRIVER again%')
  LOOP
    def := pg_get_functiondef(f.oid); fixed := def;
    FOR i IN 1 .. array_length(pairs, 1) LOOP
      fixed := replace(fixed, pairs[i][1], pairs[i][2]);
    END LOOP;
    IF fixed <> def THEN EXECUTE fixed; n := n + 1; END IF;
  END LOOP;
  RAISE NOTICE 'rebrand: % function(s) updated', n;
END $$;
