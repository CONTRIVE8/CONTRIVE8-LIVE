#!/bin/bash
# Security hardening (migration 20261122100000): reserved_usernames locked down + reserved names enforced on rename.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"
BASE="${TEST_DB:-msgtest}"
DB="${BASE}_sechard"
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}" 2>&1 | grep -v NOTICE
A=98000000-0000-0000-0000-00000000000a; B=98000000-0000-0000-0000-00000000000b
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
denied() { local out; out=$(eval "$2"); if echo "$out" | grep -qi "error\|permission\|reserved"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1  (allowed) -> $out"; FAIL=$((FAIL+1)); fi; }
eqs() { local out; out=$(eval "$2" | head -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }

for pass in 1 2; do echo "== 20261122100000 (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261122100000_security_hardening.sql" 2>&1 | grep -iv "notice\|^$" || true; done
sql "TRUNCATE public.user_roles; TRUNCATE auth.users CASCADE;
 INSERT INTO auth.users(id,email) VALUES ('$A','a@x.io'),('$B','b@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$A','Ann','ann98'),('$B','Bo','bo98');" >/dev/null

echo "=== 1. reserved_usernames is not reachable through the API ==="
eqs "RLS is enabled" "sql \"SELECT relrowsecurity FROM pg_class WHERE oid='public.reserved_usernames'::regclass\"" "t"
denied "signed-in user cannot read the table"   "as $A \"SELECT count(*) FROM public.reserved_usernames\""
denied "signed-in user cannot insert"           "as $A \"INSERT INTO public.reserved_usernames VALUES ('hijack')\""
denied "signed-in user cannot delete"           "as $A \"DELETE FROM public.reserved_usernames WHERE username='admin'\""
denied "signed-in user cannot update"           "as $A \"UPDATE public.reserved_usernames SET username='x' WHERE username='admin'\""
denied "signed-out caller cannot read"          "anon \"SELECT count(*) FROM public.reserved_usernames\""
denied "signed-out caller cannot delete"        "anon \"DELETE FROM public.reserved_usernames\""
eqs "reserved list is intact" "sql \"SELECT count(*) >= 24 FROM public.reserved_usernames\"" "t"

echo "=== 2. public username lookup still works ==="
eqs "signed-out: 'admin' unavailable"  "anon \"SELECT public.is_username_available('admin')\"" "f"
eqs "signed-out: a free name is available" "anon \"SELECT public.is_username_available('fresh.name')\"" "t"
eqs "signed-in: taken name unavailable" "as $B \"SELECT public.is_username_available('ann98')\"" "f"

echo "=== 3. reserved names cannot be claimed by renaming ==="
denied "rename to 'admin'"              "as $A \"UPDATE public.profiles SET username='admin' WHERE id='$A'\""
denied "rename to 'Support' (any case)" "as $A \"UPDATE public.profiles SET username='support' WHERE id='$A'\""
eqs "Ann kept her name after the failed attempts" "sql \"SELECT username FROM public.profiles WHERE id='$A'\"" "ann98"
eqs "a normal rename still works" "as $A \"UPDATE public.profiles SET username='ann.new' WHERE id='$A' RETURNING username\"" "ann.new"
eqs "an unrelated profile edit still works" "as $B \"UPDATE public.profiles SET full_name='Bo Lee' WHERE id='$B' RETURNING full_name\"" "Bo Lee"

echo "=== 4. existing holders and trusted code are not affected ==="
sql "INSERT INTO public.reserved_usernames VALUES ('legacyname') ON CONFLICT DO NOTHING; UPDATE public.profiles SET username='legacyname' WHERE id='$B';" >/dev/null
eqs "service-side code can still assign any name" "sql \"SELECT username FROM public.profiles WHERE id='$B'\"" "legacyname"
eqs "that holder can still edit their profile (username unchanged)" "as $B \"UPDATE public.profiles SET full_name='Bo Leigh' WHERE id='$B' RETURNING full_name\"" "Bo Leigh"

echo; echo "passed: $PASS  failed: $FAIL"; [ $FAIL -eq 0 ]
