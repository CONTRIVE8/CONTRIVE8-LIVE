-- Unified likes / saves / comments for Home and SeedShorts, plus Saved collections.
--
-- ROOT CAUSE. SeedShorts shows two kinds of item: rows of `shorts`, and video rows of `posts` (the same video also appears in Home).
-- The SeedShorts player recorded every like, save and comment as target_type = 'short', even when the item was a video POST.
-- So for such a video: the like/save was filed under the wrong type + the post's id. Home (which reads 'post') never saw it, the post's
-- like counter was never bumped (the counter trigger updated the `shorts` table, where that id does not exist), and Saved Content
-- looked the id up in `shorts`, found nothing and dropped it.
-- The app now files interactions under the item's real type. This migration (1) repairs rows already filed wrongly and (2) makes the
-- database itself correct any client that still sends the wrong type. Backward compatible and idempotent; nothing is deleted except a
-- duplicate like/save that the person already has under the correct type.

-- 1. The database decides the real type of an id: an id that is a video POST (and not a short) is a 'post'.
CREATE OR REPLACE FUNCTION public.normalize_content_target() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.target_type = 'short'
     AND NOT EXISTS (SELECT 1 FROM public.shorts s WHERE s.id = NEW.target_id)
     AND EXISTS (SELECT 1 FROM public.posts p WHERE p.id = NEW.target_id) THEN
    NEW.target_type := 'post';
  END IF;
  RETURN NEW;
END $$;
-- named so they run BEFORE the counter / notification triggers (alphabetical order among BEFORE triggers is not relied on: they are BEFORE, the counters are AFTER)
DROP TRIGGER IF EXISTS trg_normalize_target ON public.likes;
CREATE TRIGGER trg_normalize_target BEFORE INSERT ON public.likes FOR EACH ROW EXECUTE FUNCTION public.normalize_content_target();
DROP TRIGGER IF EXISTS trg_normalize_target ON public.saved_posts;
CREATE TRIGGER trg_normalize_target BEFORE INSERT ON public.saved_posts FOR EACH ROW EXECUTE FUNCTION public.normalize_content_target();
DROP TRIGGER IF EXISTS trg_normalize_target ON public.comments;
CREATE TRIGGER trg_normalize_target BEFORE INSERT ON public.comments FOR EACH ROW EXECUTE FUNCTION public.normalize_content_target();

-- 2. Repair what is already filed under the wrong type.
-- (The affected posts are remembered first: a data-modifying CTE's changes are not visible to the statement that follows it, so counters are recomputed in a separate statement.)
DROP TABLE IF EXISTS pg_temp._misfiled_posts;
CREATE TEMP TABLE _misfiled_posts AS
SELECT DISTINCT x.target_id AS id FROM (
  SELECT target_id FROM public.likes WHERE target_type = 'short'
  UNION ALL SELECT target_id FROM public.comments WHERE target_type = 'short'
) x
WHERE NOT EXISTS (SELECT 1 FROM public.shorts s WHERE s.id = x.target_id)
  AND EXISTS (SELECT 1 FROM public.posts p WHERE p.id = x.target_id);

-- likes: drop a duplicate the person already has under the right type, retype the rest
DELETE FROM public.likes l
WHERE l.target_type = 'short' AND l.target_id IN (SELECT id FROM _misfiled_posts)
  AND EXISTS (SELECT 1 FROM public.likes x WHERE x.user_id = l.user_id AND x.target_type = 'post' AND x.target_id = l.target_id);
UPDATE public.likes l SET target_type = 'post'
WHERE l.target_type = 'short' AND l.target_id IN (SELECT id FROM _misfiled_posts);

-- saved items
DELETE FROM public.saved_posts s
WHERE s.target_type = 'short'
  AND NOT EXISTS (SELECT 1 FROM public.shorts x WHERE x.id = s.target_id)
  AND EXISTS (SELECT 1 FROM public.posts p WHERE p.id = s.target_id)
  AND EXISTS (SELECT 1 FROM public.saved_posts x WHERE x.user_id = s.user_id AND x.target_type = 'post' AND x.target_id = s.target_id);
UPDATE public.saved_posts s SET target_type = 'post'
WHERE s.target_type = 'short'
  AND NOT EXISTS (SELECT 1 FROM public.shorts x WHERE x.id = s.target_id)
  AND EXISTS (SELECT 1 FROM public.posts p WHERE p.id = s.target_id);

-- comments
UPDATE public.comments c SET target_type = 'post'
WHERE c.target_type = 'short' AND c.target_id IN (SELECT id FROM _misfiled_posts);

-- counters of the affected posts, recomputed from the real rows
UPDATE public.posts p SET
  likes_count    = (SELECT count(*) FROM public.likes x WHERE x.target_type = 'post' AND x.target_id = p.id),
  comments_count = (SELECT count(*) FROM public.comments x WHERE x.target_type = 'post' AND x.target_id = p.id)
WHERE p.id IN (SELECT id FROM _misfiled_posts);
DROP TABLE IF EXISTS pg_temp._misfiled_posts;

-- 3. Saved collections (Instagram-style). A collection holds REFERENCES to the person's own saved rows; nothing is copied.
CREATE TABLE IF NOT EXISTS public.saved_collections (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS saved_collections_user_name_idx ON public.saved_collections (user_id, lower(btrim(name)));

CREATE TABLE IF NOT EXISTS public.saved_collection_items (
  collection_id uuid NOT NULL REFERENCES public.saved_collections(id) ON DELETE CASCADE,
  saved_id      uuid NOT NULL REFERENCES public.saved_posts(id) ON DELETE CASCADE,   -- unsaving removes it from every collection
  user_id       uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_id, saved_id)
);
CREATE INDEX IF NOT EXISTS saved_collection_items_saved_idx ON public.saved_collection_items (saved_id);

CREATE OR REPLACE FUNCTION public.limit_saved_collections() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (SELECT count(*) FROM public.saved_collections WHERE user_id = NEW.user_id) >= 50 THEN
    RAISE EXCEPTION 'You can have up to 50 collections' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_limit_saved_collections ON public.saved_collections;
CREATE TRIGGER trg_limit_saved_collections BEFORE INSERT ON public.saved_collections FOR EACH ROW EXECUTE FUNCTION public.limit_saved_collections();

ALTER TABLE public.saved_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_collection_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "own collections read" ON public.saved_collections;
DROP POLICY IF EXISTS "own collections add" ON public.saved_collections;
DROP POLICY IF EXISTS "own collections rename" ON public.saved_collections;
DROP POLICY IF EXISTS "own collections delete" ON public.saved_collections;
CREATE POLICY "own collections read"   ON public.saved_collections FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "own collections add"    ON public.saved_collections FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY "own collections rename" ON public.saved_collections FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own collections delete" ON public.saved_collections FOR DELETE TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS "own collection items read" ON public.saved_collection_items;
DROP POLICY IF EXISTS "own collection items add" ON public.saved_collection_items;
DROP POLICY IF EXISTS "own collection items delete" ON public.saved_collection_items;
CREATE POLICY "own collection items read" ON public.saved_collection_items FOR SELECT TO authenticated USING (user_id = auth.uid());
-- only YOUR saved item into YOUR collection
CREATE POLICY "own collection items add" ON public.saved_collection_items FOR INSERT TO authenticated WITH CHECK (
  user_id = auth.uid()
  AND EXISTS (SELECT 1 FROM public.saved_collections c WHERE c.id = collection_id AND c.user_id = auth.uid())
  AND EXISTS (SELECT 1 FROM public.saved_posts s WHERE s.id = saved_id AND s.user_id = auth.uid()));
CREATE POLICY "own collection items delete" ON public.saved_collection_items FOR DELETE TO authenticated USING (user_id = auth.uid());

REVOKE ALL ON public.saved_collections, public.saved_collection_items FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.saved_collections TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.saved_collection_items TO authenticated;
