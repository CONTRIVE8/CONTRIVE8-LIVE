-- CONTRIVE8 Phase 2, P6 batch 6: optimize auth.uid() in Saved RLS.
-- Covers saved_posts (3), saved_collections (4), saved_collection_items (3).
-- Only auth.uid() evaluation is changed.
-- Policy names, commands, roles, permissive mode and logic are preserved exactly.

-- saved_posts
ALTER POLICY "Users can unsave their posts"
ON public.saved_posts
USING ((SELECT auth.uid()) = user_id);

ALTER POLICY "Authenticated users can save posts"
ON public.saved_posts
WITH CHECK ((SELECT auth.uid()) = user_id);

ALTER POLICY "Users can view their own saved posts"
ON public.saved_posts
USING ((SELECT auth.uid()) = user_id);

-- saved_collections
ALTER POLICY "own collections delete"
ON public.saved_collections
USING (user_id = (SELECT auth.uid()));

ALTER POLICY "own collections add"
ON public.saved_collections
WITH CHECK (user_id = (SELECT auth.uid()));

ALTER POLICY "own collections read"
ON public.saved_collections
USING (user_id = (SELECT auth.uid()));

ALTER POLICY "own collections rename"
ON public.saved_collections
USING (user_id = (SELECT auth.uid()))
WITH CHECK (user_id = (SELECT auth.uid()));

-- saved_collection_items
ALTER POLICY "own collection items delete"
ON public.saved_collection_items
USING (user_id = (SELECT auth.uid()));

ALTER POLICY "own collection items add"
ON public.saved_collection_items
WITH CHECK (
  (user_id = (SELECT auth.uid()))
  AND (EXISTS (
    SELECT 1 FROM saved_collections c
    WHERE c.id = saved_collection_items.collection_id
      AND c.user_id = (SELECT auth.uid())
  ))
  AND (EXISTS (
    SELECT 1 FROM saved_posts s
    WHERE s.id = saved_collection_items.saved_id
      AND s.user_id = (SELECT auth.uid())
  ))
);

ALTER POLICY "own collection items read"
ON public.saved_collection_items
USING (user_id = (SELECT auth.uid()));
