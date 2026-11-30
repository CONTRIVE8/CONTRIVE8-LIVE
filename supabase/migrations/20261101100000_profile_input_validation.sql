-- Profile completion: real names, headlines and skills - enforced by the DATABASE, not just the form.
--
-- Twin of src/lib/profileValidation.ts (the test-suites run the same cases through both; change one, change the other).
--   * profile_name_ok / profile_headline_ok / profile_skill_ok / profile_skills_ok: pure checks, structural (no fixed vocabulary,
--     so international names and new skills pass).
--   * a trigger on public.profiles refuses meaningless full_name / headline / skills written by a signed-in client directly
--     through the API. It checks only fields that CHANGE, so existing rows are never rewritten, and sign-up (handled by
--     SECURITY DEFINER code) and admin tooling are untouched. Whitespace is tidied (trim, repeated spaces); nothing else about
--     what was typed is altered.
--   * profile_completion() now counts only valid values, so "free", numbers or duplicates cannot complete a profile.
-- Username uniqueness / format already live in the database (profiles_username_lower_unique, profiles_username_format).
-- Additive; safe to re-run. No row is changed by this migration.

-- ---- helpers --------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.profile_squish(_v text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT btrim(regexp_replace(coalesce(_v, ''), '\s+', ' ', 'g')) $$;

-- letter-like = not a digit, not whitespace and not ASCII punctuation (so every script counts)
CREATE OR REPLACE FUNCTION public.profile_letter_count(_v text) RETURNS integer
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT char_length(regexp_replace(coalesce(_v, ''), '[ -/:-@[-`{-~0-9[:space:]]', '', 'g')) $$;

CREATE OR REPLACE FUNCTION public.profile_all_same(_v text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT char_length(regexp_replace(lower(coalesce(_v, '')), '[[:space:]''’.-]', '', 'g')) > 1
     AND regexp_replace(lower(coalesce(_v, '')), '[[:space:]''’.-]', '', 'g') ~ '^(.)\1*$'
$$;

-- ---- full name ------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.profile_name_ok(_v text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  WITH t AS (SELECT public.profile_squish(_v) AS v)
  SELECT v <> ''
     AND char_length(v) BETWEEN 2 AND 80
     AND v !~ '[[:cntrl:]]'
     AND v !~ '^[0-9 ]+$'
     AND v !~ '[0-9_@#$%^&*()+=<>{}|\\/~`!?:;,"]'
     AND position('[' in v) = 0 AND position(']' in v) = 0
     AND v !~ '^[-''’.]'
     AND v !~ '[-''’.]{2,}'
     AND public.profile_letter_count(v) >= 2
     AND lower(v) !~ '(.)\1\1'
     AND NOT public.profile_all_same(v)
     AND lower(v) NOT IN ('test','testing','asdf','asdfgh','qwerty','user','username','name','fullname','full name','your name','my name','admin','na','n/a','none','null','undefined','unknown','anonymous','abc','xyz','xxx','firstname lastname','first last')
  FROM t
$$;

-- ---- headline / role ------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.profile_headline_ok(_v text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  WITH t AS (SELECT public.profile_squish(_v) AS v)
  SELECT v <> ''
     AND char_length(v) BETWEEN 3 AND 120
     AND v !~ '[[:cntrl:]]'
     AND v !~ '^[0-9 ]+$'
     AND public.profile_letter_count(v) >= 3
     AND lower(v) !~ '(.)\1\1\1\1'
     AND NOT public.profile_all_same(v)
     AND (SELECT count(DISTINCT c) FROM regexp_split_to_table(lower(regexp_replace(v, '[ -/:-@[-`{-~0-9[:space:]]', '', 'g')), '') c) >= 2
     AND lower(v) NOT IN ('n/a','na','none','null','undefined','test','testing','asdf','asdfgh','qwerty','abc','xxx','headline','role','title','student role','your headline')
  FROM t
$$;

-- ---- one skill ------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.profile_skill_ok(_v text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  WITH t AS (SELECT public.profile_squish(_v) AS v, lower(public.profile_squish(_v)) AS k)
  SELECT v <> ''
     AND char_length(v) <= 40
     AND v !~ '[[:cntrl:]]'
     AND NOT (v ~ '^[0-9 .+/-]+$' AND k NOT IN ('c','r','c#','c++','f#','d3','go'))
     AND v !~ '[@$%^*=<>{}|\\~`!?:;"]'
     AND position('[' in v) = 0 AND position(']' in v) = 0
     AND (
       k IN ('c','r','c#','c++','f#','d3','go')
       OR (
         char_length(v) >= 2 AND public.profile_letter_count(v) >= 2
         AND k !~ '(.)\1\1\1'
         AND NOT public.profile_all_same(v)
         AND k !~ '^(https?:|www\.)'
         AND k NOT IN ('free','living','finding','good','nice','great','best','very','none','na','n/a','null','undefined','test','testing','asdf','asdfgh','qwerty','qwe','zxcv','abc','abcd','xyz','xxx',
                       'hello','hi','yes','no','ok','okay','etc','skill','skills','anything','everything','nothing','something','lol','random','stuff','things','thing','work','working','life','love','happy',
                       'me','myself','yeah','idk','dunno','whatever','many','more','some','other','others','lorem','ipsum','learning','looking','doing','being','going','making','trying','just','like')
       )
     )
  FROM t
$$;

-- a whole list: every entry valid, no duplicates (any capitalisation), at most 30
CREATE OR REPLACE FUNCTION public.profile_skills_ok(_s text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT coalesce(array_length(_s, 1), 0) <= 30
     AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(_s, '{}'::text[])) s WHERE NOT public.profile_skill_ok(s))
     AND (SELECT count(*) = count(DISTINCT lower(public.profile_squish(s))) FROM unnest(coalesce(_s, '{}'::text[])) s)
$$;

-- ---- the guard on public.profiles -----------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.profiles_validate_input() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE s text; norm text[];
BEGIN
  -- only direct requests from the app / API are checked; sign-up and admin code (SECURITY DEFINER, service role) are not in the way
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;

  IF NEW.full_name IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.full_name IS DISTINCT FROM OLD.full_name) THEN
    IF NOT public.profile_name_ok(NEW.full_name) THEN
      RAISE EXCEPTION 'Enter your real full name (letters, spaces, hyphens, apostrophes; no numbers or symbols)' USING ERRCODE = '22023', COLUMN = 'full_name';
    END IF;
    NEW.full_name := public.profile_squish(NEW.full_name);
  ELSIF TG_OP = 'UPDATE' AND NEW.full_name IS NULL AND OLD.full_name IS NOT NULL THEN
    RAISE EXCEPTION 'Your full name cannot be removed' USING ERRCODE = '22023', COLUMN = 'full_name';
  END IF;

  -- usernames: same format the table constraint and the sign-up form use (3-30 chars: a-z 0-9 . _ ; starts/ends alphanumeric); uniqueness is the lower(username) unique index
  IF NEW.username IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.username IS DISTINCT FROM OLD.username) THEN
    IF NEW.username !~ '^[a-z0-9][a-z0-9._]{1,28}[a-z0-9]$' THEN
      RAISE EXCEPTION 'Username must be 3-30 characters: lowercase letters, numbers, dots or underscores, starting and ending with a letter or number' USING ERRCODE = '22023', COLUMN = 'username';
    END IF;
  END IF;

  IF NEW.headline IS NOT NULL AND btrim(NEW.headline) <> '' AND (TG_OP = 'INSERT' OR NEW.headline IS DISTINCT FROM OLD.headline) THEN
    IF NOT public.profile_headline_ok(NEW.headline) THEN
      RAISE EXCEPTION 'Enter a real headline or role, for example "Computer Science Student | Aspiring Entrepreneur"' USING ERRCODE = '22023', COLUMN = 'headline';
    END IF;
    NEW.headline := public.profile_squish(NEW.headline);
  ELSIF NEW.headline IS NOT NULL AND btrim(NEW.headline) = '' THEN
    NEW.headline := NULL;       -- clearing the headline is allowed (the profile just stops being complete)
  END IF;

  IF NEW.skills IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.skills IS DISTINCT FROM OLD.skills) THEN
    norm := ARRAY(SELECT public.profile_squish(x) FROM unnest(NEW.skills) x);
    FOREACH s IN ARRAY norm LOOP
      IF NOT public.profile_skill_ok(s) THEN
        RAISE EXCEPTION '"%" is not a valid skill', left(s, 40) USING ERRCODE = '22023', COLUMN = 'skills';
      END IF;
    END LOOP;
    IF NOT public.profile_skills_ok(norm) THEN
      RAISE EXCEPTION 'Skills must be different from each other, and there can be at most 30' USING ERRCODE = '22023', COLUMN = 'skills';
    END IF;
    NEW.skills := norm;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS profiles_validate_input ON public.profiles;
CREATE TRIGGER profiles_validate_input BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.profiles_validate_input();

-- ---- completion counts only valid values ----------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.profile_completion(_user uuid DEFAULT auth.uid())
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (
    SELECT p.* FROM public.profiles p WHERE p.id = _user AND _user IS NOT NULL AND _user = auth.uid()
  ),
  checks AS (
    SELECT
      public.profile_name_ok(full_name)                                                                    AS full_name,
      coalesce(btrim(username), '') ~ '^[a-z0-9][a-z0-9._]{1,28}[a-z0-9]$'                                AS username,
      public.profile_headline_ok(headline)                                                                 AS headline,
      (coalesce(btrim(avatar_url), '') ~* '^https://[^/]+\.[^/]+/.{3,}'
        AND length(btrim(avatar_url)) BETWEEN 12 AND 2048
        AND btrim(avatar_url) !~* 'placeholder|ui-avatars\.com|dicebear|robohash|pravatar|randomuser\.me|identicon|boringavatars|multiavatar|/(default|blank|no)[-_]?(avatar|profile|user|image|photo|pic)|(default|blank|no)[-_](avatar|profile|user|image|photo|pic)|avatar[-_](default|placeholder|blank)|\.svg([?#]|$)') AS photo,
      (SELECT count(DISTINCT lower(public.profile_squish(s))) FROM unnest(coalesce(skills, '{}'::text[])) s WHERE public.profile_skill_ok(s)) AS skills_count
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
GRANT EXECUTE ON FUNCTION public.profile_name_ok(text), public.profile_headline_ok(text), public.profile_skill_ok(text), public.profile_skills_ok(text[]), public.profile_squish(text), public.profile_letter_count(text), public.profile_all_same(text) TO authenticated, anon;

-- rollback:  DROP TRIGGER profiles_validate_input ON public.profiles; (the functions are harmless to leave in place)
