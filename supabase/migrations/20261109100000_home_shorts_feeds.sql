-- HOME FEED + SEEDSHORTS: server-ranked, cursor-paginated discovery, per-person exposure memory, honest view counts, forge-proof counters.
-- Backward compatible and safe to re-run. Nothing is deleted. Existing posts, shorts, likes, comments, reposts and saves are untouched.
--
-- ROOT CAUSES this migration fixes
--   * Home and SeedShorts each downloaded EVERY published row in one unpaged query: no cursor, no ranking, no way to show "new since you looked".
--   * Nothing remembered what a person had already seen, so the same items came first on every visit.
--   * SeedShorts "views" were bumped from the browser (read, add one, write back). Row-level security only lets a creator update their own
--     row, so for every OTHER viewer the update silently did nothing: views never counted. It was also a race and trivially forgeable.
--   * A creator could write any number into likes_count / comments_count / shares_count / views_count of their own post or short.
--   * A post's media_url / a short's video_url could point anywhere (another person's file, or any website).
-- What this adds
--   1. content_exposure: one row per (person, item). Written ONLY by record_content_exposure() (idempotent, throttled, batch).
--   2. feed_page(kind, ...): ranked, keyset-paginated feed. SECURITY INVOKER, so the existing row-level security (profile privacy, published only)
--      decides what each viewer may see; the function cannot widen it.
--   3. feed_new_count(): how many eligible items appeared since the person last loaded the feed ("N new posts").
--   4. Counter guard: counters change only through the database's own triggers. Media guard: new media must live in the poster's own folder.
--   5. Indexes for the feed queries.

-- ---------------------------------------------------------------------------------------------------------------------
-- 0. Shape
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.posts ADD COLUMN IF NOT EXISTS views_count integer NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS posts_feed_idx        ON public.posts  (created_at DESC, id DESC) WHERE is_published;
CREATE INDEX IF NOT EXISTS posts_video_feed_idx  ON public.posts  (created_at DESC, id DESC) WHERE is_published AND content_type = 'video';
CREATE INDEX IF NOT EXISTS shorts_feed_idx       ON public.shorts (created_at DESC, id DESC) WHERE is_published;
CREATE INDEX IF NOT EXISTS posts_author_feed_idx ON public.posts  (user_id, created_at DESC) WHERE is_published;
CREATE INDEX IF NOT EXISTS reposts_post_recent_idx  ON public.reposts (original_post_id, created_at DESC)  WHERE original_post_id  IS NOT NULL;
CREATE INDEX IF NOT EXISTS reposts_short_recent_idx ON public.reposts (original_short_id, created_at DESC) WHERE original_short_id IS NOT NULL;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Exposure memory (what a person has been shown / has watched / has hidden)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.content_exposure (
  user_id       uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  target_type   text NOT NULL CHECK (target_type IN ('post', 'short')),
  target_id     uuid NOT NULL,
  seen_count    integer NOT NULL DEFAULT 0,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  viewed_at     timestamptz,                 -- a MEANINGFUL view (watched long enough), not just "was on screen"
  hidden_at     timestamptz,                 -- "Not interested"
  PRIMARY KEY (user_id, target_type, target_id)
);
CREATE INDEX IF NOT EXISTS content_exposure_recent_idx ON public.content_exposure (user_id, last_seen_at DESC);
ALTER TABLE public.content_exposure ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.content_exposure FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.content_exposure TO authenticated;          -- own rows only (policy); there is NO write grant: writes go through the function
GRANT ALL ON public.content_exposure TO service_role;
DROP POLICY IF EXISTS "Own exposure is readable" ON public.content_exposure;
CREATE POLICY "Own exposure is readable" ON public.content_exposure FOR SELECT TO authenticated USING (user_id = auth.uid());

-- Exposure rows follow their item (no orphans)
CREATE OR REPLACE FUNCTION public.drop_content_exposure() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM public.content_exposure WHERE target_type = TG_ARGV[0] AND target_id = OLD.id;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS trg_posts_drop_exposure ON public.posts;
CREATE TRIGGER trg_posts_drop_exposure AFTER DELETE ON public.posts FOR EACH ROW EXECUTE FUNCTION public.drop_content_exposure('post');
DROP TRIGGER IF EXISTS trg_shorts_drop_exposure ON public.shorts;
CREATE TRIGGER trg_shorts_drop_exposure AFTER DELETE ON public.shorts FOR EACH ROW EXECUTE FUNCTION public.drop_content_exposure('short');

-- Record what a person saw / watched / hid. A batch of at most 100 events: [{"t":"post"|"short","id":uuid,"k":"seen"|"viewed"|"hide"|"unhide"}].
--   * always for the SIGNED-IN person (never a client-supplied user id)
--   * only for items that exist, are published and that this person may see; anything else is skipped
--   * "seen" is throttled (the same item counts again only after 10 minutes), so re-renders, retries and double flushes change nothing
--   * "viewed" counts toward views_count ONCE per person per item, and never for the creator's own item
CREATE OR REPLACE FUNCTION public.record_content_exposure(_events jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); ev jsonb; t text; i uuid; k text; owner uuid; ok boolean; applied int := 0; skipped int := 0; first_cnt int; n int := 0;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  IF _events IS NULL OR jsonb_typeof(_events) <> 'array' THEN RETURN jsonb_build_object('applied', 0, 'skipped', 0); END IF;
  FOR ev IN SELECT * FROM jsonb_array_elements(_events) LOOP
    n := n + 1; EXIT WHEN n > 100;
    t := ev ->> 't'; k := ev ->> 'k';
    BEGIN i := (ev ->> 'id')::uuid; EXCEPTION WHEN others THEN skipped := skipped + 1; CONTINUE; END;
    IF t NOT IN ('post', 'short') OR k NOT IN ('seen', 'viewed', 'hide', 'unhide') THEN skipped := skipped + 1; CONTINUE; END IF;
    owner := NULL; ok := false;
    IF t = 'post' THEN SELECT user_id INTO owner FROM public.posts WHERE id = i AND is_published;
    ELSE SELECT creator_id INTO owner FROM public.shorts WHERE id = i AND is_published; END IF;
    IF owner IS NOT NULL THEN ok := public.can_view_profile_content(owner, uid); END IF;
    IF NOT ok THEN skipped := skipped + 1; CONTINUE; END IF;

    IF k = 'seen' THEN
      INSERT INTO public.content_exposure (user_id, target_type, target_id, seen_count) VALUES (uid, t, i, 1)
      ON CONFLICT (user_id, target_type, target_id) DO UPDATE
        SET seen_count = public.content_exposure.seen_count + 1, last_seen_at = now()
        WHERE public.content_exposure.last_seen_at < now() - interval '10 minutes';
    ELSIF k = 'viewed' THEN
      INSERT INTO public.content_exposure (user_id, target_type, target_id, seen_count) VALUES (uid, t, i, 1) ON CONFLICT DO NOTHING;
      UPDATE public.content_exposure SET viewed_at = now(), last_seen_at = greatest(last_seen_at, now())
       WHERE user_id = uid AND target_type = t AND target_id = i AND viewed_at IS NULL;
      GET DIAGNOSTICS first_cnt = ROW_COUNT;
      -- views_count: once per person per item (only the call that set viewed_at gets here), and never for the creator
      IF first_cnt > 0 AND owner <> uid THEN
        IF t = 'short' THEN UPDATE public.shorts SET views_count = views_count + 1 WHERE id = i;
        ELSE UPDATE public.posts SET views_count = views_count + 1 WHERE id = i; END IF;
      END IF;
    ELSIF k = 'hide' THEN
      INSERT INTO public.content_exposure (user_id, target_type, target_id, seen_count, hidden_at) VALUES (uid, t, i, 1, now())
      ON CONFLICT (user_id, target_type, target_id) DO UPDATE SET hidden_at = coalesce(public.content_exposure.hidden_at, now());
    ELSE
      UPDATE public.content_exposure SET hidden_at = NULL WHERE user_id = uid AND target_type = t AND target_id = i;
    END IF;
    applied := applied + 1;
  END LOOP;
  RETURN jsonb_build_object('applied', applied, 'skipped', skipped);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The ranked, paginated feed
-- ---------------------------------------------------------------------------------------------------------------------
-- feed_page('home' | 'shorts', limit, cursor, category, creator)
--   home   : every published post (text / image / video)               shorts : every published SeedShort + every published VIDEO post
-- Ranking is computed from real records only, and is deterministic for a given "as_of" moment (carried inside the cursor), so
-- paging never repeats or skips an item even while new content is being published:
--   freshness   100 * exp(-age/48h)           age counts from the later of "published" and "latest repost"
--   engagement  min(20, 6 * ln(1 + likes + 2*comments + 3*shares))    bounded, so engagement can never bury a new item
--   connection  +25 for people you are connected with, +5 for yourself
--   discovery   +8 for a creator whose items you have not been shown in the last 7 days;  +8 for a creator with 3 or fewer items (new voices)
--   interest    +6 on SeedShorts whose category appears in your profile interests (only where such data exists)
--   repetition  -30 if shown to you in the last 72h, -60 if you meaningfully watched it in the last 14 days. Never excluded: when
--               the pool is small, older items simply come back
--   diversity   -12 for each additional item from the same creator on the same page-set, so one creator cannot fill the screen
--   hidden ("Not interested") items, unpublished items and items from banned accounts are excluded
-- Exposure that happens DURING a session is ignored for that session (only rows older than as_of count), so ordering is stable.
CREATE OR REPLACE FUNCTION public.feed_page(_kind text, _limit integer DEFAULT 10, _cursor jsonb DEFAULT NULL, _category text DEFAULT NULL, _creator uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  lim integer := least(greatest(coalesce(_limit, 10), 1), 30);
  as_of timestamptz := coalesce(nullif(_cursor ->> 'as_of', '')::timestamptz, now());
  c_score numeric := nullif(_cursor ->> 'score', '')::numeric;
  c_id uuid := nullif(_cursor ->> 'id', '')::uuid;
  cat text := nullif(btrim(coalesce(_category, '')), '');
  my_interests text[];
  rows jsonb; more boolean; nxt jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  IF _kind NOT IN ('home', 'shorts') THEN RAISE EXCEPTION 'Unknown feed'; END IF;
  SELECT coalesce(array_agg(lower(btrim(x))), '{}') INTO my_interests FROM public.profiles p, unnest(coalesce(p.interests, '{}')) x WHERE p.id = uid;

  WITH pool AS (
    SELECT * FROM (
      SELECT 'post'::text AS t, p.id, p.user_id AS author, p.created_at, p.likes_count, p.comments_count, p.shares_count, 'other'::text AS category
        FROM public.posts p
       WHERE _kind = 'home' AND p.is_published AND p.created_at <= as_of AND (_creator IS NULL OR p.user_id = _creator)
      UNION ALL
      SELECT 'post', p.id, p.user_id, p.created_at, p.likes_count, p.comments_count, p.shares_count, 'other'
        FROM public.posts p
       WHERE _kind = 'shorts' AND p.is_published AND p.content_type = 'video' AND p.media_url IS NOT NULL AND p.created_at <= as_of AND (_creator IS NULL OR p.user_id = _creator)
      UNION ALL
      SELECT 'short', s.id, s.creator_id, s.created_at, s.likes_count, s.comments_count, s.shares_count, s.category
        FROM public.shorts s
       WHERE _kind = 'shorts' AND s.is_published AND s.created_at <= as_of AND (_creator IS NULL OR s.creator_id = _creator)
    ) u
    WHERE (cat IS NULL OR cat = 'all' OR u.category = cat)
    ORDER BY u.created_at DESC, u.id DESC
    LIMIT 2000
  ),
  banned AS (SELECT a.author FROM (SELECT DISTINCT author FROM pool) a WHERE coalesce((SELECT pr.is_banned FROM public.profiles pr WHERE pr.id = a.author), false)),
  bump AS (
    SELECT 'post'::text AS t, r.original_post_id AS id, max(r.created_at) AS at FROM public.reposts r
     WHERE r.original_post_id IN (SELECT id FROM pool WHERE t = 'post') AND r.created_at <= as_of GROUP BY r.original_post_id
    UNION ALL
    SELECT 'short', r.original_short_id, max(r.created_at) FROM public.reposts r
     WHERE r.original_short_id IN (SELECT id FROM pool WHERE t = 'short') AND r.created_at <= as_of GROUP BY r.original_short_id
  ),
  my_conn AS (SELECT CASE WHEN user_a = uid THEN user_b ELSE user_a END AS other FROM public.connections WHERE user_a = uid OR user_b = uid),
  seen_authors AS (
    SELECT DISTINCT pl.author FROM public.content_exposure e JOIN pool pl ON pl.t = e.target_type AND pl.id = e.target_id
     WHERE e.user_id = uid AND e.last_seen_at < as_of AND e.last_seen_at > as_of - interval '7 days'
  ),
  author_items AS (SELECT author, count(*) AS n FROM pool GROUP BY author),
  base AS (
    SELECT pl.t, pl.id, pl.author, pl.created_at,
           greatest(pl.created_at, coalesce(b.at, pl.created_at)) AS eff_at,
           (100 * exp(-extract(epoch FROM (as_of - greatest(pl.created_at, coalesce(b.at, pl.created_at)))) / 3600.0 / 48.0)
            + least(20, 6 * ln(1 + coalesce(pl.likes_count, 0) + 2 * coalesce(pl.comments_count, 0) + 3 * coalesce(pl.shares_count, 0)))
            + CASE WHEN pl.author = uid THEN 5 WHEN pl.author IN (SELECT other FROM my_conn) THEN 25 ELSE 0 END
            + CASE WHEN pl.author <> uid AND pl.author NOT IN (SELECT author FROM seen_authors) THEN 8 ELSE 0 END
            + CASE WHEN ai.n <= 3 AND pl.author <> uid THEN 8 ELSE 0 END
            + CASE WHEN pl.t = 'short' AND pl.category <> 'other' AND lower(pl.category) = ANY (my_interests) THEN 6 ELSE 0 END
            - CASE WHEN e.viewed_at IS NOT NULL AND e.viewed_at < as_of AND e.viewed_at > as_of - interval '14 days' THEN 60
                   WHEN e.last_seen_at IS NOT NULL AND e.last_seen_at < as_of AND e.last_seen_at > as_of - interval '72 hours' THEN 30 ELSE 0 END
           ) AS s0
      FROM pool pl
      JOIN author_items ai ON ai.author = pl.author
      LEFT JOIN bump b ON b.t = pl.t AND b.id = pl.id
      LEFT JOIN public.content_exposure e ON e.user_id = uid AND e.target_type = pl.t AND e.target_id = pl.id
     WHERE pl.author NOT IN (SELECT author FROM banned) AND e.hidden_at IS NULL
  ),
  ranked AS (
    SELECT bs.*, round((bs.s0 - 12 * (row_number() OVER (PARTITION BY bs.author ORDER BY bs.s0 DESC, bs.id DESC) - 1))::numeric, 4) AS score
      FROM base bs
  ),
  page AS (
    SELECT * FROM ranked r
     WHERE c_score IS NULL OR (r.score, r.id) < (c_score, c_id)
     ORDER BY r.score DESC, r.id DESC
     LIMIT lim + 1
  ),
  numbered AS (SELECT page.*, row_number() OVER (ORDER BY score DESC, id DESC) AS rn FROM page)
  SELECT
    coalesce(jsonb_agg(
      CASE WHEN n.t = 'post' THEN
        to_jsonb(p.*) || jsonb_build_object(
          'author', CASE WHEN pr.id IS NULL THEN NULL ELSE jsonb_build_object('id', pr.id, 'full_name', pr.full_name, 'username', pr.username, 'avatar_url', pr.avatar_url, 'headline', pr.headline) END,
          'creator', CASE WHEN pr.id IS NULL THEN NULL ELSE jsonb_build_object('id', pr.id, 'full_name', pr.full_name, 'username', pr.username, 'avatar_url', pr.avatar_url, 'headline', pr.headline) END,
          'is_liked', EXISTS (SELECT 1 FROM public.likes l WHERE l.user_id = uid AND l.target_type = 'post' AND l.target_id = p.id),
          'source', 'post', 'feed_score', n.score, 'bumped_at', n.eff_at)
      ELSE
        to_jsonb(s.*) || jsonb_build_object(
          'creator', CASE WHEN pr.id IS NULL THEN NULL ELSE jsonb_build_object('id', pr.id, 'full_name', pr.full_name, 'username', pr.username, 'avatar_url', pr.avatar_url, 'headline', pr.headline) END,
          'is_liked', EXISTS (SELECT 1 FROM public.likes l WHERE l.user_id = uid AND l.target_type = 'short' AND l.target_id = s.id),
          'source', 'short', 'feed_score', n.score, 'bumped_at', n.eff_at)
      END ORDER BY n.rn) FILTER (WHERE n.rn <= lim), '[]'::jsonb),
    bool_or(n.rn > lim),
    (SELECT jsonb_build_object('score', x.score, 'id', x.id, 'as_of', as_of) FROM numbered x WHERE x.rn = lim)
  INTO rows, more, nxt
  FROM numbered n
  LEFT JOIN public.posts p ON n.t = 'post' AND p.id = n.id
  LEFT JOIN public.shorts s ON n.t = 'short' AND s.id = n.id
  LEFT JOIN public.profiles pr ON pr.id = n.author;

  -- video posts shown in SeedShorts carry the short-shaped fields the player expects
  IF _kind = 'shorts' THEN
    rows := coalesce((SELECT jsonb_agg(
        CASE WHEN e ->> 'source' = 'post' THEN e || jsonb_build_object(
               'creator_id', e -> 'user_id', 'video_url', coalesce(e ->> 'media_url', ''), 'title', coalesce(nullif(e ->> 'caption', ''), 'Video Post'),
               'category', 'other', 'duration_seconds', NULL) ELSE e END ORDER BY ord)
      FROM jsonb_array_elements(rows) WITH ORDINALITY AS t(e, ord)), '[]'::jsonb);
  END IF;

  RETURN jsonb_build_object('items', rows, 'has_more', coalesce(more, false), 'next_cursor', CASE WHEN coalesce(more, false) THEN nxt ELSE NULL END, 'as_of', as_of);
END $$;

-- "N new posts since you loaded": counts eligible items created after a moment, excluding your own and hidden ones.
CREATE OR REPLACE FUNCTION public.feed_new_count(_kind text, _since timestamptz) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); n integer;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  IF _since IS NULL THEN RETURN 0; END IF;
  IF _kind = 'home' THEN
    SELECT count(*) INTO n FROM public.posts p
     WHERE p.is_published AND p.created_at > _since AND p.user_id <> uid
       AND NOT EXISTS (SELECT 1 FROM public.content_exposure e WHERE e.user_id = uid AND e.target_type = 'post' AND e.target_id = p.id AND e.hidden_at IS NOT NULL);
  ELSIF _kind = 'shorts' THEN
    SELECT (SELECT count(*) FROM public.shorts s WHERE s.is_published AND s.created_at > _since AND s.creator_id <> uid
              AND NOT EXISTS (SELECT 1 FROM public.content_exposure e WHERE e.user_id = uid AND e.target_type = 'short' AND e.target_id = s.id AND e.hidden_at IS NOT NULL))
         + (SELECT count(*) FROM public.posts p WHERE p.is_published AND p.content_type = 'video' AND p.media_url IS NOT NULL AND p.created_at > _since AND p.user_id <> uid
              AND NOT EXISTS (SELECT 1 FROM public.content_exposure e WHERE e.user_id = uid AND e.target_type = 'post' AND e.target_id = p.id AND e.hidden_at IS NOT NULL))
      INTO n;
  ELSE RAISE EXCEPTION 'Unknown feed'; END IF;
  RETURN coalesce(n, 0);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Forge-proof counters + media that belongs to the poster
-- ---------------------------------------------------------------------------------------------------------------------
-- A counter may be changed only by the database's own triggers and functions.
-- A person's own UPDATE/INSERT cannot set likes / comments / shares / views. SQL Editor, cron and service role (no signed-in person) are unaffected.
CREATE OR REPLACE FUNCTION public.guard_engagement_counters() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  -- the guard applies only to a person's own statement: not to the database's counter triggers (one level deeper), not to our
  -- SECURITY DEFINER functions (they run as the function owner), not to SQL Editor / cron / service role (no signed-in person)
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 OR current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.likes_count := 0; NEW.comments_count := 0; NEW.shares_count := 0; NEW.views_count := 0;
  ELSE
    NEW.likes_count := OLD.likes_count; NEW.comments_count := OLD.comments_count; NEW.shares_count := OLD.shares_count; NEW.views_count := OLD.views_count;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_posts_guard_counters ON public.posts;
CREATE TRIGGER trg_posts_guard_counters BEFORE INSERT OR UPDATE ON public.posts FOR EACH ROW EXECUTE FUNCTION public.guard_engagement_counters();
DROP TRIGGER IF EXISTS trg_shorts_guard_counters ON public.shorts;
CREATE TRIGGER trg_shorts_guard_counters BEFORE INSERT OR UPDATE ON public.shorts FOR EACH ROW EXECUTE FUNCTION public.guard_engagement_counters();

-- New (or changed) media must be a file in the poster's OWN folder of this project's storage. Existing rows are not re-checked.
CREATE OR REPLACE FUNCTION public.guard_content_media() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); mine text; url text; ctype text;
BEGIN
  IF uid IS NULL THEN RETURN NEW; END IF;
  mine := '/' || uid::text || '/';
  IF TG_TABLE_NAME = 'posts' THEN
    url := NEW.media_url; ctype := NEW.content_type;
    IF TG_OP = 'UPDATE' AND url IS NOT DISTINCT FROM OLD.media_url AND NEW.thumbnail_url IS NOT DISTINCT FROM OLD.thumbnail_url AND NEW.content_type = OLD.content_type THEN RETURN NEW; END IF;
    IF ctype = 'text' AND url IS NOT NULL THEN RAISE EXCEPTION 'A text post cannot carry media'; END IF;
    IF ctype IN ('image', 'video') AND url IS NULL THEN RAISE EXCEPTION 'A % post needs its media file', ctype; END IF;
    IF url IS NOT NULL AND (position('/storage/v1/object/public/posts' || mine IN url) = 0) THEN RAISE EXCEPTION 'Media must be uploaded to your own folder'; END IF;
  ELSE
    url := NEW.video_url;
    IF TG_OP = 'UPDATE' AND url IS NOT DISTINCT FROM OLD.video_url AND NEW.thumbnail_url IS NOT DISTINCT FROM OLD.thumbnail_url THEN RETURN NEW; END IF;
    IF url IS NULL OR (position('/storage/v1/object/public/shorts' || mine IN url) = 0 AND position('/storage/v1/object/public/posts' || mine IN url) = 0) THEN
      RAISE EXCEPTION 'The video must be uploaded to your own folder';
    END IF;
  END IF;
  IF NEW.thumbnail_url IS NOT NULL AND position(mine IN NEW.thumbnail_url) = 0 THEN RAISE EXCEPTION 'Thumbnails must be uploaded to your own folder'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_posts_guard_media ON public.posts;
CREATE TRIGGER trg_posts_guard_media BEFORE INSERT OR UPDATE ON public.posts FOR EACH ROW EXECUTE FUNCTION public.guard_content_media();
DROP TRIGGER IF EXISTS trg_shorts_guard_media ON public.shorts;
CREATE TRIGGER trg_shorts_guard_media BEFORE INSERT OR UPDATE ON public.shorts FOR EACH ROW EXECUTE FUNCTION public.guard_content_media();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Who may call what
-- ---------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.record_content_exposure(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.feed_page(text, integer, jsonb, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.feed_new_count(text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_content_exposure(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.feed_page(text, integer, jsonb, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.feed_new_count(text, timestamptz) TO authenticated;
