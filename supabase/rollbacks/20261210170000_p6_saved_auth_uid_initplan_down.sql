-- Rollback for P6 batch 6: saved RLS auth.uid() optimization.

ALTER POLICY "Users can unsave their posts"
ON public.saved_posts
USING (auth.uid() = user_id);

ALTER POLICY "Authenticated users can save posts"
ON public.saved_posts
WITH CHECK (auth.uid() = user_id);

ALTER POLICY "Users can view their own saved posts"
ON public.saved_posts
USING (auth.uid() = user_id);

ALTER POLICY "own collections delete"
ON public.saved_collections
USING (user_id = auth.uid());

ALTER POLICY "own collections add"
ON public.saved_collections
WITH CHECK (user_id = auth.uid());

ALTER POLICY "own collections read"
ON public.saved_collections
USING (user_id = auth.uid());

ALTER POLICY "own collections rename"
ON public.saved_collections
USING (user_id = auth.uid())
WITH CHECK (user_id = auth.uid());

ALTER POLICY "own collection items delete"
ON public.saved_collection_items
USING (user_id = auth.uid());

ALTER POLICY "own collection items add"
ON public.saved_collection_items
WITH CHECK (
  (user_id = auth.uid())
  AND (EXISTS (
    SELECT 1 FROM saved_collections c
    WHERE c.id = saved_collection_items.collection_id
      AND c.user_id = auth.uid()
  ))
  AND (EXISTS (
    SELECT 1 FROM saved_posts s
    WHERE s.id = saved_collection_items.saved_id
      AND s.user_id = auth.uid()
  ))
);

ALTER POLICY "own collection items read"
ON public.saved_collection_items
USING (user_id = auth.uid());
