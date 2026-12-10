-- Rollback for P3 profile trigram indexes.
-- The pre-existing pg_trgm extension is deliberately retained.

DROP INDEX IF EXISTS public.profiles_full_name_trgm_idx;
DROP INDEX IF EXISTS public.profiles_username_trgm_idx;
