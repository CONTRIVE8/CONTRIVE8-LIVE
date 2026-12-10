-- CONTRIVE8 Phase 2, P9A: server-side pagination/search for Talents.
-- SECURITY INVOKER so RLS still decides visibility (same as a direct SELECT).
-- No existing function, policy or grant is changed.
-- Local variables use a v_ prefix so they can never collide with column names.

CREATE OR REPLACE FUNCTION public.talents_page(
  _search text DEFAULT NULL,
  _skills text[] DEFAULT NULL,
  _availability text DEFAULT NULL,
  _min_experience integer DEFAULT NULL,
  _limit integer DEFAULT 20,
  _offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $function$
DECLARE
  v_lim   integer := least(greatest(coalesce(_limit, 20), 1), 50);
  v_off   integer := greatest(coalesce(_offset, 0), 0);
  v_pat   text    := nullif(btrim(coalesce(_search, '')), '');
  v_av    text    := nullif(_availability, 'all');
  v_rows  jsonb;
  v_total bigint;
BEGIN
  -- Escape literal % and _ so ILIKE treats the search text as plain text.
  IF v_pat IS NOT NULL THEN
    v_pat := '%' || replace(replace(replace(v_pat, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  WITH filtered AS (
    SELECT
      t.id, t.user_id, t.title, t.bio, t.skills, t.experience_years,
      t.portfolio_url, t.availability, t.preferred_work_type, t.is_featured,
      t.created_at, t.resume_uploaded_at, t.resume_name, t.resume_size,
      p.id         AS p_id,
      p.full_name  AS p_full_name,
      p.username   AS p_username,
      p.avatar_url AS p_avatar_url,
      p.headline   AS p_headline,
      p.location   AS p_location
    FROM public.talents t
    LEFT JOIN public.profiles p ON p.id = t.user_id
    WHERE t.availability <> 'not_available'
      AND (v_av IS NULL OR t.availability = v_av)
      AND (_min_experience IS NULL OR coalesce(t.experience_years, 0) >= _min_experience)
      AND (
        _skills IS NULL
        OR coalesce(array_length(_skills, 1), 0) = 0
        OR t.skills && _skills
      )
      AND (
        v_pat IS NULL
        OR t.title ILIKE v_pat ESCAPE '\'
        OR p.full_name ILIKE v_pat ESCAPE '\'
        OR p.username ILIKE v_pat ESCAPE '\'
        OR EXISTS (
          SELECT 1 FROM unnest(coalesce(t.skills, '{}')) s
          WHERE s ILIKE v_pat ESCAPE '\'
        )
      )
  ),
  counted AS (
    SELECT count(*) AS match_count FROM filtered
  ),
  page AS (
    SELECT *
    FROM filtered
    ORDER BY is_featured DESC, created_at DESC, id DESC
    LIMIT v_lim OFFSET v_off
  )
  SELECT
    coalesce(jsonb_agg(jsonb_build_object(
      'id', f.id,
      'user_id', f.user_id,
      'title', f.title,
      'bio', f.bio,
      'skills', coalesce(f.skills, '{}'),
      'experience_years', f.experience_years,
      'portfolio_url', f.portfolio_url,
      'availability', f.availability,
      'preferred_work_type', coalesce(f.preferred_work_type, '{}'),
      'is_featured', coalesce(f.is_featured, false),
      'created_at', f.created_at,
      'resume_uploaded_at', f.resume_uploaded_at,
      'resume_name', f.resume_name,
      'resume_size', f.resume_size,
      'profile', CASE WHEN f.p_id IS NULL THEN NULL ELSE jsonb_build_object(
        'id', f.p_id,
        'full_name', f.p_full_name,
        'username', f.p_username,
        'avatar_url', f.p_avatar_url,
        'headline', f.p_headline,
        'location', f.p_location
      ) END
    ) ORDER BY f.is_featured DESC, f.created_at DESC, f.id DESC), '[]'::jsonb),
    (SELECT c.match_count FROM counted c)
  INTO v_rows, v_total
  FROM page f;

  RETURN jsonb_build_object(
    'items', v_rows,
    'total', coalesce(v_total, 0),
    'limit', v_lim,
    'offset', v_off,
    'has_more', (v_off + jsonb_array_length(v_rows)) < coalesce(v_total, 0)
  );
END
$function$;

REVOKE EXECUTE ON FUNCTION public.talents_page(text, text[], text, integer, integer, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.talents_page(text, text[], text, integer, integer, integer)
  TO authenticated, service_role;
