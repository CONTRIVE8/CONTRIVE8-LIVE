-- Rollback for P6 posts auth.uid() optimization.
-- Restores direct auth.uid() calls without changing policy semantics.

ALTER POLICY "Users can delete their own posts"
ON public.posts
USING (auth.uid() = user_id);

ALTER POLICY "Suspended or maintenance: no new content"
ON public.posts
WITH CHECK (
  (NOT is_banned_user(user_id))
  AND (
    (NOT platform_flag('maintenance_mode'::text))
    OR COALESCE(
      has_role(auth.uid(), 'admin'::app_role),
      false
    )
  )
);

ALTER POLICY "Users can create their own posts"
ON public.posts
WITH CHECK (auth.uid() = user_id);

ALTER POLICY "Admins can view all posts"
ON public.posts
USING (
  has_role(auth.uid(), 'admin'::app_role)
);

ALTER POLICY "Moderated content is hidden"
ON public.posts
USING (
  (moderation_status = 'none'::text)
  OR has_role(auth.uid(), 'admin'::app_role)
  OR (
    (moderation_status = 'hidden'::text)
    AND (user_id = auth.uid())
  )
);

ALTER POLICY "Posts visible per visibility and profile privacy"
ON public.posts
USING (
  (auth.uid() = user_id)
  OR (
    (is_published = true)
    AND can_view_item(
      user_id,
      visibility,
      auth.uid()
    )
  )
);

ALTER POLICY "Users can update their own posts"
ON public.posts
USING (auth.uid() = user_id);
