-- Admin MFA enforcement (server side) + security event log.
--
-- 1. security_settings: tiny key/value table of security switches (read by admins, written only by trusted SQL / service role).
--      admin_mfa_enforced = true  (default when the row is missing)   -> admin privileges need an AAL2 (TOTP-verified) session
-- 2. has_role(): for the 'admin' role, when the caller is the signed-in user themselves and MFA is enforced, the session must be AAL2.
--      * checks made by the service role / edge functions / SQL console / triggers (no end-user JWT) are NOT affected
--      * every other role is NOT affected
--      * an admin who has not enrolled yet can still sign in and reach the enrollment screen (it does not need admin rights)
--    Break-glass (an admin lost their authenticator and nobody else can reset them), run in the SQL editor:
--      UPDATE public.security_settings SET value='false'::jsonb, updated_at=now() WHERE key='admin_mfa_enforced';   -- turn it back on afterwards
--      or remove one person's factor:  DELETE FROM auth.mfa_factors WHERE user_id='<uuid>';   (they re-enrol on next sign-in)
-- 3. security_events: audit trail (MFA enrolled / verified / failed, ...). Written only through log_security_event(); only admins can read.
-- Backward compatible and idempotent.  Rollback at the bottom.

CREATE TABLE IF NOT EXISTS public.security_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.security_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.security_settings FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE 'REVOKE ALL ON public.security_settings FROM anon'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON public.security_settings FROM authenticated';
    EXECUTE 'GRANT SELECT ON public.security_settings TO authenticated';
  END IF;
END $$;
DROP POLICY IF EXISTS "admins read security settings" ON public.security_settings;
CREATE POLICY "admins read security settings" ON public.security_settings FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
INSERT INTO public.security_settings (key, value) VALUES ('admin_mfa_enforced', 'true'::jsonb) ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.has_role(_user_id UUID, _role app_role)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role)
    AND (
      _role::text <> 'admin'
      OR _user_id IS DISTINCT FROM auth.uid()                                   -- not an end-user session asking about itself (service role, edge function, trigger, SQL editor)
      OR COALESCE((SELECT (s.value)::text = 'true' FROM public.security_settings s WHERE s.key = 'admin_mfa_enforced'), true) = false
      OR COALESCE(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
    )
$$;

CREATE TABLE IF NOT EXISTS public.security_events (
  id bigserial PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  user_id uuid,
  event_type text NOT NULL,
  severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
  details jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS security_events_created_idx ON public.security_events (created_at DESC);
CREATE INDEX IF NOT EXISTS security_events_type_idx ON public.security_events (event_type, created_at DESC);
ALTER TABLE public.security_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.security_events FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE 'REVOKE ALL ON public.security_events FROM anon'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON public.security_events FROM authenticated';
    EXECUTE 'GRANT SELECT ON public.security_events TO authenticated';
  END IF;
END $$;
DROP POLICY IF EXISTS "admins read security events" ON public.security_events;
CREATE POLICY "admins read security events" ON public.security_events FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- the only way for the app to write an event: fixed list of types, the caller's own id, small details, and a per-user flood limit
CREATE OR REPLACE FUNCTION public.log_security_event(p_type text, p_details jsonb DEFAULT '{}'::jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  sev text;
BEGIN
  IF uid IS NULL THEN RETURN; END IF;
  IF p_type NOT IN ('mfa_enroll_started', 'mfa_enrolled', 'mfa_verified', 'mfa_failed', 'mfa_unenrolled', 'admin_gate_blocked') THEN RETURN; END IF;
  IF (SELECT count(*) FROM public.security_events WHERE user_id = uid AND created_at > now() - interval '1 minute') >= 20 THEN RETURN; END IF;
  sev := CASE WHEN p_type IN ('mfa_failed', 'admin_gate_blocked') THEN 'warning' ELSE 'info' END;
  INSERT INTO public.security_events (user_id, event_type, severity, details)
  VALUES (uid, p_type, sev, CASE WHEN octet_length(COALESCE(p_details, '{}'::jsonb)::text) <= 1000 THEN COALESCE(p_details, '{}'::jsonb) ELSE '{}'::jsonb END);
END;
$$;
REVOKE ALL ON FUNCTION public.log_security_event(text, jsonb) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION public.log_security_event(text, jsonb) TO authenticated'; END IF;
END $$;

-- ROLLBACK (manual):
--   re-run the has_role() definition from migration 20260118053854 (it has no MFA condition)
--   DROP FUNCTION IF EXISTS public.log_security_event(text, jsonb);
--   DROP TABLE IF EXISTS public.security_events;
--   DROP TABLE IF EXISTS public.security_settings;   -- drop the policy on it first if it was reused elsewhere
