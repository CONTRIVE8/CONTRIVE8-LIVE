-- Rollback: restores the original (insecure) match_chat_memories and its grants.
CREATE OR REPLACE FUNCTION public.match_chat_memories(query_embedding vector, match_user_id uuid, match_count integer DEFAULT 8)
 RETURNS TABLE(id uuid, role text, content text, created_at timestamp with time zone, similarity double precision)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
  SELECT id, role, content, created_at,
         1 - (embedding <=> query_embedding) AS similarity
  FROM public.chat_message_embeddings
  WHERE user_id = match_user_id
  ORDER BY embedding <=> query_embedding
  LIMIT match_count
$function$;

GRANT EXECUTE ON FUNCTION public.match_chat_memories(vector, uuid, integer) TO PUBLIC, anon, authenticated, service_role;
