-- Notification types, and notifications that can never block the action that caused them.
--
-- What went wrong: notifications.type has a CHECK that only allows
--   like, comment, follow, mention, message, subscribe
-- but the app also creates connection_request, connection_accepted, mentor_approved,
-- mentor_rejected, investor_interest and job_application notifications. Nothing ever
-- added them to the CHECK, so every one of those inserts was rejected. The browser code
-- ignored the error (so they silently never appeared), but when the database itself
-- tried to create one (the new-request trigger, and accept_connection_request()), the
-- error rolled back the whole action - "Connect" failed, and accepting did too.
--
-- Fix: (1) the CHECK now lists every type the app really uses, (2) a failure to create a
-- notification is logged as a warning and never cancels a connection or a request.
-- Existing rows all use the old (allowed) types, so they remain valid.

DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.notifications'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) ~ '\mtype\M'
  LOOP
    EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I', c.conname);
  END LOOP;
  ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (
    'like', 'comment', 'follow', 'mention', 'message', 'subscribe',
    'connection_request', 'connection_accepted',
    'mentor_approved', 'mentor_rejected', 'investor_interest', 'job_application'
  ));
END $$;

CREATE OR REPLACE FUNCTION public.notify_connection_request()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'pending' THEN
    BEGIN
      INSERT INTO public.notifications (user_id, actor_id, type, title, message, target_type, target_id)
      VALUES (
        NEW.receiver_id, NEW.sender_id, 'connection_request', 'New connection request',
        coalesce((SELECT full_name FROM public.profiles WHERE id = NEW.sender_id), 'Someone') || ' wants to connect with you',
        'connection_request', NEW.id
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'notify_connection_request: could not create the notification: %', SQLERRM;
    END;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.clear_connection_request_notification()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    DELETE FROM public.notifications
    WHERE type = 'connection_request' AND target_id = CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'clear_connection_request_notification: %', SQLERRM;
  END;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

-- Same accept function as before; the only change is that its notification is isolated.
CREATE OR REPLACE FUNCTION public.accept_connection_request(request_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  req RECORD;
  user_a_id uuid;
  user_b_id uuid;
BEGIN
  -- Get the request
  SELECT * INTO req FROM public.connection_requests WHERE id = request_id;
  
  IF req IS NULL THEN
    RAISE EXCEPTION 'Connection request not found';
  END IF;
  
  IF req.receiver_id != auth.uid() THEN
    RAISE EXCEPTION 'Not authorized to accept this request';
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
$$;
