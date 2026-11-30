-- BUG FIX: the previous migration's new INSERT policy on
-- conversation_participants checked membership via an inline EXISTS
-- subquery against conversation_participants itself. Combined with the
-- pre-existing SELECT policy's own self-referencing EXISTS, Postgres
-- correctly detected this as infinite recursion (error 42P17) and
-- rejected every insert/select, breaking both new group creation and
-- regular 1:1 conversation lookups.
--
-- Fix: move the "is this user already a participant of this
-- conversation" check into a SECURITY DEFINER function. Such a function
-- runs with elevated privileges and does not re-trigger RLS when it
-- queries the table internally, which breaks the recursion.

CREATE OR REPLACE FUNCTION public.is_conversation_participant(_conversation_id uuid, _user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.conversation_participants
    WHERE conversation_id = _conversation_id AND user_id = _user_id
  );
$$;

-- Second landmine, same root cause: checking "is this user the creator of
-- conversation X" by selecting from public.conversations is itself
-- subject to that table's own SELECT policy ("Participants can view
-- conversations"), which requires the caller to already be a participant.
-- At the exact moment a brand-new conversation's first participant row is
-- being inserted, the creator is NOT a participant yet - so that inline
-- check would silently fail for the one case it exists to handle. A
-- SECURITY DEFINER function sidesteps this the same way as above.
CREATE OR REPLACE FUNCTION public.is_conversation_creator(_conversation_id uuid, _user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.conversations
    WHERE id = _conversation_id AND created_by = _user_id
  );
$$;

-- Re-point the existing SELECT policy at the function instead of an
-- inline self-referencing subquery.
DROP POLICY IF EXISTS "Users can view their participations" ON public.conversation_participants;

CREATE POLICY "Users can view their participations" ON public.conversation_participants
  FOR SELECT USING (
    user_id = auth.uid()
    OR public.is_conversation_participant(conversation_id, auth.uid())
  );

-- Re-point the group-messaging INSERT policy at the function too.
DROP POLICY IF EXISTS "Members or conversation creator can add participants" ON public.conversation_participants;

CREATE POLICY "Members or conversation creator can add participants" ON public.conversation_participants
  FOR INSERT WITH CHECK (
    auth.uid() IS NOT NULL
    AND (
      public.is_conversation_participant(conversation_id, auth.uid())
      OR public.is_conversation_creator(conversation_id, auth.uid())
    )
  );

-- Same consistency fix for the leave/remove-member policy.
DROP POLICY IF EXISTS "Users can leave or be removed by the group creator" ON public.conversation_participants;

CREATE POLICY "Users can leave or be removed by the group creator" ON public.conversation_participants
  FOR DELETE USING (
    user_id = auth.uid()
    OR public.is_conversation_creator(conversation_id, auth.uid())
  );
