-- Rollback for P6 notifications auth.uid() optimization.
-- Restores direct auth.uid() calls without changing policy semantics.

ALTER POLICY "Users can delete own notifications"
ON public.notifications
USING (auth.uid() = user_id);

ALTER POLICY "Users create notifications as themselves"
ON public.notifications
WITH CHECK (
  (actor_id = auth.uid())
  AND (type <> ALL (ARRAY['feedback_reply'::text, 'admin_notice'::text, 'broadcast'::text, 'like'::text]))
);

ALTER POLICY "Users can view own notifications"
ON public.notifications
USING (auth.uid() = user_id);

ALTER POLICY "Users can update own notifications"
ON public.notifications
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);
