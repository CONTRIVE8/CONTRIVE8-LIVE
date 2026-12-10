-- CONTRIVE8 Phase 2, P3: profile trigram search indexes.
-- pg_trgm 1.6 already exists in the public schema.
-- No search behaviour, ranking, visibility or permissions are changed.

CREATE INDEX IF NOT EXISTS profiles_full_name_trgm_idx
  ON public.profiles
  USING gin (full_name public.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS profiles_username_trgm_idx
  ON public.profiles
  USING gin (username public.gin_trgm_ops);
