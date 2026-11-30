-- Sign-in recovery: complete the signed-in user's OWN account when an older sign-up is missing its profile row or its
-- everyday default role. Backward compatible and idempotent. Never changes an existing profile or role, never grants
-- anything but the everyday 'student' role, and always acts for auth.uid() (a caller-supplied id is not accepted).
-- Rollback: DROP FUNCTION public.ensure_my_account();
CREATE OR REPLACE FUNCTION public.ensure_my_account() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); u auth.users;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  SELECT * INTO u FROM auth.users WHERE id = uid;
  IF u.id IS NULL THEN RAISE EXCEPTION 'Account not found'; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = uid) THEN
    BEGIN
      INSERT INTO public.profiles (id, full_name, avatar_url)
      VALUES (uid, COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name'), u.raw_user_meta_data->>'avatar_url')
      ON CONFLICT (id) DO NOTHING;
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
  END IF;

  INSERT INTO public.profile_private (id, email) VALUES (uid, u.email) ON CONFLICT (id) DO NOTHING;

  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = uid) THEN
    INSERT INTO public.user_roles (user_id, role) VALUES (uid, 'student');
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.ensure_my_account() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_my_account() TO authenticated;
