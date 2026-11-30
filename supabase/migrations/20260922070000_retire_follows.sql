-- Phase 4: the Follow model is retired. CONTRIVER is connections-only (request -> accepted).
--
-- The `follows` table is NOT dropped and no row is deleted. Instead it is closed:
--   * nobody can create new follows through the API any more (no INSERT, even by a signed-in user)
--   * the follow graph is no longer public: you can see only the rows you are part of
--   * you can still delete your own rows (clean-up)
-- Nothing in the app reads or writes `follows` any more (verified), and no database function uses it.
-- Safe to re-run.
--
-- ROLLBACK (re-opens following; only if you really want it back):
--   DROP POLICY IF EXISTS "Users can see their own follow rows" ON public.follows;
--   CREATE POLICY "Anyone can view follows" ON public.follows FOR SELECT USING (true);
--   CREATE POLICY "Authenticated users can follow" ON public.follows FOR INSERT WITH CHECK (auth.uid() = follower_id);
--   GRANT SELECT, INSERT ON public.follows TO authenticated; GRANT SELECT ON public.follows TO anon;

DROP POLICY IF EXISTS "Authenticated users can follow" ON public.follows;
DROP POLICY IF EXISTS "Anyone can view follows" ON public.follows;

DROP POLICY IF EXISTS "Users can see their own follow rows" ON public.follows;
CREATE POLICY "Users can see their own follow rows" ON public.follows
  FOR SELECT USING (auth.uid() = follower_id OR auth.uid() = following_id);
-- "Users can unfollow" (DELETE own rows) is left as it is.

-- Belt and braces: even if a policy were ever added back by mistake, the privileges still say no.
REVOKE ALL ON public.follows FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON public.follows FROM authenticated;
GRANT SELECT, DELETE ON public.follows TO authenticated;

COMMENT ON TABLE public.follows IS 'RETIRED. CONTRIVER uses connections only. Rows are kept for history; no new rows can be created.';
