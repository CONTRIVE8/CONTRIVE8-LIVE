-- Batch 3F: Forward, Delete for me, time-limited Delete for everyone.
-- Reuses the existing messages / conversation_participants architecture.

-- ---------------------------------------------------------------------
-- 1. Forwarding metadata
-- ---------------------------------------------------------------------
-- A forwarded message is a brand-new message in the destination
-- conversation (sent by the forwarder), carrying a reference to who
-- originally wrote the content so the UI can show attribution.
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS forwarded_from_sender_id UUID
    REFERENCES public.profiles(id) ON DELETE SET NULL;

-- ---------------------------------------------------------------------
-- 2. Delete for me (per-user hiding)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.message_user_deletions (
  message_id UUID NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_message_user_deletions_user
  ON public.message_user_deletions(user_id);

ALTER TABLE public.message_user_deletions ENABLE ROW LEVEL SECURITY;

-- SECURITY DEFINER so this check does not re-enter messages' RLS (which now
-- consults this very table) - avoids the recursion class of bug we hit with
-- conversation_participants.
CREATE OR REPLACE FUNCTION public.can_access_message(_message_id uuid, _user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.messages m
    JOIN public.conversation_participants cp
      ON cp.conversation_id = m.conversation_id
    WHERE m.id = _message_id AND cp.user_id = _user_id
  );
$$;

CREATE POLICY "Users can see their own message deletions" ON public.message_user_deletions
  FOR SELECT USING (user_id = auth.uid());

CREATE POLICY "Participants can hide a message for themselves" ON public.message_user_deletions
  FOR INSERT WITH CHECK (
    user_id = auth.uid()
    AND public.can_access_message(message_id, auth.uid())
  );

CREATE POLICY "Users can restore their own hidden messages" ON public.message_user_deletions
  FOR DELETE USING (user_id = auth.uid());

-- Hiding is enforced at the SELECT policy, so EVERYTHING that reads
-- messages (the thread, last-message previews, unread counts, reply
-- previews, realtime) stays consistent after a refresh or re-login,
-- without any client-side filtering. Other participants are unaffected.
DROP POLICY IF EXISTS "Participants can view messages" ON public.messages;

CREATE POLICY "Participants can view messages not hidden by them" ON public.messages
  FOR SELECT USING (
    public.is_conversation_participant(conversation_id, auth.uid())
    AND NOT EXISTS (
      SELECT 1 FROM public.message_user_deletions d
      WHERE d.message_id = messages.id AND d.user_id = auth.uid()
    )
  );

-- ---------------------------------------------------------------------
-- 3. Delete for everyone (unsend) - enforced in the database
-- ---------------------------------------------------------------------
-- The unsend window lives here, in ONE place. To change it, edit the
-- interval below and re-run this function definition (and update
-- UNSEND_WINDOW_MS in src/hooks/useMessages.ts so the UI hides the
-- option at the same moment).
CREATE OR REPLACE FUNCTION public.message_unsend_window()
RETURNS interval
LANGUAGE sql
IMMUTABLE
AS $$ SELECT interval '24 hours' $$;

-- Guards every UPDATE on messages. Closes the gap left by the earlier
-- policy (which only checked "sender OR is_read = true"):
--   * a non-sender may ONLY flip is_read;
--   * the sender may only unsend (soft-delete), inside the window, and the
--     content/attachment are wiped so the original is no longer retrievable;
--   * an unsent message can never be restored;
--   * messages cannot be edited (no edit-history model exists yet).
-- auth.uid() is NULL for trusted contexts (SQL editor / service role), which
-- are allowed through so admins can still repair data.
CREATE OR REPLACE FUNCTION public.guard_message_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.sender_id <> OLD.sender_id
     OR NEW.conversation_id <> OLD.conversation_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Message ownership and placement cannot be changed'
      USING ERRCODE = '42501';
  END IF;

  IF auth.uid() <> OLD.sender_id THEN
    IF NEW.content IS DISTINCT FROM OLD.content
       OR NEW.is_deleted IS DISTINCT FROM OLD.is_deleted
       OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url
       OR NEW.attachment_type IS DISTINCT FROM OLD.attachment_type
       OR NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
       OR NEW.forwarded_from_sender_id IS DISTINCT FROM OLD.forwarded_from_sender_id THEN
      RAISE EXCEPTION 'Only the sender can modify a message'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- From here on: the sender is updating their own message.
  IF OLD.is_deleted AND NOT NEW.is_deleted THEN
    RAISE EXCEPTION 'A deleted message cannot be restored'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.is_deleted AND NOT OLD.is_deleted THEN
    IF now() - OLD.created_at > public.message_unsend_window() THEN
      RAISE EXCEPTION 'The unsend window for this message has expired'
        USING ERRCODE = '42501';
    END IF;
    NEW.content := '';
    NEW.attachment_url := NULL;
    NEW.attachment_type := NULL;
  ELSIF NEW.is_deleted THEN
    NEW.content := '';
    NEW.attachment_url := NULL;
    NEW.attachment_type := NULL;
  ELSIF NEW.content IS DISTINCT FROM OLD.content THEN
    RAISE EXCEPTION 'Editing messages is not supported'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_message_update ON public.messages;
CREATE TRIGGER trg_guard_message_update
  BEFORE UPDATE ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.guard_message_update();

-- ---------------------------------------------------------------------
-- 4. Conversation ordering fix
-- ---------------------------------------------------------------------
-- The client used to bump conversations.updated_at after sending, but
-- non-creators have no UPDATE permission on conversations, so the bump was
-- silently rejected and recency ordering never worked. Do it in the
-- database instead (covers sends AND forwards).
CREATE OR REPLACE FUNCTION public.bump_conversation_on_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  UPDATE public.conversations
  SET updated_at = now()
  WHERE id = NEW.conversation_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_bump_conversation_on_message ON public.messages;
CREATE TRIGGER trg_bump_conversation_on_message
  AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.bump_conversation_on_message();
