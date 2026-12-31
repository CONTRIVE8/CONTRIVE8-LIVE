CREATE OR REPLACE FUNCTION public.accept_connection_request(request_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  req RECORD;
  user_a_id uuid;
  user_b_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO req FROM public.connection_requests WHERE id = request_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Connection request not found';
  END IF;

  IF req.receiver_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Not authorized to accept this request' USING ERRCODE = '42501';
  END IF;

  IF req.status != 'pending' THEN
    RAISE EXCEPTION 'Request is not pending';
  END IF;

  -- Ensure consistent ordering (user_a < user_b)
  IF req.sender_id < req.receiver_id THEN
    user_a_id := req.sender_id;
    user_b_id := req.receiver_id;
  ELSE
    user_a_id := req.receiver_id;
    user_b_id := req.sender_id;
  END IF;

  -- Create the connection
  INSERT INTO public.connections (user_a, user_b)
  VALUES (user_a_id, user_b_id)
  ON CONFLICT (user_a, user_b) DO NOTHING;

  -- Update request status
  -- announce that this is the sanctioned way to accept (checked by the guard trigger below)
  PERFORM set_config('app.accepting_request', 'on', true);
  UPDATE public.connection_requests SET status = 'accepted', updated_at = now()
  WHERE id = request_id;

  -- Tell the person whose request was accepted. A notification problem must never
  -- block or undo the connection itself, so it is isolated in its own block.
  BEGIN
    INSERT INTO public.notifications (user_id, type, title, message, actor_id, target_type, target_id)
    VALUES (req.sender_id, 'connection_accepted', 'Connection Accepted',
            'Your connection request was accepted', req.receiver_id, 'connection', request_id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'accept_connection_request: could not create the notification: %', SQLERRM;
  END;
END;
$function$
;
REVOKE EXECUTE ON FUNCTION public.accept_connection_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_connection_request(uuid) TO authenticated;
-- Only owner-executed audit triggers should call the internal writer.
REVOKE EXECUTE ON FUNCTION public.record_group_event(uuid,text,uuid,jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public.record_group_event(uuid,text,uuid,jsonb) SET search_path = '';
