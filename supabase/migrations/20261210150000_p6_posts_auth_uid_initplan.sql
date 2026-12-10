-- CONTRIVE8 Phase 2, P6 batch 5: optimize auth.uid() in posts RLS.
-- Only auth.uid() evaluation is changed.
-- Policy names, commands, roles, permissive/restrictive mode,
-- helper functions and authorization logic are preserved.

ALTER POLICY "Users can delete their own posts"
ON public.posts
USING ((SELECT auth.uid()) = user_id);

ALTER POLICY "Suspended or maintenance: no new content"
ON public.posts
WITH CHECK (
  (NOT is_banned_user(user_id))
  AND (
    (NOT platform_flag('maintenance_mode'::text))
    OR COALESCE(
      has_role((SELECT auth.uid()), 'admin'::app_role),
      false
    )
  )
);

ALTER POLICY "Users can create their own posts"
ON public.posts
WITH CHECK ((SELECT auth.uid()) = user_id);

ALTER POLICY "Admins can view all posts"
ON public.posts
USING (
  has_role((SELECT auth.uid()), 'admin'::app_role)
);

ALTER POLICY "Moderated content is hidden"
ON public.posts
USING (
  (moderation_status = 'none'::text)
  OR has_role((SELECT auth.uid()), 'admin'::app_role)
  OR (
    (moderation_status = 'hidden'::text)
    AND (user_id = (SELECT auth.uid()))
  )
);

ALTER POLICY "Posts visible per visibility and profile privacy"
ON public.posts
USING (
  ((SELECT auth.uid()) = user_id)
  OR (
    (is_published = true)
    AND can_view_item(
      user_id,
      visibility,
      (SELECT auth.uid())
    )
  )
);

ALTER POLICY "Users can update their own posts"
ON public.posts
USING ((SELECT auth.uid()) = user_id);
