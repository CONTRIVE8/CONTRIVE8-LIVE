-- Security hardening (Batch 1)
--   1. public.reserved_usernames had no Row Level Security: with the default Supabase grants anyone holding the
--      public anon key could read, insert into or delete from it (e.g. un-reserve "admin"). Lock it down.
--      The table is only read by SECURITY DEFINER code (is_username_available / handle_new_user), which keeps working.
--   2. Reserved names were only enforced at sign-up. A signed-in user could rename themselves to "admin"/"support".
--      Enforce them on direct profile INSERT/UPDATE too. Existing holders are untouched (checked only when the username changes).
-- Backward compatible, idempotent, no data is dropped.  Rollback: see the bottom of this file.

ALTER TABLE public.reserved_usernames ENABLE ROW LEVEL SECURITY;
-- no policies on purpose: nobody using the API (anon / authenticated) can touch it; the table owner / service role / SECURITY DEFINER functions bypass RLS
REVOKE ALL ON public.reserved_usernames FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE 'REVOKE ALL ON public.reserved_usernames FROM anon'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE 'REVOKE ALL ON public.reserved_usernames FROM authenticated'; END IF;
END $$;

-- lookup runs with the owner's rights (the table is closed to the API); the trigger itself must run as the CALLER so it can tell app requests from trusted code
CREATE OR REPLACE FUNCTION public.is_reserved_username(check_username text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER SET search_path = public
AS $$ SELECT EXISTS (SELECT 1 FROM public.reserved_usernames r WHERE r.username = lower(btrim(check_username))) $$;
REVOKE ALL ON FUNCTION public.is_reserved_username(text) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION public.is_reserved_username(text) TO authenticated'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_reserved_username()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- only direct requests from the app / API are checked; sign-up (SECURITY DEFINER) and admin/service-role code are not in the way
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  IF NEW.username IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.username IS NOT DISTINCT FROM OLD.username THEN RETURN NEW; END IF;
  IF public.is_reserved_username(NEW.username) THEN
    RAISE EXCEPTION 'That username is reserved. Please choose another one.' USING ERRCODE = '22023', COLUMN = 'username';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_reserved_username ON public.profiles;
CREATE TRIGGER profiles_reserved_username
  BEFORE INSERT OR UPDATE OF username ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_reserved_username();

-- ROLLBACK (manual):
--   DROP TRIGGER IF EXISTS profiles_reserved_username ON public.profiles;
--   DROP FUNCTION IF EXISTS public.enforce_reserved_username();
--   DROP FUNCTION IF EXISTS public.is_reserved_username(text);
--   ALTER TABLE public.reserved_usernames DISABLE ROW LEVEL SECURITY;   -- only if something legitimately needs direct access
