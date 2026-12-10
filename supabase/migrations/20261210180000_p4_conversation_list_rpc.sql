-- CONTRIVE8 Phase 2, P4: one-request conversation sidebar.
-- SECURITY INVOKER preserves all existing RLS on conversations,
-- participants, messages, profiles and message_user_deletions.
-- Caller identity comes only from auth.uid().

CREATE OR REPLACE FUNCTION public.conversation_list(
  _limit integer DEFAULT 100,
  _offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_limit integer := least(greatest(coalesce(_limit, 100), 1), 200);
  v_offset integer := greatest(coalesce(_offset, 0), 0);
  v_items jsonb;
  v_total integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in' USING ERRCODE = '42501';
  END IF;

  WITH mine AS (
    SELECT
      cp.conversation_id,
      cp.is_accepted,
      cp.last_read_at
    FROM public.conversation_participants cp
    WHERE cp.user_id = v_uid
  ),
  visible_conversations AS (
    SELECT
      c.id,
      c.created_at,
      c.updated_at,
      c.is_group,
      c.name,
      c.avatar_url,
      c.created_by,
      c.description,
      c.only_admins_can_send,
      c.members_can_edit_info,
      m.is_accepted,
      m.last_read_at
    FROM mine m
    JOIN public.conversations c
      ON c.id = m.conversation_id
  ),
  enriched AS (
    SELECT
      vc.*,

      coalesce(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', p.id,
              'full_name', p.full_name,
              'username', p.username,
              'avatar_url', p.avatar_url
            )
            ORDER BY cp2.created_at, cp2.id
          )
          FROM public.conversation_participants cp2
          JOIN public.profiles p
            ON p.id = cp2.user_id
          WHERE cp2.conversation_id = vc.id
            AND cp2.user_id <> v_uid
        ),
        '[]'::jsonb
      ) AS participants,

      (
        SELECT
          to_jsonb(msg) ||
          jsonb_build_object(
            'sender',
            CASE
              WHEN sender.id IS NULL THEN NULL
              ELSE jsonb_build_object(
                'id', sender.id,
                'full_name', sender.full_name,
                'username', sender.username,
                'avatar_url', sender.avatar_url
              )
            END
          )
        FROM public.messages msg
        LEFT JOIN public.profiles sender
          ON sender.id = msg.sender_id
        WHERE msg.conversation_id = vc.id
        ORDER BY msg.created_at DESC NULLS LAST, msg.id DESC
        LIMIT 1
      ) AS last_message,

      (
        SELECT count(*)::integer
        FROM public.messages unread
        WHERE unread.conversation_id = vc.id
          AND unread.sender_id <> v_uid
          AND NOT unread.is_deleted
          AND (
            vc.last_read_at IS NULL
            OR unread.created_at > vc.last_read_at
          )
      ) AS unread_count

    FROM visible_conversations vc
  ),
  ordered AS (
    SELECT
      e.*,
      greatest(
        coalesce(e.updated_at, e.created_at, '-infinity'::timestamptz),
        coalesce(
          (e.last_message ->> 'created_at')::timestamptz,
          '-infinity'::timestamptz
        )
      ) AS activity_at
    FROM enriched e
  ),
  page AS (
    SELECT *
    FROM ordered
    ORDER BY activity_at DESC, id DESC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'created_at', p.created_at,
          'updated_at', p.updated_at,
          'is_group', p.is_group,
          'name', p.name,
          'avatar_url', p.avatar_url,
          'created_by', p.created_by,
          'description', p.description,
          'only_admins_can_send', p.only_admins_can_send,
          'members_can_edit_info', p.members_can_edit_info,
          'is_accepted', p.is_accepted,
          'participants', p.participants,
          'last_message', p.last_message,
          'unread_count', p.unread_count
        )
        ORDER BY p.activity_at DESC, p.id DESC
      ),
      '[]'::jsonb
    )
  INTO v_items
  FROM page p;

  SELECT count(*)::integer
  INTO v_total
  FROM public.conversation_participants cp
  JOIN public.conversations c
    ON c.id = cp.conversation_id
  WHERE cp.user_id = v_uid;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', coalesce(v_total, 0),
    'limit', v_limit,
    'offset', v_offset,
    'has_more',
      v_offset + jsonb_array_length(v_items) < coalesce(v_total, 0)
  );
END
$function$;

REVOKE EXECUTE
ON FUNCTION public.conversation_list(integer, integer)
FROM PUBLIC, anon;

GRANT EXECUTE
ON FUNCTION public.conversation_list(integer, integer)
TO authenticated, service_role;
