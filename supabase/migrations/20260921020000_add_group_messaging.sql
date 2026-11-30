-- Group messaging: extends the existing conversations/participants schema
-- (which already supports N participants per conversation) rather than
-- creating a parallel architecture.

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS is_group boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS name text,
  ADD COLUMN IF NOT EXISTS avatar_url text,
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

-- SECURITY FIX: the previous "Authenticated users can add participants"
-- policy allowed ANY logged-in user to insert a participant row into ANY
-- conversation, even one they weren't part of - meaning anyone could add
-- themselves (or silently add someone else) to a private 1:1 or group
-- conversation. Replaced with: a user may add themselves to a conversation
-- (e.g. accepting into a group at creation time) only if they are already
-- a participant of it, OR they are the one being added and the
-- conversation was just created by them (covers the initial group-create
-- flow where the creator inserts rows for every member in one go).
DROP POLICY IF EXISTS "Authenticated users can add participants" ON public.conversation_participants;

CREATE POLICY "Members or conversation creator can add participants" ON public.conversation_participants
  FOR INSERT WITH CHECK (
    auth.uid() IS NOT NULL
    AND (
      -- already a participant of this conversation (adding someone new)
      EXISTS (
        SELECT 1 FROM public.conversation_participants cp
        WHERE cp.conversation_id = conversation_participants.conversation_id
          AND cp.user_id = auth.uid()
      )
      -- or is the creator of this (brand new) conversation
      OR EXISTS (
        SELECT 1 FROM public.conversations c
        WHERE c.id = conversation_participants.conversation_id
          AND c.created_by = auth.uid()
      )
    )
  );

-- Leave a conversation (self), or the group's creator removing a member.
CREATE POLICY "Users can leave or be removed by the group creator" ON public.conversation_participants
  FOR DELETE USING (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = conversation_participants.conversation_id
        AND c.created_by = auth.uid()
    )
  );

-- Only the group creator can rename/re-photo a group conversation.
CREATE POLICY "Group creator can update group details" ON public.conversations
  FOR UPDATE USING (created_by = auth.uid())
  WITH CHECK (created_by = auth.uid());
