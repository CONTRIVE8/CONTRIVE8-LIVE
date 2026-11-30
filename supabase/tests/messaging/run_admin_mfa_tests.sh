#!/bin/bash
# Admin MFA enforcement + security events (migration 20261122110000). Self-contained: builds a tiny database with the real has_role() first.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"
DB="${TEST_DB:-msgtest}_adminmfa"
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB" 2>&1 | grep -v NOTICE
ADM=97000000-0000-0000-0000-00000000000a; USR=97000000-0000-0000-0000-00000000000b
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; SET request.jwt.claims='{\"sub\":\"$1\",\"aal\":\"$2\"}'; $3" 2>&1 | grep -v "^SET$"; }
eqs() { local out; out=$(eval "$2" | head -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
denied() { local out; out=$(eval "$2"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1  (allowed) -> $out"; FAIL=$((FAIL+1)); fi; }

$PSQL -d "$DB" -q -v ON_ERROR_STOP=1 <<'SQL' 2>&1 | grep -v NOTICE
DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claims', true), '')::jsonb $$;
GRANT USAGE ON SCHEMA auth, public TO authenticated, anon;
CREATE TYPE public.app_role AS ENUM ('admin', 'moderator', 'user', 'mentor');
CREATE TABLE public.user_roles (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, user_id uuid NOT NULL, role app_role NOT NULL, UNIQUE (user_id, role));
GRANT SELECT ON public.user_roles TO authenticated;
-- exactly the original definition
CREATE OR REPLACE FUNCTION public.has_role(_user_id UUID, _role app_role) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role) $$;
SQL
sql "INSERT INTO public.user_roles(user_id,role) VALUES ('$ADM','admin'),('$USR','mentor');" >/dev/null
for pass in 1 2; do echo "== 20261122110000 (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261122110000_admin_mfa_and_security_events.sql" 2>&1 | grep -iv "notice\|^$" || true; done

echo "=== 1. admin rights need an MFA-verified session ==="
eqs "admin, password-only session (aal1): NOT an admin" "as $ADM aal1 \"SELECT public.has_role(auth.uid(),'admin')\"" "f"
eqs "admin, MFA-verified session (aal2): admin" "as $ADM aal2 \"SELECT public.has_role(auth.uid(),'admin')\"" "t"
eqs "admin, token without an aal claim: NOT an admin (fails closed)" "as $ADM '' \"SELECT public.has_role(auth.uid(),'admin')\"" "f"
eqs "non-admin stays non-admin at aal2" "as $USR aal2 \"SELECT public.has_role(auth.uid(),'admin')\"" "f"
echo "=== 2. nothing else changes ==="
eqs "other roles are not affected by the aal level" "as $USR aal1 \"SELECT public.has_role(auth.uid(),'mentor')\"" "t"
eqs "service role / SQL editor / edge function check (no end-user session)" "sql \"SELECT public.has_role('$ADM','admin')\"" "t"
eqs "checking someone else's role is not affected" "as $USR aal1 \"SELECT public.has_role('$ADM','admin')\"" "t"
echo "=== 3. break-glass switch ==="
sql "UPDATE public.security_settings SET value='false'::jsonb WHERE key='admin_mfa_enforced'" >/dev/null
eqs "enforcement off: admin at aal1 works again" "as $ADM aal1 \"SELECT public.has_role(auth.uid(),'admin')\"" "t"
sql "UPDATE public.security_settings SET value='true'::jsonb WHERE key='admin_mfa_enforced'" >/dev/null
eqs "enforcement back on" "as $ADM aal1 \"SELECT public.has_role(auth.uid(),'admin')\"" "f"
denied "an app user cannot flip the switch" "as $ADM aal2 \"UPDATE public.security_settings SET value='false'::jsonb\""
echo "=== 4. security events ==="
as $ADM aal1 "SELECT public.log_security_event('mfa_enrolled','{\"factor\":\"totp\"}')" >/dev/null
as $USR aal1 "SELECT public.log_security_event('mfa_failed')" >/dev/null
as $USR aal1 "SELECT public.log_security_event('made_up_type')" >/dev/null
eqs "valid events were stored (2)" "sql \"SELECT count(*) FROM public.security_events\"" "2"
eqs "unknown event types are ignored" "sql \"SELECT count(*) FROM public.security_events WHERE event_type='made_up_type'\"" "0"
eqs "the event is attributed to the caller, not to anyone they name" "sql \"SELECT user_id FROM public.security_events WHERE event_type='mfa_failed'\"" "$USR"
eqs "a failed attempt is a warning" "sql \"SELECT severity FROM public.security_events WHERE event_type='mfa_failed'\"" "warning"
denied "app users cannot write events directly" "as $USR aal2 \"INSERT INTO public.security_events(event_type) VALUES ('mfa_verified')\""
denied "app users cannot delete events" "as $ADM aal2 \"DELETE FROM public.security_events\""
eqs "a plain user cannot read the log" "as $USR aal1 \"SELECT count(*) FROM public.security_events\"" "0"
eqs "an admin at aal1 cannot read the log" "as $ADM aal1 \"SELECT count(*) FROM public.security_events\"" "0"
eqs "an MFA-verified admin can read it" "as $ADM aal2 \"SELECT count(*) FROM public.security_events\"" "2"
for i in $(seq 1 25); do as $USR aal1 "SELECT public.log_security_event('mfa_failed')" >/dev/null; done
eqs "flooding is capped (20 per minute per user)" "sql \"SELECT count(*) FROM public.security_events WHERE user_id='$USR'\"" "20"
echo; echo "passed: $PASS  failed: $FAIL"; [ $FAIL -eq 0 ]
