UPDATE public.conversation_participants cp
SET last_read_at = sub.newest_read
FROM (
  SELECT cp2.id AS cp_id, max(m.created_at) AS newest_read
  FROM public.conversation_participants cp2
  JOIN public.messages m
    ON m.conversation_id = cp2.conversation_id
   AND m.sender_id <> cp2.user_id
   AND m.is_read
  GROUP BY cp2.id
) sub
WHERE cp.id = sub.cp_id
  AND (cp.last_read_at IS NULL OR cp.last_read_at < sub.newest_read);
