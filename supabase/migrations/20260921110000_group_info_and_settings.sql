-- Group info & settings: admin roles, description, per-person settings,
-- starred messages, activity history and group permissions.
-- Extends the existing conversations / conversation_participants tables.
-- 1:1 conversations are unaffected (every rule below applies to is_group only).

-- ---------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------
ALTER TABLE public.conversation_participants
  ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'member',
  ADD COLUMN IF NOT EXISTS member_tag text;

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS only_admins_can_send boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS members_can_edit_info boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversation_participants_role_check') THEN
    ALTER TABLE public.conversation_participants
      ADD CONSTRAINT conversation_participants_role_check CHECK (role IN ('admin', 'member'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversation_participants_tag_check') THEN
    ALTER TABLE public.conversation_participants
      ADD CONSTRAINT conversation_participants_tag_check
      CHECK (member_tag IS NULL OR char_length(member_tag) BETWEEN 1 AND 40);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversations_description_check') THEN
    ALTER TABLE public.conversations
      ADD CONSTRAINT conversations_description_check
      CHECK (description IS NULL OR char_length(description) <= 500);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversations_name_length_check') THEN
    -- NOT VALID: enforced for every new/updated row without failing on any
    -- legacy row that might have an odd name.
    ALTER TABLE public.conversations
      ADD CONSTRAINT conversations_name_length_check
      CHECK (name IS NULL OR char_length(name) BETWEEN 1 AND 100) NOT VALID;
  END IF;
END $$;

-- Existing groups: the creator becomes admin; a group whose creator no longer
-- exists gets its longest-standing member as owner and admin.
UPDATE public.conversation_participants cp
SET role = 'admin'
FROM public.conversations c
WHERE c.id = cp.conversation_id AND c.is_group AND c.created_by = cp.user_id AND cp.role <> 'admin';

WITH orphan AS (
  SELECT DISTINCT ON (c.id) c.id AS conversation_id, cp.user_id
  FROM public.conversations c
  JOIN public.conversation_participants cp ON cp.conversation_id = c.id
  WHERE c.is_group
    AND NOT EXISTS (
      SELECT 1 FROM public.conversation_participants a
      WHERE a.conversation_id = c.id AND a.role = 'admin'
    )
  ORDER BY c.id, cp.created_at, cp.id
), promoted AS (
  UPDATE public.conversation_participants cp
  SET role = 'admin'
  FROM orphan o
  WHERE cp.conversation_id = o.conversation_id AND cp.user_id = o.user_id
  RETURNING cp.conversation_id, cp.user_id
)
UPDATE public.conversations c
SET created_by = p.user_id
FROM promoted p
WHERE c.id = p.conversation_id AND c.created_by IS NULL;

-- ---------------------------------------------------------------------
-- 2. Permission helpers (SECURITY DEFINER: they read the tables whose own
--    policies call them, so they must not re-enter RLS)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_group_conversation(_conversation_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT is_group FROM public.conversations WHERE id = _conversation_id), false)
$$;

CREATE OR REPLACE FUNCTION public.is_group_admin(_conversation_id uuid, _user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.conversation_participants cp
    JOIN public.conversations c ON c.id = cp.conversation_id
    WHERE cp.conversation_id = _conversation_id
      AND cp.user_id = _user_id
      AND cp.role = 'admin'
      AND c.is_group
  )
$$;

CREATE OR REPLACE FUNCTION public.conversation_has_participants(_conversation_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.conversation_participants WHERE conversation_id = _conversation_id)
$$;

CREATE OR REPLACE FUNCTION public.can_edit_group_info(_conversation_id uuid, _user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_group_admin(_conversation_id, _user_id)
      OR EXISTS (
        SELECT 1 FROM public.conversations c
        WHERE c.id = _conversation_id AND c.is_group AND c.members_can_edit_info
          AND public.is_conversation_participant(c.id, _user_id)
      )
$$;

CREATE OR REPLACE FUNCTION public.can_send_in_conversation(_conversation_id uuid, _user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_conversation_participant(_conversation_id, _user_id)
     AND (
       NOT public.is_group_conversation(_conversation_id)
       OR NOT coalesce((SELECT only_admins_can_send FROM public.conversations WHERE id = _conversation_id), false)
       OR public.is_group_admin(_conversation_id, _user_id)
     )
$$;

-- ---------------------------------------------------------------------
-- 3. Personal, private settings (mute / clear chat)
-- ---------------------------------------------------------------------
-- Kept out of conversation_participants on purpose: members can read each
-- other's participant rows (needed for roles and read receipts), and a
-- person's mute and clear-chat choices are nobody else's business.
CREATE TABLE IF NOT EXISTS public.conversation_member_prefs (
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  muted_until timestamptz,            -- NULL = not muted; 'infinity' = muted until switched back on
  cleared_at timestamptz,             -- messages up to this moment are hidden from THIS user only
  updated_at timestamptz DEFAULT now(),
  PRIMARY KEY (conversation_id, user_id)
);
ALTER TABLE public.conversation_member_prefs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read their own conversation settings" ON public.conversation_member_prefs;
CREATE POLICY "Users read their own conversation settings" ON public.conversation_member_prefs
  FOR SELECT USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Participants create their own conversation settings" ON public.conversation_member_prefs;
CREATE POLICY "Participants create their own conversation settings" ON public.conversation_member_prefs
  FOR INSERT WITH CHECK (user_id = auth.uid() AND public.is_conversation_participant(conversation_id, auth.uid()));
DROP POLICY IF EXISTS "Users update their own conversation settings" ON public.conversation_member_prefs;
CREATE POLICY "Users update their own conversation settings" ON public.conversation_member_prefs
  FOR UPDATE USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "Users delete their own conversation settings" ON public.conversation_member_prefs;
CREATE POLICY "Users delete their own conversation settings" ON public.conversation_member_prefs
  FOR DELETE USING (user_id = auth.uid());

-- Clear chat: hide everything up to the cleared moment from this user only.
CREATE OR REPLACE FUNCTION public.message_visible_after_clear(_conversation_id uuid, _created_at timestamptz, _user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.conversation_member_prefs p
    WHERE p.conversation_id = _conversation_id AND p.user_id = _user_id
      AND p.cleared_at IS NOT NULL AND _created_at <= p.cleared_at
  )
$$;

DROP POLICY IF EXISTS "Participants can view messages not hidden by them" ON public.messages;
DROP POLICY IF EXISTS "Participants can view their visible messages" ON public.messages;
CREATE POLICY "Participants can view their visible messages" ON public.messages
  FOR SELECT USING (
    public.is_conversation_participant(conversation_id, auth.uid())
    AND public.message_visible_after_clear(conversation_id, created_at, auth.uid())
    AND NOT EXISTS (
      SELECT 1 FROM public.message_user_deletions d
      WHERE d.message_id = messages.id AND d.user_id = auth.uid()
    )
  );

-- Who may post (group-level setting).
DROP POLICY IF EXISTS "Participants can send messages" ON public.messages;
CREATE POLICY "Participants can send messages" ON public.messages
  FOR INSERT WITH CHECK (
    auth.uid() = sender_id
    AND public.can_send_in_conversation(conversation_id, auth.uid())
  );

-- A muted recipient gets no "new message" notification. Done in the database
-- because the sender's browser inserts those notifications and must never need
-- to (or be able to) read other people's mute settings.
CREATE OR REPLACE FUNCTION public.suppress_muted_message_notifications()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.type = 'message' AND NEW.target_type = 'conversation' AND NEW.target_id IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM public.conversation_member_prefs p
       WHERE p.conversation_id = NEW.target_id AND p.user_id = NEW.user_id
         AND p.muted_until IS NOT NULL AND p.muted_until > now()
     ) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_suppress_muted_message_notifications ON public.notifications;
CREATE TRIGGER trg_suppress_muted_message_notifications
  BEFORE INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.suppress_muted_message_notifications();

-- ---------------------------------------------------------------------
-- 4. Starred messages (personal bookmarks)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.starred_messages (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  PRIMARY KEY (user_id, message_id)
);
CREATE INDEX IF NOT EXISTS idx_starred_messages_user ON public.starred_messages(user_id, created_at DESC);
ALTER TABLE public.starred_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users see only their own stars" ON public.starred_messages;
CREATE POLICY "Users see only their own stars" ON public.starred_messages
  FOR SELECT USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Users star messages they can access" ON public.starred_messages;
CREATE POLICY "Users star messages they can access" ON public.starred_messages
  FOR INSERT WITH CHECK (user_id = auth.uid() AND public.can_access_message(message_id, auth.uid()));
DROP POLICY IF EXISTS "Users remove their own stars" ON public.starred_messages;
CREATE POLICY "Users remove their own stars" ON public.starred_messages
  FOR DELETE USING (user_id = auth.uid());

-- ---------------------------------------------------------------------
-- 5. Membership rules (replace the earlier, looser policies)
-- ---------------------------------------------------------------------
-- Owner = conversations.created_by (always an admin). Rules:
--   add member        : the creator (during initial setup only) or a group admin
--   remove member     : admins may remove ordinary members; only the owner may
--                       remove another admin; nobody removes the owner
--   leave             : anyone, themselves
--   promote to admin  : any admin
--   remove admin role : only the owner (or an admin stepping down themselves)
--   owner's own role  : cannot be removed
-- 1:1 chats never gain participants and nobody can be removed from them.
DROP POLICY IF EXISTS "Members or conversation creator can add participants" ON public.conversation_participants;
DROP POLICY IF EXISTS "Creator or group admins can add participants" ON public.conversation_participants;
CREATE POLICY "Creator or group admins can add participants" ON public.conversation_participants
  FOR INSERT WITH CHECK (
    auth.uid() IS NOT NULL
    AND (
      -- Creator rights exist only while the conversation is being SET UP (it has
      -- no participants yet; the app inserts everyone in one statement).
      -- Afterwards, only a group admin may add people. Without this the creator
      -- of a private 1:1 could later add a third person to it.
      (public.is_conversation_creator(conversation_id, auth.uid())
        AND NOT public.conversation_has_participants(conversation_id))
      OR public.is_group_admin(conversation_id, auth.uid())
    )
  );

DROP POLICY IF EXISTS "Users can leave or be removed by the group creator" ON public.conversation_participants;
DROP POLICY IF EXISTS "Leave, or be removed by an authorised admin" ON public.conversation_participants;
CREATE POLICY "Leave, or be removed by an authorised admin" ON public.conversation_participants
  FOR DELETE USING (
    user_id = auth.uid()
    OR (
      public.is_group_admin(conversation_id, auth.uid())
      AND NOT public.is_conversation_creator(conversation_id, user_id)
      AND (
        NOT public.is_group_admin(conversation_id, user_id)
        OR public.is_conversation_creator(conversation_id, auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS "Group admins can manage member roles and tags" ON public.conversation_participants;
CREATE POLICY "Group admins can manage member roles and tags" ON public.conversation_participants
  FOR UPDATE USING (public.is_group_admin(conversation_id, auth.uid()))
  WITH CHECK (public.is_group_admin(conversation_id, auth.uid()));

-- Roles can't be self-assigned at insert time.
CREATE OR REPLACE FUNCTION public.participants_before_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE conv record;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  SELECT is_group, created_by INTO conv FROM public.conversations WHERE id = NEW.conversation_id;
  NEW.role := CASE WHEN coalesce(conv.is_group, false) AND NEW.user_id = conv.created_by THEN 'admin' ELSE 'member' END;
  NEW.member_tag := NULL;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_participants_before_insert ON public.conversation_participants;
CREATE TRIGGER trg_participants_before_insert
  BEFORE INSERT ON public.conversation_participants
  FOR EACH ROW EXECUTE FUNCTION public.participants_before_insert();

-- Guards what an UPDATE may change (the existing "update your own row" policy
-- exists for last_read_at / is_accepted and must never become a way to grant
-- yourself admin).
CREATE OR REPLACE FUNCTION public.participants_before_update()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  caller uuid := auth.uid();
  conv record;
  caller_is_owner boolean;
BEGIN
  IF caller IS NULL OR current_setting('app.group_internal', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF NEW.conversation_id <> OLD.conversation_id OR NEW.user_id <> OLD.user_id THEN
    RAISE EXCEPTION 'A membership cannot be moved' USING ERRCODE = '42501';
  END IF;

  SELECT is_group, created_by INTO conv FROM public.conversations WHERE id = OLD.conversation_id;

  IF caller <> OLD.user_id THEN
    IF NEW.last_read_at IS DISTINCT FROM OLD.last_read_at
       OR NEW.is_accepted IS DISTINCT FROM OLD.is_accepted
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'You can only change your own settings' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role OR NEW.member_tag IS DISTINCT FROM OLD.member_tag THEN
    IF NOT coalesce(conv.is_group, false) THEN
      RAISE EXCEPTION 'Roles and tags only apply to groups' USING ERRCODE = '42501';
    END IF;
    IF NOT public.is_group_admin(OLD.conversation_id, caller) THEN
      RAISE EXCEPTION 'Only group admins can change roles or tags' USING ERRCODE = '42501';
    END IF;
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      caller_is_owner := (conv.created_by = caller);
      IF OLD.user_id = conv.created_by THEN
        RAISE EXCEPTION 'The group owner is always an admin' USING ERRCODE = '42501';
      END IF;
      IF NEW.role = 'member' AND NOT (caller_is_owner OR caller = OLD.user_id) THEN
        RAISE EXCEPTION 'Only the group owner can remove admin rights' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_participants_before_update ON public.conversation_participants;
CREATE TRIGGER trg_participants_before_update
  BEFORE UPDATE ON public.conversation_participants
  FOR EACH ROW EXECUTE FUNCTION public.participants_before_update();

-- When someone leaves or is removed: if the OWNER left, or no admin remains,
-- hand the group over (existing admins first, otherwise the longest-standing
-- member). If nobody is left the group is simply empty: its history is
-- retained but no one can read it.
CREATE OR REPLACE FUNCTION public.participants_after_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE conv record; successor uuid;
BEGIN
  SELECT is_group, created_by INTO conv FROM public.conversations WHERE id = OLD.conversation_id;
  IF NOT FOUND OR NOT conv.is_group THEN RETURN OLD; END IF;

  IF conv.created_by = OLD.user_id
     OR NOT EXISTS (
       SELECT 1 FROM public.conversation_participants
       WHERE conversation_id = OLD.conversation_id AND role = 'admin'
     ) THEN
    SELECT user_id INTO successor
    FROM public.conversation_participants
    WHERE conversation_id = OLD.conversation_id
    ORDER BY (role = 'admin') DESC, created_at, id
    LIMIT 1;

    IF successor IS NOT NULL THEN
      PERFORM set_config('app.group_internal', 'on', true);
      UPDATE public.conversation_participants SET role = 'admin'
        WHERE conversation_id = OLD.conversation_id AND user_id = successor;
      UPDATE public.conversations SET created_by = successor WHERE id = OLD.conversation_id;
      PERFORM set_config('app.group_internal', 'off', true);
    END IF;
  END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS trg_participants_after_delete ON public.conversation_participants;
CREATE TRIGGER trg_participants_after_delete
  AFTER DELETE ON public.conversation_participants
  FOR EACH ROW EXECUTE FUNCTION public.participants_after_delete();

-- ---------------------------------------------------------------------
-- 6. Group details: who may edit what
-- ---------------------------------------------------------------------
DROP POLICY IF EXISTS "Group creator can update group details" ON public.conversations;
DROP POLICY IF EXISTS "Authorised members can update group details" ON public.conversations;
CREATE POLICY "Authorised members can update group details" ON public.conversations
  FOR UPDATE
  USING (public.is_group_conversation(id) AND public.can_edit_group_info(id, auth.uid()))
  WITH CHECK (public.is_group_conversation(id) AND public.can_edit_group_info(id, auth.uid()));

CREATE OR REPLACE FUNCTION public.conversations_before_update()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE caller uuid := auth.uid();
BEGIN
  IF caller IS NULL OR current_setting('app.group_internal', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF NEW.id <> OLD.id OR NEW.is_group <> OLD.is_group OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'A conversation''s type and ownership cannot be changed directly' USING ERRCODE = '42501';
  END IF;

  IF NEW.only_admins_can_send IS DISTINCT FROM OLD.only_admins_can_send
     OR NEW.members_can_edit_info IS DISTINCT FROM OLD.members_can_edit_info THEN
    IF NOT public.is_group_admin(OLD.id, caller) THEN
      RAISE EXCEPTION 'Only group admins can change group permissions' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.name IS DISTINCT FROM OLD.name
     OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.avatar_url IS DISTINCT FROM OLD.avatar_url THEN
    IF NOT public.can_edit_group_info(OLD.id, caller) THEN
      RAISE EXCEPTION 'You do not have permission to edit this group' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_conversations_before_update ON public.conversations;
CREATE TRIGGER trg_conversations_before_update
  BEFORE UPDATE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.conversations_before_update();

-- ---------------------------------------------------------------------
-- 7. Activity history (written ONLY by the database, readable by admins)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.group_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN (
    'group_created', 'member_added', 'member_removed', 'member_left',
    'admin_promoted', 'admin_demoted', 'tag_changed',
    'name_changed', 'description_changed', 'avatar_changed', 'settings_changed'
  )),
  target_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_group_events_conversation ON public.group_events (conversation_id, created_at DESC);
ALTER TABLE public.group_events ENABLE ROW LEVEL SECURITY;

-- No INSERT / UPDATE / DELETE policies: nobody can forge or erase history from
-- the client. The triggers below (SECURITY DEFINER) are the only writers.
DROP POLICY IF EXISTS "Group admins can read the activity history" ON public.group_events;
CREATE POLICY "Group admins can read the activity history" ON public.group_events
  FOR SELECT USING (public.is_group_admin(conversation_id, auth.uid()));

CREATE OR REPLACE FUNCTION public.record_group_event(_conversation_id uuid, _type text, _target uuid, _meta jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.group_events (conversation_id, actor_id, event_type, target_user_id, metadata)
  VALUES (_conversation_id, auth.uid(), _type, _target, coalesce(_meta, '{}'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION public.log_conversation_created()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.is_group THEN
    INSERT INTO public.group_events (conversation_id, actor_id, event_type, metadata)
    VALUES (NEW.id, NEW.created_by, 'group_created', jsonb_build_object('name', NEW.name));
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_log_conversation_created ON public.conversations;
CREATE TRIGGER trg_log_conversation_created
  AFTER INSERT ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.log_conversation_created();

CREATE OR REPLACE FUNCTION public.log_conversation_changed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT NEW.is_group THEN RETURN NEW; END IF;
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    PERFORM public.record_group_event(NEW.id, 'name_changed', NULL, jsonb_build_object('from', OLD.name, 'to', NEW.name));
  END IF;
  IF NEW.description IS DISTINCT FROM OLD.description THEN
    PERFORM public.record_group_event(NEW.id, 'description_changed', NULL, '{}'::jsonb);
  END IF;
  IF NEW.avatar_url IS DISTINCT FROM OLD.avatar_url THEN
    PERFORM public.record_group_event(NEW.id, 'avatar_changed', NULL, '{}'::jsonb);
  END IF;
  IF NEW.only_admins_can_send IS DISTINCT FROM OLD.only_admins_can_send
     OR NEW.members_can_edit_info IS DISTINCT FROM OLD.members_can_edit_info THEN
    PERFORM public.record_group_event(NEW.id, 'settings_changed', NULL, jsonb_build_object(
      'only_admins_can_send', NEW.only_admins_can_send, 'members_can_edit_info', NEW.members_can_edit_info));
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_log_conversation_changed ON public.conversations;
CREATE TRIGGER trg_log_conversation_changed
  AFTER UPDATE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.log_conversation_changed();

CREATE OR REPLACE FUNCTION public.log_participant_added()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE conv record;
BEGIN
  SELECT is_group, created_by INTO conv FROM public.conversations WHERE id = NEW.conversation_id;
  IF conv.is_group AND NEW.user_id IS DISTINCT FROM conv.created_by THEN
    PERFORM public.record_group_event(NEW.conversation_id, 'member_added', NEW.user_id, '{}'::jsonb);
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_log_participant_added ON public.conversation_participants;
CREATE TRIGGER trg_log_participant_added
  AFTER INSERT ON public.conversation_participants
  FOR EACH ROW EXECUTE FUNCTION public.log_participant_added();

CREATE OR REPLACE FUNCTION public.log_participant_removed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_group_conversation(OLD.conversation_id) THEN
    PERFORM public.record_group_event(
      OLD.conversation_id,
      CASE WHEN auth.uid() IS NOT DISTINCT FROM OLD.user_id THEN 'member_left' ELSE 'member_removed' END,
      OLD.user_id, '{}'::jsonb);
  END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS trg_log_participant_removed ON public.conversation_participants;
CREATE TRIGGER trg_log_participant_removed
  AFTER DELETE ON public.conversation_participants
  FOR EACH ROW EXECUTE FUNCTION public.log_participant_removed();

CREATE OR REPLACE FUNCTION public.log_participant_changed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_group_conversation(NEW.conversation_id) THEN RETURN NEW; END IF;
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    PERFORM public.record_group_event(NEW.conversation_id,
      CASE WHEN NEW.role = 'admin' THEN 'admin_promoted' ELSE 'admin_demoted' END, NEW.user_id, '{}'::jsonb);
  END IF;
  IF NEW.member_tag IS DISTINCT FROM OLD.member_tag THEN
    PERFORM public.record_group_event(NEW.conversation_id, 'tag_changed', NEW.user_id,
      jsonb_build_object('tag', NEW.member_tag));
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_log_participant_changed ON public.conversation_participants;
CREATE TRIGGER trg_log_participant_changed
  AFTER UPDATE ON public.conversation_participants
  FOR EACH ROW EXECUTE FUNCTION public.log_participant_changed();

-- ---------------------------------------------------------------------
-- 8. Storage usage (an ESTIMATE: it adds up the sizes declared when files
--    were sent, and only counts messages the caller can see)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.group_storage_usage(_conversation_id uuid)
RETURNS TABLE (kind text, items bigint, bytes bigint)
LANGUAGE sql STABLE
AS $$
  -- SECURITY INVOKER: row-level security decides which messages are counted.
  SELECT m.attachment_type, count(*)::bigint, coalesce(sum(m.attachment_size), 0)::bigint
  FROM public.messages m
  WHERE m.conversation_id = _conversation_id
    AND m.attachment_url IS NOT NULL
    AND NOT m.is_deleted
  GROUP BY m.attachment_type
$$;
GRANT EXECUTE ON FUNCTION public.group_storage_usage(uuid) TO authenticated;

-- ---------------------------------------------------------------------
-- 9. Reporting a group through the existing moderation table
-- ---------------------------------------------------------------------
DO $$
DECLARE c record;
BEGIN
  IF to_regclass('public.content_reports') IS NOT NULL THEN
    FOR c IN
      SELECT conname FROM pg_constraint
      WHERE conrelid = 'public.content_reports'::regclass AND contype = 'c'
        AND pg_get_constraintdef(oid) ILIKE '%content_type%'
    LOOP
      EXECUTE format('ALTER TABLE public.content_reports DROP CONSTRAINT %I', c.conname);
    END LOOP;
    ALTER TABLE public.content_reports
      ADD CONSTRAINT content_reports_content_type_check
      CHECK (content_type IN ('post', 'short', 'comment', 'story', 'job', 'startup', 'group'));
  END IF;
END $$;

-- You can only report a group you belong to (content_id = the conversation).
CREATE OR REPLACE FUNCTION public.validate_group_report()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.content_type = 'group' AND auth.uid() IS NOT NULL THEN
    IF NOT (public.is_group_conversation(NEW.content_id)
            AND public.is_conversation_participant(NEW.content_id, auth.uid())) THEN
      RAISE EXCEPTION 'You can only report a group you are a member of' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DO $$
BEGIN
  IF to_regclass('public.content_reports') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_validate_group_report ON public.content_reports;
    CREATE TRIGGER trg_validate_group_report
      BEFORE INSERT ON public.content_reports
      FOR EACH ROW EXECUTE FUNCTION public.validate_group_report();
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 10. Clear chat, on the SERVER's clock
-- ---------------------------------------------------------------------
-- cleared_at is compared with messages.created_at (also server time). Taking it
-- from the browser would let a wrong laptop clock either fail to clear old
-- messages or hide new ones. SECURITY INVOKER: RLS still limits this to the
-- caller's own settings row in a conversation they belong to.
CREATE OR REPLACE FUNCTION public.clear_conversation(_conversation_id uuid)
RETURNS void
LANGUAGE sql
AS $$
  INSERT INTO public.conversation_member_prefs (conversation_id, user_id, cleared_at)
  SELECT _conversation_id, auth.uid(), now()
  WHERE public.is_conversation_participant(_conversation_id, auth.uid())
  ON CONFLICT (conversation_id, user_id)
  DO UPDATE SET cleared_at = now(), updated_at = now();
$$;
GRANT EXECUTE ON FUNCTION public.clear_conversation(uuid) TO authenticated;
