-- Mutual connections: the people who are an ACCEPTED connection of BOTH the signed-in viewer and `_other`.
--
-- Counted:      rows of public.connections only (accepted connections).
-- NOT counted:  pending / declined requests (they live in connection_requests), the viewer, `_other` themselves,
--               banned users. (There is no block feature in this schema; when one is added it must be excluded here.)
--
-- Privacy (same rules as list_connections, so this can never reveal more than the profile's own Connections list):
--   * the viewer must be signed in, and is never "mutual" with themselves;
--   * it returns nothing unless the viewer may see `_other`'s content (public profile, or connected, or their own);
--   * it returns only the public profile columns the Connections list already shows. No email, no phone.
--
-- One call serves both the small preview in the profile header (_limit 3) and the full, paged list in the dialog.
-- `total_count` is the size of the whole result (before paging) and repeats on every row.
--
-- Efficient: both sides are index lookups on connections (user_a / user_b), joined once in the database;
-- the browser never downloads whole connection lists to intersect them. Safe to re-run.

CREATE OR REPLACE FUNCTION public.list_mutual_connections(_other uuid, _limit integer DEFAULT 50, _offset integer DEFAULT 0)
RETURNS TABLE (id uuid, full_name text, username text, avatar_url text, headline text, total_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH allowed AS (            -- one row (the viewer) if this call is permitted at all, otherwise no rows
    SELECT auth.uid() AS uid
    WHERE auth.uid() IS NOT NULL
      AND _other IS NOT NULL
      AND _other <> auth.uid()
      AND public.can_view_profile_content(_other, auth.uid())
  ),
  mine AS (                    -- everyone the viewer is connected to
    SELECT CASE WHEN c.user_a = a.uid THEN c.user_b ELSE c.user_a END AS pid, c.created_at
    FROM allowed a
    JOIN public.connections c ON c.user_a = a.uid OR c.user_b = a.uid
  ),
  theirs AS (                  -- everyone `_other` is connected to
    SELECT CASE WHEN c.user_a = _other THEN c.user_b ELSE c.user_a END AS pid
    FROM allowed a
    JOIN public.connections c ON c.user_a = _other OR c.user_b = _other
  ),
  common AS (
    SELECT m.pid, m.created_at
    FROM mine m
    JOIN theirs t ON t.pid = m.pid
    WHERE m.pid <> _other AND m.pid <> (SELECT uid FROM allowed)
  )
  SELECT p.id, p.full_name, p.username, p.avatar_url, p.headline, count(*) OVER () AS total_count
  FROM common cm
  JOIN public.profiles p ON p.id = cm.pid
  WHERE NOT p.is_banned
  ORDER BY cm.created_at DESC, p.id          -- the viewer's most recent connections first, stable across pages
  LIMIT least(greatest(coalesce(_limit, 50), 1), 100)
  OFFSET greatest(coalesce(_offset, 0), 0)
$$;

-- Signed-in users only. (The function already returns nothing without a viewer; this is the second lock.)
REVOKE ALL ON FUNCTION public.list_mutual_connections(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_mutual_connections(uuid, integer, integer) TO authenticated;

COMMENT ON FUNCTION public.list_mutual_connections(uuid, integer, integer) IS
  'People accepted-connected to both the signed-in viewer and _other. total_count = whole result size. Same privacy gate as list_connections.';
