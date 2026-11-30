-- Secure uploads: server-side policy per bucket, a guard on storage.objects, an upload/download audit log, and private-bucket enforcement.
-- Backward compatible: nothing is deleted, no existing object is touched, existing buckets keep their limits. Safe to run more than once.
--
-- Layers (each one repeats the previous on purpose, because only the later ones cannot be skipped by the sender):
--   1. browser (src/lib/uploadPolicy.ts)            friendly message before sending
--   2. THIS migration: trigger on storage.objects   object NAME (traversal, double extension, blocked / not-allowed extension), declared size / MIME when
--                                                    the storage API provides them, and an hourly upload rate limit per person
--   3. edge function verify-upload                   reads the first bytes of the stored object, checks the real file signature against the policy,
--                                                    deletes the object when it fails, optional malware-scan hook, writes the audit row

-- ----------------------------------------------------------------------------------------------------------------------------------------------
-- 1. Policy table (editable by admins; the app reads it through the verify-upload function)
-- ----------------------------------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.upload_policies (
  bucket_id       text PRIMARY KEY,
  extensions      text[],                         -- NULL = only the name checks apply (the bucket has its own validator)
  max_bytes       bigint,
  allowed_mime    text[],
  sensitive       boolean NOT NULL DEFAULT false, -- never public; downloads are audited; scanned when a scanner is configured
  uploads_per_hour integer NOT NULL DEFAULT 60 CHECK (uploads_per_hour BETWEEN 1 AND 10000),
  enabled         boolean NOT NULL DEFAULT true,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.upload_policies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS upload_policies_admin_all ON public.upload_policies;
CREATE POLICY upload_policies_admin_all ON public.upload_policies FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
REVOKE ALL ON public.upload_policies FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.upload_policies TO authenticated;
GRANT SELECT ON public.upload_policies TO service_role;

INSERT INTO public.upload_policies (bucket_id, extensions, max_bytes, allowed_mime, sensitive, uploads_per_hour) VALUES
  ('talent-resumes',          ARRAY['pdf'], 10485760, ARRAY['application/pdf'], true, 30),
  ('mentor-application-docs', ARRAY['pdf','png','jpg','jpeg','webp','docx','pptx'], 10485760,
     ARRAY['application/pdf','image/png','image/jpeg','image/webp','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.presentationml.presentation'], true, 40),
  ('mentor-resources',        ARRAY['pdf','png','jpg','jpeg','webp','docx','pptx','xlsx','txt','md','csv','zip','mp4','mp3'], 20971520, NULL, true, 60),
  ('hackathon-documents',     ARRAY['pdf'], 10485760, ARRAY['application/pdf'], false, 40),
  ('hackathon-banners',       ARRAY['png','jpg','jpeg','webp'], 5242880, ARRAY['image/png','image/jpeg','image/webp'], false, 40),
  ('learning-media',          ARRAY['pdf','png','jpg','jpeg','webp','gif','mp4','mov','webm','vtt'], 52428800, NULL, false, 60),
  ('learning-thumbnails',     ARRAY['png','jpg','jpeg','webp'], 5242880, ARRAY['image/jpeg','image/png','image/webp'], false, 60),
  ('avatars',                 ARRAY['png','jpg','jpeg','webp','gif'], 5242880, NULL, false, 40),
  ('idea-documents',          ARRAY['pdf','doc','docx','ppt','pptx','xls','xlsx','txt','md','csv','png','jpg','jpeg','webp'], 26214400, NULL, true, 60),
  -- buckets with their own validator (messages, posts): name hygiene and the rate limit only
  ('attachments', NULL, NULL, NULL, true, 200), ('posts', NULL, NULL, NULL, false, 100), ('shorts', NULL, NULL, NULL, false, 60),
  ('mentor-stories', NULL, NULL, NULL, false, 40), ('startup-logos', NULL, NULL, NULL, false, 40),
  ('pitch-decks', NULL, NULL, NULL, true, 60), ('resumes', NULL, NULL, NULL, true, 30)
ON CONFLICT (bucket_id) DO NOTHING;

-- ----------------------------------------------------------------------------------------------------------------------------------------------
-- 2. Audit log (admins read; nobody writes directly - rows come from the guard trigger, the verify function and upload_audit_log())
-- ----------------------------------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.upload_audit (
  id         bigserial PRIMARY KEY,
  at         timestamptz NOT NULL DEFAULT now(),
  user_id    uuid,
  bucket_id  text NOT NULL,
  object_name text,
  action     text NOT NULL CHECK (action IN ('upload','download','delete','reject','verified','quarantined','scan_clean','scan_infected','scan_skipped')),
  reason     text,
  size_bytes bigint,
  detail     jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS upload_audit_user_at ON public.upload_audit (user_id, bucket_id, action, at DESC);
CREATE INDEX IF NOT EXISTS upload_audit_bucket_at ON public.upload_audit (bucket_id, at DESC);
ALTER TABLE public.upload_audit ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS upload_audit_admin_read ON public.upload_audit;
CREATE POLICY upload_audit_admin_read ON public.upload_audit FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
REVOKE ALL ON public.upload_audit FROM anon, authenticated;
GRANT SELECT ON public.upload_audit TO authenticated;
GRANT SELECT, INSERT ON public.upload_audit TO service_role;
GRANT USAGE ON SEQUENCE public.upload_audit_id_seq TO service_role;

-- ----------------------------------------------------------------------------------------------------------------------------------------------
-- 3. Name rules (mirrors nameProblem() in supabase/functions/_shared/uploadVerify.ts)
-- ----------------------------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upload_dangerous_extensions() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['html','htm','xhtml','shtml','svg','svgz','xml','xsl','js','mjs','cjs','jsx','ts','tsx','php','phtml','php3','php4','php5','asp','aspx','jsp','jspx','cgi','pl','py','rb',
               'exe','dll','bat','cmd','com','scr','msi','msp','ps1','psm1','vbs','vbe','wsf','wsh','sh','bash','zsh','jar','war','apk','ipa','app','dmg','iso','lnk','hta','reg','sys','so','dylib','bin','cpl','gadget','docm','xlsm','pptm'] $$;

CREATE OR REPLACE FUNCTION public.upload_name_problem(_name text) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE parts text[]; p text; fname text; pieces text[]; ext text; i int;
BEGIN
  IF _name IS NULL OR length(_name) = 0 OR length(_name) > 300 THEN RETURN 'bad_length'; END IF;
  IF _name ~ '[\x00-\x1f\x7f\\]' THEN RETURN 'bad_characters'; END IF;
  IF left(_name, 1) = '/' OR position('//' IN _name) > 0 THEN RETURN 'bad_path'; END IF;
  parts := string_to_array(_name, '/');
  IF array_length(parts, 1) > 8 THEN RETURN 'too_deep'; END IF;
  FOREACH p IN ARRAY parts LOOP
    IF p = '' OR p = '.' OR p = '..' OR (left(p, 1) = '.' AND p <> '.emptyFolderPlaceholder') OR p ~* '%2e|%2f|%5c' THEN RETURN 'path_traversal'; END IF;
  END LOOP;
  fname := lower(parts[array_length(parts, 1)]);
  IF fname = '.emptyfolderplaceholder' THEN RETURN NULL; END IF;
  pieces := string_to_array(fname, '.');
  IF array_length(pieces, 1) > 2 THEN
    FOR i IN 2 .. array_length(pieces, 1) - 1 LOOP
      IF pieces[i] = ANY (public.upload_dangerous_extensions()) THEN RETURN 'double_extension'; END IF;
    END LOOP;
  END IF;
  ext := CASE WHEN array_length(pieces, 1) > 1 THEN pieces[array_length(pieces, 1)] ELSE '' END;
  IF ext = ANY (public.upload_dangerous_extensions()) THEN RETURN 'blocked_extension'; END IF;
  RETURN NULL;
END $$;

-- ----------------------------------------------------------------------------------------------------------------------------------------------
-- 4. Audit writers
-- ----------------------------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upload_audit_write(_user uuid, _bucket text, _name text, _action text, _reason text, _size bigint, _detail jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.upload_audit (user_id, bucket_id, object_name, action, reason, size_bytes, detail)
  VALUES (_user, left(_bucket, 63), left(_name, 300), _action, left(_reason, 200), _size, COALESCE(_detail, '{}'::jsonb)) $$;
REVOKE ALL ON FUNCTION public.upload_audit_write(uuid, text, text, text, text, bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upload_audit_write(uuid, text, text, text, text, bigint, jsonb) TO service_role;

-- What a signed-in person may record themselves: a download (after the link was authorised by storage RLS), or a refusal their browser made.
-- The person is always auth.uid(); the action list is closed; at most 600 entries an hour so the log cannot be flooded.
CREATE OR REPLACE FUNCTION public.upload_audit_log(_action text, _bucket text, _name text, _reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); n int;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'sign in required' USING ERRCODE = '28000'; END IF;
  IF _action NOT IN ('download', 'reject') THEN RAISE EXCEPTION 'unsupported action' USING ERRCODE = '22023'; END IF;
  IF _bucket IS NULL OR length(_bucket) > 63 OR NOT EXISTS (SELECT 1 FROM public.upload_policies WHERE bucket_id = _bucket) THEN RAISE EXCEPTION 'unknown bucket' USING ERRCODE = '22023'; END IF;
  SELECT count(*) INTO n FROM public.upload_audit WHERE user_id = uid AND action IN ('download', 'reject') AND at > now() - interval '1 hour';
  IF n >= 600 THEN RETURN; END IF;
  INSERT INTO public.upload_audit (user_id, bucket_id, object_name, action, reason) VALUES (uid, _bucket, left(_name, 300), _action, left(_reason, 200));
END $$;
REVOKE ALL ON FUNCTION public.upload_audit_log(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upload_audit_log(text, text, text, text) TO authenticated;

-- ----------------------------------------------------------------------------------------------------------------------------------------------
-- 5. The guard on storage.objects
--    INSERT: name rules, extension allow-list, rate limit.   INSERT / UPDATE of metadata or name: size and declared MIME (when the storage API supplies them).
--    A refusal raises an error, so the upload fails and no object row is kept.
-- ----------------------------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.storage_upload_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE pol public.upload_policies; why text; ext text; sz bigint; mt text; uid uuid; n int; fname text;
BEGIN
  SELECT * INTO pol FROM public.upload_policies WHERE bucket_id = NEW.bucket_id AND enabled;
  IF NOT FOUND THEN RETURN NEW; END IF;                                -- a bucket nobody configured is left alone

  IF TG_OP = 'INSERT' OR NEW.name IS DISTINCT FROM OLD.name THEN
    why := public.upload_name_problem(NEW.name);
    IF why IS NULL AND pol.extensions IS NOT NULL THEN
      fname := lower(split_part(NEW.name, '/', array_length(string_to_array(NEW.name, '/'), 1)));
      IF fname <> '.emptyfolderplaceholder' THEN
        ext := CASE WHEN position('.' IN fname) > 0 THEN (string_to_array(fname, '.'))[array_length(string_to_array(fname, '.'), 1)] ELSE '' END;
        IF NOT (ext = ANY (pol.extensions)) THEN why := 'extension_not_allowed'; END IF;
      END IF;
    END IF;
    IF why IS NOT NULL THEN
      RAISE EXCEPTION 'upload_rejected:%', why USING ERRCODE = '23514', HINT = 'The file name or type is not allowed for this location.';
    END IF;
  END IF;

  -- declared size / type, when present (some storage versions fill them in on a second step)
  IF NEW.metadata IS NOT NULL THEN
    sz := NULLIF(NEW.metadata ->> 'size', '')::bigint;
    mt := lower(NEW.metadata ->> 'mimetype');
    IF sz IS NOT NULL AND NEW.name NOT LIKE '%/.emptyFolderPlaceholder' AND NEW.name <> '.emptyFolderPlaceholder' THEN
      IF sz = 0 THEN RAISE EXCEPTION 'upload_rejected:empty_file' USING ERRCODE = '23514'; END IF;
      IF pol.max_bytes IS NOT NULL AND sz > pol.max_bytes THEN RAISE EXCEPTION 'upload_rejected:too_large' USING ERRCODE = '23514'; END IF;
    END IF;
    IF mt IS NOT NULL AND pol.allowed_mime IS NOT NULL AND NOT (mt = ANY (pol.allowed_mime)) THEN
      RAISE EXCEPTION 'upload_rejected:mime_not_allowed' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    uid := COALESCE(auth.uid(), NEW.owner);
    IF auth.uid() IS NOT NULL AND NEW.name NOT LIKE '%/.emptyFolderPlaceholder' THEN       -- service-role / backend writes are not rate limited
      SELECT count(*) INTO n FROM public.upload_audit WHERE user_id = auth.uid() AND bucket_id = NEW.bucket_id AND action = 'upload' AND at > now() - interval '1 hour';
      IF n >= pol.uploads_per_hour THEN
        RAISE EXCEPTION 'upload_rejected:rate_limited' USING ERRCODE = '54000', HINT = 'Too many uploads. Please try again later.';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.storage_upload_audit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.name NOT LIKE '%/.emptyFolderPlaceholder' AND EXISTS (SELECT 1 FROM public.upload_policies WHERE bucket_id = NEW.bucket_id AND enabled) THEN
      INSERT INTO public.upload_audit (user_id, bucket_id, object_name, action, size_bytes) VALUES (COALESCE(auth.uid(), NEW.owner), NEW.bucket_id, left(NEW.name, 300), 'upload', NULLIF(NEW.metadata ->> 'size', '')::bigint);
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.name NOT LIKE '%/.emptyFolderPlaceholder' AND EXISTS (SELECT 1 FROM public.upload_policies WHERE bucket_id = OLD.bucket_id AND sensitive) THEN
      INSERT INTO public.upload_audit (user_id, bucket_id, object_name, action) VALUES (COALESCE(auth.uid(), OLD.owner), OLD.bucket_id, left(OLD.name, 300), 'delete');
    END IF;
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;

-- storage.objects belongs to Supabase's storage admin role; the SQL editor's role can normally add triggers to it. If this environment refuses,
-- say so loudly instead of leaving the guard silently missing.
DO $mig$
BEGIN
  DROP TRIGGER IF EXISTS a_storage_upload_guard ON storage.objects;
  CREATE TRIGGER a_storage_upload_guard BEFORE INSERT OR UPDATE OF name, metadata ON storage.objects FOR EACH ROW EXECUTE FUNCTION public.storage_upload_guard();
  DROP TRIGGER IF EXISTS z_storage_upload_audit ON storage.objects;
  CREATE TRIGGER z_storage_upload_audit AFTER INSERT OR DELETE ON storage.objects FOR EACH ROW EXECUTE FUNCTION public.storage_upload_audit();
EXCEPTION WHEN insufficient_privilege THEN
  RAISE WARNING 'Could not create the storage.objects triggers (insufficient privilege). Run the two CREATE TRIGGER statements in docs/security/UPLOADS.md as the storage owner.';
END
$mig$;

-- ----------------------------------------------------------------------------------------------------------------------------------------------
-- 6. Private buckets stay private (sensitive documents are never reachable through a predictable public URL)
-- ----------------------------------------------------------------------------------------------------------------------------------------------
UPDATE storage.buckets SET public = false
 WHERE id IN ('talent-resumes', 'resumes', 'mentor-application-docs', 'mentor-resources', 'hackathon-documents', 'idea-documents', 'pitch-decks', 'attachments', 'learning-media')
   AND public IS DISTINCT FROM false;
-- buckets that had NO limit get one (existing limits are never lowered)
UPDATE storage.buckets SET file_size_limit = 26214400 WHERE id = 'idea-documents' AND file_size_limit IS NULL;
UPDATE storage.buckets SET file_size_limit = 10485760 WHERE id = 'resumes' AND file_size_limit IS NULL;
UPDATE storage.buckets SET file_size_limit = 52428800 WHERE id = 'pitch-decks' AND file_size_limit IS NULL;
