-- Phase: Social identity system. Adds a username to profiles without
-- touching any existing column, RLS policy, or table structure.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS username text;

CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_lower_unique
  ON public.profiles (lower(username))
  WHERE username IS NOT NULL;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_username_format
  CHECK (
    username IS NULL
    OR username ~ '^[a-z0-9](?:[a-z0-9._]{1,28})[a-z0-9]$'
  );

CREATE TABLE IF NOT EXISTS public.reserved_usernames (
  username text PRIMARY KEY
);

INSERT INTO public.reserved_usernames (username) VALUES
  ('admin'), ('administrator'), ('api'), ('app'), ('auth'), ('dashboard'),
  ('settings'), ('profile'), ('support'), ('help'), ('about'), ('contact'),
  ('privacy'), ('terms'), ('root'), ('null'), ('undefined'), ('contriver'),
  ('mentor'), ('mentors'), ('investor'), ('founder'), ('student'), ('system')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.is_username_available(check_username text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  normalized text := lower(trim(check_username));
BEGIN
  IF normalized IS NULL OR length(normalized) < 3 OR length(normalized) > 30 THEN
    RETURN false;
  END IF;
  IF normalized !~ '^[a-z0-9](?:[a-z0-9._]{1,28})[a-z0-9]$' THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.reserved_usernames WHERE username = normalized) THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE lower(username) = normalized) THEN
    RETURN false;
  END IF;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  requested_username text := lower(trim(NEW.raw_user_meta_data->>'username'));
BEGIN
  BEGIN
    INSERT INTO public.profiles (id, email, full_name, avatar_url, username)
    VALUES (
      NEW.id,
      NEW.email,
      COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name'),
      NEW.raw_user_meta_data->>'avatar_url',
      CASE WHEN public.is_username_available(requested_username) THEN requested_username ELSE NULL END
    );
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO public.profiles (id, email, full_name, avatar_url)
    VALUES (
      NEW.id,
      NEW.email,
      COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name'),
      NEW.raw_user_meta_data->>'avatar_url'
    );
  END;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'student');
  RETURN NEW;
END;
$$;
