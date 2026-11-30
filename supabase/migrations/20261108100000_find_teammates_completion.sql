-- =====================================================================================================================
-- HackRadar -> Find Teammates, completed (extends 20260923100000_hackradar_complete + 20261027100000_organizer_portal; nothing is rebuilt).
--
-- WHAT WAS WRONG (found by reading the code, not assumed)
--   * A post was written straight from the browser: no length / URL / skill checks, no limit per person, and a post could be
--     linked to ANY team id (someone else's team). Posts never closed: they stayed "open" after the author joined a team, the
--     team filled up, or the hackathon ended. The board loaded the 50 newest posts, with no search, filters or paging.
--   * The author's GitHub / portfolio were read from the profile table and shown to signed-out visitors.
--   * A post without a team only had "View hackathon". There was no response, no alert, no matching of skills.
--   * Two sessions could put one person on two teams of the same hackathon at the same instant, and a member could leave a
--     team between the size check and the insert of its registration (a team below the organizer's minimum could register).
--
-- WHAT THIS DOES
--   1. Posts are created / edited / closed / reopened / deleted ONLY through database functions that validate everything and
--      check who is asking. Direct INSERT/UPDATE/DELETE on the table is closed. A configurable limit (teammate_limits()) holds
--      every number in one place.
--   2. Posts close themselves (triggers + the 30-minute HackRadar maintenance job): author joined a team, team full / closed /
--      deleted, recruitment goal reached, hackathon over or registration closed, 60 days old. The author can reopen when allowed.
--   3. Skill matching: skills are normalised (ML = Machine Learning, JS = JavaScript ...) in ONE database function and compared
--      with the viewer's recorded profile skills. Percent = matched required skills / required skills. Nothing is invented.
--   4. list_teammate_posts() = search, filters, sorting and paging in the database, plus the viewer's available actions.
--   5. Responses to posts without a team, saved alerts (with once-per-person-per-post delivery and a daily cap), and
--      notifications for every recruitment event, all through the existing notifications table + email queue.
--   6. GitHub / portfolio links are held on the post and returned only according to the author's choice
--      (public / signed-in / private). The raw table no longer exposes them to anyone but the author.
--   7. Team membership: one team per person per hackathon is now race-free, and a registered team can no longer be changed in
--      a way that breaks the organizer's team-size rules. register_for_hackathon locks the team while it checks.
--
-- Backward compatible and safe to re-run. Existing posts, teams, members, applications and invites are kept.
-- ROLLBACK NOTES (nothing is deleted by this file): to undo by hand, restore the previous function bodies from
-- 20260923100000_hackradar_complete.sql / 20261027100000_organizer_portal.sql, re-create the two old policies on
-- hackathon_teammate_posts and GRANT INSERT, UPDATE, DELETE, SELECT on it to authenticated. The new columns/tables are harmless unused.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 0. Limits (the ONE place to change a number)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.teammate_limits() RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object(
    'max_open_posts_per_hackathon', 3,    -- open posts one person may have for one hackathon
    'headline_min', 5, 'headline_max', 120, 'message_max', 1000,
    'skills_max', 12, 'roles_max', 6, 'item_max', 40,
    'availability_max', 120, 'role_pref_max', 60, 'spots_max', 9,
    'post_expiry_days', 60,               -- an open post is closed automatically after this many days without an update
    'invite_expiry_days', 14,             -- a pending team invitation expires after this many days
    'alerts_max', 10, 'alert_notifications_per_day', 10,
    'response_message_max', 500, 'responses_per_day', 20)
$$;
CREATE OR REPLACE FUNCTION public.teammate_limit(_k text) RETURNS integer LANGUAGE sql IMMUTABLE AS $$ SELECT (public.teammate_limits() ->> _k)::integer $$;
GRANT EXECUTE ON FUNCTION public.teammate_limits(), public.teammate_limit(text) TO anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Skill normalisation: one table of aliases, one function. Unrelated skills are NOT merged.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.skill_aliases (
  alias text PRIMARY KEY CHECK (alias = lower(btrim(alias))),
  canonical text NOT NULL CHECK (canonical = lower(btrim(canonical)))
);
ALTER TABLE public.skill_aliases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.skill_aliases FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.skill_aliases TO anon, authenticated;
GRANT ALL ON public.skill_aliases TO service_role;
DROP POLICY IF EXISTS "Skill aliases are public" ON public.skill_aliases;
CREATE POLICY "Skill aliases are public" ON public.skill_aliases FOR SELECT USING (true);

INSERT INTO public.skill_aliases (alias, canonical) VALUES
  ('ml', 'machine learning'), ('machine-learning', 'machine learning'),
  ('dl', 'deep learning'), ('deep-learning', 'deep learning'),
  ('ai', 'artificial intelligence'), ('artificial-intelligence', 'artificial intelligence'),
  ('nlp', 'natural language processing'), ('natural-language processing', 'natural language processing'),
  ('llm', 'llm'), ('llms', 'llm'), ('large language models', 'llm'), ('large language model', 'llm'),
  ('genai', 'generative ai'), ('gen ai', 'generative ai'), ('generative-ai', 'generative ai'),
  ('js', 'javascript'), ('java script', 'javascript'), ('ecmascript', 'javascript'),
  ('ts', 'typescript'), ('type script', 'typescript'),
  ('py', 'python'), ('python3', 'python'), ('python 3', 'python'),
  ('golang', 'go'), ('go lang', 'go'),
  ('cpp', 'c++'), ('c plus plus', 'c++'), ('csharp', 'c#'), ('c sharp', 'c#'),
  ('dotnet', '.net'), ('dot net', '.net'),
  ('reactjs', 'react'), ('react.js', 'react'), ('react js', 'react'),
  ('vuejs', 'vue'), ('vue.js', 'vue'), ('vue js', 'vue'),
  ('nextjs', 'next.js'), ('next js', 'next.js'),
  ('nodejs', 'node.js'), ('node js', 'node.js'), ('node', 'node.js'),
  ('expressjs', 'express'), ('express.js', 'express'), ('express js', 'express'),
  ('angularjs', 'angular'), ('angular.js', 'angular'),
  ('tailwindcss', 'tailwind'), ('tailwind css', 'tailwind'),
  ('html5', 'html'), ('css3', 'css'),
  ('sklearn', 'scikit-learn'), ('scikit learn', 'scikit-learn'), ('scikitlearn', 'scikit-learn'),
  ('postgres', 'postgresql'), ('postgre sql', 'postgresql'), ('psql', 'postgresql'),
  ('mongo', 'mongodb'), ('mongo db', 'mongodb'),
  ('k8s', 'kubernetes'), ('amazon web services', 'aws'),
  ('google cloud', 'gcp'), ('google cloud platform', 'gcp'),
  ('front end', 'frontend'), ('front-end', 'frontend'), ('front end development', 'frontend'),
  ('back end', 'backend'), ('back-end', 'backend'), ('back end development', 'backend'),
  ('full-stack', 'full stack'), ('fullstack', 'full stack'), ('full stack development', 'full stack'),
  ('web dev', 'web development'), ('webdev', 'web development'),
  ('app dev', 'app development'), ('mobile development', 'app development'), ('mobile app development', 'app development'),
  ('ui', 'ui/ux design'), ('ui design', 'ui/ux design'), ('user interface design', 'ui/ux design'), ('user interface', 'ui/ux design'),
  ('ui/ux', 'ui/ux design'), ('ui-ux', 'ui/ux design'), ('ui ux', 'ui/ux design'), ('ui & ux', 'ui/ux design'), ('ui and ux', 'ui/ux design'),
  ('ux/ui', 'ui/ux design'), ('ux/ui design', 'ui/ux design'), ('ui/ux designer', 'ui/ux design'),
  ('ux', 'ux design'), ('user experience', 'ux design'), ('user experience design', 'ux design'),
  ('graphic designing', 'graphic design'), ('videoediting', 'video editing'),
  ('product manager', 'product management'),
  ('data analytics', 'data analysis'), ('data analyst', 'data analysis'),
  ('computer-vision', 'computer vision')
ON CONFLICT (alias) DO UPDATE SET canonical = EXCLUDED.canonical;

CREATE OR REPLACE FUNCTION public.normalize_skill(_s text) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE s text; c text;
BEGIN
  s := lower(btrim(regexp_replace(coalesce(_s, ''), '\s+', ' ', 'g')));
  s := regexp_replace(s, '^[^[:alnum:].]+', '');
  s := regexp_replace(s, '[^[:alnum:]+#]+$', '');
  IF s = '' THEN RETURN NULL; END IF;
  SELECT canonical INTO c FROM public.skill_aliases WHERE alias = s;
  RETURN coalesce(c, s);
END $$;
GRANT EXECUTE ON FUNCTION public.normalize_skill(text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.normalize_skills(_a text[]) RETURNS text[]
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT coalesce(array_agg(DISTINCT n ORDER BY n), '{}'::text[])
    FROM (SELECT public.normalize_skill(x) AS n FROM unnest(coalesce(_a, '{}'::text[])) x LIMIT 60) q
   WHERE n IS NOT NULL
$$;
GRANT EXECUTE ON FUNCTION public.normalize_skills(text[]) TO anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Posts: new columns, derived search columns, closed states, indexes, access
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.hackathon_teammate_posts
  ADD COLUMN IF NOT EXISTS roles_needed text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS spots_needed integer,
  ADD COLUMN IF NOT EXISTS members_at_post integer,
  ADD COLUMN IF NOT EXISTS github_url text,
  ADD COLUMN IF NOT EXISTS portfolio_url text,
  ADD COLUMN IF NOT EXISTS skills_norm text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS roles_norm text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS search_text text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS closed_at timestamptz,
  ADD COLUMN IF NOT EXISTS closed_reason text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hackathon_teammate_posts_status_check') THEN
    -- NOT VALID: applies to every new or changed row without failing on an odd legacy value
    ALTER TABLE public.hackathon_teammate_posts ADD CONSTRAINT hackathon_teammate_posts_status_check CHECK (status IN ('open', 'closed')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hackathon_teammate_posts_spots_check') THEN
    ALTER TABLE public.hackathon_teammate_posts ADD CONSTRAINT hackathon_teammate_posts_spots_check CHECK (spots_needed IS NULL OR spots_needed BETWEEN 1 AND 9) NOT VALID;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.teammate_post_prepare() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.skills_norm := public.normalize_skills(NEW.looking_for_skills);
  NEW.roles_norm := public.normalize_skills(NEW.roles_needed);
  NEW.search_text := lower(coalesce(NEW.headline, '') || ' ' || coalesce(NEW.message, '') || ' ' || array_to_string(coalesce(NEW.looking_for_skills, '{}'), ' ')
                           || ' ' || array_to_string(coalesce(NEW.roles_needed, '{}'), ' ') || ' ' || coalesce(NEW.role_preference, ''));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_teammate_post_prepare ON public.hackathon_teammate_posts;
CREATE TRIGGER trg_teammate_post_prepare BEFORE INSERT OR UPDATE ON public.hackathon_teammate_posts FOR EACH ROW EXECUTE FUNCTION public.teammate_post_prepare();

-- carry over the links people already had on their profile, so nobody has to type them again (only valid https links)
UPDATE public.hackathon_teammate_posts p SET github_url = left(pr.github_url, 300)
  FROM public.profiles pr
 WHERE pr.id = p.user_id AND p.github_url IS NULL AND pr.github_url ~* '^https://(www\.)?github\.com/[A-Za-z0-9][A-Za-z0-9-]{0,38}(/[^[:space:]]*)?$';
UPDATE public.hackathon_teammate_posts p SET portfolio_url = left(pr.portfolio_url, 300)
  FROM public.profiles pr
 WHERE pr.id = p.user_id AND p.portfolio_url IS NULL AND pr.portfolio_url ~* '^https?://[^[:space:]/$.?#][^[:space:]]*$';
UPDATE public.hackathon_teammate_posts SET updated_at = updated_at;     -- fires the trigger above once for the old rows (search / normalised columns)

CREATE INDEX IF NOT EXISTS teammate_posts_feed_idx ON public.hackathon_teammate_posts (hackathon_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS teammate_posts_user_idx ON public.hackathon_teammate_posts (user_id, status);
CREATE INDEX IF NOT EXISTS teammate_posts_team_idx ON public.hackathon_teammate_posts (team_id) WHERE team_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS teammate_posts_skills_gin ON public.hackathon_teammate_posts USING gin (skills_norm);
CREATE INDEX IF NOT EXISTS teammate_posts_roles_gin ON public.hackathon_teammate_posts USING gin (roles_norm);
DO $$
BEGIN
  BEGIN CREATE EXTENSION IF NOT EXISTS pg_trgm; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pg_trgm not available: %', SQLERRM; END;
  BEGIN
    EXECUTE 'CREATE INDEX IF NOT EXISTS teammate_posts_search_trgm ON public.hackathon_teammate_posts USING gin (search_text gin_trgm_ops)';
  EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'trigram index skipped (search still works): %', SQLERRM; END;
END $$;

-- Access: writes only through the functions below. Reads: open posts to everyone, your own always, and NEVER the link / search columns.
DROP POLICY IF EXISTS "Teammate posts readable" ON public.hackathon_teammate_posts;
DROP POLICY IF EXISTS "Users manage own teammate posts" ON public.hackathon_teammate_posts;
DROP POLICY IF EXISTS "Open posts readable, own posts always" ON public.hackathon_teammate_posts;
CREATE POLICY "Open posts readable, own posts always" ON public.hackathon_teammate_posts FOR SELECT
  USING (status = 'open' OR user_id = auth.uid() OR coalesce(public.has_role(auth.uid(), 'admin'), false));
REVOKE ALL ON public.hackathon_teammate_posts FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, hackathon_id, user_id, headline, looking_for_skills, role_preference, availability, message, status, created_at, updated_at,
              team_id, roles_needed, spots_needed, skills_norm, roles_norm, closed_at, closed_reason)
  ON public.hackathon_teammate_posts TO anon, authenticated;
GRANT ALL ON public.hackathon_teammate_posts TO service_role;

-- A short history of what happened to a post (kept even after the post is deleted: no foreign key on purpose)
CREATE TABLE IF NOT EXISTS public.hackathon_teammate_post_events (
  id bigserial PRIMARY KEY,
  post_id uuid NOT NULL,
  hackathon_id uuid,
  actor_id uuid,
  action text NOT NULL,
  detail text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS teammate_post_events_post_idx ON public.hackathon_teammate_post_events (post_id, created_at);
ALTER TABLE public.hackathon_teammate_post_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hackathon_teammate_post_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.hackathon_teammate_post_events TO authenticated;
GRANT ALL ON public.hackathon_teammate_post_events TO service_role;
DROP POLICY IF EXISTS "Admins read teammate post history" ON public.hackathon_teammate_post_events;
CREATE POLICY "Admins read teammate post history" ON public.hackathon_teammate_post_events FOR SELECT TO authenticated USING (coalesce(public.has_role(auth.uid(), 'admin'), false));

-- Responses to a post that has no team (the person says hello; the author is notified)
CREATE TABLE IF NOT EXISTS public.hackathon_teammate_post_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.hackathon_teammate_posts(id) ON DELETE CASCADE,
  responder_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  message text CHECK (message IS NULL OR char_length(message) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (post_id, responder_id)
);
CREATE INDEX IF NOT EXISTS teammate_responses_responder_idx ON public.hackathon_teammate_post_responses (responder_id, created_at);
ALTER TABLE public.hackathon_teammate_post_responses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hackathon_teammate_post_responses FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.hackathon_teammate_post_responses TO service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Link privacy (one setting per person, applied by the database when the board is read)
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.privacy_settings ADD COLUMN IF NOT EXISTS teammate_links_visibility text NOT NULL DEFAULT 'signed_in';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'privacy_teammate_links_check') THEN
    ALTER TABLE public.privacy_settings ADD CONSTRAINT privacy_teammate_links_check CHECK (teammate_links_visibility IN ('public', 'signed_in', 'private'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.set_teammate_links_visibility(_v text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  IF _v IS NULL OR _v NOT IN ('public', 'signed_in', 'private') THEN RAISE EXCEPTION 'Choose public, signed-in or private'; END IF;
  INSERT INTO public.privacy_settings (user_id, teammate_links_visibility) VALUES (uid, _v)
  ON CONFLICT (user_id) DO UPDATE SET teammate_links_visibility = EXCLUDED.teammate_links_visibility, updated_at = now();
  RETURN _v;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Internal helpers
-- ---------------------------------------------------------------------------------------------------------------------
-- Is the hackathon still taking teams? (the one rule the post feed, the closure sweep and new posts all use)
CREATE OR REPLACE FUNCTION public.hackathon_recruiting(_h uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.hackathons h
                  WHERE h.id = _h AND h.lifecycle <> 'archived' AND h.status <> 'completed'
                    AND (h.end_date IS NULL OR h.end_date > now())
                    AND (h.registration_deadline IS NULL OR h.registration_deadline > now()))
$$;
GRANT EXECUTE ON FUNCTION public.hackathon_recruiting(uuid) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.teammate_i_log(_post uuid, _hackathon uuid, _actor uuid, _action text, _detail text DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.hackathon_teammate_post_events (post_id, hackathon_id, actor_id, action, detail) VALUES (_post, _hackathon, _actor, _action, left(_detail, 300))
$$;

CREATE OR REPLACE FUNCTION public.teammate_i_notify(_user uuid, _title text, _message text, _hackathon uuid, _actor uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _user IS NULL OR _user = _actor THEN RETURN; END IF;          -- nobody is notified about their own action
  INSERT INTO public.notifications (user_id, actor_id, type, title, message, target_type, target_id)
  VALUES (_user, _actor, 'hackradar', left(_title, 120), left(coalesce(_message, ''), 500), 'teammate', _hackathon);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'teammate notification: %', SQLERRM;               -- a notification problem never cancels the action itself
END $$;

-- ---- validation helpers (raise a sentence a person can act on) ----
CREATE OR REPLACE FUNCTION public.teammate_i_clean_list(_a text[], _max integer, _what text) RETURNS text[]
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE x text; v text; out text[] := '{}'; seen text[] := '{}';
BEGIN
  FOREACH x IN ARRAY coalesce(_a, '{}'::text[]) LOOP
    v := btrim(regexp_replace(coalesce(x, ''), '\s+', ' ', 'g'));
    IF v = '' THEN CONTINUE; END IF;
    IF v !~ '^[[:alnum:]][[:alnum:] +#./&''()-]{0,39}$' THEN
      RAISE EXCEPTION 'Each % must be 1-40 characters: letters, numbers and + # . / & ( ) - only', _what;
    END IF;
    IF lower(v) = ANY(seen) THEN CONTINUE; END IF;
    seen := seen || lower(v); out := out || v;
  END LOOP;
  IF cardinality(out) > _max THEN RAISE EXCEPTION 'Add at most % %s', _max, _what; END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.teammate_i_url(_u text, _kind text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE v text := nullif(btrim(coalesce(_u, '')), '');
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  IF char_length(v) > 300 THEN RAISE EXCEPTION 'The % link is too long', _kind; END IF;
  IF _kind = 'GitHub' THEN
    IF v !~* '^https://(www\.)?github\.com/[A-Za-z0-9][A-Za-z0-9-]{0,38}(/[^[:space:]]*)?$' THEN RAISE EXCEPTION 'The GitHub link must look like https://github.com/your-name'; END IF;
  ELSIF v !~* '^https?://[^[:space:]/$.?#][^[:space:]]*$' THEN RAISE EXCEPTION 'The % link must start with http:// or https://', _kind;
  END IF;
  RETURN v;
END $$;

-- ---- closing posts (every automatic closure goes through here) ----
CREATE OR REPLACE FUNCTION public.teammate_i_close_posts(_ids uuid[], _reason text, _actor uuid DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; n integer := 0; msg text;
BEGIN
  IF _ids IS NULL OR cardinality(_ids) = 0 THEN RETURN 0; END IF;
  FOR r IN
    WITH u AS (
      UPDATE public.hackathon_teammate_posts p SET status = 'closed', closed_at = now(), closed_reason = _reason, updated_at = now()
       WHERE p.id = ANY (_ids) AND p.status = 'open'
      RETURNING p.id, p.user_id, p.hackathon_id, p.headline)
    SELECT * FROM u
  LOOP
    n := n + 1;
    PERFORM public.teammate_i_log(r.id, r.hackathon_id, _actor, 'closed', _reason);
    msg := CASE _reason
      WHEN 'team_full' THEN 'Your post "' || left(r.headline, 60) || '" was closed because your team is now full.'
      WHEN 'recruitment_complete' THEN 'Your post "' || left(r.headline, 60) || '" was closed because your recruitment goal was completed.'
      WHEN 'team_closed' THEN 'Your post "' || left(r.headline, 60) || '" was closed because your team stopped accepting members.'
      WHEN 'team_deleted' THEN 'Your post "' || left(r.headline, 60) || '" was closed because the team was deleted.'
      WHEN 'hackathon_ended' THEN 'Your post "' || left(r.headline, 60) || '" was closed because this hackathon no longer accepts teams.'
      WHEN 'expired' THEN 'Your post "' || left(r.headline, 60) || '" was closed after ' || public.teammate_limit('post_expiry_days') || ' days. Reopen it if you are still looking.'
      WHEN 'admin' THEN 'Your post "' || left(r.headline, 60) || '" was closed by an administrator.'
      ELSE NULL END;
    IF msg IS NOT NULL AND _reason <> 'admin' THEN PERFORM public.teammate_i_notify(r.user_id, 'Your teammate post was closed', msg, r.hackathon_id, NULL);
    ELSIF msg IS NOT NULL THEN PERFORM public.teammate_i_notify(r.user_id, 'Your teammate post was closed', msg, r.hackathon_id, _actor);
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- a team's open posts: closed when the team is closed / full, or when the number of new members the post asked for has joined
CREATE OR REPLACE FUNCTION public.teammate_i_reevaluate_team(_team uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t record; cnt integer; ids uuid[];
BEGIN
  SELECT id, is_open, max_size INTO t FROM public.hackathon_teams WHERE id = _team;
  IF NOT FOUND THEN RETURN; END IF;
  cnt := public.team_member_count(_team);
  IF cnt >= t.max_size THEN
    SELECT coalesce(array_agg(id), '{}') INTO ids FROM public.hackathon_teammate_posts WHERE team_id = _team AND status = 'open';
    PERFORM public.teammate_i_close_posts(ids, 'team_full');
  ELSIF NOT coalesce(t.is_open, true) THEN
    SELECT coalesce(array_agg(id), '{}') INTO ids FROM public.hackathon_teammate_posts WHERE team_id = _team AND status = 'open';
    PERFORM public.teammate_i_close_posts(ids, 'team_closed');
  ELSE
    -- NOTE: the author joining their own team does not matter here: members_at_post was counted when the post was made
    SELECT coalesce(array_agg(id), '{}') INTO ids FROM public.hackathon_teammate_posts
     WHERE team_id = _team AND status = 'open' AND spots_needed IS NOT NULL AND members_at_post IS NOT NULL AND cnt >= members_at_post + spots_needed;
    PERFORM public.teammate_i_close_posts(ids, 'recruitment_complete');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.teammate_after_member_added() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE hid uuid; ids uuid[];
BEGIN
  SELECT hackathon_id INTO hid FROM public.hackathon_teams WHERE id = NEW.team_id;
  IF hid IS NULL THEN RETURN NEW; END IF;
  -- a person who found a team no longer needs their own "looking for a team" posts for that hackathon
  SELECT coalesce(array_agg(id), '{}') INTO ids FROM public.hackathon_teammate_posts
   WHERE user_id = NEW.user_id AND hackathon_id = hid AND team_id IS NULL AND status = 'open';
  PERFORM public.teammate_i_close_posts(ids, 'author_joined_team', NEW.user_id);
  PERFORM public.teammate_i_reevaluate_team(NEW.team_id);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_teammate_member_added ON public.hackathon_team_members;
CREATE TRIGGER trg_teammate_member_added AFTER INSERT ON public.hackathon_team_members FOR EACH ROW EXECUTE FUNCTION public.teammate_after_member_added();

CREATE OR REPLACE FUNCTION public.teammate_after_team_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.teammate_i_reevaluate_team(NEW.id);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_teammate_team_changed ON public.hackathon_teams;
CREATE TRIGGER trg_teammate_team_changed AFTER UPDATE OF is_open, max_size ON public.hackathon_teams FOR EACH ROW EXECUTE FUNCTION public.teammate_after_team_changed();

CREATE OR REPLACE FUNCTION public.teammate_before_team_deleted() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ids uuid[];
BEGIN
  SELECT coalesce(array_agg(id), '{}') INTO ids FROM public.hackathon_teammate_posts WHERE team_id = OLD.id AND status = 'open';
  PERFORM public.teammate_i_close_posts(ids, 'team_deleted');
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS trg_teammate_team_deleted ON public.hackathon_teams;
CREATE TRIGGER trg_teammate_team_deleted BEFORE DELETE ON public.hackathon_teams FOR EACH ROW EXECUTE FUNCTION public.teammate_before_team_deleted();

-- the hackathon stops taking teams (completed, archived, ended, registration deadline passed): posts close, open requests expire
CREATE OR REPLACE FUNCTION public.teammate_i_expire_requests(_hackathon uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record;
BEGIN
  FOR r IN
    WITH u AS (
      UPDATE public.hackathon_team_invites i SET status = 'expired', updated_at = now()
       WHERE i.status = 'pending' AND i.team_id IN (SELECT id FROM public.hackathon_teams WHERE hackathon_id = _hackathon)
      RETURNING i.invitee_id, i.inviter_id, i.team_id)
    SELECT * FROM u
  LOOP
    PERFORM public.teammate_i_notify(r.invitee_id, 'Team invitation expired', 'An invitation to join a team expired because the hackathon no longer accepts teams.', _hackathon, NULL);
  END LOOP;
  FOR r IN
    WITH u AS (
      UPDATE public.hackathon_team_applications a SET status = 'expired', updated_at = now()
       WHERE a.status = 'pending' AND a.team_id IN (SELECT id FROM public.hackathon_teams WHERE hackathon_id = _hackathon)
      RETURNING a.applicant_id, a.team_id)
    SELECT * FROM u
  LOOP
    PERFORM public.teammate_i_notify(r.applicant_id, 'Team application expired', 'Your application to a team expired because the hackathon no longer accepts teams.', _hackathon, NULL);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.teammate_after_hackathon_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ids uuid[];
BEGIN
  IF public.hackathon_recruiting(NEW.id) THEN RETURN NEW; END IF;
  SELECT coalesce(array_agg(id), '{}') INTO ids FROM public.hackathon_teammate_posts WHERE hackathon_id = NEW.id AND status = 'open';
  PERFORM public.teammate_i_close_posts(ids, 'hackathon_ended');
  PERFORM public.teammate_i_expire_requests(NEW.id);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_teammate_hackathon_changed ON public.hackathons;
CREATE TRIGGER trg_teammate_hackathon_changed AFTER UPDATE OF status, lifecycle, end_date, registration_deadline ON public.hackathons FOR EACH ROW EXECUTE FUNCTION public.teammate_after_hackathon_changed();

-- the sweep (runs from hackradar_maintenance every 30 minutes; nobody has to open HackRadar for it to happen)
CREATE OR REPLACE FUNCTION public.teammate_maintenance() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ids uuid[]; ended integer := 0; old integer := 0; team integer := 0; h record; t record; inv integer := 0; r record;
BEGIN
  -- hackathons that stopped taking teams
  SELECT coalesce(array_agg(p.id), '{}') INTO ids FROM public.hackathon_teammate_posts p WHERE p.status = 'open' AND NOT public.hackathon_recruiting(p.hackathon_id);
  ended := public.teammate_i_close_posts(ids, 'hackathon_ended');
  FOR h IN SELECT DISTINCT hs.id FROM public.hackathons hs
             WHERE NOT public.hackathon_recruiting(hs.id)
               AND (EXISTS (SELECT 1 FROM public.hackathon_team_invites i JOIN public.hackathon_teams ht ON ht.id = i.team_id WHERE ht.hackathon_id = hs.id AND i.status = 'pending')
                 OR EXISTS (SELECT 1 FROM public.hackathon_team_applications a JOIN public.hackathon_teams ht ON ht.id = a.team_id WHERE ht.hackathon_id = hs.id AND a.status = 'pending'))
  LOOP PERFORM public.teammate_i_expire_requests(h.id); END LOOP;
  -- team posts whose team filled up / closed (also repairs anything that changed while a trigger was off)
  FOR t IN SELECT DISTINCT team_id FROM public.hackathon_teammate_posts WHERE status = 'open' AND team_id IS NOT NULL LOOP
    PERFORM public.teammate_i_reevaluate_team(t.team_id);
  END LOOP;
  -- posts nobody touched for a long time
  SELECT coalesce(array_agg(id), '{}') INTO ids FROM public.hackathon_teammate_posts
   WHERE status = 'open' AND updated_at < now() - make_interval(days => public.teammate_limit('post_expiry_days'));
  old := public.teammate_i_close_posts(ids, 'expired');
  -- invitations that nobody answered
  FOR r IN
    WITH u AS (
      UPDATE public.hackathon_team_invites i SET status = 'expired', updated_at = now()
       WHERE i.status = 'pending' AND i.created_at < now() - make_interval(days => public.teammate_limit('invite_expiry_days'))
      RETURNING i.invitee_id, i.inviter_id, i.team_id)
    SELECT u.*, (SELECT hackathon_id FROM public.hackathon_teams WHERE id = u.team_id) AS hid, (SELECT name FROM public.hackathon_teams WHERE id = u.team_id) AS tname FROM u
  LOOP
    inv := inv + 1;
    PERFORM public.teammate_i_notify(r.invitee_id, 'Team invitation expired', 'Your invitation to join "' || coalesce(r.tname, 'a team') || '" expired.', r.hid, NULL);
    PERFORM public.teammate_i_notify(r.inviter_id, 'Team invitation expired', 'An invitation you sent for "' || coalesce(r.tname, 'your team') || '" expired without an answer.', r.hid, NULL);
  END LOOP;
  RETURN jsonb_build_object('closed_hackathon_over', ended, 'closed_expired', old, 'invitations_expired', inv);
END $$;

-- keep the existing HackRadar maintenance job and add the sweep to it (a failure in the sweep never stops the rest)
CREATE OR REPLACE FUNCTION public.hackradar_maintenance() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE res jsonb;
BEGIN
  PERFORM public.refresh_hackathon_lifecycle();
  PERFORM public.recalculate_hackathon_popularity();
  BEGIN
    res := public.teammate_maintenance();
    INSERT INTO public.hackradar_job_log (job, ok, detail) VALUES ('teammates', true, res);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.hackradar_job_log (job, ok, detail) VALUES ('teammates', false, jsonb_build_object('error', SQLERRM));
  END;
  DELETE FROM public.hackradar_job_log WHERE ran_at < now() - interval '30 days';
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Create / edit / close / reopen / delete (the ONLY way to change a post)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.teammate_i_check_user(_uid uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = _uid AND coalesce(is_banned, false)) THEN RAISE EXCEPTION 'This account is suspended' USING ERRCODE = '42501'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.create_teammate_post(
  _hackathon uuid, _headline text, _message text DEFAULT NULL, _skills text[] DEFAULT '{}', _roles text[] DEFAULT '{}',
  _role_preference text DEFAULT NULL, _availability text DEFAULT NULL, _team uuid DEFAULT NULL, _spots integer DEFAULT NULL,
  _github text DEFAULT NULL, _portfolio text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid(); hl text; msg text; sk text[]; rl text[]; rp text; av text; gh text; pf text; t record; cnt integer; spots integer; pid uuid; open_n integer;
BEGIN
  PERFORM public.teammate_i_check_user(uid);
  IF _hackathon IS NULL OR NOT EXISTS (SELECT 1 FROM public.hackathons WHERE id = _hackathon) THEN RAISE EXCEPTION 'Choose a hackathon'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('tm-post:' || uid::text || ':' || _hackathon::text));     -- two clicks at once cannot slip past the limit or the duplicate check
  IF NOT public.hackathon_recruiting(_hackathon) THEN RAISE EXCEPTION 'This hackathon is no longer accepting teams, so teammate searches are closed' USING HINT = 'hackathon_closed'; END IF;

  hl := btrim(regexp_replace(coalesce(_headline, ''), '\s+', ' ', 'g'));
  IF char_length(hl) < public.teammate_limit('headline_min') THEN RAISE EXCEPTION 'The headline needs at least % characters', public.teammate_limit('headline_min'); END IF;
  IF char_length(hl) > public.teammate_limit('headline_max') THEN RAISE EXCEPTION 'The headline can be at most % characters', public.teammate_limit('headline_max'); END IF;
  msg := nullif(btrim(coalesce(_message, '')), '');
  IF char_length(coalesce(msg, '')) > public.teammate_limit('message_max') THEN RAISE EXCEPTION 'The message can be at most % characters', public.teammate_limit('message_max'); END IF;
  sk := public.teammate_i_clean_list(_skills, public.teammate_limit('skills_max'), 'skill');
  rl := public.teammate_i_clean_list(_roles, public.teammate_limit('roles_max'), 'role');
  rp := nullif(btrim(coalesce(_role_preference, '')), '');
  IF char_length(coalesce(rp, '')) > public.teammate_limit('role_pref_max') THEN RAISE EXCEPTION 'Your role can be at most % characters', public.teammate_limit('role_pref_max'); END IF;
  av := nullif(btrim(coalesce(_availability, '')), '');
  IF char_length(coalesce(av, '')) > public.teammate_limit('availability_max') THEN RAISE EXCEPTION 'Availability can be at most % characters', public.teammate_limit('availability_max'); END IF;
  IF _spots IS NOT NULL AND (_spots < 1 OR _spots > public.teammate_limit('spots_max')) THEN RAISE EXCEPTION 'Teammates needed must be between 1 and %', public.teammate_limit('spots_max'); END IF;
  gh := public.teammate_i_url(_github, 'GitHub'); pf := public.teammate_i_url(_portfolio, 'portfolio');

  IF _team IS NOT NULL THEN
    SELECT * INTO t FROM public.hackathon_teams WHERE id = _team;
    IF NOT FOUND THEN RAISE EXCEPTION 'Team not found'; END IF;
    IF t.hackathon_id <> _hackathon THEN RAISE EXCEPTION 'That team belongs to a different hackathon'; END IF;
    IF t.owner_id <> uid THEN RAISE EXCEPTION 'Only the team owner can post for the team' USING ERRCODE = '42501'; END IF;
    IF NOT coalesce(t.is_open, true) THEN RAISE EXCEPTION 'Reopen your team before you post for it'; END IF;
    cnt := public.team_member_count(_team);
    IF cnt >= t.max_size THEN RAISE EXCEPTION 'Your team is already full'; END IF;
    IF EXISTS (SELECT 1 FROM public.hackathon_teammate_posts WHERE team_id = _team AND status = 'open') THEN RAISE EXCEPTION 'This team already has an open post. Edit or close it first'; END IF;
    spots := least(coalesce(_spots, t.max_size - cnt), t.max_size - cnt);
  ELSE
    IF public.user_team_in_hackathon(_hackathon, uid) IS NOT NULL THEN RAISE EXCEPTION 'You are already on a team for this hackathon. Link the post to your team to recruit more people'; END IF;
    spots := NULL; cnt := NULL;
  END IF;

  SELECT count(*) INTO open_n FROM public.hackathon_teammate_posts WHERE user_id = uid AND hackathon_id = _hackathon AND status = 'open';
  IF open_n >= public.teammate_limit('max_open_posts_per_hackathon') THEN
    RAISE EXCEPTION 'You can have at most % open posts for one hackathon. Close one first', public.teammate_limit('max_open_posts_per_hackathon') USING HINT = 'post_limit';
  END IF;
  IF EXISTS (SELECT 1 FROM public.hackathon_teammate_posts WHERE user_id = uid AND hackathon_id = _hackathon AND status = 'open' AND lower(btrim(headline)) = lower(hl)) THEN
    RAISE EXCEPTION 'You already have an open post with this headline' USING HINT = 'duplicate';
  END IF;

  INSERT INTO public.hackathon_teammate_posts (hackathon_id, user_id, headline, message, looking_for_skills, roles_needed, role_preference, availability, team_id, spots_needed, members_at_post, github_url, portfolio_url, status)
  VALUES (_hackathon, uid, hl, msg, sk, rl, rp, av, _team, spots, cnt, gh, pf, 'open') RETURNING id INTO pid;
  PERFORM public.teammate_i_log(pid, _hackathon, uid, 'created', CASE WHEN _team IS NULL THEN 'individual' ELSE 'team' END);
  RETURN pid;
END $$;

CREATE OR REPLACE FUNCTION public.update_teammate_post(
  _post uuid, _headline text, _message text DEFAULT NULL, _skills text[] DEFAULT '{}', _roles text[] DEFAULT '{}',
  _role_preference text DEFAULT NULL, _availability text DEFAULT NULL, _spots integer DEFAULT NULL,
  _github text DEFAULT NULL, _portfolio text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); p public.hackathon_teammate_posts; hl text; msg text; sk text[]; rl text[]; rp text; av text; gh text; pf text; mx integer; cnt integer; spots integer;
BEGIN
  PERFORM public.teammate_i_check_user(uid);
  SELECT * INTO p FROM public.hackathon_teammate_posts WHERE id = _post FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Post not found'; END IF;
  IF p.user_id <> uid THEN RAISE EXCEPTION 'You can only edit your own posts' USING ERRCODE = '42501'; END IF;

  hl := btrim(regexp_replace(coalesce(_headline, ''), '\s+', ' ', 'g'));
  IF char_length(hl) < public.teammate_limit('headline_min') THEN RAISE EXCEPTION 'The headline needs at least % characters', public.teammate_limit('headline_min'); END IF;
  IF char_length(hl) > public.teammate_limit('headline_max') THEN RAISE EXCEPTION 'The headline can be at most % characters', public.teammate_limit('headline_max'); END IF;
  msg := nullif(btrim(coalesce(_message, '')), '');
  IF char_length(coalesce(msg, '')) > public.teammate_limit('message_max') THEN RAISE EXCEPTION 'The message can be at most % characters', public.teammate_limit('message_max'); END IF;
  sk := public.teammate_i_clean_list(_skills, public.teammate_limit('skills_max'), 'skill');
  rl := public.teammate_i_clean_list(_roles, public.teammate_limit('roles_max'), 'role');
  rp := nullif(btrim(coalesce(_role_preference, '')), '');
  IF char_length(coalesce(rp, '')) > public.teammate_limit('role_pref_max') THEN RAISE EXCEPTION 'Your role can be at most % characters', public.teammate_limit('role_pref_max'); END IF;
  av := nullif(btrim(coalesce(_availability, '')), '');
  IF char_length(coalesce(av, '')) > public.teammate_limit('availability_max') THEN RAISE EXCEPTION 'Availability can be at most % characters', public.teammate_limit('availability_max'); END IF;
  IF _spots IS NOT NULL AND (_spots < 1 OR _spots > public.teammate_limit('spots_max')) THEN RAISE EXCEPTION 'Teammates needed must be between 1 and %', public.teammate_limit('spots_max'); END IF;
  gh := public.teammate_i_url(_github, 'GitHub'); pf := public.teammate_i_url(_portfolio, 'portfolio');
  IF p.status = 'open' AND EXISTS (SELECT 1 FROM public.hackathon_teammate_posts WHERE user_id = uid AND hackathon_id = p.hackathon_id AND status = 'open' AND id <> _post AND lower(btrim(headline)) = lower(hl)) THEN
    RAISE EXCEPTION 'You already have an open post with this headline' USING HINT = 'duplicate';
  END IF;

  spots := CASE WHEN p.team_id IS NULL THEN NULL ELSE p.spots_needed END;
  IF p.team_id IS NOT NULL AND _spots IS NOT NULL THEN
    SELECT max_size INTO mx FROM public.hackathon_teams WHERE id = p.team_id;
    cnt := public.team_member_count(p.team_id);
    spots := least(_spots, greatest(coalesce(mx, cnt) - cnt, 1));
  END IF;
  UPDATE public.hackathon_teammate_posts SET headline = hl, message = msg, looking_for_skills = sk, roles_needed = rl, role_preference = rp, availability = av,
         spots_needed = spots, members_at_post = CASE WHEN p.team_id IS NOT NULL AND _spots IS NOT NULL THEN cnt ELSE members_at_post END,
         github_url = gh, portfolio_url = pf, updated_at = now() WHERE id = _post;
  PERFORM public.teammate_i_log(_post, p.hackathon_id, uid, 'edited');
END $$;

CREATE OR REPLACE FUNCTION public.close_teammate_post(_post uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); p public.hackathon_teammate_posts; adm boolean;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  SELECT * INTO p FROM public.hackathon_teammate_posts WHERE id = _post FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Post not found'; END IF;
  adm := coalesce(public.has_role(uid, 'admin'), false);
  IF p.user_id <> uid AND NOT adm THEN RAISE EXCEPTION 'You can only close your own posts' USING ERRCODE = '42501'; END IF;
  IF p.status <> 'open' THEN RAISE EXCEPTION 'This post is already closed'; END IF;
  PERFORM public.teammate_i_close_posts(ARRAY[_post], CASE WHEN p.user_id = uid THEN 'manual' ELSE 'admin' END, uid);
END $$;

-- why a closed post cannot be reopened right now (NULL = it can)
CREATE OR REPLACE FUNCTION public.teammate_i_reopen_problem(_post uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.hackathon_teammate_posts; t record; cnt integer;
BEGIN
  SELECT * INTO p FROM public.hackathon_teammate_posts WHERE id = _post;
  IF NOT FOUND THEN RETURN 'Post not found'; END IF;
  IF p.status = 'open' THEN RETURN 'This post is already open'; END IF;
  IF p.closed_reason = 'admin' THEN RETURN 'An administrator closed this post'; END IF;
  IF NOT public.hackathon_recruiting(p.hackathon_id) THEN RETURN 'This hackathon no longer accepts teams'; END IF;
  IF p.closed_reason = 'team_deleted' OR (p.members_at_post IS NOT NULL AND p.team_id IS NULL) THEN RETURN 'The team for this post no longer exists. Write a new post'; END IF;
  IF p.team_id IS NOT NULL THEN
    SELECT * INTO t FROM public.hackathon_teams WHERE id = p.team_id;
    IF NOT FOUND THEN RETURN 'The team for this post no longer exists. Write a new post'; END IF;
    IF NOT coalesce(t.is_open, true) THEN RETURN 'Reopen your team first'; END IF;
    cnt := public.team_member_count(p.team_id);
    IF cnt >= t.max_size THEN RETURN 'Your team is full'; END IF;
    IF EXISTS (SELECT 1 FROM public.hackathon_teammate_posts WHERE team_id = p.team_id AND status = 'open') THEN RETURN 'This team already has an open post'; END IF;
  ELSE
    IF public.user_team_in_hackathon(p.hackathon_id, p.user_id) IS NOT NULL THEN RETURN 'You are already on a team for this hackathon'; END IF;
  END IF;
  IF (SELECT count(*) FROM public.hackathon_teammate_posts WHERE user_id = p.user_id AND hackathon_id = p.hackathon_id AND status = 'open') >= public.teammate_limit('max_open_posts_per_hackathon') THEN
    RETURN 'You already have the maximum number of open posts for this hackathon'; END IF;
  IF EXISTS (SELECT 1 FROM public.hackathon_teammate_posts WHERE user_id = p.user_id AND hackathon_id = p.hackathon_id AND status = 'open' AND lower(btrim(headline)) = lower(btrim(p.headline))) THEN
    RETURN 'You already have an open post with this headline'; END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.reopen_teammate_post(_post uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); p public.hackathon_teammate_posts; why text; cnt integer := 0; mx integer := 0;
BEGIN
  PERFORM public.teammate_i_check_user(uid);
  SELECT * INTO p FROM public.hackathon_teammate_posts WHERE id = _post FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Post not found'; END IF;
  IF p.user_id <> uid THEN RAISE EXCEPTION 'You can only reopen your own posts' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('tm-post:' || uid::text || ':' || p.hackathon_id::text));
  why := public.teammate_i_reopen_problem(_post);
  IF why IS NOT NULL THEN RAISE EXCEPTION '%', why; END IF;
  IF p.team_id IS NOT NULL THEN
    SELECT max_size INTO mx FROM public.hackathon_teams WHERE id = p.team_id;
    cnt := public.team_member_count(p.team_id);
  END IF;
  UPDATE public.hackathon_teammate_posts SET status = 'open', closed_at = NULL, closed_reason = NULL, updated_at = now(),
         members_at_post = CASE WHEN p.team_id IS NOT NULL THEN cnt ELSE members_at_post END,
         spots_needed = CASE WHEN p.team_id IS NOT NULL THEN least(coalesce(p.spots_needed, mx - cnt), mx - cnt) ELSE spots_needed END
   WHERE id = _post;
  PERFORM public.teammate_i_log(_post, p.hackathon_id, uid, 'reopened');
END $$;

CREATE OR REPLACE FUNCTION public.delete_teammate_post(_post uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); p public.hackathon_teammate_posts; n integer; adm boolean;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  SELECT * INTO p FROM public.hackathon_teammate_posts WHERE id = _post FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Post not found'; END IF;
  adm := coalesce(public.has_role(uid, 'admin'), false);
  IF p.user_id <> uid AND NOT adm THEN RAISE EXCEPTION 'You can only delete your own posts' USING ERRCODE = '42501'; END IF;
  SELECT count(*) INTO n FROM public.hackathon_teammate_post_responses WHERE post_id = _post;
  IF n > 0 AND NOT adm THEN RAISE EXCEPTION 'This post has % response(s), so it is kept for the record. Close it instead', n; END IF;
  PERFORM public.teammate_i_log(_post, p.hackathon_id, uid, 'deleted', CASE WHEN adm AND p.user_id <> uid THEN 'by an administrator' END);
  DELETE FROM public.hackathon_teammate_posts WHERE id = _post;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Responses to a post that has no team
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.respond_to_teammate_post(_post uuid, _message text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); p public.hackathon_teammate_posts; rid uuid; msg text := nullif(btrim(coalesce(_message, '')), ''); who text;
BEGIN
  PERFORM public.teammate_i_check_user(uid);
  SELECT * INTO p FROM public.hackathon_teammate_posts WHERE id = _post;
  IF NOT FOUND OR p.status <> 'open' THEN RAISE EXCEPTION 'This post is no longer open'; END IF;
  IF p.user_id = uid THEN RAISE EXCEPTION 'This is your own post' USING ERRCODE = '42501'; END IF;
  IF p.team_id IS NOT NULL THEN RAISE EXCEPTION 'This post belongs to a team. Use Apply to team'; END IF;
  IF NOT public.hackathon_recruiting(p.hackathon_id) THEN RAISE EXCEPTION 'This hackathon is no longer accepting teams'; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = p.user_id AND coalesce(is_banned, false)) THEN RAISE EXCEPTION 'This post is no longer available'; END IF;
  IF NOT public.message_allowed(uid, p.user_id) THEN RAISE EXCEPTION 'This person is not accepting messages from you' USING ERRCODE = '42501'; END IF;
  IF char_length(coalesce(msg, '')) > public.teammate_limit('response_message_max') THEN RAISE EXCEPTION 'The message can be at most % characters', public.teammate_limit('response_message_max'); END IF;
  IF (SELECT count(*) FROM public.hackathon_teammate_post_responses WHERE responder_id = uid AND created_at > now() - interval '1 day') >= public.teammate_limit('responses_per_day') THEN
    RAISE EXCEPTION 'You have reached today''s limit of responses. Try again tomorrow'; END IF;
  BEGIN
    INSERT INTO public.hackathon_teammate_post_responses (post_id, responder_id, message) VALUES (_post, uid, msg) RETURNING id INTO rid;
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'You already responded to this post';
  END;
  SELECT coalesce(full_name, 'Someone') INTO who FROM public.profiles WHERE id = uid;
  PERFORM public.teammate_i_notify(p.user_id, 'New response to your teammate post', who || ' responded to "' || left(p.headline, 60) || '".', p.hackathon_id, uid);
  PERFORM public.teammate_i_log(_post, p.hackathon_id, uid, 'response');
  RETURN rid;
END $$;

CREATE OR REPLACE FUNCTION public.list_teammate_post_responses(_post uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); p public.hackathon_teammate_posts;
BEGIN
  SELECT * INTO p FROM public.hackathon_teammate_posts WHERE id = _post;
  IF NOT FOUND THEN RAISE EXCEPTION 'Post not found'; END IF;
  IF uid IS NULL OR (p.user_id <> uid AND NOT coalesce(public.has_role(uid, 'admin'), false)) THEN RAISE EXCEPTION 'Only the author can see responses' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'message', r.message, 'created_at', r.created_at,
            'responder', jsonb_build_object('id', pr.id, 'full_name', pr.full_name, 'username', pr.username, 'avatar_url', pr.avatar_url, 'headline', pr.headline,
                                            'skills', coalesce(pr.skills, '{}'::text[]))) ORDER BY r.created_at DESC)
             FROM public.hackathon_teammate_post_responses r JOIN public.profiles pr ON pr.id = r.responder_id WHERE r.post_id = _post), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Saved alerts: skills / roles / one hackathon / team-or-individual. In-app always (if HackRadar notifications are on); email optional.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.teammate_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT 'My alert' CHECK (char_length(name) BETWEEN 1 AND 60),
  hackathon_id uuid REFERENCES public.hackathons(id) ON DELETE CASCADE,
  skills text[] NOT NULL DEFAULT '{}',
  roles text[] NOT NULL DEFAULT '{}',
  skills_norm text[] NOT NULL DEFAULT '{}',
  roles_norm text[] NOT NULL DEFAULT '{}',
  kind text NOT NULL DEFAULT 'any' CHECK (kind IN ('any', 'team', 'individual')),
  email boolean NOT NULL DEFAULT false,
  paused boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS teammate_alerts_user_idx ON public.teammate_alerts (user_id);
CREATE INDEX IF NOT EXISTS teammate_alerts_hackathon_idx ON public.teammate_alerts (hackathon_id) WHERE NOT paused;
CREATE INDEX IF NOT EXISTS teammate_alerts_skills_gin ON public.teammate_alerts USING gin (skills_norm);
ALTER TABLE public.teammate_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.teammate_alerts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.teammate_alerts TO authenticated;
GRANT ALL ON public.teammate_alerts TO service_role;
DROP POLICY IF EXISTS "Owner reads own alerts" ON public.teammate_alerts;
CREATE POLICY "Owner reads own alerts" ON public.teammate_alerts FOR SELECT TO authenticated USING (user_id = auth.uid());

CREATE TABLE IF NOT EXISTS public.teammate_alert_deliveries (
  user_id uuid NOT NULL,
  post_id uuid NOT NULL,
  alert_id uuid,
  email_result text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, post_id)        -- one notification per person per post, however many of their alerts match
);
CREATE INDEX IF NOT EXISTS teammate_deliveries_day_idx ON public.teammate_alert_deliveries (user_id, created_at);
ALTER TABLE public.teammate_alert_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.teammate_alert_deliveries FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.teammate_alert_deliveries TO service_role;

CREATE OR REPLACE FUNCTION public.save_teammate_alert(_id uuid, _name text, _skills text[], _roles text[], _hackathon uuid, _kind text, _email boolean, _paused boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); sk text[]; rl text[]; nm text := btrim(coalesce(_name, '')); k text := coalesce(nullif(_kind, ''), 'any'); aid uuid;
BEGIN
  PERFORM public.teammate_i_check_user(uid);
  IF nm = '' THEN nm := 'My alert'; END IF;
  IF char_length(nm) > 60 THEN RAISE EXCEPTION 'The alert name can be at most 60 characters'; END IF;
  IF k NOT IN ('any', 'team', 'individual') THEN RAISE EXCEPTION 'Choose any post, team posts or individual posts'; END IF;
  sk := public.teammate_i_clean_list(_skills, public.teammate_limit('skills_max'), 'skill');
  rl := public.teammate_i_clean_list(_roles, public.teammate_limit('roles_max'), 'role');
  IF _hackathon IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.hackathons WHERE id = _hackathon) THEN RAISE EXCEPTION 'Hackathon not found'; END IF;
  IF cardinality(sk) = 0 AND cardinality(rl) = 0 AND _hackathon IS NULL THEN RAISE EXCEPTION 'Choose at least one skill, role or hackathon so the alert can match something'; END IF;
  IF _id IS NULL THEN
    IF (SELECT count(*) FROM public.teammate_alerts WHERE user_id = uid) >= public.teammate_limit('alerts_max') THEN RAISE EXCEPTION 'You can save at most % alerts', public.teammate_limit('alerts_max'); END IF;
    INSERT INTO public.teammate_alerts (user_id, name, hackathon_id, skills, roles, skills_norm, roles_norm, kind, email, paused)
    VALUES (uid, nm, _hackathon, sk, rl, public.normalize_skills(sk), public.normalize_skills(rl), k, coalesce(_email, false), coalesce(_paused, false)) RETURNING id INTO aid;
  ELSE
    UPDATE public.teammate_alerts SET name = nm, hackathon_id = _hackathon, skills = sk, roles = rl, skills_norm = public.normalize_skills(sk), roles_norm = public.normalize_skills(rl),
           kind = k, email = coalesce(_email, false), paused = coalesce(_paused, false), updated_at = now()
     WHERE id = _id AND user_id = uid RETURNING id INTO aid;
    IF aid IS NULL THEN RAISE EXCEPTION 'Alert not found' USING ERRCODE = '42501'; END IF;
  END IF;
  RETURN aid;
END $$;

CREATE OR REPLACE FUNCTION public.delete_teammate_alert(_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM public.teammate_alerts WHERE id = _id AND user_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Alert not found' USING ERRCODE = '42501'; END IF;
END $$;

-- A new post is matched against saved alerts. Up to 500 people per post; each person at most once per post and
-- at most N alert notifications a day. People who switched HackRadar notifications off are skipped (and nothing is recorded for them).
CREATE OR REPLACE FUNCTION public.teammate_alert_fanout() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a record; hs text; ins integer; mail text; body text;
BEGIN
  IF NEW.status <> 'open' THEN RETURN NEW; END IF;
  SELECT title INTO hs FROM public.hackathons WHERE id = NEW.hackathon_id;
  FOR a IN
    SELECT al.user_id, (array_agg(al.id ORDER BY al.created_at, al.id))[1] AS id, bool_or(al.email) AS email, (array_agg(al.name ORDER BY al.created_at, al.id))[1] AS name
      FROM public.teammate_alerts al
     WHERE NOT al.paused AND al.user_id <> NEW.user_id
       AND (al.hackathon_id IS NULL OR al.hackathon_id = NEW.hackathon_id)
       AND (al.kind = 'any' OR (al.kind = 'team' AND NEW.team_id IS NOT NULL) OR (al.kind = 'individual' AND NEW.team_id IS NULL))
       AND (cardinality(al.skills_norm) = 0 OR al.skills_norm && NEW.skills_norm)
       AND (cardinality(al.roles_norm) = 0 OR al.roles_norm && NEW.roles_norm)
       AND NOT EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = al.user_id AND coalesce(pr.is_banned, false))
       AND NOT (NEW.team_id IS NOT NULL AND public.user_team_in_hackathon(NEW.hackathon_id, al.user_id) IS NOT NULL)      -- already on a team: a team post cannot help them
     GROUP BY al.user_id
     ORDER BY min(al.created_at), al.user_id LIMIT 500
  LOOP
    IF NOT public.notification_enabled(a.user_id, 'hackradar') THEN CONTINUE; END IF;
    IF (SELECT count(*) FROM public.teammate_alert_deliveries WHERE user_id = a.user_id AND created_at > now() - interval '1 day') >= public.teammate_limit('alert_notifications_per_day') THEN CONTINUE; END IF;
    INSERT INTO public.teammate_alert_deliveries (user_id, post_id, alert_id) VALUES (a.user_id, NEW.id, a.id) ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS ins = ROW_COUNT;
    IF ins = 0 THEN CONTINUE; END IF;
    body := 'A new teammate post for ' || coalesce(hs, 'a hackathon') || ' matches your alert "' || a.name || '": ' || left(NEW.headline, 80);
    PERFORM public.teammate_i_notify(a.user_id, 'A teammate post matches your alert', body, NEW.hackathon_id, NEW.user_id);
    IF a.email THEN
      BEGIN
        mail := public.email_enqueue(a.user_id, 'general', 'A teammate post matches your alert', body, '/dashboard/hackathon/' || NEW.hackathon_id::text || '#teams', 'teammate-alert:' || NEW.id::text || ':' || a.user_id::text);
      EXCEPTION WHEN OTHERS THEN mail := 'error';
      END;
      UPDATE public.teammate_alert_deliveries SET email_result = mail WHERE user_id = a.user_id AND post_id = NEW.id;     -- what the queue answered, nothing more: "queued" is not "delivered"
    END IF;
  END LOOP;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'teammate alerts: %', SQLERRM;       -- an alert problem never stops someone from posting
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_teammate_alert_fanout ON public.hackathon_teammate_posts;
CREATE TRIGGER trg_teammate_alert_fanout AFTER INSERT ON public.hackathon_teammate_posts FOR EACH ROW EXECUTE FUNCTION public.teammate_alert_fanout();

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. The board: search + filters + sort + paging in the database, with the viewer's skill match and available actions
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_teammate_posts(
  _search text DEFAULT NULL, _hackathon uuid DEFAULT NULL, _skills text[] DEFAULT NULL, _role text DEFAULT NULL, _kind text DEFAULT 'any',
  _min_match integer DEFAULT NULL, _sort text DEFAULT 'newest', _limit integer DEFAULT 12, _offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid(); v_skills text[] := NULL; v_has boolean := false; v_term text; v_pat text; v_sk text[]; v_role text;
  v_kind text := lower(coalesce(_kind, 'any')); v_sort text := lower(coalesce(_sort, 'newest'));
  v_lim integer := least(greatest(coalesce(_limit, 12), 1), 50); v_off integer := greatest(coalesce(_offset, 0), 0); v_res jsonb;
BEGIN
  IF v_uid IS NOT NULL THEN
    SELECT public.normalize_skills(coalesce(skills, '{}'::text[]) || coalesce(tech_stack, '{}'::text[])) INTO v_skills FROM public.profiles WHERE id = v_uid;
    v_has := cardinality(coalesce(v_skills, '{}'::text[])) > 0;
  END IF;
  v_skills := coalesce(v_skills, '{}'::text[]);
  v_term := nullif(btrim(left(coalesce(_search, ''), 80)), '');
  v_pat := CASE WHEN v_term IS NULL THEN NULL ELSE '%' || replace(replace(replace(lower(v_term), '\', '\\'), '%', '\%'), '_', '\_') || '%' END;
  v_sk := public.normalize_skills(_skills); IF cardinality(v_sk) = 0 THEN v_sk := NULL; END IF;
  v_role := public.normalize_skill(_role);
  IF v_kind NOT IN ('any', 'team', 'individual') THEN v_kind := 'any'; END IF;
  IF v_sort NOT IN ('newest', 'oldest', 'match', 'updated') THEN v_sort := 'newest'; END IF;

  WITH base AS (
    SELECT p.id, p.hackathon_id, p.user_id, p.headline, p.message, p.looking_for_skills, p.roles_needed, p.role_preference, p.availability, p.team_id,
           p.spots_needed, p.skills_norm, p.created_at, p.updated_at, p.github_url, p.portfolio_url,
           h.title AS h_title, h.registration_deadline AS h_deadline, h.start_date AS h_start,
           pr.full_name, pr.username, pr.avatar_url, pr.headline AS pr_headline, pr.profile_visibility,
           coalesce(ps.teammate_links_visibility, 'signed_in') AS links_vis,
           ARRAY(SELECT unnest(p.skills_norm) INTERSECT SELECT unnest(v_skills)) AS matched,
           CASE WHEN cardinality(p.skills_norm) = 0 OR NOT v_has THEN NULL
                ELSE round(100.0 * cardinality(ARRAY(SELECT unnest(p.skills_norm) INTERSECT SELECT unnest(v_skills))) / cardinality(p.skills_norm))::integer END AS pct
      FROM public.hackathon_teammate_posts p
      JOIN public.hackathons h ON h.id = p.hackathon_id
      JOIN public.profiles pr ON pr.id = p.user_id
      LEFT JOIN public.privacy_settings ps ON ps.user_id = p.user_id
     WHERE p.status = 'open' AND NOT coalesce(pr.is_banned, false)
       AND h.lifecycle <> 'archived' AND h.status <> 'completed' AND (h.end_date IS NULL OR h.end_date > now()) AND (h.registration_deadline IS NULL OR h.registration_deadline > now())
       AND (_hackathon IS NULL OR p.hackathon_id = _hackathon)
       AND (v_sk IS NULL OR p.skills_norm && v_sk)
       AND (v_role IS NULL OR p.roles_norm @> ARRAY[v_role] OR public.normalize_skill(p.role_preference) = v_role)
       AND (v_kind = 'any' OR (v_kind = 'team' AND p.team_id IS NOT NULL) OR (v_kind = 'individual' AND p.team_id IS NULL))
       AND (v_pat IS NULL OR p.search_text LIKE v_pat ESCAPE '\' OR lower(h.title) LIKE v_pat ESCAPE '\')
  ), filtered AS (
    SELECT * FROM base WHERE _min_match IS NULL OR (pct IS NOT NULL AND pct >= _min_match)
  ), page AS (
    SELECT f.*, row_number() OVER (ORDER BY
             CASE WHEN v_sort = 'match' THEN coalesce(f.pct, -1) END DESC NULLS LAST,
             CASE WHEN v_sort = 'oldest' THEN f.created_at END ASC NULLS LAST,
             CASE WHEN v_sort = 'updated' THEN f.updated_at END DESC NULLS LAST,
             f.created_at DESC, f.id DESC) AS rn
      FROM filtered f
     ORDER BY rn LIMIT v_lim OFFSET v_off
  )
  SELECT jsonb_build_object(
           'total', (SELECT count(*) FROM filtered), 'limit', v_lim, 'offset', v_off, 'has_skills', v_has, 'signed_in', v_uid IS NOT NULL,
           'items', coalesce(jsonb_agg(jsonb_build_object(
             'id', x.id, 'hackathon_id', x.hackathon_id, 'hackathon_title', x.h_title, 'headline', x.headline, 'message', x.message,
             'skills', x.looking_for_skills, 'roles', x.roles_needed, 'role_preference', x.role_preference, 'availability', x.availability,
             'spots_needed', x.spots_needed, 'created_at', x.created_at, 'updated_at', x.updated_at, 'team_id', x.team_id,
             'is_owner', v_uid IS NOT NULL AND x.user_id = v_uid,
             'author', jsonb_build_object('id', x.user_id, 'full_name', x.full_name, 'username', x.username, 'avatar_url', x.avatar_url, 'headline', x.pr_headline),
             'links', CASE WHEN (x.github_url IS NOT NULL OR x.portfolio_url IS NOT NULL)
                            AND ((v_uid IS NOT NULL AND v_uid = x.user_id)
                                 OR (x.profile_visibility <> 'only_me' AND (x.links_vis = 'public' OR (x.links_vis = 'signed_in' AND v_uid IS NOT NULL))))
                           THEN jsonb_build_object('github', x.github_url, 'portfolio', x.portfolio_url) END,
             'links_locked', CASE WHEN (x.github_url IS NOT NULL OR x.portfolio_url IS NOT NULL) AND v_uid IS NULL AND x.links_vis = 'signed_in' AND x.profile_visibility <> 'only_me' THEN 'sign_in' END,
             'match', jsonb_build_object(
                'percent', x.pct,
                'required', cardinality(x.skills_norm),
                'level', CASE WHEN cardinality(x.skills_norm) = 0 THEN 'no_requirements' WHEN v_uid IS NULL THEN 'sign_in' WHEN NOT v_has THEN 'add_skills'
                              WHEN x.pct >= 70 THEN 'strong' WHEN x.pct >= 30 THEN 'partial' ELSE 'few' END,
                'matched', CASE WHEN v_has THEN to_jsonb(ARRAY(SELECT s FROM unnest(x.looking_for_skills) s WHERE public.normalize_skill(s) = ANY (x.matched))) ELSE '[]'::jsonb END,
                'missing', CASE WHEN v_has THEN to_jsonb(ARRAY(SELECT s FROM unnest(x.looking_for_skills) s WHERE public.normalize_skill(s) IS NOT NULL AND NOT (public.normalize_skill(s) = ANY (x.matched)))) ELSE '[]'::jsonb END),
             'team', CASE WHEN x.team_id IS NULL THEN NULL ELSE (SELECT jsonb_build_object('id', t.id, 'name', t.name, 'is_open', t.is_open, 'max_size', t.max_size, 'members', public.team_member_count(t.id),
                          'looking_for', t.looking_for) FROM public.hackathon_teams t WHERE t.id = x.team_id) END,
             'actions', jsonb_build_object(
                'apply_block', CASE
                    WHEN x.team_id IS NULL THEN NULL
                    WHEN v_uid IS NULL THEN 'sign_in'
                    WHEN x.user_id = v_uid THEN 'own'
                    WHEN NOT EXISTS (SELECT 1 FROM public.hackathon_teams t WHERE t.id = x.team_id) THEN 'team_gone'
                    WHEN NOT (SELECT coalesce(t.is_open, true) FROM public.hackathon_teams t WHERE t.id = x.team_id) THEN 'team_closed'
                    WHEN public.team_member_count(x.team_id) >= (SELECT t.max_size FROM public.hackathon_teams t WHERE t.id = x.team_id) THEN 'team_full'
                    WHEN public.user_team_in_hackathon(x.hackathon_id, v_uid) IS NOT NULL THEN 'already_on_team'
                    WHEN EXISTS (SELECT 1 FROM public.hackathon_team_applications a WHERE a.team_id = x.team_id AND a.applicant_id = v_uid AND a.status = 'pending') THEN 'already_applied'
                    WHEN EXISTS (SELECT 1 FROM public.hackathon_team_invites i WHERE i.team_id = x.team_id AND i.invitee_id = v_uid AND i.status = 'pending') THEN 'invited'
                    ELSE NULL END,
                'responded', v_uid IS NOT NULL AND EXISTS (SELECT 1 FROM public.hackathon_teammate_post_responses r WHERE r.post_id = x.id AND r.responder_id = v_uid),
                'can_message', v_uid IS NOT NULL AND x.user_id <> v_uid AND public.message_allowed(v_uid, x.user_id),
                'invite_team', CASE WHEN v_uid IS NOT NULL AND x.team_id IS NULL AND x.user_id <> v_uid
                                     AND public.user_team_in_hackathon(x.hackathon_id, x.user_id) IS NULL
                                     AND NOT EXISTS (SELECT 1 FROM public.hackathon_team_invites i JOIN public.hackathon_teams it ON it.id = i.team_id
                                                      WHERE it.hackathon_id = x.hackathon_id AND it.owner_id = v_uid AND i.invitee_id = x.user_id AND i.status = 'pending')
                                    THEN (SELECT jsonb_build_object('id', ot.id, 'name', ot.name) FROM public.hackathon_teams ot
                                           WHERE ot.hackathon_id = x.hackathon_id AND ot.owner_id = v_uid AND coalesce(ot.is_open, true) AND public.team_member_count(ot.id) < ot.max_size
                                           ORDER BY ot.created_at LIMIT 1) END)
           ) ORDER BY x.rn), '[]'::jsonb))
    INTO v_res FROM page x;
  RETURN v_res;
END $$;

-- The author's own posts (open and closed), with their links, response / application counts and whether a closed post can be reopened
CREATE OR REPLACE FUNCTION public.my_teammate_posts(_status text DEFAULT 'all') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); st text := lower(coalesce(_status, 'all'));
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', p.id, 'hackathon_id', p.hackathon_id, 'hackathon_title', h.title, 'headline', p.headline, 'message', p.message, 'skills', p.looking_for_skills, 'roles', p.roles_needed,
      'role_preference', p.role_preference, 'availability', p.availability, 'spots_needed', p.spots_needed, 'status', p.status, 'closed_reason', p.closed_reason, 'closed_at', p.closed_at,
      'created_at', p.created_at, 'updated_at', p.updated_at, 'team_id', p.team_id, 'github_url', p.github_url, 'portfolio_url', p.portfolio_url,
      'team', CASE WHEN p.team_id IS NULL THEN NULL ELSE (SELECT jsonb_build_object('id', t.id, 'name', t.name, 'members', public.team_member_count(t.id), 'max_size', t.max_size, 'is_open', t.is_open)
                                                          FROM public.hackathon_teams t WHERE t.id = p.team_id) END,
      'responses', (SELECT count(*) FROM public.hackathon_teammate_post_responses r WHERE r.post_id = p.id),
      'pending_applications', CASE WHEN p.team_id IS NULL THEN 0 ELSE (SELECT count(*) FROM public.hackathon_team_applications a WHERE a.team_id = p.team_id AND a.status = 'pending') END,
      'recruiting', public.hackathon_recruiting(p.hackathon_id),
      'reopen_problem', CASE WHEN p.status = 'closed' THEN public.teammate_i_reopen_problem(p.id) END
    ) ORDER BY (p.status = 'open') DESC, p.updated_at DESC, p.id DESC)
      FROM public.hackathon_teammate_posts p JOIN public.hackathons h ON h.id = p.hackathon_id
     WHERE p.user_id = uid AND (st = 'all' OR p.status = st)), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. Teams: the existing functions, hardened (same behaviour, plus the rules below)
-- ---------------------------------------------------------------------------------------------------------------------
-- a hosted event keeps teams inside the organizer's size range
CREATE OR REPLACE FUNCTION public.team_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE h record;
BEGIN
  IF NEW.max_size IS NULL OR NEW.max_size < 2 OR NEW.max_size > 10 THEN RAISE EXCEPTION 'Team size must be between 2 and 10'; END IF;
  IF NEW.max_size < (SELECT count(*) FROM public.hackathon_team_members WHERE team_id = NEW.id) THEN
    RAISE EXCEPTION 'Team size cannot be smaller than the current number of members';
  END IF;
  SELECT hosted_on_platform, team_size_max INTO h FROM public.hackathons WHERE id = NEW.hackathon_id;
  IF coalesce(h.hosted_on_platform, false) AND h.team_size_max IS NOT NULL AND h.team_size_max >= 2 AND NEW.max_size > h.team_size_max THEN
    RAISE EXCEPTION 'This hackathon allows teams of at most % people', h.team_size_max;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.create_hackathon_team(_hackathon uuid, _name text, _pitch text DEFAULT NULL, _looking_for text[] DEFAULT '{}',
                                                        _required_skills text[] DEFAULT '{}', _max_size integer DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); h record; tid uuid; nm text := btrim(coalesce(_name, '')); sz integer;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in to create a team'; END IF;
  IF length(nm) < 2 OR length(nm) > 80 THEN RAISE EXCEPTION 'Team name must be 2-80 characters'; END IF;
  IF length(coalesce(_pitch, '')) > 1000 THEN RAISE EXCEPTION 'Description is too long'; END IF;
  SELECT id, status, lifecycle, team_size_max, hosted_on_platform INTO h FROM public.hackathons WHERE id = _hackathon;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hackathon not found'; END IF;
  IF h.status = 'completed' OR h.lifecycle = 'archived' THEN RAISE EXCEPTION 'This hackathon is over'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('hack-user:' || _hackathon::text || ':' || uid::text));      -- one team per person per hackathon, even for two simultaneous requests
  IF public.user_team_in_hackathon(_hackathon, uid) IS NOT NULL THEN RAISE EXCEPTION 'You are already on a team for this hackathon'; END IF;
  sz := least(10, greatest(2, coalesce(_max_size, h.team_size_max, 4)));
  IF coalesce(h.hosted_on_platform, false) AND h.team_size_max IS NOT NULL AND h.team_size_max >= 2 THEN sz := least(sz, h.team_size_max); END IF;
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
DECLARE uid uuid := auth.uid(); t record; aid uuid; hs record; who text;
BEGIN
  PERFORM public.teammate_i_check_user(uid);
  SELECT * INTO t FROM public.hackathon_teams WHERE id = _team;
  IF NOT FOUND THEN RAISE EXCEPTION 'Team not found'; END IF;
  SELECT status, lifecycle, title INTO hs FROM public.hackathons WHERE id = t.hackathon_id;
  IF hs.status = 'completed' OR hs.lifecycle = 'archived' THEN RAISE EXCEPTION 'This hackathon is over'; END IF;
  IF t.owner_id = uid THEN RAISE EXCEPTION 'This is your own team'; END IF;
  IF NOT t.is_open THEN RAISE EXCEPTION 'This team is no longer accepting applications'; END IF;
  IF public.team_member_count(_team) >= t.max_size THEN RAISE EXCEPTION 'This team is full'; END IF;
  IF public.user_team_in_hackathon(t.hackathon_id, uid) IS NOT NULL THEN RAISE EXCEPTION 'You are already on a team for this hackathon'; END IF;
  IF length(coalesce(_message, '')) > 500 THEN RAISE EXCEPTION 'Message is too long'; END IF;
  BEGIN
    INSERT INTO public.hackathon_team_applications (team_id, applicant_id, message, role)
    VALUES (_team, uid, nullif(btrim(coalesce(_message, '')), ''), nullif(left(btrim(coalesce(_role, '')), 40), '')) RETURNING id INTO aid;
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'You have already applied to this team';
  END;
  SELECT coalesce(full_name, 'Someone') INTO who FROM public.profiles WHERE id = uid;
  PERFORM public.teammate_i_notify(t.owner_id, 'New team application', who || ' applied to join "' || t.name || '" for ' || hs.title || '.', t.hackathon_id, uid);
  RETURN aid;
END $$;

-- internal: put someone on a team. One team per person per hackathon is serialised per (hackathon, person); capacity per team.
CREATE OR REPLACE FUNCTION public.join_team_internal(_team uuid, _user uuid, _role text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t record; h record; cnt integer; reg uuid;
BEGIN
  SELECT * INTO t FROM public.hackathon_teams WHERE id = _team;
  IF NOT FOUND THEN RAISE EXCEPTION 'Team not found'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('hack-user:' || t.hackathon_id::text || ':' || _user::text));
  SELECT * INTO t FROM public.hackathon_teams WHERE id = _team FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Team not found'; END IF;
  cnt := public.team_member_count(_team);
  IF cnt >= t.max_size THEN RAISE EXCEPTION 'This team is full'; END IF;
  IF public.user_team_in_hackathon(t.hackathon_id, _user) IS NOT NULL THEN RAISE EXCEPTION 'That person is already on a team for this hackathon'; END IF;
  -- a team that is already registered must stay inside the organizer's rules and the event's capacity
  SELECT id INTO reg FROM public.hackathon_applications WHERE team_id = _team AND status <> 'withdrawn' LIMIT 1;
  IF reg IS NOT NULL THEN
    SELECT team_size_max, max_participants INTO h FROM public.hackathons WHERE id = t.hackathon_id;
    IF h.team_size_max IS NOT NULL AND cnt + 1 > h.team_size_max THEN RAISE EXCEPTION 'This team is registered and the hackathon allows at most % people per team', h.team_size_max; END IF;
    IF h.max_participants IS NOT NULL AND public.hackathon_participant_count(t.hackathon_id) + 1 > h.max_participants THEN RAISE EXCEPTION 'This hackathon is full'; END IF;
  END IF;
  INSERT INTO public.hackathon_team_members (team_id, user_id, role, status) VALUES (_team, _user, coalesce(nullif(_role, ''), 'member'), 'member');
  IF reg IS NOT NULL THEN UPDATE public.hackathon_applications SET participants = least(cnt + 1, 10), updated_at = now() WHERE id = reg; END IF;
  UPDATE public.hackathon_team_applications SET status = 'withdrawn'
    WHERE applicant_id = _user AND status = 'pending' AND team_id IN (SELECT id FROM public.hackathon_teams WHERE hackathon_id = t.hackathon_id);
  UPDATE public.hackathon_team_invites SET status = 'cancelled'
    WHERE invitee_id = _user AND status = 'pending' AND team_id IN (SELECT id FROM public.hackathon_teams WHERE hackathon_id = t.hackathon_id);
END $$;
REVOKE ALL ON FUNCTION public.join_team_internal(uuid, uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.respond_team_invite(_invite uuid, _accept boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); i record; t record; who text;
BEGIN
  SELECT * INTO i FROM public.hackathon_team_invites WHERE id = _invite FOR UPDATE;
  IF NOT FOUND OR i.status <> 'pending' OR uid IS NULL OR i.invitee_id <> uid THEN RAISE EXCEPTION 'This invitation is not available'; END IF;
  SELECT * INTO t FROM public.hackathon_teams WHERE id = i.team_id;
  SELECT coalesce(full_name, 'Someone') INTO who FROM public.profiles WHERE id = uid;
  IF _accept THEN
    IF NOT t.is_open THEN RAISE EXCEPTION 'This team is closed'; END IF;
    PERFORM public.join_team_internal(i.team_id, uid, i.role);
    UPDATE public.hackathon_team_invites SET status = 'accepted', updated_at = now() WHERE id = _invite;
    PERFORM public.teammate_i_notify(i.inviter_id, 'Invitation accepted', who || ' joined "' || t.name || '".', t.hackathon_id, uid);
    RETURN 'accepted';
  END IF;
  UPDATE public.hackathon_team_invites SET status = 'declined', updated_at = now() WHERE id = _invite;
  PERFORM public.teammate_i_notify(i.inviter_id, 'Invitation declined', who || ' declined your invitation to "' || t.name || '".', t.hackathon_id, uid);
  RETURN 'declined';
END $$;

CREATE OR REPLACE FUNCTION public.cancel_team_invite(_invite uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE i record; t record;
BEGIN
  UPDATE public.hackathon_team_invites SET status = 'cancelled', updated_at = now() WHERE id = _invite AND status = 'pending'
     AND (inviter_id = auth.uid() OR coalesce(public.has_role(auth.uid(), 'admin'), false))
  RETURNING * INTO i;
  IF NOT FOUND THEN RAISE EXCEPTION 'No pending invitation to cancel'; END IF;
  SELECT name, hackathon_id INTO t FROM public.hackathon_teams WHERE id = i.team_id;
  PERFORM public.teammate_i_notify(i.invitee_id, 'Invitation cancelled', 'The invitation to join "' || coalesce(t.name, 'a team') || '" was cancelled.', t.hackathon_id, auth.uid());
END $$;

CREATE OR REPLACE FUNCTION public.invite_to_team(_team uuid, _invitee uuid, _message text DEFAULT NULL, _role text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); t record; iid uuid; hs record; who text;
BEGIN
  SELECT * INTO t FROM public.hackathon_teams WHERE id = _team;
  IF NOT FOUND THEN RAISE EXCEPTION 'Team not found'; END IF;
  IF uid IS NULL OR (uid <> t.owner_id AND NOT coalesce(public.has_role(uid, 'admin'), false)) THEN RAISE EXCEPTION 'Only the team owner can invite'; END IF;
  IF _invitee IS NULL OR _invitee = uid OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _invitee AND NOT coalesce(is_banned, false)) THEN RAISE EXCEPTION 'Choose someone else to invite'; END IF;
  SELECT status, lifecycle, title INTO hs FROM public.hackathons WHERE id = t.hackathon_id;
  IF hs.status = 'completed' OR hs.lifecycle = 'archived' THEN RAISE EXCEPTION 'This hackathon is over'; END IF;
  IF NOT t.is_open THEN RAISE EXCEPTION 'Reopen the team before inviting'; END IF;
  IF public.team_member_count(_team) >= t.max_size THEN RAISE EXCEPTION 'This team is full'; END IF;
  IF public.user_team_in_hackathon(t.hackathon_id, _invitee) IS NOT NULL THEN RAISE EXCEPTION 'That person is already on a team for this hackathon'; END IF;
  IF length(coalesce(_message, '')) > 500 THEN RAISE EXCEPTION 'Message is too long'; END IF;
  BEGIN
    INSERT INTO public.hackathon_team_invites (team_id, inviter_id, invitee_id, message, role)
    VALUES (_team, uid, _invitee, nullif(btrim(coalesce(_message, '')), ''), nullif(left(btrim(coalesce(_role, '')), 40), '')) RETURNING id INTO iid;
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'That person already has a pending invitation';
  END;
  SELECT coalesce(full_name, 'Someone') INTO who FROM public.profiles WHERE id = uid;
  PERFORM public.teammate_i_notify(_invitee, 'Team invitation', who || ' invited you to join "' || t.name || '" for ' || hs.title || '.', t.hackathon_id, uid);
  RETURN iid;
END $$;

-- a person leaves / is removed: the team row is locked first so a registration cannot read a stale size, and a REGISTERED team
-- cannot drop below the organizer's minimum
CREATE OR REPLACE FUNCTION public.teammate_i_registered_shrink(_team uuid, _hackathon uuid, _by integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE reg uuid; h record; cnt integer;
BEGIN
  SELECT id INTO reg FROM public.hackathon_applications WHERE team_id = _team AND status <> 'withdrawn' LIMIT 1;
  IF reg IS NULL THEN RETURN; END IF;
  SELECT team_size_min INTO h FROM public.hackathons WHERE id = _hackathon;
  cnt := public.team_member_count(_team);
  IF cnt - _by < coalesce(h.team_size_min, 1) THEN
    RAISE EXCEPTION 'This team is registered and the hackathon needs at least % people. Withdraw the registration first' , coalesce(h.team_size_min, 1);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.leave_team(_team uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); t record; cnt integer; who text;
BEGIN
  SELECT * INTO t FROM public.hackathon_teams WHERE id = _team FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Team not found'; END IF;
  IF uid = t.owner_id THEN RAISE EXCEPTION 'The owner cannot leave; delete the team instead'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.hackathon_team_members WHERE team_id = _team AND user_id = uid) THEN RAISE EXCEPTION 'You are not on this team'; END IF;
  PERFORM public.teammate_i_registered_shrink(_team, t.hackathon_id, 1);
  DELETE FROM public.hackathon_team_members WHERE team_id = _team AND user_id = uid;
  cnt := public.team_member_count(_team);
  UPDATE public.hackathon_applications SET participants = greatest(cnt, 1), updated_at = now() WHERE team_id = _team AND status <> 'withdrawn';
  SELECT coalesce(full_name, 'Someone') INTO who FROM public.profiles WHERE id = uid;
  PERFORM public.teammate_i_notify(t.owner_id, 'A member left', who || ' left "' || t.name || '".', t.hackathon_id, uid);
END $$;

CREATE OR REPLACE FUNCTION public.remove_team_member(_team uuid, _user uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); t record; cnt integer;
BEGIN
  SELECT * INTO t FROM public.hackathon_teams WHERE id = _team FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Team not found'; END IF;
  IF uid IS NULL OR (uid <> t.owner_id AND NOT coalesce(public.has_role(uid, 'admin'), false)) THEN RAISE EXCEPTION 'Only the team owner can remove members'; END IF;
  IF _user = t.owner_id THEN RAISE EXCEPTION 'The owner cannot be removed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.hackathon_team_members WHERE team_id = _team AND user_id = _user) THEN RAISE EXCEPTION 'That person is not on this team'; END IF;
  PERFORM public.teammate_i_registered_shrink(_team, t.hackathon_id, 1);
  DELETE FROM public.hackathon_team_members WHERE team_id = _team AND user_id = _user;
  cnt := public.team_member_count(_team);
  UPDATE public.hackathon_applications SET participants = greatest(cnt, 1), updated_at = now() WHERE team_id = _team AND status <> 'withdrawn';
  PERFORM public.teammate_i_notify(_user, 'Removed from team', 'You were removed from "' || t.name || '".', t.hackathon_id, uid);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 10. Registration: the team is locked while it is checked; every team-size refusal carries a hint the screen turns into
--     "Find teammates for this hackathon". (Same rules as before; only the locking and the hints are new.)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_for_hackathon(_hackathon uuid, _team uuid DEFAULT NULL, _answers jsonb DEFAULT '{}', _contact text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid(); h public.hackathons; d public.hackathon_details; t public.hackathon_teams; sub uuid;
  size integer := 1; aid uuid; q jsonb; v text; clean jsonb := '{}'; tmin integer; tmax integer; rc record; ttl text; lim integer;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in to register' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = uid AND coalesce(is_banned, false)) THEN RAISE EXCEPTION 'This account is suspended' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('hackathon-register:' || _hackathon::text));     -- two people cannot take the last place at the same instant
  SELECT * INTO h FROM public.hackathons WHERE id = _hackathon;
  SELECT * INTO d FROM public.hackathon_details WHERE hackathon_id = _hackathon;
  IF h.id IS NULL OR d.hackathon_id IS NULL OR NOT h.hosted_on_platform THEN RAISE EXCEPTION 'This hackathon does not take registrations on CONTRIVE8'; END IF;
  IF d.registration_mode <> 'platform' THEN RAISE EXCEPTION 'This hackathon registers on the organizer''s own site'; END IF;
  IF NOT h.is_verified OR h.lifecycle = 'archived' THEN RAISE EXCEPTION 'This hackathon is not open'; END IF;
  IF h.status = 'completed' OR h.end_date <= now() THEN RAISE EXCEPTION 'This hackathon is over'; END IF;
  IF NOT d.registration_open THEN RAISE EXCEPTION 'Registration is closed'; END IF;
  IF h.registration_deadline IS NOT NULL AND h.registration_deadline <= now() THEN RAISE EXCEPTION 'The registration deadline has passed'; END IF;
  SELECT id INTO sub FROM public.hackathon_submissions WHERE published_hackathon_id = _hackathon;
  IF public.can_manage_submission(sub, uid) THEN RAISE EXCEPTION 'You organize this hackathon, so you cannot register for it'; END IF;
  IF coalesce(h.is_student_only, false) AND NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = uid AND role = 'student') THEN RAISE EXCEPTION 'This hackathon is for students only'; END IF;

  IF EXISTS (SELECT 1 FROM public.hackathon_applications WHERE hackathon_id = _hackathon AND user_id = uid AND status <> 'withdrawn') THEN RAISE EXCEPTION 'You are already registered for this hackathon'; END IF;
  IF EXISTS (SELECT 1 FROM public.hackathon_applications ap JOIN public.hackathon_team_members m ON m.team_id = ap.team_id
             WHERE ap.hackathon_id = _hackathon AND ap.status <> 'withdrawn' AND m.user_id = uid) THEN RAISE EXCEPTION 'Your team is already registered for this hackathon'; END IF;

  tmin := coalesce(h.team_size_min, 1); tmax := coalesce(h.team_size_max, 1);
  IF _team IS NULL THEN
    IF NOT coalesce(h.allows_solo, true) OR tmin > 1 THEN RAISE EXCEPTION 'This hackathon needs a team of % to %. Create or join a team first.', tmin, tmax USING HINT = 'team_size'; END IF;
  ELSE
    -- lock the team: nobody can join or leave between this check and the insert of the registration below
    SELECT * INTO t FROM public.hackathon_teams WHERE id = _team FOR UPDATE;
    IF t.id IS NULL OR t.hackathon_id <> _hackathon THEN RAISE EXCEPTION 'That team is not part of this hackathon'; END IF;
    IF t.owner_id <> uid THEN RAISE EXCEPTION 'Only the team owner can register the team'; END IF;
    size := public.team_member_count(_team);
    IF size < tmin OR size > tmax THEN RAISE EXCEPTION 'Your team has % member(s); this hackathon needs % to %', size, tmin, tmax USING HINT = 'team_size'; END IF;
    IF EXISTS (SELECT 1 FROM public.hackathon_team_members tm JOIN public.hackathon_applications ap ON ap.user_id = tm.user_id AND ap.hackathon_id = _hackathon AND ap.status <> 'withdrawn' WHERE tm.team_id = _team) THEN
      RAISE EXCEPTION 'A member of your team has already registered on their own'; END IF;
  END IF;

  IF h.max_participants IS NOT NULL AND public.hackathon_participant_count(_hackathon) + size > h.max_participants THEN RAISE EXCEPTION 'This hackathon is full'; END IF;

  -- answers: only the organizer's own questions, required ones present, choices from the list, sensible lengths
  IF jsonb_typeof(coalesce(_answers, '{}'::jsonb)) <> 'object' THEN RAISE EXCEPTION 'The answers were not understood'; END IF;
  FOR q IN SELECT * FROM jsonb_array_elements(d.custom_questions) LOOP
    v := nullif(btrim(coalesce(_answers ->> (q ->> 'id'), '')), '');
    IF v IS NULL THEN
      IF coalesce((q ->> 'required')::boolean, false) THEN RAISE EXCEPTION 'Please answer: %', q ->> 'label'; END IF;
      CONTINUE;
    END IF;
    lim := CASE WHEN q ->> 'type' = 'long_text' THEN 2000 ELSE 300 END;
    IF char_length(v) > lim THEN RAISE EXCEPTION 'Your answer to "%" is too long', left(q ->> 'label', 40); END IF;
    IF q ->> 'type' = 'choice' AND NOT (q -> 'options') ? v THEN RAISE EXCEPTION 'Pick one of the choices for "%"', left(q ->> 'label', 40); END IF;
    IF q ->> 'type' = 'url' AND v !~* '^https?://[^\s]+$' THEN RAISE EXCEPTION '"%" needs a link starting with http:// or https://', left(q ->> 'label', 40); END IF;
    clean := clean || jsonb_build_object(q ->> 'id', v);
  END LOOP;
  IF _contact IS NOT NULL AND char_length(btrim(_contact)) > 120 THEN RAISE EXCEPTION 'The contact detail is too long'; END IF;

  BEGIN
    INSERT INTO public.hackathon_applications (hackathon_id, user_id, team_id, team_name, participants, answers, contact)
    VALUES (_hackathon, uid, _team, t.name, size, clean, nullif(btrim(coalesce(_contact, '')), '')) RETURNING id INTO aid;
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'You are already registered for this hackathon';
  END;

  ttl := h.title;
  FOR rc IN SELECT uid AS user_id UNION SELECT user_id FROM public.hackathon_team_members WHERE team_id = _team LOOP
    PERFORM public.organizer_notify(rc.user_id, 'Registration received', 'You are registered for "' || ttl || '"' || CASE WHEN t.id IS NOT NULL THEN ' with team ' || t.name ELSE '' END || '. The organizers will review it.', 'hackathon', _hackathon, uid);
  END LOOP;
  FOR rc IN SELECT s.owner_id AS user_id FROM public.hackathon_submissions s WHERE s.id = sub UNION SELECT user_id FROM public.hackathon_organizers WHERE submission_id = sub LOOP
    PERFORM public.organizer_notify(rc.user_id, 'New registration', 'Someone registered for "' || ttl || '"' || CASE WHEN t.id IS NOT NULL THEN ' as team ' || t.name ELSE '' END || '.', 'organizer_event', sub, uid);
  END LOOP;
  RETURN aid;
END $$;

-- What stands between this person and registering a team, in one call (the screen shows it BEFORE they press the button;
-- register_for_hackathon still checks everything again at the moment of registering).
CREATE OR REPLACE FUNCTION public.hackathon_team_readiness(_hackathon uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); h public.hackathons; tid uuid; t_name text; t_owner uuid; t_open boolean; size integer := 0; tmin integer; tmax integer; code text; short integer := 0;
BEGIN
  SELECT * INTO h FROM public.hackathons WHERE id = _hackathon;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hackathon not found'; END IF;
  tmin := coalesce(h.team_size_min, 1); tmax := coalesce(h.team_size_max, 1);
  IF uid IS NOT NULL THEN
    tid := public.user_team_in_hackathon(_hackathon, uid);
    IF tid IS NOT NULL THEN SELECT name, owner_id, is_open INTO t_name, t_owner, t_open FROM public.hackathon_teams WHERE id = tid; size := public.team_member_count(tid); END IF;
  END IF;
  code := CASE
    WHEN uid IS NULL THEN 'sign_in'
    WHEN tid IS NULL AND (NOT coalesce(h.allows_solo, true) OR tmin > 1) THEN 'no_team'
    WHEN tid IS NULL THEN 'solo_ok'
    WHEN size < tmin THEN 'team_too_small'
    WHEN size > tmax THEN 'team_too_big'
    WHEN t_owner <> uid THEN 'not_owner'
    ELSE 'ready' END;
  IF code = 'team_too_small' THEN short := tmin - size; END IF;
  RETURN jsonb_build_object('code', code, 'team_min', tmin, 'team_max', tmax, 'allows_solo', coalesce(h.allows_solo, true) AND tmin <= 1,
           'team', CASE WHEN tid IS NULL THEN NULL ELSE jsonb_build_object('id', tid, 'name', t_name, 'size', size, 'is_owner', t_owner = uid, 'is_open', t_open) END,
           'needed', short);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 11. Grants: every new function is for signed-in people only (the board read is open to everyone, with links decided inside)
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'set_teammate_links_visibility(text)',
    'create_teammate_post(uuid,text,text,text[],text[],text,text,uuid,integer,text,text)',
    'update_teammate_post(uuid,text,text,text[],text[],text,text,integer,text,text)',
    'close_teammate_post(uuid)', 'reopen_teammate_post(uuid)', 'delete_teammate_post(uuid)',
    'respond_to_teammate_post(uuid,text)', 'list_teammate_post_responses(uuid)',
    'save_teammate_alert(uuid,text,text[],text[],uuid,text,boolean,boolean)', 'delete_teammate_alert(uuid)',
    'my_teammate_posts(text)', 'hackathon_team_readiness(uuid)',
    'create_hackathon_team(uuid,text,text,text[],text[],integer)', 'apply_to_team(uuid,text,text)', 'respond_team_invite(uuid,boolean)',
    'cancel_team_invite(uuid)', 'invite_to_team(uuid,uuid,text,text)', 'leave_team(uuid)', 'remove_team_member(uuid,uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'teammate_i_log(uuid,uuid,uuid,text,text)', 'teammate_i_notify(uuid,text,text,uuid,uuid)', 'teammate_i_clean_list(text[],integer,text)', 'teammate_i_url(text,text)',
    'teammate_i_close_posts(uuid[],text,uuid)', 'teammate_i_reevaluate_team(uuid)', 'teammate_i_expire_requests(uuid)', 'teammate_i_check_user(uuid)',
    'teammate_i_reopen_problem(uuid)', 'teammate_i_registered_shrink(uuid,uuid,integer)', 'teammate_post_prepare()', 'teammate_after_member_added()',
    'teammate_after_team_changed()', 'teammate_before_team_deleted()', 'teammate_after_hackathon_changed()', 'teammate_alert_fanout()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  REVOKE ALL ON FUNCTION public.teammate_maintenance() FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.teammate_maintenance() TO service_role;
  REVOKE ALL ON FUNCTION public.list_teammate_posts(text, uuid, text[], text, text, integer, text, integer, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.list_teammate_posts(text, uuid, text[], text, text, integer, text, integer, integer) TO anon, authenticated;
  REVOKE ALL ON FUNCTION public.register_for_hackathon(uuid, uuid, jsonb, text) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.register_for_hackathon(uuid, uuid, jsonb, text) TO authenticated;
END $$;
