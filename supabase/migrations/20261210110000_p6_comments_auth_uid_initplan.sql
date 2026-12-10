-- CONTRIVE8 Phase 2, P6 batch 1: optimize auth.uid() in comments RLS.
-- Only auth.uid() evaluation is changed.
-- Policy names, commands, roles, permissive/restrictive mode and authorization logic are preserved.

ALTER POLICY "Admins can delete learning comments"
ON public.comments
USING (
  target_type = 'learning'::text
  AND learning_is_admin((SELECT auth.uid()))
);

ALTER POLICY "Users can delete own comments"
ON public.comments
USING ((SELECT auth.uid()) = user_id);

ALTER POLICY "Users can delete their own comments"
ON public.comments
USING ((SELECT auth.uid()) = user_id);

ALTER POLICY "Authenticated users can comment"
ON public.comments
WITH CHECK ((SELECT auth.uid()) = user_id);

ALTER POLICY "Suspended or maintenance: no new content"
ON public.comments
WITH CHECK (
  NOT is_banned_user(user_id)
  AND (
    NOT platform_flag('maintenance_mode'::text)
    OR COALESCE(
      has_role((SELECT auth.uid()), 'admin'::app_role),
      false
    )
  )
);

ALTER POLICY "Moderated content is hidden"
ON public.comments
USING (
  moderation_status = 'none'::text
  OR has_role((SELECT auth.uid()), 'admin'::app_role)
  OR (
    moderation_status = 'hidden'::text
    AND user_id = (SELECT auth.uid())
  )
);

ALTER POLICY "Authors edit their own story comments"
ON public.comments
USING (
  target_type = 'story'::text
  AND user_id = (SELECT auth.uid())
)
WITH CHECK (
  target_type = 'story'::text
  AND user_id = (SELECT auth.uid())
);

ALTER POLICY "Users can update own comments"
ON public.comments
USING ((SELECT auth.uid()) = user_id);
