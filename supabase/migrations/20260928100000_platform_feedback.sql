-- =====================================================================================================
-- PLATFORM FEEDBACK  (Student/Innovator + Mentor feedback about CONTRIVER itself, admin replies, notifications)
-- =====================================================================================================
-- Not to be confused with mentee feedback (mentor -> mentee) or idea_feedback (comments on an idea). Those are untouched.
--
-- One table with a verified `audience` discriminator ('student' | 'mentor'), one replies table, and database functions
-- for every write. The browser can READ its own rows (RLS) but cannot INSERT/UPDATE/DELETE either table at all:
--   * who the author is  -> auth.uid(), never a value from the browser
--   * which audience     -> derived from the verified role (mentor role => 'mentor', admin => cannot submit, else 'student');
--                           a client that claims the wrong audience is refused
--   * who gets notified  -> platform_feedback.user_id, never a recipient sent by the browser
--   * who may reply      -> admins only, re-checked inside the function
-- Safe to run more than once. Nothing is dropped or deleted. Rollback notes are at the bottom.
-- =====================================================================================================

-- ---------------------------------------------------------------------------------------------------
-- 0. Notification type used for replies
-- ---------------------------------------------------------------------------------------------------
DO $$
DECLARE c record; def text; t text;
BEGIN
  IF to_regclass('public.notifications') IS NULL THEN RETURN; END IF;
  FOREACH t IN ARRAY ARRAY['feedback_reply'] LOOP
    FOR c IN SELECT conname, pg_get_constraintdef(oid) AS d FROM pg_constraint
             WHERE conrelid = 'public.notifications'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ~ '\mtype\M'
               AND pg_get_constraintdef(oid) NOT ILIKE '%''' || t || '''%'
    LOOP
      def := replace(c.d, 'ARRAY[', format('ARRAY[%L::text, ', t));
      IF def = c.d THEN def := regexp_replace(c.d, '\(([^()]*)\)\)$', format('(\1, %L))', t)); END IF;
      EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I', c.conname);
      EXECUTE format('ALTER TABLE public.notifications ADD CONSTRAINT %I %s', c.conname, def);
    END LOOP;
  END LOOP;
END $$;


-- The existing insert policy only requires actor_id = the caller, so any signed-in user could plant a notification of ANY type in
-- someone else's inbox, including a fake "Admin replied to your feedback". Official types can now only be created by the database
-- functions (they run as the table owner and are unaffected by this policy). Every other type behaves exactly as before.
DROP POLICY IF EXISTS "Users create notifications as themselves" ON public.notifications;
CREATE POLICY "Users create notifications as themselves" ON public.notifications
  FOR INSERT WITH CHECK (actor_id = auth.uid() AND type NOT IN ('feedback_reply', 'admin_notice', 'broadcast'));

-- ---------------------------------------------------------------------------------------------------
-- 1. Allowed values (one place; the app keeps the same lists in src/lib/platformFeedback.ts and a test compares them)
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.platform_feedback_categories(_audience text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE _audience
    WHEN 'student' THEN ARRAY['overall','ai_cofounder','ai_memory','my_ideas','idea_validation','market_research','strategy_roadmap','pitch_documents',
      'learning','mentors','talents','hackradar','social_feed','seedshorts','messages','search_profiles','dashboard_ui','performance','other']
    WHEN 'mentor' THEN ARRAY['overall_mentor','student_discovery','mentor_profile','mentorship_requests','mentorship_sessions','messages_comms',
      'progress_tracking','reviewing_ideas','ai_mentoring','learning_create','learning_publish','learning_manage','mentor_analytics','dashboard_ui','performance','other']
    ELSE ARRAY[]::text[] END
$$;

-- ---------------------------------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  audience text NOT NULL CHECK (audience IN ('student', 'mentor')),
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  category text NOT NULL,
  feedback_type text NOT NULL CHECK (feedback_type IN ('general', 'bug', 'feature_request', 'usability', 'positive', 'other')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 120),
  message text NOT NULL CHECK (char_length(btrim(message)) BETWEEN 10 AND 4000),
  improvement_suggestion text CHECK (improvement_suggestion IS NULL OR char_length(improvement_suggestion) <= 2000),
  goal_context text CHECK (goal_context IS NULL OR char_length(goal_context) <= 1000),
  feature_context jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'under_review', 'replied', 'resolved')),
  client_token uuid,
  reply_count integer NOT NULL DEFAULT 0,
  last_reply_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_feedback_category_ok CHECK (category = ANY (public.platform_feedback_categories(audience)))
);
CREATE UNIQUE INDEX IF NOT EXISTS platform_feedback_token_uq ON public.platform_feedback (user_id, client_token) WHERE client_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS platform_feedback_audience_created_idx ON public.platform_feedback (audience, created_at DESC);
CREATE INDEX IF NOT EXISTS platform_feedback_audience_status_idx ON public.platform_feedback (audience, status);
CREATE INDEX IF NOT EXISTS platform_feedback_user_idx ON public.platform_feedback (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.platform_feedback_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  feedback_id uuid NOT NULL REFERENCES public.platform_feedback(id) ON DELETE CASCADE,
  admin_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
  client_token uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS platform_feedback_replies_token_uq ON public.platform_feedback_replies (feedback_id, client_token) WHERE client_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS platform_feedback_replies_thread_idx ON public.platform_feedback_replies (feedback_id, created_at);

-- ---------------------------------------------------------------------------------------------------
-- 3. Row level security: read your own, admins read all, nobody writes from the browser
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE public.platform_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_feedback_replies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read own platform feedback" ON public.platform_feedback;
CREATE POLICY "read own platform feedback" ON public.platform_feedback FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "read replies to own feedback" ON public.platform_feedback_replies;
CREATE POLICY "read replies to own feedback" ON public.platform_feedback_replies FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin')
         OR EXISTS (SELECT 1 FROM public.platform_feedback f WHERE f.id = feedback_id AND f.user_id = auth.uid()));

REVOKE ALL ON public.platform_feedback, public.platform_feedback_replies FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.platform_feedback, public.platform_feedback_replies TO authenticated;
GRANT ALL ON public.platform_feedback, public.platform_feedback_replies TO service_role;

CREATE OR REPLACE FUNCTION public.platform_feedback_touch() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
DROP TRIGGER IF EXISTS trg_platform_feedback_touch ON public.platform_feedback;
CREATE TRIGGER trg_platform_feedback_touch BEFORE UPDATE ON public.platform_feedback FOR EACH ROW EXECUTE FUNCTION public.platform_feedback_touch();

-- ---------------------------------------------------------------------------------------------------
-- 4. Helpers (not callable from the browser)
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.platform_feedback_person(_u uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    (SELECT jsonb_build_object('id', p.id, 'name', coalesce(nullif(btrim(p.full_name), ''), 'CONTRIVER member'), 'username', p.username, 'avatar_url', p.avatar_url)
       FROM public.profiles p WHERE p.id = _u),
    jsonb_build_object('id', _u, 'name', 'Former member', 'username', NULL, 'avatar_url', NULL))
$$;

-- the participants' view of one feedback row (no email, no auth metadata)
CREATE OR REPLACE FUNCTION public.platform_feedback_json(f public.platform_feedback) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('id', f.id, 'audience', f.audience, 'rating', f.rating, 'category', f.category, 'feedback_type', f.feedback_type,
    'title', f.title, 'message', f.message, 'improvement_suggestion', f.improvement_suggestion, 'goal_context', f.goal_context,
    'feature_context', f.feature_context, 'status', f.status, 'reply_count', f.reply_count, 'last_reply_at', f.last_reply_at,
    'created_at', f.created_at, 'updated_at', f.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.platform_feedback_replies_json(_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'body', r.body, 'created_at', r.created_at,
           'admin', CASE WHEN r.admin_id IS NULL THEN jsonb_build_object('name', 'CONTRIVER Team') ELSE public.platform_feedback_person(r.admin_id) END)
           ORDER BY r.created_at, r.id), '[]'::jsonb)
  FROM public.platform_feedback_replies r WHERE r.feedback_id = _id
$$;

REVOKE ALL ON FUNCTION public.platform_feedback_person(uuid), public.platform_feedback_json(public.platform_feedback), public.platform_feedback_replies_json(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 5. Submit (students/innovators and mentors)
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_platform_feedback(
  _audience text, _rating integer, _category text, _feedback_type text, _title text, _message text,
  _improvement text DEFAULT NULL, _goal text DEFAULT NULL, _context jsonb DEFAULT '{}'::jsonb, _client_token uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid(); real_audience text; ctx jsonb := coalesce(_context, '{}'::jsonb); k text; fb public.platform_feedback;
  t text := btrim(coalesce(_title, '')); m text := btrim(coalesce(_message, ''));
  imp text := nullif(btrim(coalesce(_improvement, '')), ''); goal text := nullif(btrim(coalesce(_goal, '')), '');
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in to send feedback' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = uid AND coalesce(is_banned, false)) THEN RAISE EXCEPTION 'This account is suspended' USING ERRCODE = '42501'; END IF;
  IF public.has_role(uid, 'admin') THEN RAISE EXCEPTION 'Admins review feedback; they do not submit it' USING ERRCODE = '42501'; END IF;

  real_audience := CASE WHEN public.has_role(uid, 'mentor') THEN 'mentor' ELSE 'student' END;
  IF _audience IS DISTINCT FROM real_audience THEN
    RAISE EXCEPTION 'This feedback form is for % accounts', CASE real_audience WHEN 'mentor' THEN 'mentor' ELSE 'student/innovator' END USING ERRCODE = '42501';
  END IF;

  -- retry of the same submission (same token): return what was stored, change nothing
  IF _client_token IS NOT NULL THEN
    SELECT * INTO fb FROM public.platform_feedback WHERE user_id = uid AND client_token = _client_token;
    IF FOUND THEN RETURN jsonb_build_object('id', fb.id, 'duplicate', true, 'status', fb.status); END IF;
  END IF;

  IF _rating IS NULL OR _rating < 1 OR _rating > 5 THEN RAISE EXCEPTION 'Please choose a rating from 1 to 5'; END IF;
  IF NOT (_category = ANY (public.platform_feedback_categories(real_audience))) THEN RAISE EXCEPTION 'Please choose a valid category'; END IF;
  IF _feedback_type IS NULL OR _feedback_type NOT IN ('general', 'bug', 'feature_request', 'usability', 'positive', 'other') THEN RAISE EXCEPTION 'Please choose a feedback type'; END IF;
  IF char_length(t) < 3 OR char_length(t) > 120 THEN RAISE EXCEPTION 'The title needs 3 to 120 characters'; END IF;
  IF char_length(m) < 10 OR char_length(m) > 4000 THEN RAISE EXCEPTION 'Please describe your experience (10 to 4000 characters)'; END IF;
  IF imp IS NOT NULL AND char_length(imp) > 2000 THEN RAISE EXCEPTION 'The improvement suggestion is too long (2000 characters at most)'; END IF;
  IF goal IS NOT NULL AND char_length(goal) > 1000 THEN RAISE EXCEPTION 'That answer is too long (1000 characters at most)'; END IF;

  -- feature_context: mentor-only structured answers, whitelisted keys and values
  IF jsonb_typeof(ctx) <> 'object' THEN RAISE EXCEPTION 'Invalid answers'; END IF;
  IF real_audience = 'student' AND ctx <> '{}'::jsonb THEN RAISE EXCEPTION 'Invalid answers'; END IF;
  FOR k IN SELECT jsonb_object_keys(ctx) LOOP
    IF k NOT IN ('ease', 'needs_most', 'tools_sufficient', 'wanted_capability') THEN RAISE EXCEPTION 'Invalid answers'; END IF;
  END LOOP;
  IF ctx ? 'ease' AND (jsonb_typeof(ctx -> 'ease') <> 'string' OR ctx ->> 'ease' NOT IN ('very_easy', 'easy', 'neutral', 'hard', 'very_hard')) THEN RAISE EXCEPTION 'Invalid answers'; END IF;
  IF ctx ? 'tools_sufficient' AND (jsonb_typeof(ctx -> 'tools_sufficient') <> 'string' OR ctx ->> 'tools_sufficient' NOT IN ('yes', 'mostly', 'no')) THEN RAISE EXCEPTION 'Invalid answers'; END IF;
  IF ctx ? 'needs_most' AND (jsonb_typeof(ctx -> 'needs_most') <> 'string' OR NOT (ctx ->> 'needs_most' = ANY (public.platform_feedback_categories('mentor')))) THEN RAISE EXCEPTION 'Invalid answers'; END IF;
  IF ctx ? 'wanted_capability' AND (jsonb_typeof(ctx -> 'wanted_capability') <> 'string' OR char_length(ctx ->> 'wanted_capability') > 1000) THEN RAISE EXCEPTION 'Invalid answers'; END IF;

  -- slow down floods: five a day each
  IF (SELECT count(*) FROM public.platform_feedback WHERE user_id = uid AND created_at > now() - interval '24 hours') >= 5 THEN
    RAISE EXCEPTION 'You have sent several messages today. Please try again tomorrow.' USING ERRCODE = 'P0001';
  END IF;
  -- the same words sent again within ten minutes (double click, a retry from another tab)
  SELECT * INTO fb FROM public.platform_feedback WHERE user_id = uid AND title = t AND message = m AND created_at > now() - interval '10 minutes' ORDER BY created_at DESC LIMIT 1;
  IF FOUND THEN RETURN jsonb_build_object('id', fb.id, 'duplicate', true, 'status', fb.status); END IF;

  INSERT INTO public.platform_feedback (user_id, audience, rating, category, feedback_type, title, message, improvement_suggestion, goal_context, feature_context, client_token)
  VALUES (uid, real_audience, _rating, _category, _feedback_type, t, m, imp, goal, ctx, _client_token)
  RETURNING * INTO fb;
  RETURN jsonb_build_object('id', fb.id, 'duplicate', false, 'status', fb.status);
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 6. My Feedback (the caller's own rows only; audience filter for the matching dashboard)
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_platform_feedback(_audience text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.platform_feedback_json(f) || jsonb_build_object('unread_reply',
            EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = uid AND n.type = 'feedback_reply' AND n.target_id = f.id AND coalesce(n.is_read, false) = false))
          ORDER BY f.created_at DESC)
     FROM public.platform_feedback f WHERE f.user_id = uid AND (_audience IS NULL OR f.audience = _audience)), '[]'::jsonb);
END $$;

-- one of my feedback items with its whole conversation; opening it marks its reply notifications as read
CREATE OR REPLACE FUNCTION public.my_platform_feedback_thread(_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); f public.platform_feedback;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE = '42501'; END IF;
  SELECT * INTO f FROM public.platform_feedback WHERE id = _id AND user_id = uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'That feedback was not found'; END IF;
  UPDATE public.notifications SET is_read = true WHERE user_id = uid AND type = 'feedback_reply' AND target_id = f.id AND coalesce(is_read, false) = false;
  RETURN jsonb_build_object('feedback', public.platform_feedback_json(f), 'replies', public.platform_feedback_replies_json(f.id));
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 7. Admin: list, read, reply, set status, summary, analytics
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_platform_feedback(
  _audience text, _search text DEFAULT NULL, _rating integer DEFAULT NULL, _category text DEFAULT NULL, _type text DEFAULT NULL, _status text DEFAULT NULL,
  _from date DEFAULT NULL, _to date DEFAULT NULL, _sort text DEFAULT 'newest', _limit integer DEFAULT 20, _offset integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE s text; lim integer := least(greatest(coalesce(_limit, 20), 1), 100); off integer := greatest(coalesce(_offset, 0), 0);
BEGIN
  PERFORM public.admin_i_require();
  IF _audience NOT IN ('student', 'mentor') THEN RAISE EXCEPTION 'Choose Student/Innovator or Mentor feedback'; END IF;
  s := nullif(btrim(coalesce(_search, '')), '');
  IF s IS NOT NULL THEN s := '%' || replace(replace(replace(lower(left(s, 80)), '\', '\\'), '%', '\%'), '_', '\_') || '%'; END IF;

  RETURN (
    WITH filt AS (
      SELECT f.id, f.created_at, f.rating, f.status
        FROM public.platform_feedback f JOIN public.profiles p ON p.id = f.user_id
       WHERE f.audience = _audience
         AND (s IS NULL OR lower(coalesce(p.full_name, '')) LIKE s OR lower(coalesce(p.username, '')) LIKE s OR lower(f.title) LIKE s)
         AND (_rating IS NULL OR f.rating = _rating)
         AND (_category IS NULL OR f.category = _category)
         AND (_type IS NULL OR f.feedback_type = _type)
         AND (_status IS NULL OR f.status = _status)
         AND (_from IS NULL OR f.created_at >= _from::timestamptz)
         AND (_to IS NULL OR f.created_at < (_to + 1)::timestamptz)),
    ranked AS (
      SELECT l.id, row_number() OVER (ORDER BY
               CASE WHEN _sort = 'oldest' THEN l.created_at END ASC,
               CASE WHEN _sort = 'rating_desc' THEN l.rating END DESC,
               CASE WHEN _sort = 'rating_asc' THEN l.rating END ASC,
               CASE WHEN _sort = 'status' THEN array_position(ARRAY['new','under_review','replied','resolved'], l.status) END ASC,
               l.created_at DESC, l.id) AS ord
        FROM filt l)
    SELECT jsonb_build_object('total', (SELECT count(*) FROM filt), 'limit', lim, 'offset', off,
      'rows', coalesce((SELECT jsonb_agg(public.platform_feedback_json(f2) || jsonb_build_object('person', public.platform_feedback_person(f2.user_id),
                 'role', CASE f2.audience WHEN 'mentor' THEN 'Mentor' ELSE 'Student / Innovator' END) ORDER BY r.ord)
                FROM ranked r JOIN public.platform_feedback f2 ON f2.id = r.id WHERE r.ord > off AND r.ord <= off + lim), '[]'::jsonb)));
END $$;

CREATE OR REPLACE FUNCTION public.admin_get_platform_feedback(_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE f public.platform_feedback;
BEGIN
  PERFORM public.admin_i_require();
  SELECT * INTO f FROM public.platform_feedback WHERE id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'That feedback was not found'; END IF;
  RETURN jsonb_build_object('feedback', public.platform_feedback_json(f) || jsonb_build_object('person', public.platform_feedback_person(f.user_id),
           'role', CASE f.audience WHEN 'mentor' THEN 'Mentor' ELSE 'Student / Innovator' END),
         'replies', public.platform_feedback_replies_json(f.id));
END $$;

CREATE OR REPLACE FUNCTION public.admin_reply_platform_feedback(_id uuid, _body text, _client_token uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); f public.platform_feedback; b text := btrim(coalesce(_body, '')); rid uuid; before_status text;
BEGIN
  IF char_length(b) < 1 THEN RAISE EXCEPTION 'Please write a reply first'; END IF;
  IF char_length(b) > 4000 THEN RAISE EXCEPTION 'The reply is too long (4000 characters at most)'; END IF;
  SELECT * INTO f FROM public.platform_feedback WHERE id = _id FOR UPDATE;       -- also serialises two admins answering at once
  IF NOT FOUND THEN RAISE EXCEPTION 'That feedback was not found'; END IF;
  before_status := f.status;

  -- a retry carrying the same token changes nothing and notifies nobody a second time
  IF _client_token IS NOT NULL THEN
    SELECT id INTO rid FROM public.platform_feedback_replies WHERE feedback_id = f.id AND client_token = _client_token;
    IF FOUND THEN RETURN jsonb_build_object('id', rid, 'duplicate', true, 'status', f.status); END IF;
  END IF;

  INSERT INTO public.platform_feedback_replies (feedback_id, admin_id, body, client_token) VALUES (f.id, uid, b, _client_token) RETURNING id INTO rid;
  UPDATE public.platform_feedback SET reply_count = reply_count + 1, last_reply_at = now(),
         status = CASE WHEN status IN ('new', 'under_review') THEN 'replied' ELSE status END WHERE id = f.id RETURNING * INTO f;

  -- the recipient is the feedback's own stored author, never a value from the browser
  BEGIN
    INSERT INTO public.notifications (user_id, actor_id, type, title, message, snippet, target_type, target_id)
    VALUES (f.user_id, uid, 'feedback_reply', 'Admin replied to your feedback', 'replied as Admin to your feedback “' || left(f.title, 100) || '”', left(b, 140),
            CASE f.audience WHEN 'mentor' THEN 'feedback_mentor' ELSE 'feedback_student' END, f.id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'feedback reply notification: %', SQLERRM;
  END;
  PERFORM public.admin_i_log('feedback.reply', 'platform_feedback', f.id::text, f.user_id, NULL, jsonb_build_object('status', before_status), jsonb_build_object('status', f.status, 'reply_id', rid));
  RETURN jsonb_build_object('id', rid, 'duplicate', false, 'status', f.status);
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_platform_feedback_status(_id uuid, _status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); f public.platform_feedback; old text;
BEGIN
  IF _status IS NULL OR _status NOT IN ('new', 'under_review', 'replied', 'resolved') THEN RAISE EXCEPTION 'Choose a valid status'; END IF;
  SELECT * INTO f FROM public.platform_feedback WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That feedback was not found'; END IF;
  old := f.status;
  IF old <> _status THEN
    UPDATE public.platform_feedback SET status = _status WHERE id = f.id;
    PERFORM public.admin_i_log('feedback.status', 'platform_feedback', f.id::text, f.user_id, NULL, jsonb_build_object('status', old), jsonb_build_object('status', _status));
  END IF;
  RETURN jsonb_build_object('id', f.id, 'status', _status, 'previous', old);
END $$;

CREATE OR REPLACE FUNCTION public.admin_platform_feedback_summary() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.admin_i_require();
  RETURN (SELECT jsonb_build_object(
    'student', jsonb_build_object('total', count(*) FILTER (WHERE audience = 'student'), 'new', count(*) FILTER (WHERE audience = 'student' AND status = 'new'),
                                  'avg_rating', round(avg(rating) FILTER (WHERE audience = 'student'), 2)),
    'mentor',  jsonb_build_object('total', count(*) FILTER (WHERE audience = 'mentor'),  'new', count(*) FILTER (WHERE audience = 'mentor' AND status = 'new'),
                                  'avg_rating', round(avg(rating) FILTER (WHERE audience = 'mentor'), 2)))
    FROM public.platform_feedback);
END $$;

CREATE OR REPLACE FUNCTION public.admin_platform_feedback_analytics(_audience text, _days integer DEFAULT 90) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE d integer := least(greatest(coalesce(_days, 90), 7), 365); since timestamptz;
BEGIN
  PERFORM public.admin_i_require();
  IF _audience NOT IN ('student', 'mentor') THEN RAISE EXCEPTION 'Choose Student/Innovator or Mentor feedback'; END IF;
  since := date_trunc('day', now()) - ((d - 1) || ' days')::interval;
  RETURN jsonb_build_object(
    'days', d,
    'total', (SELECT count(*) FROM public.platform_feedback WHERE audience = _audience),
    'avg_rating', (SELECT round(avg(rating), 2) FROM public.platform_feedback WHERE audience = _audience),
    'rating_distribution', (SELECT jsonb_agg(jsonb_build_object('rating', r, 'count', (SELECT count(*) FROM public.platform_feedback f WHERE f.audience = _audience AND f.rating = r)) ORDER BY r)
                              FROM generate_series(1, 5) r),
    'categories', coalesce((SELECT jsonb_agg(jsonb_build_object('category', category, 'count', c) ORDER BY c DESC, category)
                              FROM (SELECT category, count(*) c FROM public.platform_feedback WHERE audience = _audience GROUP BY category) x), '[]'::jsonb),
    'types', coalesce((SELECT jsonb_agg(jsonb_build_object('type', feedback_type, 'count', c) ORDER BY c DESC, feedback_type)
                         FROM (SELECT feedback_type, count(*) c FROM public.platform_feedback WHERE audience = _audience GROUP BY feedback_type) x), '[]'::jsonb),
    'statuses', coalesce((SELECT jsonb_agg(jsonb_build_object('status', status, 'count', c) ORDER BY status)
                            FROM (SELECT status, count(*) c FROM public.platform_feedback WHERE audience = _audience GROUP BY status) x), '[]'::jsonb),
    'trend', (SELECT jsonb_agg(jsonb_build_object('day', to_char(g.day, 'YYYY-MM-DD'), 'count', coalesce(t.c, 0), 'avg_rating', t.a) ORDER BY g.day)
                FROM generate_series(since, date_trunc('day', now()), interval '1 day') AS g(day)
                LEFT JOIN (SELECT date_trunc('day', created_at) AS day, count(*) c, round(avg(rating), 2) a FROM public.platform_feedback
                            WHERE audience = _audience AND created_at >= since GROUP BY 1) t ON t.day = g.day));
END $$;

-- the admin sidebar badge: feedback nobody has looked at yet
CREATE OR REPLACE FUNCTION public.admin_pending_counts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.admin_i_require();
  RETURN jsonb_build_object(
    'mentor_applications', (SELECT count(*) FROM public.mentor_applications WHERE status = 'pending'),
    'reports', (SELECT count(*) FROM public.content_reports WHERE status = 'pending'),
    'feedback', (SELECT count(*) FROM public.platform_feedback WHERE status = 'new'));
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 8. Who may run what (admin functions check the admin role themselves)
-- ---------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'submit_platform_feedback(text,integer,text,text,text,text,text,text,jsonb,uuid)', 'my_platform_feedback(text)', 'my_platform_feedback_thread(uuid)',
    'admin_list_platform_feedback(text,text,integer,text,text,text,date,date,text,integer,integer)', 'admin_get_platform_feedback(uuid)',
    'admin_reply_platform_feedback(uuid,text,uuid)', 'admin_set_platform_feedback_status(uuid,text)', 'admin_platform_feedback_summary()',
    'admin_platform_feedback_analytics(text,integer)', 'admin_pending_counts()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.platform_feedback_touch() FROM PUBLIC, anon, authenticated;

-- =====================================================================================================
-- ROLLBACK NOTES (nothing here deletes existing data; to undo by hand)
--   DROP FUNCTION public.submit_platform_feedback(text,integer,text,text,text,text,text,text,jsonb,uuid) and the other functions above;
--   DROP TABLE public.platform_feedback_replies, public.platform_feedback;   (this removes the feedback people sent: export first)
--   Re-apply 20260926100000_admin_platform.sql to restore the previous admin_pending_counts().
--   Restore the old notifications insert policy from 20260922040000_network_and_notification_channels.sql (NOT recommended: it lets anyone forge notices).
-- =====================================================================================================
