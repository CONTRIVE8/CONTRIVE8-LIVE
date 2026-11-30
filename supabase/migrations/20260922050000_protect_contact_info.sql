-- Phase 1b: protect email and phone.
--
-- BEFORE: profiles.email and profiles.phone were readable by EVERYONE, including logged-out
--         visitors (SELECT policy USING (true)), and search could even match on email.
-- AFTER:  they live in public.profile_private, which only the owner (and admins, read-only)
--         can see. profiles itself no longer has these columns at all, so no query - not
--         `select *`, not a join, not a future mistake - can leak them.
--
-- ORDER (so that signup and every existing feature keep working at each step):
--   1. create the protected table, its privileges and policies
--   2. relax NOT NULL on profiles.email, THEN replace handle_new_user (signup)
--   3. copy every existing value across, VERIFY the copy, and only then drop the old columns
-- Safe to re-run.
--
-- ROLLBACK (this puts the data back where everyone can read it again - only do it if you must):
--   ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email text, ADD COLUMN IF NOT EXISTS phone text;
--   UPDATE public.profiles p SET email = c.email, phone = c.phone FROM public.profile_private c WHERE c.id = p.id;
--   -- then restore the old signup function from 20260921000000_add_username_to_profiles.sql
--   -- profile_private is kept; nothing is lost either way.

-- ---------------------------------------------------------------------
-- 1. The protected table
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profile_private (
  id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  email text,
  phone text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.profile_private ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profile_private_format_check') THEN
    -- NOT VALID: applies to every new/changed row without failing on any odd legacy value
    ALTER TABLE public.profile_private ADD CONSTRAINT profile_private_format_check
      CHECK (char_length(coalesce(email, '')) <= 320 AND char_length(coalesce(phone, '')) <= 20
             AND coalesce(phone, '') ~ '^[+0-9()\-\s]*$') NOT VALID;
  END IF;
END $$;

-- Least privilege. Supabase grants new tables to anon/authenticated by default, so take it all
-- away first and give back only what is needed:
--   anon           -> nothing at all (a logged-out request is refused outright)
--   authenticated  -> read (row security limits it to YOUR row, or any row for an admin);
--                     insert/update ONLY the phone column. Nobody can write email: it is set
--                     from the real sign-in account by the trigger below.
--   no DELETE for anyone (rows disappear only when the profile does).
REVOKE ALL ON public.profile_private FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.profile_private TO authenticated;
GRANT INSERT (id, phone) ON public.profile_private TO authenticated;
GRANT UPDATE (phone) ON public.profile_private TO authenticated;

DROP POLICY IF EXISTS "Owner or admin can read contact info" ON public.profile_private;
CREATE POLICY "Owner or admin can read contact info" ON public.profile_private
  FOR SELECT USING (auth.uid() = id OR public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS "Owner can add their own contact row" ON public.profile_private;
CREATE POLICY "Owner can add their own contact row" ON public.profile_private
  FOR INSERT WITH CHECK (auth.uid() = id);
DROP POLICY IF EXISTS "Owner can update their own contact info" ON public.profile_private;
CREATE POLICY "Owner can update their own contact info" ON public.profile_private
  FOR UPDATE USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

-- The email is never taken from the browser: it is always the sign-in account's own email.
CREATE OR REPLACE FUNCTION public.profile_private_before_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL AND current_setting('app.contact_sync', true) IS DISTINCT FROM 'on' THEN
      NEW.email := (SELECT email FROM auth.users WHERE id = NEW.id);
    END IF;
  ELSE
    IF auth.uid() IS NOT NULL AND current_setting('app.contact_sync', true) IS DISTINCT FROM 'on' THEN
      IF NEW.id IS DISTINCT FROM OLD.id THEN
        RAISE EXCEPTION 'A contact record cannot be moved to another user' USING ERRCODE = '42501';
      END IF;
      NEW.email := OLD.email;
    END IF;
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_profile_private_before_write ON public.profile_private;
CREATE TRIGGER trg_profile_private_before_write
  BEFORE INSERT OR UPDATE ON public.profile_private
  FOR EACH ROW EXECUTE FUNCTION public.profile_private_before_write();

-- If the sign-in account's email ever changes, the mirror follows.
CREATE OR REPLACE FUNCTION public.sync_profile_private_email()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM set_config('app.contact_sync', 'on', true);
  UPDATE public.profile_private SET email = NEW.email WHERE id = NEW.id AND email IS DISTINCT FROM NEW.email;
  PERFORM set_config('app.contact_sync', 'off', true);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS on_auth_user_email_changed ON auth.users;
CREATE TRIGGER on_auth_user_email_changed
  AFTER UPDATE OF email ON auth.users
  FOR EACH ROW WHEN (OLD.email IS DISTINCT FROM NEW.email)
  EXECUTE FUNCTION public.sync_profile_private_email();

-- ---------------------------------------------------------------------
-- 2. Signup keeps working throughout
-- ---------------------------------------------------------------------
-- The new signup function stops writing profiles.email, so the NOT NULL must go FIRST.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'email') THEN
    ALTER TABLE public.profiles ALTER COLUMN email DROP NOT NULL;
  END IF;
END $$;

-- Same as before (username handling, default 'student' role) except the email goes to profile_private.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  requested_username text := lower(trim(NEW.raw_user_meta_data->>'username'));
BEGIN
  BEGIN
    INSERT INTO public.profiles (id, full_name, avatar_url, username)
    VALUES (
      NEW.id,
      COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name'),
      NEW.raw_user_meta_data->>'avatar_url',
      CASE WHEN public.is_username_available(requested_username) THEN requested_username ELSE NULL END
    );
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO public.profiles (id, full_name, avatar_url)
    VALUES (
      NEW.id,
      COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name'),
      NEW.raw_user_meta_data->>'avatar_url'
    );
  END;

  -- the email lives in the protected contact table, never on the public profile
  INSERT INTO public.profile_private (id, email)
  VALUES (NEW.id, NEW.email)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'student');
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------
-- 3. Copy, VERIFY, then drop the old public columns
-- ---------------------------------------------------------------------
DO $$
DECLARE
  has_email boolean; has_phone boolean; mismatches integer;
BEGIN
  SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'email') INTO has_email;
  SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'phone') INTO has_phone;

  IF NOT (has_email OR has_phone) THEN
    -- already migrated (re-run): make sure nobody is missing a contact row, then stop
    INSERT INTO public.profile_private (id, email)
      SELECT p.id, u.email FROM public.profiles p LEFT JOIN auth.users u ON u.id = p.id
      ON CONFLICT (id) DO NOTHING;
    RETURN;
  END IF;

  -- copy every profile's contact data; a value already in the protected table is never overwritten
  EXECUTE format(
    'INSERT INTO public.profile_private (id, email, phone)
     SELECT id, %s, %s FROM public.profiles
     ON CONFLICT (id) DO UPDATE SET
       email = coalesce(public.profile_private.email, EXCLUDED.email),
       phone = coalesce(public.profile_private.phone, EXCLUDED.phone)',
    CASE WHEN has_email THEN 'email' ELSE 'NULL::text' END,
    CASE WHEN has_phone THEN 'phone' ELSE 'NULL::text' END);

  -- anyone whose profile had no email gets the sign-in account's
  UPDATE public.profile_private c SET email = u.email FROM auth.users u WHERE u.id = c.id AND c.email IS NULL;

  -- VERIFY: every profile has a row and every value matches. If not, stop: nothing is dropped.
  EXECUTE format(
    'SELECT count(*) FROM public.profiles p LEFT JOIN public.profile_private c ON c.id = p.id
     WHERE c.id IS NULL %s %s',
    CASE WHEN has_email THEN 'OR (p.email IS NOT NULL AND p.email IS DISTINCT FROM c.email)' ELSE '' END,
    CASE WHEN has_phone THEN 'OR (p.phone IS NOT NULL AND p.phone IS DISTINCT FROM c.phone)' ELSE '' END)
  INTO mismatches;
  IF mismatches > 0 THEN
    RAISE EXCEPTION 'Contact data verification failed for % profile(s). Nothing was dropped. Fix the mismatch and run this again.', mismatches;
  END IF;

  IF has_email THEN ALTER TABLE public.profiles DROP COLUMN email; END IF;
  IF has_phone THEN ALTER TABLE public.profiles DROP COLUMN phone; END IF;
END $$;
