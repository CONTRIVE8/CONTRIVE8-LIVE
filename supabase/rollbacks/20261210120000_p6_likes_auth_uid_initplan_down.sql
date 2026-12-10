-- Rollback for P6 likes auth.uid() optimization.
-- Restores direct auth.uid() calls without changing policy semantics.

ALTER POLICY "Users can unlike"
ON public.likes
USING (auth.uid() = user_id);

ALTER POLICY "Authenticated users can like"
ON public.likes
WITH CHECK (auth.uid() = user_id);
