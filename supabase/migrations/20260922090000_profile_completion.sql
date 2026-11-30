-- Profile completion: the database twin of src/lib/profileCompletion.ts.
--
-- The five basics (20% each): full name, a valid @username, a headline / role, a real profile photo, and at least 3 skills.
-- Nothing else (bio, education, links, interests, location...) is looked at. The app's route guard decides from the same
-- rules in TypeScript; this function lets server-side code (and a future policy) ask the same question about a row, and
-- the test-suite runs the same cases through both so they cannot drift apart.
--
-- Own row only: it answers for the signed-in user and returns NULL for anyone else. It reads no private contact data.
-- (Whether a photo address still LOADS can only be checked in a browser; here "photo" means a usable https address that
-- is not a default / generated / placeholder / vector image.)
-- No existing table, column or policy is changed. Safe to re-run.

CREATE OR REPLACE FUNCTION public.profile_completion(_user uuid DEFAULT auth.uid())
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (
    SELECT p.* FROM public.profiles p WHERE p.id = _user AND _user IS NOT NULL AND _user = auth.uid()
  ),
  checks AS (
    SELECT
      length(regexp_replace(coalesce(btrim(full_name), ''), '[^[:alpha:]]', '', 'g')) >= 2
        AND length(btrim(full_name)) BETWEEN 2 AND 100                                                   AS full_name,
      coalesce(btrim(username), '') ~ '^[a-z0-9][a-z0-9._]{1,28}[a-z0-9]$'                                AS username,
      length(regexp_replace(coalesce(btrim(headline), ''), '[^[:alpha:]]', '', 'g')) >= 3
        AND length(btrim(headline)) BETWEEN 3 AND 120
        AND lower(btrim(headline)) NOT IN ('n/a','na','none','null','undefined','test','testing','asdf','abc','xxx','headline','role','title') AS headline,
      (coalesce(btrim(avatar_url), '') ~* '^https://[^/]+\.[^/]+/.{3,}'
        AND length(btrim(avatar_url)) BETWEEN 12 AND 2048
        AND btrim(avatar_url) !~* 'placeholder|ui-avatars\.com|dicebear|robohash|pravatar|randomuser\.me|identicon|boringavatars|multiavatar|/(default|blank|no)[-_]?(avatar|profile|user|image|photo|pic)|(default|blank|no)[-_](avatar|profile|user|image|photo|pic)|avatar[-_](default|placeholder|blank)|\.svg([?#]|$)') AS photo,
      (SELECT count(DISTINCT lower(btrim(s))) FROM unnest(coalesce(skills, '{}'::text[])) s WHERE btrim(s) <> '') AS skills_count
    FROM me
  )
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM me) THEN NULL ELSE (
    SELECT jsonb_build_object(
      'full_name', full_name, 'username', username, 'headline', headline, 'photo', photo,
      'skills', skills_count >= 3, 'skills_count', skills_count,
      'percent', 20 * (full_name::int + username::int + headline::int + photo::int + (skills_count >= 3)::int),
      'complete', full_name AND username AND headline AND photo AND skills_count >= 3
    ) FROM checks) END;
$$;

REVOKE ALL ON FUNCTION public.profile_completion(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.profile_completion(uuid) TO authenticated;
