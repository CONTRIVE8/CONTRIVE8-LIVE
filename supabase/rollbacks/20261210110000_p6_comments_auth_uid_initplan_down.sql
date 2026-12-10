-- Rollback for P6 comments auth.uid() optimization.
-- Restores direct auth.uid() calls without changing policy semantics.

ALTER POLICY "Admins can delete learning comments"
ON public.comments
USING (
  target_type = 'learning'::text
  AND learning_is_admin(auth.uid())
);

ALTER POLICY "Users can delete own comments"
ON public.comments
USING (auth.uid() = user_id);

ALTER POLICY "Users can delete their own comments"
ON public.comments
USING (auth.uid() = user_id);

ALTER POLICY "Authenticated users can comment"
ON public.comments
WITH CHECK (auth.uid() = user_id);

ALTER POLICY "Suspended or maintenance: no new content"
ON public.comments
WITH CHECK (
  NOT is_banned_user(user_id)
  AND (
    NOT platform_flag('maintenance_mode'::text)
    OR COALESCE(
      has_role(auth.uid(), 'admin'::app_role),
      false
    )
  )
);

ALTER POLICY "Moderated content is hidden"
ON public.comments
USING (
  moderation_status = 'none'::text
  OR has_role(auth.uid(), 'admin'::app_role)
  OR (
    moderation_status = 'hidden'::text
    AND user_id = auth.uid()
  )
);

ALTER POLICY "Authors edit their own story comments"
ON public.comments
USING (
  target_type = 'story'::text
  AND user_id = auth.uid()
)
WITH CHECK (
  target_type = 'story'::text
  AND user_id = auth.uid()
);

ALTER POLICY "Users can update own comments"
ON public.comments
USING (auth.uid() = user_id);
