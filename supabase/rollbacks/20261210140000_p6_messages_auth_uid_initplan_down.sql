-- Rollback for P6 messages auth.uid() optimization.
-- Restores the exact original direct auth.uid() expressions.

ALTER POLICY "Participants can send messages"
ON public.messages
WITH CHECK (
  (auth.uid() = sender_id)
  AND can_send_in_conversation(conversation_id, auth.uid())
);

ALTER POLICY "Suspended or maintenance: no new content"
ON public.messages
WITH CHECK (
  (NOT is_banned_user(sender_id))
  AND (
    (NOT platform_flag('maintenance_mode'::text))
    OR COALESCE(has_role(auth.uid(), 'admin'::app_role), false)
  )
);

ALTER POLICY "Participants can view their visible messages"
ON public.messages
USING (
  is_conversation_participant(conversation_id, auth.uid())
  AND message_visible_after_clear(conversation_id, created_at, auth.uid())
  AND (NOT (EXISTS (
    SELECT 1
    FROM message_user_deletions d
    WHERE d.message_id = messages.id
      AND d.user_id = auth.uid()
  )))
);

ALTER POLICY "Participants can update messages"
ON public.messages
USING (is_conversation_participant(conversation_id, auth.uid()))
WITH CHECK ((sender_id = auth.uid()) OR (is_read = true));
