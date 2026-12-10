-- CONTRIVE8 Phase 2, P6 batch 2: optimize auth.uid() in likes RLS.
-- Only auth.uid() evaluation is changed.
-- Policy names, commands, roles, permissive mode and authorization logic are preserved.
-- "Anyone can view likes" is untouched: it contains no auth.uid() call.

ALTER POLICY "Users can unlike"
ON public.likes
USING ((SELECT auth.uid()) = user_id);

ALTER POLICY "Authenticated users can like"
ON public.likes
WITH CHECK ((SELECT auth.uid()) = user_id);
