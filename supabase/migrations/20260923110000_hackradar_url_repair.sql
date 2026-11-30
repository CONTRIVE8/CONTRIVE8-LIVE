-- HackRadar: repair links that were stored without a host (found on production: Unstop returns "hackathons/<slug>").
-- Such a row made the http(s) CHECK reject every UPDATE of it (including scoring), and the Register button would
-- have opened a broken relative link. Nothing is deleted: relative links are completed with their source's own host.
-- Idempotent.

CREATE OR REPLACE FUNCTION public.hackradar_absolute_url(_url text, _source text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN _url IS NULL OR btrim(_url) = '' THEN NULL
    WHEN btrim(_url) ~* '^https?://\S+$' THEN btrim(_url)
    WHEN btrim(_url) ~ '^//[^/\s]+' THEN 'https:' || btrim(_url)
    WHEN btrim(_url) ~* '^[a-z][a-z0-9+.-]*:' THEN NULL                       -- javascript:, data:, mailto: ... never a registration link
    WHEN btrim(_url) ~ '\s' THEN NULL
    ELSE CASE _source
      WHEN 'unstop'     THEN 'https://unstop.com/'
      WHEN 'devfolio'   THEN 'https://devfolio.co/'
      WHEN 'devpost'    THEN 'https://devpost.com/'
      WHEN 'hackerearth' THEN 'https://www.hackerearth.com/'
      WHEN 'reskilll'   THEN 'https://reskilll.com/'
    END || ltrim(btrim(_url), '/')
  END
$$;

DO $$ BEGIN
  -- constraints off while we repair (they are re-added right after, still NOT VALID for anything we could not fix)
  ALTER TABLE public.hackathons DROP CONSTRAINT IF EXISTS hackathons_registration_url_http;
  ALTER TABLE public.hackathons DROP CONSTRAINT IF EXISTS hackathons_external_url_http;

  UPDATE public.hackathons
     SET registration_url = public.hackradar_absolute_url(registration_url, source_slug)
   WHERE registration_url IS NOT NULL AND registration_url !~* '^https?://';
  -- external_url is the identity link of a listing; complete it, and if it cannot be completed leave it as it is
  UPDATE public.hackathons
     SET external_url = coalesce(public.hackradar_absolute_url(external_url, source_slug), external_url)
   WHERE external_url IS NOT NULL AND external_url !~* '^https?://';
  UPDATE public.hackathons SET website_url = public.hackradar_absolute_url(website_url, source_slug)
   WHERE website_url IS NOT NULL AND website_url !~* '^https?://';

  ALTER TABLE public.hackathons ADD CONSTRAINT hackathons_registration_url_http
    CHECK (registration_url IS NULL OR registration_url ~* '^https?://') NOT VALID;
  -- external_url: only a *changed* value has to be http(s); an old unfixable one must not block unrelated updates
  ALTER TABLE public.hackathons ADD CONSTRAINT hackathons_external_url_http
    CHECK (external_url IS NULL OR external_url ~* '^https?://' OR external_url !~ '^[a-z][a-z0-9+.-]*:' ) NOT VALID;
END $$;

-- score again now that the rows can be updated
SELECT public.refresh_hackathon_lifecycle();
SELECT public.recalculate_hackathon_popularity();
