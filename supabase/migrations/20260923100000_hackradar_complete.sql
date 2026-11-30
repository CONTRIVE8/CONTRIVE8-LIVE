-- =====================================================================================================
-- HackRadar, completed. Everything here ADDS to the existing HackRadar; no table is dropped or rebuilt
-- and no row is deleted. It is safe to run more than once.
--
--   1.  Server-owned columns (popularity, counters, lifecycle) that clients can never write
--   2.  hackathon_events  : real, de-duplicated view / register-click / share signals
--   3.  popularity score   : explainable, normalised, time-decayed, recalculated by the database
--   4.  lifecycle          : status from dates, stale / archived handling for vanished source listings
--   5.  notifications      : 'hackradar' type, deadline alerts (no duplicates), weekly digest (opt-in)
--   6.  teams              : lock the direct-write holes, add the create/invite/apply/accept/leave flow
--   7.  admin overview     : ingestion + trending health for admins only
--   8.  schedules          : pg_cron jobs (ingest every 6h, scoring every 30 min, alerts hourly, digest weekly)
-- =====================================================================================================

-- ---------------------------------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE public.hackathons
  ADD COLUMN IF NOT EXISTS shares_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS register_clicks_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS popularity_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS score_breakdown jsonb,
  ADD COLUMN IF NOT EXISTS lifecycle text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS missing_runs integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS source_missing_since timestamptz,
  ADD COLUMN IF NOT EXISTS missing_checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS ai_meta jsonb;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hackathons_lifecycle_check') THEN
    ALTER TABLE public.hackathons ADD CONSTRAINT hackathons_lifecycle_check CHECK (lifecycle IN ('active', 'stale', 'archived'));
  END IF;
  -- Only http(s) links may be stored as a registration / external URL (NOT VALID: old rows are left alone,
  -- every new write is checked). Stops "javascript:" style links reaching the Register button.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hackathons_registration_url_http') THEN
    ALTER TABLE public.hackathons ADD CONSTRAINT hackathons_registration_url_http
      CHECK (registration_url IS NULL OR registration_url ~* '^https?://') NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hackathons_external_url_http') THEN
    ALTER TABLE public.hackathons ADD CONSTRAINT hackathons_external_url_http
      CHECK (external_url IS NULL OR external_url ~* '^https?://') NOT VALID;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS hackathons_popularity_idx ON public.hackathons (popularity_score DESC) WHERE lifecycle <> 'archived';
CREATE INDEX IF NOT EXISTS hackathons_lifecycle_idx ON public.hackathons (lifecycle, status);
CREATE INDEX IF NOT EXISTS hackathon_saves_recent_idx ON public.hackathon_saves (hackathon_id, created_at DESC);

ALTER TABLE public.hackathon_ingestion_runs
  ADD COLUMN IF NOT EXISTS trigger text,
  ADD COLUMN IF NOT EXISTS triggered_by uuid,
  ADD COLUMN IF NOT EXISTS ai_classified integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ai_failed integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stale_marked integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS notes text;

-- Who is a signed-in browser session? (service role and the table owner are not, and are exempt below.)
-- Counters, the score, lifecycle and AI fields are written by the database / the ingest function only.
CREATE OR REPLACE FUNCTION public.protect_hackathon_server_fields() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE is_admin boolean;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  is_admin := coalesce(public.has_role(auth.uid(), 'admin'), false);
  IF TG_OP = 'INSERT' THEN
    NEW.popularity_score := 0; NEW.saves_count := 0; NEW.views_count := 0; NEW.shares_count := 0; NEW.register_clicks_count := 0;
    NEW.popularity_updated_at := NULL; NEW.score_breakdown := NULL; NEW.lifecycle := 'active'; NEW.missing_runs := 0;
    NEW.source_missing_since := NULL; NEW.missing_checked_at := NULL; NEW.ai_meta := NULL; NEW.ai_classified_at := NULL;
    IF NOT is_admin THEN
      NEW.is_verified := false; NEW.verified_by := NULL;
      NEW.source_slug := 'user'; NEW.external_id := NULL; NEW.dedupe_hash := NULL;
    END IF;
  ELSE
    NEW.popularity_score := OLD.popularity_score; NEW.saves_count := OLD.saves_count; NEW.views_count := OLD.views_count;
    NEW.shares_count := OLD.shares_count; NEW.register_clicks_count := OLD.register_clicks_count;
    NEW.popularity_updated_at := OLD.popularity_updated_at; NEW.score_breakdown := OLD.score_breakdown;
    NEW.lifecycle := OLD.lifecycle; NEW.missing_runs := OLD.missing_runs; NEW.source_missing_since := OLD.source_missing_since;
    NEW.missing_checked_at := OLD.missing_checked_at; NEW.ai_meta := OLD.ai_meta; NEW.ai_classified_at := OLD.ai_classified_at;
    IF NOT is_admin THEN
      NEW.is_verified := OLD.is_verified; NEW.verified_by := OLD.verified_by;
      NEW.source_slug := OLD.source_slug; NEW.external_id := OLD.external_id; NEW.dedupe_hash := OLD.dedupe_hash;
      NEW.creator_id := OLD.creator_id;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_protect_hackathon_server_fields ON public.hackathons;
CREATE TRIGGER trg_protect_hackathon_server_fields BEFORE INSERT OR UPDATE ON public.hackathons
  FOR EACH ROW EXECUTE FUNCTION public.protect_hackathon_server_fields();

-- Small log so a failing job is visible to admins instead of silently doing nothing.
CREATE TABLE IF NOT EXISTS public.hackradar_job_log (
  id bigserial PRIMARY KEY,
  job text NOT NULL,
  ok boolean NOT NULL,
  detail jsonb,
  ran_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.hackradar_job_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hackradar_job_log FROM anon, authenticated;
GRANT SELECT ON public.hackradar_job_log TO authenticated;
GRANT ALL ON public.hackradar_job_log TO service_role;
DROP POLICY IF EXISTS "Admins read job log" ON public.hackradar_job_log;
CREATE POLICY "Admins read job log" ON public.hackradar_job_log FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- ---------------------------------------------------------------------------------------------------
-- 2. Engagement events (views, clicks on the official Register button, shares)
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hackathon_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hackathon_id uuid NOT NULL REFERENCES public.hackathons(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('view', 'register_click', 'share')),
  channel text NOT NULL DEFAULT '' CHECK (channel IN ('', 'copy', 'native', 'whatsapp')),
  event_day date NOT NULL DEFAULT ((now() AT TIME ZONE 'utc')::date),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- One signal of each kind (and share channel) per person per hackathon per day: refresh-spamming adds nothing.
CREATE UNIQUE INDEX IF NOT EXISTS hackathon_events_dedupe_uidx ON public.hackathon_events (hackathon_id, user_id, kind, channel, event_day);
CREATE INDEX IF NOT EXISTS hackathon_events_recent_idx ON public.hackathon_events (hackathon_id, created_at DESC);
CREATE INDEX IF NOT EXISTS hackathon_events_user_idx ON public.hackathon_events (user_id, created_at DESC);
ALTER TABLE public.hackathon_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hackathon_events FROM anon, authenticated;
GRANT SELECT ON public.hackathon_events TO authenticated;       -- reads only; the table is written through record_hackathon_event()
GRANT ALL ON public.hackathon_events TO service_role;
DROP POLICY IF EXISTS "Users read own events" ON public.hackathon_events;
CREATE POLICY "Users read own events" ON public.hackathon_events FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Admins read all events" ON public.hackathon_events;
CREATE POLICY "Admins read all events" ON public.hackathon_events FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- The only way to record an event. Identity is auth.uid(), never a parameter. Signed-out visitors, the event's own
-- creator and anyone over the hourly cap record nothing (so the score cannot be pumped by one account or by anon traffic).
CREATE OR REPLACE FUNCTION public.record_hackathon_event(_hackathon uuid, _kind text, _channel text DEFAULT '')
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); h record; ch text := coalesce(_channel, ''); n integer;
BEGIN
  IF uid IS NULL THEN RETURN false; END IF;
  IF _kind NOT IN ('view', 'register_click', 'share') THEN RAISE EXCEPTION 'unknown event kind'; END IF;
  IF _kind = 'share' THEN
    IF ch NOT IN ('copy', 'native', 'whatsapp') THEN RAISE EXCEPTION 'unknown share channel'; END IF;
  ELSE
    ch := '';
  END IF;
  SELECT id, creator_id, lifecycle INTO h FROM public.hackathons WHERE id = _hackathon;
  IF NOT FOUND OR h.lifecycle = 'archived' THEN RETURN false; END IF;
  IF h.creator_id = uid THEN RETURN false; END IF;
  IF (SELECT count(*) FROM public.hackathon_events WHERE user_id = uid AND created_at > now() - interval '1 hour') >= 120 THEN RETURN false; END IF;

  INSERT INTO public.hackathon_events (hackathon_id, user_id, kind, channel) VALUES (_hackathon, uid, _kind, ch)
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN false; END IF;

  UPDATE public.hackathons SET
    views_count = views_count + (CASE WHEN _kind = 'view' THEN 1 ELSE 0 END),
    register_clicks_count = register_clicks_count + (CASE WHEN _kind = 'register_click' THEN 1 ELSE 0 END),
    shares_count = shares_count + (CASE WHEN _kind = 'share' THEN 1 ELSE 0 END)
  WHERE id = _hackathon;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.record_hackathon_event(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_hackathon_event(uuid, text, text) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 3. Popularity score
--
--   score = 10 x 100 x ( 0.30 saves + 0.20 views + 0.20 recent engagement + 0.15 register clicks
--                        + 0.10 shares + 0.05 freshness ) x deadline factor
--
--   Every count is log-scaled against a cap, n(x, cap) = min(1, ln(1+x) / ln(1+cap)), so one big number cannot
--   swamp the rest. "Recent engagement" is the last 14 days of events and saves, each halving every 3.5 days.
--   Freshness halves every 14 days since the listing first appeared. A deadline within 7 days adds at most +10%
--   to a score that already exists, so closing soon alone can never make something trend.
--   Finished and archived listings score 0. A failure leaves the old scores exactly as they were.
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.recalculate_hackathon_popularity() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE changed integer := 0;
BEGIN
  BEGIN
    -- keep the saved counter honest (the trigger maintains it; this repairs any drift)
    UPDATE public.hackathons h SET saves_count = s.c
      FROM (SELECT hackathon_id, count(*)::int AS c FROM public.hackathon_saves GROUP BY hackathon_id) s
      WHERE s.hackathon_id = h.id AND h.saves_count <> s.c;
    UPDATE public.hackathons h SET saves_count = 0
      WHERE h.saves_count <> 0 AND NOT EXISTS (SELECT 1 FROM public.hackathon_saves s WHERE s.hackathon_id = h.id);

    WITH recent AS (
      SELECT hackathon_id, sum(w) AS r FROM (
        SELECT hackathon_id,
               (CASE kind WHEN 'view' THEN 1.0 WHEN 'register_click' THEN 4.0 ELSE 3.0 END)
               * power(0.5, extract(epoch FROM (now() - created_at)) / 86400.0 / 3.5) AS w
          FROM public.hackathon_events WHERE created_at > now() - interval '14 days'
        UNION ALL
        SELECT hackathon_id, 3.0 * power(0.5, extract(epoch FROM (now() - created_at)) / 86400.0 / 3.5)
          FROM public.hackathon_saves WHERE created_at > now() - interval '14 days'
      ) x GROUP BY hackathon_id
    ), parts AS (
      SELECT h.id,
        least(1, ln(1 + h.saves_count) / ln(31))                        AS n_saves,
        least(1, ln(1 + h.views_count) / ln(301))                       AS n_views,
        least(1, ln(1 + coalesce(r.r, 0)) / ln(26))                     AS n_recent,
        least(1, ln(1 + h.register_clicks_count) / ln(61))              AS n_clicks,
        least(1, ln(1 + h.shares_count) / ln(31))                       AS n_shares,
        power(0.5, greatest(0, extract(epoch FROM (now() - coalesce(h.first_seen_at, h.created_at))) / 86400.0) / 14.0) AS n_fresh,
        CASE WHEN h.registration_deadline > now() AND h.registration_deadline <= now() + interval '7 days'
             THEN 1 + 0.10 * (1 - extract(epoch FROM (h.registration_deadline - now())) / 86400.0 / 7.0) ELSE 1 END AS deadline_factor,
        (h.status = 'completed' OR h.lifecycle = 'archived') AS dead
      FROM public.hackathons h LEFT JOIN recent r ON r.hackathon_id = h.id
    ), scored AS (
      SELECT p.*, CASE WHEN p.dead THEN 0 ELSE round(10 * 100 * (0.30 * n_saves + 0.20 * n_views + 0.20 * n_recent + 0.15 * n_clicks + 0.10 * n_shares + 0.05 * n_fresh) * deadline_factor)::int END AS score
      FROM parts p
    )
    UPDATE public.hackathons h SET
      popularity_score = s.score,
      popularity_updated_at = now(),
      score_breakdown = jsonb_build_object(
        'saves', round(s.n_saves::numeric, 3), 'views', round(s.n_views::numeric, 3), 'recent', round(s.n_recent::numeric, 3),
        'register_clicks', round(s.n_clicks::numeric, 3), 'shares', round(s.n_shares::numeric, 3), 'freshness', round(s.n_fresh::numeric, 3),
        'deadline_factor', round(s.deadline_factor::numeric, 3))
    FROM scored s
    WHERE s.id = h.id AND (h.popularity_score IS DISTINCT FROM s.score OR h.score_breakdown IS NULL OR h.popularity_updated_at < now() - interval '1 day');
    GET DIAGNOSTICS changed = ROW_COUNT;
    INSERT INTO public.hackradar_job_log (job, ok, detail) VALUES ('popularity', true, jsonb_build_object('rows', changed));
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.hackradar_job_log (job, ok, detail) VALUES ('popularity', false, jsonb_build_object('error', SQLERRM));
    RAISE WARNING 'recalculate_hackathon_popularity failed, previous scores kept: %', SQLERRM;
    RETURN -1;
  END;
  RETURN changed;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 4. Lifecycle: status from dates, stale / archived handling
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.refresh_hackathon_lifecycle() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n1 integer := 0; n2 integer := 0;
BEGIN
  BEGIN
    UPDATE public.hackathons SET status = CASE WHEN now() < start_date THEN 'upcoming' WHEN now() > end_date THEN 'completed' ELSE 'live' END
    WHERE status IS DISTINCT FROM CASE WHEN now() < start_date THEN 'upcoming' WHEN now() > end_date THEN 'completed' ELSE 'live' END;
    GET DIAGNOSTICS n1 = ROW_COUNT;
    -- finished long ago: keep the row (history), just retire it from "active"
    UPDATE public.hackathons SET lifecycle = 'archived' WHERE status = 'completed' AND end_date < now() - interval '90 days' AND lifecycle <> 'archived';
    GET DIAGNOSTICS n2 = ROW_COUNT;
    INSERT INTO public.hackradar_job_log (job, ok, detail) VALUES ('lifecycle', true, jsonb_build_object('status_changed', n1, 'archived', n2));
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.hackradar_job_log (job, ok, detail) VALUES ('lifecycle', false, jsonb_build_object('error', SQLERRM));
    RAISE WARNING 'refresh_hackathon_lifecycle failed: %', SQLERRM;
    RETURN -1;
  END;
  RETURN n1 + n2;
END $$;

-- Called by the ingest function after a SUCCESSFUL run of one source, with every external id that source returned.
-- Nothing is deleted: a vanished listing becomes 'stale' after 2 separate misses and 'archived' after 4, and is
-- restored the moment the source returns it again. Misses are counted at most once per 3 hours so pressing
-- "Run now" repeatedly cannot archive anything, and a suspiciously small result is ignored altogether.
CREATE OR REPLACE FUNCTION public.mark_source_missing(_source text, _seen text[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE known integer; seen_n integer := coalesce(array_length(_seen, 1), 0); restored integer := 0; missed integer := 0;
BEGIN
  IF seen_n = 0 THEN RETURN jsonb_build_object('skipped', 'source returned nothing'); END IF;
  SELECT count(*) INTO known FROM public.hackathons
    WHERE source_slug = _source AND external_id IS NOT NULL AND lifecycle <> 'archived' AND status <> 'completed';
  IF known >= 5 AND seen_n < known * 0.3 THEN
    RETURN jsonb_build_object('skipped', 'result looks incomplete', 'known', known, 'seen', seen_n);
  END IF;

  UPDATE public.hackathons SET missing_runs = 0, source_missing_since = NULL, missing_checked_at = NULL,
         lifecycle = CASE WHEN lifecycle IN ('stale', 'archived') AND status <> 'completed' THEN 'active' ELSE lifecycle END
    WHERE source_slug = _source AND external_id = ANY (_seen) AND (missing_runs > 0 OR lifecycle = 'stale');
  GET DIAGNOSTICS restored = ROW_COUNT;

  UPDATE public.hackathons SET
      missing_runs = missing_runs + 1,
      source_missing_since = coalesce(source_missing_since, now()),
      missing_checked_at = now(),
      lifecycle = CASE WHEN missing_runs + 1 >= 4 THEN 'archived' WHEN missing_runs + 1 >= 2 THEN 'stale' ELSE lifecycle END
    WHERE source_slug = _source AND external_id IS NOT NULL AND NOT (external_id = ANY (_seen))
      AND lifecycle <> 'archived' AND status <> 'completed'
      AND (missing_checked_at IS NULL OR missing_checked_at < now() - interval '3 hours');
  GET DIAGNOSTICS missed = ROW_COUNT;
  RETURN jsonb_build_object('restored', restored, 'missed', missed);
END $$;
REVOKE ALL ON FUNCTION public.mark_source_missing(text, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_source_missing(text, text[]) TO service_role;

-- ---------------------------------------------------------------------------------------------------
-- 5. Notifications: 'hackradar' type, deadline alerts, weekly digest
-- ---------------------------------------------------------------------------------------------------
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.notifications'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ~ '\mtype\M'
  LOOP EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I', c.conname); END LOOP;
  ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (
    'like', 'comment', 'follow', 'mention', 'message', 'subscribe',
    'connection_request', 'connection_accepted',
    'mentor_approved', 'mentor_rejected', 'investor_interest', 'job_application',
    'repost', 'hackradar'
  ));
END $$;

-- One row per (person, hackathon, kind, window): the unique index is what makes "exactly once" a database fact.
ALTER TABLE public.hackathon_alerts ADD COLUMN IF NOT EXISTS window_hours integer NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS hackathon_alerts_once_uidx ON public.hackathon_alerts (user_id, hackathon_id, alert_type, window_hours);
-- Users may read their own alert history; they can no longer write it (that was a way to fake or reset alerts).
REVOKE INSERT, UPDATE, DELETE ON public.hackathon_alerts FROM authenticated;

CREATE OR REPLACE FUNCTION public.hackradar_notify(_user uuid, _title text, _message text, _hackathon uuid, _actor uuid DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.notifications (user_id, actor_id, type, title, message, target_type, target_id)
  VALUES (_user, _actor, 'hackradar', _title, _message, CASE WHEN _hackathon IS NULL THEN 'hackradar' ELSE 'hackathon' END, _hackathon)
$$;
REVOKE ALL ON FUNCTION public.hackradar_notify(uuid, text, text, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Saved hackathons only. For each saved hackathon the person gets ONE reminder: the tightest of their chosen windows
-- (default 72h and 24h) that applies right now. Wider windows that have already passed are recorded silently so a late
-- save never produces a pile of reminders. Switched off in Settings -> HackRadar = never stored (see drop_disabled_notification).
CREATE OR REPLACE FUNCTION public.send_hackathon_deadline_alerts() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; w integer; hrs integer[]; hours_left numeric; sent integer := 0; fresh boolean; tight_fresh boolean; tight integer; day_txt text;
BEGIN
  FOR r IN
    SELECT s.user_id, h.id AS hid, h.title, h.registration_deadline AS dl, h.start_date AS sd, p.notify_deadline_hours AS ph
      FROM public.hackathon_saves s
      JOIN public.hackathons h ON h.id = s.hackathon_id
      LEFT JOIN public.hackradar_preferences p ON p.user_id = s.user_id
     WHERE h.lifecycle = 'active' AND h.status <> 'completed'
       AND ((h.registration_deadline > now() AND h.registration_deadline <= now() + interval '14 days')
         OR (h.start_date > now() AND h.start_date <= now() + interval '24 hours'))
  LOOP
    BEGIN
      -- deadline reminders
      IF r.dl IS NOT NULL AND r.dl > now() THEN
        hours_left := extract(epoch FROM (r.dl - now())) / 3600.0;
        hrs := coalesce(r.ph, ARRAY[72, 24]);   -- no preferences row = the defaults; an empty list = the person turned reminders off
        tight := NULL;
        SELECT min(x) INTO tight FROM unnest(hrs) x WHERE x > 0 AND x <= 720 AND hours_left <= x;
        IF tight IS NOT NULL THEN
          tight_fresh := false;
          FOR w IN SELECT DISTINCT x FROM unnest(hrs) x WHERE x > 0 AND x <= 720 AND hours_left <= x ORDER BY x LOOP
            INSERT INTO public.hackathon_alerts (user_id, hackathon_id, alert_type, window_hours, fire_at, sent_at)
              VALUES (r.user_id, r.hid, 'deadline', w, r.dl - make_interval(hours => w), now())
              ON CONFLICT DO NOTHING;
            GET DIAGNOSTICS sent = ROW_COUNT;  -- reuse as a scratch flag
            fresh := (sent > 0);
            IF w = tight THEN tight_fresh := fresh; END IF;
          END LOOP;
          sent := 0;
          IF tight_fresh THEN
            day_txt := CASE WHEN hours_left <= 24 THEN 'in about ' || greatest(1, round(hours_left))::int || ' hour' || (CASE WHEN round(hours_left) <= 1 THEN '' ELSE 's' END)
                            ELSE 'in ' || ceil(hours_left / 24.0)::int || ' days' END;
            PERFORM public.hackradar_notify(r.user_id,
              CASE WHEN hours_left <= 24 THEN 'Deadline tomorrow' ELSE 'Deadline approaching' END,
              'Your saved hackathon "' || r.title || '" closes registration ' || day_txt || '.', r.hid);
          END IF;
        END IF;
      END IF;
      -- starting within 24h (once)
      IF r.sd > now() AND r.sd <= now() + interval '24 hours' THEN
        INSERT INTO public.hackathon_alerts (user_id, hackathon_id, alert_type, window_hours, fire_at, sent_at)
          VALUES (r.user_id, r.hid, 'starting', 24, r.sd - interval '24 hours', now()) ON CONFLICT DO NOTHING;
        GET DIAGNOSTICS sent = ROW_COUNT;
        IF sent > 0 THEN
          PERFORM public.hackradar_notify(r.user_id, 'Starting soon', 'Your saved hackathon "' || r.title || '" starts within 24 hours.', r.hid);
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- one bad row never stops the rest; the sub-transaction undid the half-written alert so it will be retried
      INSERT INTO public.hackradar_job_log (job, ok, detail) VALUES ('alerts', false, jsonb_build_object('hackathon', r.hid, 'user', r.user_id, 'error', SQLERRM));
    END;
  END LOOP;
  RETURN (SELECT count(*) FROM public.hackathon_alerts WHERE sent_at > now() - interval '5 minutes');
END $$;

CREATE TABLE IF NOT EXISTS public.hackradar_digest_log (
  user_id uuid NOT NULL,
  week_start date NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, week_start)
);
ALTER TABLE public.hackradar_digest_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hackradar_digest_log FROM anon, authenticated;
GRANT ALL ON public.hackradar_digest_log TO service_role;

-- Opt-in only: a person gets the digest when they have HackRadar preferences with the weekly digest ON and the
-- HackRadar switch in Settings ON. One per person per week (primary key), in-app notification only.
CREATE OR REPLACE FUNCTION public.send_hackradar_weekly_digest() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE wk date := date_trunc('week', now())::date; u record; trending int; students int; ai int; closing int; parts text[]; sent int := 0; ins int;
BEGIN
  SELECT count(*) INTO trending FROM (SELECT 1 FROM public.hackathons WHERE lifecycle = 'active' AND status <> 'completed' AND popularity_score > 0 ORDER BY popularity_score DESC LIMIT 5) t;
  SELECT count(*) INTO students FROM public.hackathons WHERE lifecycle = 'active' AND status <> 'completed' AND is_student_only AND (registration_deadline IS NULL OR registration_deadline > now());
  SELECT count(*) INTO ai FROM public.hackathons WHERE lifecycle = 'active' AND status <> 'completed' AND (registration_deadline IS NULL OR registration_deadline > now())
     AND themes && ARRAY['AI', 'ai', 'Machine Learning', 'ml'];
  FOR u IN SELECT user_id FROM public.hackradar_preferences WHERE weekly_digest IS TRUE LOOP
    BEGIN
      IF NOT public.notification_enabled(u.user_id, 'hackradar') THEN CONTINUE; END IF;
      SELECT count(*) INTO closing FROM public.hackathon_saves s JOIN public.hackathons h ON h.id = s.hackathon_id
        WHERE s.user_id = u.user_id AND h.registration_deadline > now() AND h.registration_deadline <= now() + interval '7 days' AND h.status <> 'completed';
      parts := ARRAY[]::text[];
      IF trending > 0 THEN parts := parts || (trending || ' trending hackathon' || CASE WHEN trending = 1 THEN '' ELSE 's' END); END IF;
      IF students > 0 THEN parts := parts || (students || ' student-only'); END IF;
      IF ai > 0 THEN parts := parts || (ai || ' AI/ML'); END IF;
      IF closing > 0 THEN parts := parts || (closing || ' saved closing this week'); END IF;
      IF array_length(parts, 1) IS NULL THEN CONTINUE; END IF;
      INSERT INTO public.hackradar_digest_log (user_id, week_start) VALUES (u.user_id, wk) ON CONFLICT DO NOTHING;
      GET DIAGNOSTICS ins = ROW_COUNT;
      IF ins > 0 THEN
        PERFORM public.hackradar_notify(u.user_id, 'Your HackRadar Weekly', array_to_string(parts, ' · '), NULL);
        sent := sent + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO public.hackradar_job_log (job, ok, detail) VALUES ('digest', false, jsonb_build_object('user', u.user_id, 'error', SQLERRM));
    END;
  END LOOP;
  INSERT INTO public.hackradar_job_log (job, ok, detail) VALUES ('digest', true, jsonb_build_object('sent', sent));
  RETURN sent;
END $$;

CREATE OR REPLACE FUNCTION public.hackradar_maintenance() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.refresh_hackathon_lifecycle();
  PERFORM public.recalculate_hackathon_popularity();
  DELETE FROM public.hackradar_job_log WHERE ran_at < now() - interval '30 days';
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 6. Teams
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE public.hackathon_teams ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE public.hackathon_team_applications ADD COLUMN IF NOT EXISTS role text;
ALTER TABLE public.hackathon_team_invites ADD COLUMN IF NOT EXISTS role text;
ALTER TABLE public.hackathon_teammate_posts ADD COLUMN IF NOT EXISTS team_id uuid REFERENCES public.hackathon_teams(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS hackathon_team_apps_pending_uidx ON public.hackathon_team_applications (team_id, applicant_id) WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS hackathon_team_invites_pending_uidx ON public.hackathon_team_invites (team_id, invitee_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS hackathon_teams_hackathon_idx ON public.hackathon_teams (hackathon_id);

-- Direct writes are closed: joining, accepting and removing happen only through the functions below, which check who is
-- asking. (The old policies let anyone insert themselves as a member of any team and let an applicant mark their own
-- application "accepted".)
DROP POLICY IF EXISTS "Owner or self manage member" ON public.hackathon_team_members;
REVOKE INSERT, UPDATE, DELETE ON public.hackathon_team_members FROM authenticated, anon;
REVOKE INSERT, UPDATE, DELETE ON public.hackathon_team_applications FROM authenticated, anon;
REVOKE INSERT, UPDATE, DELETE ON public.hackathon_team_invites FROM authenticated, anon;
REVOKE INSERT ON public.hackathon_teams FROM authenticated, anon;
REVOKE UPDATE ON public.hackathon_teams FROM authenticated, anon;
GRANT UPDATE (name, pitch, description, looking_for, required_skills, max_size, is_open) ON public.hackathon_teams TO authenticated;
DROP POLICY IF EXISTS "Owners update teams" ON public.hackathon_teams;
CREATE POLICY "Owners update teams" ON public.hackathon_teams FOR UPDATE TO authenticated
  USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);
DROP POLICY IF EXISTS "Admins delete teams" ON public.hackathon_teams;
CREATE POLICY "Admins delete teams" ON public.hackathon_teams FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE OR REPLACE FUNCTION public.team_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.max_size IS NULL OR NEW.max_size < 2 OR NEW.max_size > 10 THEN RAISE EXCEPTION 'Team size must be between 2 and 10'; END IF;
  IF NEW.max_size < (SELECT count(*) FROM public.hackathon_team_members WHERE team_id = NEW.id) THEN
    RAISE EXCEPTION 'Team size cannot be smaller than the current number of members';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_team_guard ON public.hackathon_teams;
CREATE TRIGGER trg_team_guard BEFORE UPDATE ON public.hackathon_teams FOR EACH ROW EXECUTE FUNCTION public.team_guard();

CREATE OR REPLACE FUNCTION public.team_member_count(_team uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::int FROM public.hackathon_team_members WHERE team_id = _team
$$;
CREATE OR REPLACE FUNCTION public.user_team_in_hackathon(_hackathon uuid, _user uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.team_id FROM public.hackathon_team_members m JOIN public.hackathon_teams t ON t.id = m.team_id
   WHERE t.hackathon_id = _hackathon AND m.user_id = _user LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.team_member_count(uuid), public.user_team_in_hackathon(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.team_member_count(uuid), public.user_team_in_hackathon(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_hackathon_team(_hackathon uuid, _name text, _pitch text DEFAULT NULL, _looking_for text[] DEFAULT '{}',
                                                        _required_skills text[] DEFAULT '{}', _max_size integer DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); h record; tid uuid; nm text := btrim(coalesce(_name, '')); sz integer;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in to create a team'; END IF;
  IF length(nm) < 2 OR length(nm) > 80 THEN RAISE EXCEPTION 'Team name must be 2-80 characters'; END IF;
  IF length(coalesce(_pitch, '')) > 1000 THEN RAISE EXCEPTION 'Description is too long'; END IF;
  SELECT id, status, lifecycle, team_size_max INTO h FROM public.hackathons WHERE id = _hackathon;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hackathon not found'; END IF;
  IF h.status = 'completed' OR h.lifecycle = 'archived' THEN RAISE EXCEPTION 'This hackathon is over'; END IF;
  IF public.user_team_in_hackathon(_hackathon, uid) IS NOT NULL THEN RAISE EXCEPTION 'You are already on a team for this hackathon'; END IF;
  sz := least(10, greatest(2, coalesce(_max_size, h.team_size_max, 4)));
  INSERT INTO public.hackathon_teams (hackathon_id, owner_id, name, pitch, looking_for, required_skills, max_size, is_open)
  VALUES (_hackathon, uid, nm, nullif(btrim(coalesce(_pitch, '')), ''),
          (SELECT coalesce(array_agg(left(btrim(x), 40)), '{}') FROM (SELECT x FROM unnest(coalesce(_looking_for, '{}')) x WHERE btrim(x) <> '' LIMIT 12) a),
          (SELECT coalesce(array_agg(left(btrim(x), 40)), '{}') FROM (SELECT x FROM unnest(coalesce(_required_skills, '{}')) x WHERE btrim(x) <> '' LIMIT 12) b),
          sz, true)
  RETURNING id INTO tid;
  INSERT INTO public.hackathon_team_members (team_id, user_id, role, status) VALUES (tid, uid, 'owner', 'member');
  RETURN tid;
END $$;

CREATE OR REPLACE FUNCTION public.apply_to_team(_team uuid, _message text DEFAULT NULL, _role text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); t record; aid uuid; hs record;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in to apply'; END IF;
  SELECT * INTO t FROM public.hackathon_teams WHERE id = _team;
  IF NOT FOUND THEN RAISE EXCEPTION 'Team not found'; END IF;
  SELECT status, lifecycle, title INTO hs FROM public.hackathons WHERE id = t.hackathon_id;
  IF hs.status = 'completed' OR hs.lifecycle = 'archived' THEN RAISE EXCEPTION 'This hackathon is over'; END IF;
  IF NOT t.is_open THEN RAISE EXCEPTION 'This team is closed'; END IF;
  IF public.team_member_count(_team) >= t.max_size THEN RAISE EXCEPTION 'This team is full'; END IF;
  IF public.user_team_in_hackathon(t.hackathon_id, uid) IS NOT NULL THEN RAISE EXCEPTION 'You are already on a team for this hackathon'; END IF;
  IF length(coalesce(_message, '')) > 500 THEN RAISE EXCEPTION 'Message is too long'; END IF;
  BEGIN
    INSERT INTO public.hackathon_team_applications (team_id, applicant_id, message, role)
    VALUES (_team, uid, nullif(btrim(coalesce(_message, '')), ''), nullif(left(btrim(coalesce(_role, '')), 40), '')) RETURNING id INTO aid;
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'You have already applied to this team';
  END;
  PERFORM public.hackradar_notify(t.owner_id, 'New team application', 'Someone applied to join "' || t.name || '" for ' || hs.title || '.', t.hackathon_id, uid);
  RETURN aid;
END $$;

CREATE OR REPLACE FUNCTION public.withdraw_team_application(_app uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.hackathon_team_applications SET status = 'withdrawn' WHERE id = _app AND applicant_id = auth.uid() AND status = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'No pending application to withdraw'; END IF;
END $$;

-- internal: put someone on a team (capacity, one-team-per-hackathon, then clear their other pending requests there)
CREATE OR REPLACE FUNCTION public.join_team_internal(_team uuid, _user uuid, _role text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t record;
BEGIN
  SELECT * INTO t FROM public.hackathon_teams WHERE id = _team FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Team not found'; END IF;
  IF public.team_member_count(_team) >= t.max_size THEN RAISE EXCEPTION 'This team is full'; END IF;
  IF public.user_team_in_hackathon(t.hackathon_id, _user) IS NOT NULL THEN RAISE EXCEPTION 'That person is already on a team for this hackathon'; END IF;
  INSERT INTO public.hackathon_team_members (team_id, user_id, role, status) VALUES (_team, _user, coalesce(nullif(_role, ''), 'member'), 'member');
  UPDATE public.hackathon_team_applications SET status = 'withdrawn'
    WHERE applicant_id = _user AND status = 'pending' AND team_id IN (SELECT id FROM public.hackathon_teams WHERE hackathon_id = t.hackathon_id);
  UPDATE public.hackathon_team_invites SET status = 'cancelled'
    WHERE invitee_id = _user AND status = 'pending' AND team_id IN (SELECT id FROM public.hackathon_teams WHERE hackathon_id = t.hackathon_id);
END $$;
REVOKE ALL ON FUNCTION public.join_team_internal(uuid, uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.respond_team_application(_app uuid, _accept boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); a record; t record;
BEGIN
  SELECT * INTO a FROM public.hackathon_team_applications WHERE id = _app FOR UPDATE;
  IF NOT FOUND OR a.status <> 'pending' THEN RAISE EXCEPTION 'This application is no longer pending'; END IF;
  SELECT * INTO t FROM public.hackathon_teams WHERE id = a.team_id;
  IF uid IS NULL OR (uid <> t.owner_id AND NOT coalesce(public.has_role(uid, 'admin'), false)) THEN RAISE EXCEPTION 'Only the team owner can answer applications'; END IF;
  IF _accept THEN
    PERFORM public.join_team_internal(a.team_id, a.applicant_id, a.role);
    UPDATE public.hackathon_team_applications SET status = 'accepted' WHERE id = _app;
    PERFORM public.hackradar_notify(a.applicant_id, 'Application accepted', 'You are now on the team "' || t.name || '".', t.hackathon_id, t.owner_id);
    RETURN 'accepted';
  END IF;
  UPDATE public.hackathon_team_applications SET status = 'rejected' WHERE id = _app;
  PERFORM public.hackradar_notify(a.applicant_id, 'Application update', 'Your application to "' || t.name || '" was not accepted.', t.hackathon_id, t.owner_id);
  RETURN 'rejected';
END $$;

CREATE OR REPLACE FUNCTION public.invite_to_team(_team uuid, _invitee uuid, _message text DEFAULT NULL, _role text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); t record; iid uuid;
BEGIN
  SELECT * INTO t FROM public.hackathon_teams WHERE id = _team;
  IF NOT FOUND THEN RAISE EXCEPTION 'Team not found'; END IF;
  IF uid IS NULL OR (uid <> t.owner_id AND NOT coalesce(public.has_role(uid, 'admin'), false)) THEN RAISE EXCEPTION 'Only the team owner can invite'; END IF;
  IF _invitee IS NULL OR _invitee = uid OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _invitee) THEN RAISE EXCEPTION 'Choose someone else to invite'; END IF;
  IF NOT t.is_open THEN RAISE EXCEPTION 'Reopen the team before inviting'; END IF;
  IF public.team_member_count(_team) >= t.max_size THEN RAISE EXCEPTION 'This team is full'; END IF;
  IF public.user_team_in_hackathon(t.hackathon_id, _invitee) IS NOT NULL THEN RAISE EXCEPTION 'That person is already on a team for this hackathon'; END IF;
  IF length(coalesce(_message, '')) > 500 THEN RAISE EXCEPTION 'Message is too long'; END IF;
  BEGIN
    INSERT INTO public.hackathon_team_invites (team_id, inviter_id, invitee_id, message, role)
    VALUES (_team, uid, _invitee, nullif(btrim(coalesce(_message, '')), ''), nullif(left(btrim(coalesce(_role, '')), 40), '')) RETURNING id INTO iid;
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'That person already has a pending invitation';
  END;
  PERFORM public.hackradar_notify(_invitee, 'Team invitation', 'You were invited to join "' || t.name || '".', t.hackathon_id, uid);
  RETURN iid;
END $$;

CREATE OR REPLACE FUNCTION public.respond_team_invite(_invite uuid, _accept boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); i record; t record;
BEGIN
  SELECT * INTO i FROM public.hackathon_team_invites WHERE id = _invite FOR UPDATE;
  IF NOT FOUND OR i.status <> 'pending' OR uid IS NULL OR i.invitee_id <> uid THEN RAISE EXCEPTION 'This invitation is not available'; END IF;
  SELECT * INTO t FROM public.hackathon_teams WHERE id = i.team_id;
  IF _accept THEN
    IF NOT t.is_open THEN RAISE EXCEPTION 'This team is closed'; END IF;
    PERFORM public.join_team_internal(i.team_id, uid, i.role);
    UPDATE public.hackathon_team_invites SET status = 'accepted' WHERE id = _invite;
    PERFORM public.hackradar_notify(t.owner_id, 'Invitation accepted', 'Someone joined "' || t.name || '".', t.hackathon_id, uid);
    RETURN 'accepted';
  END IF;
  UPDATE public.hackathon_team_invites SET status = 'declined' WHERE id = _invite;
  RETURN 'declined';
END $$;

CREATE OR REPLACE FUNCTION public.cancel_team_invite(_invite uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.hackathon_team_invites SET status = 'cancelled' WHERE id = _invite AND status = 'pending'
     AND (inviter_id = auth.uid() OR coalesce(public.has_role(auth.uid(), 'admin'), false));
  IF NOT FOUND THEN RAISE EXCEPTION 'No pending invitation to cancel'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.leave_team(_team uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); t record;
BEGIN
  SELECT * INTO t FROM public.hackathon_teams WHERE id = _team;
  IF NOT FOUND THEN RAISE EXCEPTION 'Team not found'; END IF;
  IF uid = t.owner_id THEN RAISE EXCEPTION 'The owner cannot leave; delete the team instead'; END IF;
  DELETE FROM public.hackathon_team_members WHERE team_id = _team AND user_id = uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'You are not on this team'; END IF;
  PERFORM public.hackradar_notify(t.owner_id, 'A member left', 'Someone left "' || t.name || '".', t.hackathon_id, uid);
END $$;

CREATE OR REPLACE FUNCTION public.remove_team_member(_team uuid, _user uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); t record;
BEGIN
  SELECT * INTO t FROM public.hackathon_teams WHERE id = _team;
  IF NOT FOUND THEN RAISE EXCEPTION 'Team not found'; END IF;
  IF uid IS NULL OR (uid <> t.owner_id AND NOT coalesce(public.has_role(uid, 'admin'), false)) THEN RAISE EXCEPTION 'Only the team owner can remove members'; END IF;
  IF _user = t.owner_id THEN RAISE EXCEPTION 'The owner cannot be removed'; END IF;
  DELETE FROM public.hackathon_team_members WHERE team_id = _team AND user_id = _user;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person is not on this team'; END IF;
  PERFORM public.hackradar_notify(_user, 'Removed from team', 'You were removed from "' || t.name || '".', t.hackathon_id, uid);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'create_hackathon_team(uuid,text,text,text[],text[],integer)', 'apply_to_team(uuid,text,text)', 'withdraw_team_application(uuid)',
    'respond_team_application(uuid,boolean)', 'invite_to_team(uuid,uuid,text,text)', 'respond_team_invite(uuid,boolean)',
    'cancel_team_invite(uuid)', 'leave_team(uuid)', 'remove_team_member(uuid,uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 7. Admin overview (admins only; nothing here is readable by anyone else)
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.hackradar_admin_overview() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE res jsonb; sched jsonb := NULL;
BEGIN
  IF NOT coalesce(public.has_role(auth.uid(), 'admin'), false) THEN RAISE EXCEPTION 'Admins only'; END IF;
  IF to_regclass('cron.job') IS NOT NULL THEN
    BEGIN
      EXECUTE $q$SELECT coalesce(jsonb_agg(jsonb_build_object('name', jobname, 'schedule', schedule, 'active', active)), '[]'::jsonb)
                  FROM cron.job WHERE jobname LIKE 'hackradar-%'$q$ INTO sched;
    EXCEPTION WHEN OTHERS THEN sched := NULL;
    END;
  END IF;
  SELECT jsonb_build_object(
    'health', (SELECT jsonb_build_object(
        'active', count(*) FILTER (WHERE lifecycle = 'active' AND status <> 'completed'),
        'upcoming', count(*) FILTER (WHERE lifecycle = 'active' AND status = 'upcoming'),
        'live', count(*) FILTER (WHERE lifecycle = 'active' AND status = 'live'),
        'recently_completed', count(*) FILTER (WHERE status = 'completed' AND end_date > now() - interval '14 days'),
        'stale', count(*) FILTER (WHERE lifecycle = 'stale'),
        'archived', count(*) FILTER (WHERE lifecycle = 'archived'),
        'unverified', count(*) FILTER (WHERE NOT coalesce(is_verified, false)))
      FROM public.hackathons),
    'trending', (SELECT coalesce(jsonb_agg(t), '[]'::jsonb) FROM (
        SELECT id, title, source_slug, popularity_score, saves_count, views_count, shares_count, register_clicks_count, score_breakdown, popularity_updated_at
          FROM public.hackathons WHERE lifecycle = 'active' AND status <> 'completed' ORDER BY popularity_score DESC, saves_count DESC LIMIT 10) t),
    'sources', (SELECT coalesce(jsonb_agg(s), '[]'::jsonb) FROM (
        SELECT src.slug, src.display_name, src.is_active, lr.status AS last_status, lr.started_at AS last_run_at, lr.duration_ms,
               lr.inserted_count, lr.updated_count, lr.skipped_count, lr.error, jsonb_array_length(coalesce(lr.error_details, '[]'::jsonb)) AS error_count,
               lr.ai_classified, lr.ai_failed, lr.stale_marked,
               (SELECT max(finished_at) FROM public.hackathon_ingestion_runs r WHERE r.source_slug = src.slug AND r.status = 'success') AS last_success_at,
               (SELECT max(finished_at) FROM public.hackathon_ingestion_runs r WHERE r.source_slug = src.slug AND r.status = 'error') AS last_failure_at
          FROM public.hackathon_sources src
          LEFT JOIN LATERAL (SELECT * FROM public.hackathon_ingestion_runs r WHERE r.source_slug = src.slug ORDER BY started_at DESC LIMIT 1) lr ON true
         WHERE src.type NOT IN ('user', 'manual') ORDER BY src.display_name) s),
    'jobs', (SELECT coalesce(jsonb_agg(j), '[]'::jsonb) FROM (
        SELECT job, ok, detail, ran_at FROM public.hackradar_job_log ORDER BY ran_at DESC LIMIT 15) j),
    'schedule', sched
  ) INTO res;
  RETURN res;
END $$;
REVOKE ALL ON FUNCTION public.hackradar_admin_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hackradar_admin_overview() TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 8. Schedules
--
-- The scheduled ingest does not hold any secret in the schema: it reads two Vault secrets
-- (hackradar_cron_secret, hackradar_project_url) at run time. See docs/HACKRADAR.md for the one-time setup.
-- Without them the job writes a clear line to hackradar_job_log and does nothing.
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.invoke_hackradar_ingest() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE sec text; base text;
BEGIN
  BEGIN
    EXECUTE $q$SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'hackradar_cron_secret' LIMIT 1$q$ INTO sec;
    EXECUTE $q$SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'hackradar_project_url' LIMIT 1$q$ INTO base;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.hackradar_job_log (job, ok, detail) VALUES ('ingest-schedule', false, jsonb_build_object('error', 'vault not available: ' || SQLERRM));
    RETURN;
  END;
  IF coalesce(sec, '') = '' OR coalesce(base, '') = '' THEN
    INSERT INTO public.hackradar_job_log (job, ok, detail) VALUES ('ingest-schedule', false,
      jsonb_build_object('error', 'Vault secrets hackradar_cron_secret and hackradar_project_url are not set'));
    RETURN;
  END IF;
  EXECUTE 'SELECT net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := $4)'
    USING rtrim(base, '/') || '/functions/v1/hackradar-ingest',
          jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', sec),
          jsonb_build_object('trigger', 'cron'), 60000;
  INSERT INTO public.hackradar_job_log (job, ok, detail) VALUES ('ingest-schedule', true, jsonb_build_object('requested', now()));
EXCEPTION WHEN OTHERS THEN
  INSERT INTO public.hackradar_job_log (job, ok, detail) VALUES ('ingest-schedule', false, jsonb_build_object('error', SQLERRM));
END $$;

-- None of the job functions are callable from the browser.
REVOKE ALL ON FUNCTION public.recalculate_hackathon_popularity(), public.refresh_hackathon_lifecycle(), public.send_hackathon_deadline_alerts(),
  public.send_hackradar_weekly_digest(), public.hackradar_maintenance(), public.invoke_hackradar_ingest() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recalculate_hackathon_popularity(), public.refresh_hackathon_lifecycle(), public.send_hackathon_deadline_alerts(),
  public.send_hackradar_weekly_digest(), public.hackradar_maintenance(), public.invoke_hackradar_ingest() TO service_role;

DO $$
BEGIN
  IF to_regclass('cron.job') IS NULL THEN
    RAISE NOTICE 'pg_cron is not installed here: HackRadar schedules were not created (enable the pg_cron extension and re-run).';
    RETURN;
  END IF;
  BEGIN
    PERFORM cron.schedule('hackradar-ingest',      '0 */6 * * *',  'SELECT public.invoke_hackradar_ingest()');
    PERFORM cron.schedule('hackradar-maintenance', '*/30 * * * *', 'SELECT public.hackradar_maintenance()');
    PERFORM cron.schedule('hackradar-alerts',      '5 * * * *',    'SELECT public.send_hackathon_deadline_alerts()');
    PERFORM cron.schedule('hackradar-digest',      '30 3 * * 1',   'SELECT public.send_hackradar_weekly_digest()');
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Could not create the HackRadar schedules: %', SQLERRM;
  END;
END $$;

-- First scoring pass so Trending is meaningful immediately after the migration.
SELECT public.refresh_hackathon_lifecycle();
SELECT public.recalculate_hackathon_popularity();
