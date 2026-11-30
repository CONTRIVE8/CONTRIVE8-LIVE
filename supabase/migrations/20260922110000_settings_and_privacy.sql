-- =====================================================================
-- Batch B: real Settings (notifications, privacy, appearance), the Edit Profile phone fix,
-- and the database half of account deletion.  Safe to re-run.
--
-- ROOT CAUSE of "Couldn't save your profile":
--   Edit Profile saved the public columns, then saved the phone with an UPSERT into profile_private.
--   An upsert is "INSERT ... ON CONFLICT DO UPDATE SET id = ..., phone = ...", and the table only lets
--   people update the `phone` column (never `id`), so Postgres answered "permission denied for table
--   profile_private" on EVERY save (the phone is always sent, even when empty). The browser then showed
--   a generic message because it threw away the real error. Fix: set_my_phone() below.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. The phone number, saved safely
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_my_phone(_phone text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := auth.uid(); clean text := nullif(btrim(coalesce(_phone, '')), '');
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Please sign in again' USING ERRCODE = '42501'; END IF;
  IF clean IS NOT NULL AND clean !~ '^[+0-9()\-\s]{1,20}$' THEN
    RAISE EXCEPTION 'Enter a valid phone number' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.profile_private (id, phone) VALUES (me, clean)
  ON CONFLICT (id) DO UPDATE SET phone = EXCLUDED.phone;
END;
$$;
REVOKE ALL ON FUNCTION public.set_my_phone(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_phone(text) TO authenticated;

-- ---------------------------------------------------------------------
-- 2. Settings tables (one row per person, owner only)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  conn_requests boolean NOT NULL DEFAULT true,  conn_accepted boolean NOT NULL DEFAULT true,
  post_likes boolean NOT NULL DEFAULT true,     post_comments boolean NOT NULL DEFAULT true,
  post_reposts boolean NOT NULL DEFAULT true,   post_mentions boolean NOT NULL DEFAULT true,
  post_shares boolean NOT NULL DEFAULT true,
  msg_new boolean NOT NULL DEFAULT true,        msg_requests boolean NOT NULL DEFAULT true,
  msg_group boolean NOT NULL DEFAULT true,
  shorts_connections boolean NOT NULL DEFAULT true, shorts_recommended boolean NOT NULL DEFAULT true,
  idea_updates boolean NOT NULL DEFAULT true,   mentor_updates boolean NOT NULL DEFAULT true,
  hackradar boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.privacy_settings (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  connection_requests text NOT NULL DEFAULT 'everyone' CHECK (connection_requests IN ('everyone', 'mutual', 'nobody')),
  message_policy text NOT NULL DEFAULT 'everyone' CHECK (message_policy IN ('everyone', 'connections', 'nobody')),
  default_post_visibility text NOT NULL DEFAULT 'public' CHECK (default_post_visibility IN ('public', 'connections', 'private')),
  allow_reposts boolean NOT NULL DEFAULT true,
  show_online_status boolean NOT NULL DEFAULT true,
  show_connections boolean NOT NULL DEFAULT true,
  show_mutual_connections boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.appearance_settings (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  theme text NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark', 'system')),
  accent text NOT NULL DEFAULT 'violet' CHECK (accent IN ('violet', 'blue', 'emerald', 'rose', 'amber')),
  density text NOT NULL DEFAULT 'comfortable' CHECK (density IN ('compact', 'comfortable')),
  animations boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.touch_settings_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END; $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['notification_preferences', 'privacy_settings', 'appearance_settings'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS "Owner reads own settings" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Owner reads own settings" ON public.%I FOR SELECT TO authenticated USING (user_id = auth.uid())', t);
    EXECUTE format('DROP POLICY IF EXISTS "Owner creates own settings" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Owner creates own settings" ON public.%I FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid())', t);
    EXECUTE format('DROP POLICY IF EXISTS "Owner updates own settings" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Owner updates own settings" ON public.%I FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid())', t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_touch_%1$s ON public.%1$I', t);
    EXECUTE format('CREATE TRIGGER trg_touch_%1$s BEFORE UPDATE ON public.%1$I FOR EACH ROW EXECUTE FUNCTION public.touch_settings_updated_at()', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- 3. Notification preferences: respected by the database itself
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notification_enabled(_user uuid, _kind text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    (SELECT (to_jsonb(np) ->> CASE _kind
        WHEN 'like' THEN 'post_likes'                 WHEN 'comment' THEN 'post_comments'
        WHEN 'repost' THEN 'post_reposts'             WHEN 'mention' THEN 'post_mentions'
        WHEN 'share' THEN 'post_shares'               WHEN 'message' THEN 'msg_new'
        WHEN 'connection_request' THEN 'conn_requests' WHEN 'connection_accepted' THEN 'conn_accepted'
        WHEN 'mentor_approved' THEN 'mentor_updates'  WHEN 'mentor_rejected' THEN 'mentor_updates'
        WHEN 'investor_interest' THEN 'idea_updates'  WHEN 'job_application' THEN 'idea_updates'
        ELSE _kind END)::boolean
     FROM public.notification_preferences np WHERE np.user_id = _user),
    true)
$$;

-- Every notification, whoever creates it, passes through this check, so a switched-off kind is simply never stored.
CREATE OR REPLACE FUNCTION public.drop_disabled_notification() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.notification_enabled(NEW.user_id, NEW.type) THEN RETURN NULL; END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_drop_disabled_notification ON public.notifications;
CREATE TRIGGER trg_drop_disabled_notification BEFORE INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.drop_disabled_notification();

-- ---------------------------------------------------------------------
-- 4. Privacy: who may see, connect, message and repost
-- ---------------------------------------------------------------------
-- Profile visibility: public (everyone) / private (connections only) / only_me.
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_visibility_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_visibility_check CHECK (profile_visibility IN ('public', 'private', 'only_me'));

CREATE OR REPLACE FUNCTION public.can_view_profile_content(_owner uuid, _viewer uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (_viewer IS NOT NULL AND _owner = _viewer)
      OR CASE coalesce((SELECT profile_visibility FROM public.profiles WHERE id = _owner), 'public')
           WHEN 'public' THEN true
           WHEN 'only_me' THEN false
           ELSE public.are_connected(_owner, _viewer)
         END
$$;


-- One item (post / short): an "Only me" profile hides ALL of its items from everyone else, whatever each item's own setting.
CREATE OR REPLACE FUNCTION public.can_view_item(_owner uuid, _visibility text, _viewer uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN _viewer IS NOT NULL AND _viewer = _owner THEN true
    WHEN coalesce((SELECT profile_visibility FROM public.profiles WHERE id = _owner), 'public') = 'only_me' THEN false
    WHEN _visibility = 'private' THEN false
    WHEN _visibility = 'connections' THEN public.are_connected(_owner, _viewer)
    ELSE public.can_view_profile_content(_owner, _viewer)
  END
$$;

-- The creator's "allow reposts" switch (replaces the Batch A placeholder that always said yes).
CREATE OR REPLACE FUNCTION public.repost_allowed_by_author(_author uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT allow_reposts FROM public.privacy_settings WHERE user_id = _author), true)
$$;

-- Connection requests: Everyone / only people with a mutual connection / Nobody.
CREATE OR REPLACE FUNCTION public.has_mutual_connection(_a uuid, _b uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM (SELECT CASE WHEN user_a = _a THEN user_b ELSE user_a END AS pid FROM public.connections WHERE user_a = _a OR user_b = _a) x
    JOIN (SELECT CASE WHEN user_a = _b THEN user_b ELSE user_a END AS pid FROM public.connections WHERE user_a = _b OR user_b = _b) y USING (pid)
    WHERE x.pid NOT IN (_a, _b)
  )
$$;

CREATE OR REPLACE FUNCTION public.enforce_request_privacy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE pol text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  SELECT connection_requests INTO pol FROM public.privacy_settings WHERE user_id = NEW.receiver_id;
  pol := coalesce(pol, 'everyone');
  IF pol = 'nobody' THEN
    RAISE EXCEPTION 'This person is not accepting connection requests' USING ERRCODE = '42501';
  ELSIF pol = 'mutual' AND NOT public.has_mutual_connection(NEW.sender_id, NEW.receiver_id) THEN
    RAISE EXCEPTION 'This person only accepts requests from people they share a connection with' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_privacy_connection_request ON public.connection_requests;
CREATE TRIGGER trg_privacy_connection_request BEFORE INSERT ON public.connection_requests
  FOR EACH ROW EXECUTE FUNCTION public.enforce_request_privacy();

-- Messages: Everyone / Connections / Nobody. Groups are not affected (you chose to be added to a group).
CREATE OR REPLACE FUNCTION public.message_allowed(_sender uuid, _recipient uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _sender = _recipient OR CASE coalesce((SELECT message_policy FROM public.privacy_settings WHERE user_id = _recipient), 'everyone')
           WHEN 'nobody' THEN false
           WHEN 'connections' THEN public.are_connected(_sender, _recipient)
           ELSE true END
$$;

CREATE OR REPLACE FUNCTION public.enforce_dm_privacy_on_join() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c record;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  SELECT is_group, created_by INTO c FROM public.conversations WHERE id = NEW.conversation_id;
  IF NOT FOUND OR c.is_group OR c.created_by IS NULL OR c.created_by = NEW.user_id THEN RETURN NEW; END IF;
  IF NOT public.message_allowed(c.created_by, NEW.user_id) THEN
    RAISE EXCEPTION 'This person is not accepting messages from you' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_dm_privacy_on_join ON public.conversation_participants;
CREATE TRIGGER trg_dm_privacy_on_join BEFORE INSERT ON public.conversation_participants
  FOR EACH ROW EXECUTE FUNCTION public.enforce_dm_privacy_on_join();

CREATE OR REPLACE FUNCTION public.enforce_dm_privacy_on_send() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE other uuid; grp boolean;
BEGIN
  IF auth.uid() IS NULL OR NEW.sender_id IS NULL THEN RETURN NEW; END IF;
  SELECT is_group INTO grp FROM public.conversations WHERE id = NEW.conversation_id;
  IF grp IS NOT false THEN RETURN NEW; END IF;
  FOR other IN SELECT user_id FROM public.conversation_participants WHERE conversation_id = NEW.conversation_id AND user_id <> NEW.sender_id LOOP
    IF NOT public.message_allowed(NEW.sender_id, other) THEN
      RAISE EXCEPTION 'This person is not accepting messages from you' USING ERRCODE = '42501';
    END IF;
  END LOOP;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_dm_privacy_on_send ON public.messages;
CREATE TRIGGER trg_dm_privacy_on_send BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.enforce_dm_privacy_on_send();

-- Default post visibility: the app never sends a visibility, so a new post/short takes the author's default.
CREATE OR REPLACE FUNCTION public.apply_default_visibility() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE author uuid; d text;
BEGIN
  IF NEW.visibility IS DISTINCT FROM 'public' THEN RETURN NEW; END IF;
  author := (to_jsonb(NEW) ->> CASE TG_TABLE_NAME WHEN 'shorts' THEN 'creator_id' ELSE 'user_id' END)::uuid;
  SELECT default_post_visibility INTO d FROM public.privacy_settings WHERE user_id = author;
  IF d IS NOT NULL THEN NEW.visibility := d; END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_default_visibility ON public.posts;
CREATE TRIGGER trg_default_visibility BEFORE INSERT ON public.posts FOR EACH ROW EXECUTE FUNCTION public.apply_default_visibility();
DROP TRIGGER IF EXISTS trg_default_visibility ON public.shorts;
CREATE TRIGGER trg_default_visibility BEFORE INSERT ON public.shorts FOR EACH ROW EXECUTE FUNCTION public.apply_default_visibility();

-- Activity: "show my connections" / "show mutual connections".
CREATE OR REPLACE FUNCTION public.list_connections(_user uuid, _limit integer DEFAULT 50, _offset integer DEFAULT 0)
RETURNS TABLE (id uuid, full_name text, username text, avatar_url text, headline text, connected_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, p.full_name, p.username, p.avatar_url, p.headline, c.created_at
  FROM public.connections c
  JOIN public.profiles p ON p.id = CASE WHEN c.user_a = _user THEN c.user_b ELSE c.user_a END
  WHERE (c.user_a = _user OR c.user_b = _user)
    AND NOT p.is_banned
    AND public.can_view_profile_content(_user, auth.uid())
    AND (_user = auth.uid() OR coalesce((SELECT show_connections FROM public.privacy_settings WHERE user_id = _user), true))
  ORDER BY c.created_at DESC, p.id
  LIMIT least(greatest(coalesce(_limit, 50), 1), 100)
  OFFSET greatest(coalesce(_offset, 0), 0)
$$;

CREATE OR REPLACE FUNCTION public.list_mutual_connections(_other uuid, _limit integer DEFAULT 50, _offset integer DEFAULT 0)
RETURNS TABLE (id uuid, full_name text, username text, avatar_url text, headline text, total_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH allowed AS (
    SELECT auth.uid() AS uid
    WHERE auth.uid() IS NOT NULL AND _other IS NOT NULL AND _other <> auth.uid()
      AND public.can_view_profile_content(_other, auth.uid())
      AND coalesce((SELECT show_mutual_connections FROM public.privacy_settings WHERE user_id = _other), true)
  ),
  mine AS (
    SELECT CASE WHEN c.user_a = a.uid THEN c.user_b ELSE c.user_a END AS pid, c.created_at
    FROM allowed a JOIN public.connections c ON c.user_a = a.uid OR c.user_b = a.uid
  ),
  theirs AS (
    SELECT CASE WHEN c.user_a = _other THEN c.user_b ELSE c.user_a END AS pid
    FROM allowed a JOIN public.connections c ON c.user_a = _other OR c.user_b = _other
  ),
  common AS (
    SELECT m.pid, m.created_at FROM mine m JOIN theirs t ON t.pid = m.pid
    WHERE m.pid <> _other AND m.pid <> (SELECT uid FROM allowed)
  )
  SELECT p.id, p.full_name, p.username, p.avatar_url, p.headline, count(*) OVER () AS total_count
  FROM common cm JOIN public.profiles p ON p.id = cm.pid
  WHERE NOT p.is_banned
  ORDER BY cm.created_at DESC, p.id
  LIMIT least(greatest(coalesce(_limit, 50), 1), 100)
  OFFSET greatest(coalesce(_offset, 0), 0)
$$;
REVOKE ALL ON FUNCTION public.list_mutual_connections(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_mutual_connections(uuid, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_connections(uuid, integer, integer) TO anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. Account deletion (database half). Called ONLY by the delete-account Edge Function, with the service role.
--    Removes/clears rows that would otherwise stop the sign-in account from being deleted
--    (any foreign key to profiles / auth.users that does not cascade on its own).
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prepare_account_deletion(_uid uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; pass int; blocked boolean;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'No account given'; END IF;
  FOR pass IN 1..4 LOOP
    blocked := false;
    FOR r IN
      SELECT c.conrelid::regclass AS tbl, a.attname AS col, a.attnotnull AS required
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      JOIN pg_class k ON k.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = k.relnamespace
      WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1
        AND c.confrelid IN ('public.profiles'::regclass, 'auth.users'::regclass)
        AND c.confdeltype IN ('a', 'r')
        AND n.nspname = 'public'
    LOOP
      BEGIN
        IF r.required THEN EXECUTE format('DELETE FROM %s WHERE %I = $1', r.tbl, r.col) USING _uid;
        ELSE EXECUTE format('UPDATE %s SET %I = NULL WHERE %I = $1', r.tbl, r.col, r.col) USING _uid; END IF;
      EXCEPTION WHEN foreign_key_violation THEN blocked := true;
      END;
    END LOOP;
    EXIT WHEN NOT blocked;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.prepare_account_deletion(uuid) FROM PUBLIC, anon, authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.prepare_account_deletion(uuid) TO service_role;
  END IF;
END $$;
