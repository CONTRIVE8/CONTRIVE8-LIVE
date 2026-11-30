-- Profile repairs: connection lifecycle integrity, database-created notifications,
-- duplicate-report protection and image-upload limits. Additive and safe to re-run.

-- ---------------------------------------------------------------------
-- 1. Valid state transitions for connection requests
-- ---------------------------------------------------------------------
-- The "update" policy lets a receiver edit ANY column of a request. That meant a
-- receiver could re-point a request at someone else, or mark it 'accepted'
-- without a connection ever being created. Now:
--   * who it is from / to, its message and date can never change
--   * a request can only leave 'pending' once
--   * 'declined' is a plain update by the receiver
--   * 'accepted' is only possible through accept_connection_request()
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
  
  -- Create notifications for both users
  INSERT INTO public.notifications (user_id, type, title, message, actor_id, target_type, target_id)
  VALUES 
    (req.sender_id, 'connection_accepted', 'Connection Accepted', 
     'Your connection request was accepted', req.receiver_id, 'connection', request_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_connection_request_update()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;

  IF NEW.sender_id <> OLD.sender_id OR NEW.receiver_id <> OLD.receiver_id
     OR NEW.message IS DISTINCT FROM OLD.message OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'A connection request cannot be redirected or rewritten' USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status <> 'pending' THEN
      RAISE EXCEPTION 'This request has already been answered' USING ERRCODE = '42501';
    END IF;
    IF NEW.status = 'accepted' THEN
      IF current_setting('app.accepting_request', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'A request can only be accepted through accept_connection_request()' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.status <> 'declined' THEN
      RAISE EXCEPTION 'Invalid request status' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_guard_connection_request_update ON public.connection_requests;
CREATE TRIGGER trg_guard_connection_request_update
  BEFORE UPDATE ON public.connection_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_connection_request_update();

-- ---------------------------------------------------------------------
-- 2. Request notifications, created and cleaned up by the database
-- ---------------------------------------------------------------------
-- They used to be inserted by the sender's browser with no link back to the
-- request, so cancelling left a stale "new request" on the other person's
-- account. Now the notification carries the request's id and disappears when
-- the request is cancelled, ignored or accepted (accepting sends its own).
CREATE OR REPLACE FUNCTION public.notify_connection_request()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'pending' THEN
    INSERT INTO public.notifications (user_id, actor_id, type, title, message, target_type, target_id)
    VALUES (
      NEW.receiver_id, NEW.sender_id, 'connection_request', 'New connection request',
      coalesce((SELECT full_name FROM public.profiles WHERE id = NEW.sender_id), 'Someone') || ' wants to connect with you',
      'connection_request', NEW.id
    );
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_notify_connection_request ON public.connection_requests;
CREATE TRIGGER trg_notify_connection_request
  AFTER INSERT ON public.connection_requests
  FOR EACH ROW EXECUTE FUNCTION public.notify_connection_request();

CREATE OR REPLACE FUNCTION public.clear_connection_request_notification()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM public.notifications
  WHERE type = 'connection_request' AND target_id = CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
DROP TRIGGER IF EXISTS trg_clear_request_notification_on_delete ON public.connection_requests;
CREATE TRIGGER trg_clear_request_notification_on_delete
  AFTER DELETE ON public.connection_requests
  FOR EACH ROW EXECUTE FUNCTION public.clear_connection_request_notification();
DROP TRIGGER IF EXISTS trg_clear_request_notification_on_answer ON public.connection_requests;
CREATE TRIGGER trg_clear_request_notification_on_answer
  AFTER UPDATE OF status ON public.connection_requests
  FOR EACH ROW WHEN (NEW.status <> 'pending')
  EXECUTE FUNCTION public.clear_connection_request_notification();

-- ---------------------------------------------------------------------
-- 3. One open report per person per profile/group
-- ---------------------------------------------------------------------
-- Partial, and limited to the two new report types, so it cannot clash with any
-- report that already exists. Once moderators resolve a report you may report again.
DO $$
BEGIN
  IF to_regclass('public.content_reports') IS NOT NULL THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_open_profile_group_reports
      ON public.content_reports (reporter_id, content_type, content_id)
      WHERE status = 'pending' AND content_type IN ('profile', 'group');
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 4. Profile photos and covers: images only, with a size cap
-- ---------------------------------------------------------------------
-- The avatars bucket already limits writes to your own folder. This adds the
-- type and size limits the app enforces, at the storage level too.
UPDATE storage.buckets
SET file_size_limit = 8388608,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
WHERE id = 'avatars';
