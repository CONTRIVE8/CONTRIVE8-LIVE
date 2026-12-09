-- CONTRIVE8 Phase 1, P1
-- Split feed_page's candidate pool into independently planned branches.
-- Preserve the function signature, response, ranking, filters, RLS and cursor semantics.

CREATE OR REPLACE FUNCTION public.feed_page(
  _kind text,
  _limit integer DEFAULT 10,
  _cursor jsonb DEFAULT NULL::jsonb,
  _category text DEFAULT NULL::text,
  _creator uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  uid uuid := auth.uid();
  lim integer := least(greatest(coalesce(_limit, 10), 1), 30);
  as_of timestamptz := coalesce(
    nullif(_cursor ->> 'as_of', '')::timestamptz,
    now()
  );
  c_score numeric := nullif(_cursor ->> 'score', '')::numeric;
  c_id uuid := nullif(_cursor ->> 'id', '')::uuid;
  cat text := nullif(btrim(coalesce(_category, '')), '');
  my_interests text[];
  rows jsonb;
  more boolean;
  nxt jsonb;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;

  IF _kind NOT IN ('home', 'shorts') THEN
    RAISE EXCEPTION 'Unknown feed';
  END IF;

  SELECT coalesce(array_agg(lower(btrim(x))), '{}')
    INTO my_interests
    FROM public.profiles p,
         unnest(coalesce(p.interests, '{}')) x
   WHERE p.id = uid;

  WITH
  home_posts AS (
    SELECT
      'post'::text AS t,
      p.id,
      p.user_id AS author,
      p.created_at,
      p.likes_count,
      p.comments_count,
      p.shares_count,
      'other'::text AS category
    FROM public.posts p
    WHERE _kind = 'home'
      AND p.is_published
      AND p.created_at <= as_of
      AND (_creator IS NULL OR p.user_id = _creator)
      AND (cat IS NULL OR cat = 'all' OR cat = 'other')
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT 2000
  ),
  video_posts AS (
    SELECT
      'post'::text AS t,
      p.id,
      p.user_id AS author,
      p.created_at,
      p.likes_count,
      p.comments_count,
      p.shares_count,
      'other'::text AS category
    FROM public.posts p
    WHERE _kind = 'shorts'
      AND p.is_published
      AND p.content_type = 'video'
      AND p.media_url IS NOT NULL
      AND p.created_at <= as_of
      AND (_creator IS NULL OR p.user_id = _creator)
      AND (cat IS NULL OR cat = 'all' OR cat = 'other')
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT 2000
  ),
  native_shorts AS (
    SELECT
      'short'::text AS t,
      s.id,
      s.creator_id AS author,
      s.created_at,
      s.likes_count,
      s.comments_count,
      s.shares_count,
      s.category
    FROM public.shorts s
    WHERE _kind = 'shorts'
      AND s.is_published
      AND s.created_at <= as_of
      AND (_creator IS NULL OR s.creator_id = _creator)
      AND (cat IS NULL OR cat = 'all' OR s.category = cat)
    ORDER BY s.created_at DESC, s.id DESC
    LIMIT 2000
  ),
  pool AS (
    SELECT *
    FROM (
      SELECT * FROM home_posts
      UNION ALL
      SELECT * FROM video_posts
      UNION ALL
      SELECT * FROM native_shorts
    ) combined_pool
    ORDER BY created_at DESC, id DESC
    LIMIT 2000
  ),
  banned AS (
    SELECT a.author
    FROM (
      SELECT DISTINCT author
      FROM pool
    ) a
    WHERE coalesce(
      (
        SELECT pr.is_banned
        FROM public.profiles pr
        WHERE pr.id = a.author
      ),
      false
    )
  ),
  bump AS (
    SELECT
      'post'::text AS t,
      r.original_post_id AS id,
      max(r.created_at) AS at
    FROM public.reposts r
    WHERE r.original_post_id IN (
      SELECT id
      FROM pool
      WHERE t = 'post'
    )
      AND r.created_at <= as_of
    GROUP BY r.original_post_id

    UNION ALL

    SELECT
      'short',
      r.original_short_id,
      max(r.created_at)
    FROM public.reposts r
    WHERE r.original_short_id IN (
      SELECT id
      FROM pool
      WHERE t = 'short'
    )
      AND r.created_at <= as_of
    GROUP BY r.original_short_id
  ),
  my_conn AS (
    SELECT
      CASE
        WHEN user_a = uid THEN user_b
        ELSE user_a
      END AS other
    FROM public.connections
    WHERE user_a = uid OR user_b = uid
  ),
  seen_authors AS (
    SELECT DISTINCT pl.author
    FROM public.content_exposure e
    JOIN pool pl
      ON pl.t = e.target_type
     AND pl.id = e.target_id
    WHERE e.user_id = uid
      AND e.last_seen_at < as_of
      AND e.last_seen_at > as_of - interval '7 days'
  ),
  author_items AS (
    SELECT author, count(*) AS n
    FROM pool
    GROUP BY author
  ),
  base AS (
    SELECT
      pl.t,
      pl.id,
      pl.author,
      pl.created_at,
      greatest(
        pl.created_at,
        coalesce(b.at, pl.created_at)
      ) AS eff_at,
      (
        100 * exp(
          -extract(
            epoch FROM (
              as_of - greatest(
                pl.created_at,
                coalesce(b.at, pl.created_at)
              )
            )
          ) / 3600.0 / 48.0
        )
        + least(
            20,
            6 * ln(
              1
              + coalesce(pl.likes_count, 0)
              + 2 * coalesce(pl.comments_count, 0)
              + 3 * coalesce(pl.shares_count, 0)
            )
          )
        + CASE
            WHEN pl.author = uid THEN 5
            WHEN pl.author IN (SELECT other FROM my_conn) THEN 25
            ELSE 0
          END
        + CASE
            WHEN pl.author <> uid
             AND pl.author NOT IN (SELECT author FROM seen_authors)
            THEN 8
            ELSE 0
          END
        + CASE
            WHEN ai.n <= 3 AND pl.author <> uid THEN 8
            ELSE 0
          END
        + CASE
            WHEN pl.t = 'short'
             AND pl.category <> 'other'
             AND lower(pl.category) = ANY (my_interests)
            THEN 6
            ELSE 0
          END
        - CASE
            WHEN e.viewed_at IS NOT NULL
             AND e.viewed_at < as_of
             AND e.viewed_at > as_of - interval '14 days'
            THEN 60
            WHEN e.last_seen_at IS NOT NULL
             AND e.last_seen_at < as_of
             AND e.last_seen_at > as_of - interval '72 hours'
            THEN 30
            ELSE 0
          END
      ) AS s0
    FROM pool pl
    JOIN author_items ai
      ON ai.author = pl.author
    LEFT JOIN bump b
      ON b.t = pl.t
     AND b.id = pl.id
    LEFT JOIN public.content_exposure e
      ON e.user_id = uid
     AND e.target_type = pl.t
     AND e.target_id = pl.id
    WHERE pl.author NOT IN (SELECT author FROM banned)
      AND e.hidden_at IS NULL
  ),
  ranked AS (
    SELECT
      bs.*,
      round(
        (
          bs.s0
          - 12 * (
              row_number() OVER (
                PARTITION BY bs.author
                ORDER BY bs.s0 DESC, bs.id DESC
              ) - 1
            )
        )::numeric,
        4
      ) AS score
    FROM base bs
  ),
  page AS (
    SELECT *
    FROM ranked r
    WHERE c_score IS NULL
       OR (r.score, r.id) < (c_score, c_id)
    ORDER BY r.score DESC, r.id DESC
    LIMIT lim + 1
  ),
  numbered AS (
    SELECT
      page.*,
      row_number() OVER (
        ORDER BY score DESC, id DESC
      ) AS rn
    FROM page
  )
  SELECT
    coalesce(
      jsonb_agg(
        CASE
          WHEN n.t = 'post' THEN
            to_jsonb(p.*) || jsonb_build_object(
              'author',
              CASE
                WHEN pr.id IS NULL THEN NULL
                ELSE jsonb_build_object(
                  'id', pr.id,
                  'full_name', pr.full_name,
                  'username', pr.username,
                  'avatar_url', pr.avatar_url,
                  'headline', pr.headline
                )
              END,
              'creator',
              CASE
                WHEN pr.id IS NULL THEN NULL
                ELSE jsonb_build_object(
                  'id', pr.id,
                  'full_name', pr.full_name,
                  'username', pr.username,
                  'avatar_url', pr.avatar_url,
                  'headline', pr.headline
                )
              END,
              'is_liked',
              EXISTS (
                SELECT 1
                FROM public.likes l
                WHERE l.user_id = uid
                  AND l.target_type = 'post'
                  AND l.target_id = p.id
              ),
              'source', 'post',
              'feed_score', n.score,
              'bumped_at', n.eff_at
            )
          ELSE
            to_jsonb(s.*) || jsonb_build_object(
              'creator',
              CASE
                WHEN pr.id IS NULL THEN NULL
                ELSE jsonb_build_object(
                  'id', pr.id,
                  'full_name', pr.full_name,
                  'username', pr.username,
                  'avatar_url', pr.avatar_url,
                  'headline', pr.headline
                )
              END,
              'is_liked',
              EXISTS (
                SELECT 1
                FROM public.likes l
                WHERE l.user_id = uid
                  AND l.target_type = 'short'
                  AND l.target_id = s.id
              ),
              'source', 'short',
              'feed_score', n.score,
              'bumped_at', n.eff_at
            )
        END
        ORDER BY n.rn
      ) FILTER (WHERE n.rn <= lim),
      '[]'::jsonb
    ),
    bool_or(n.rn > lim),
    (
      SELECT jsonb_build_object(
        'score', x.score,
        'id', x.id,
        'as_of', as_of
      )
      FROM numbered x
      WHERE x.rn = lim
    )
  INTO rows, more, nxt
  FROM numbered n
  LEFT JOIN public.posts p
    ON n.t = 'post'
   AND p.id = n.id
  LEFT JOIN public.shorts s
    ON n.t = 'short'
   AND s.id = n.id
  LEFT JOIN public.profiles pr
    ON pr.id = n.author;

  -- Video posts displayed in SeedShorts receive the short-shaped
  -- fields expected by the vertical video player.
  IF _kind = 'shorts' THEN
    rows := coalesce(
      (
        SELECT jsonb_agg(
          CASE
            WHEN e ->> 'source' = 'post' THEN
              e || jsonb_build_object(
                'creator_id', e -> 'user_id',
                'video_url', coalesce(e ->> 'media_url', ''),
                'title', coalesce(
                  nullif(e ->> 'caption', ''),
                  'Video Post'
                ),
                'category', 'other',
                'duration_seconds', NULL
              )
            ELSE e
          END
          ORDER BY ord
        )
        FROM jsonb_array_elements(rows)
          WITH ORDINALITY AS t(e, ord)
      ),
      '[]'::jsonb
    );
  END IF;

  RETURN jsonb_build_object(
    'items', rows,
    'has_more', coalesce(more, false),
    'next_cursor',
      CASE
        WHEN coalesce(more, false) THEN nxt
        ELSE NULL
      END,
    'as_of', as_of
  );
END
$function$;