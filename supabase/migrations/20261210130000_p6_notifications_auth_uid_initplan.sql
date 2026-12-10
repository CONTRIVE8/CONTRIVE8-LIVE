-- CONTRIVE8 Phase 2, P6 batch 3: optimize auth.uid() in notifications RLS.
-- Only auth.uid() evaluation is changed.
-- Policy names, commands, roles, permissive mode and authorization logic are preserved.

ALTER POLICY "Users can delete own notifications"
ON public.notifications
USING ((SELECT auth.uid()) = user_id);

ALTER POLICY "Users create notifications as themselves"
ON public.notifications
WITH CHECK (
  (actor_id = (SELECT auth.uid()))
  AND (type <> ALL (ARRAY['feedback_reply'::text, 'admin_notice'::text, 'broadcast'::text, 'like'::text]))
);

ALTER POLICY "Users can view own notifications"
ON public.notifications
USING ((SELECT auth.uid()) = user_id);

ALTER POLICY "Users can update own notifications"
ON public.notifications
USING ((SELECT auth.uid()) = user_id)
WITH CHECK ((SELECT auth.uid()) = user_id);
