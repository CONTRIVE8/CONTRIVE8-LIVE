#!/bin/bash
# Profile input validation at the database level. Runs after run_all.sh built the database (copy-of-DB pattern).
# The name / headline / skill cases come from src/lib/profileValidation.cases.json - the SAME file the TypeScript tests use - so the
# browser rules and the database rules cannot drift apart. Requests are made AS the signed-in person (SET ROLE authenticated).
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$DIR/../../.." && pwd)"
MIG="$ROOT/supabase/migrations"
PSQL="${PSQL:-psql}"
BASE="${TEST_DB:-msgtest}"
DB="${BASE}_prof"
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}" 2>&1 | grep -v NOTICE
A=97000000-0000-0000-0000-00000000000a; B=97000000-0000-0000-0000-00000000000b; L=97000000-0000-0000-0000-00000000000c
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
deny() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "PASS  $1"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
q() { printf "%s" "$1" | sed "s/'/''/g"; }

for pass in 1 2; do echo "== 20261101100000_profile_input_validation (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261101100000_profile_input_validation.sql" 2>&1 | grep -iv "notice\|^$" || true; done
sql "TRUNCATE auth.users CASCADE;
 INSERT INTO auth.users(id,email) VALUES ('$A','a@x.io'),('$B','b@x.io'),('$L','l@x.io');
 INSERT INTO public.profiles(id,full_name,username,headline) VALUES ('$A','Ann Student','annstu','Student'),('$B','Bob Other','bobother','Dev');
 ALTER TABLE public.profiles DISABLE TRIGGER profiles_validate_input;
 INSERT INTO public.profiles(id,full_name,username,headline) VALUES ('$L','x1','legacyuser','123');
 ALTER TABLE public.profiles ENABLE TRIGGER profiles_validate_input;" >/dev/null

echo "=== P1. Shared rule cases (the JSON the TypeScript tests use) ==="
python3 - "$ROOT/src/lib/profileValidation.cases.json" > /tmp/prof_cases.tsv <<'PY'
import json,sys,base64
d=json.load(open(sys.argv[1]))
for k,fn in (("name","profile_name_ok"),("headline","profile_headline_ok"),("skill","profile_skill_ok")):
    for s,ok in d[k]:
        print(f"{fn}\t{int(ok)}\t{base64.b64encode(s.encode()).decode()}")
PY
while IFS=$'\t' read -r fn want b64; do
  s=$(printf "%s" "$b64" | base64 -d)
  got=$(sql "SELECT public.$fn('$(q "$s")')" | tail -1)
  exp=f; [ "$want" = 1 ] && exp=t
  if [ "$got" = "$exp" ]; then PASS=$((PASS+1)); else echo "FAIL  $fn($s) expected $exp got $got"; FAIL=$((FAIL+1)); fi
done < /tmp/prof_cases.tsv
echo "   $(wc -l < /tmp/prof_cases.tsv) shared cases checked"

echo "=== P2. Direct API writes are refused / tidied ==="
deny "empty name"              $A "UPDATE public.profiles SET full_name='' WHERE id='$A'"
deny "whitespace name"         $A "UPDATE public.profiles SET full_name='   ' WHERE id='$A'"
deny "numeric name"            $A "UPDATE public.profiles SET full_name='12345' WHERE id='$A'"
deny "punctuation name"        $A "UPDATE public.profiles SET full_name='...' WHERE id='$A'"
deny "null name"               $A "UPDATE public.profiles SET full_name=NULL WHERE id='$A'"
ok   "international name"      $A "UPDATE public.profiles SET full_name='  आदित्य   पांडे ' WHERE id='$A'"
eqs  "...is stored tidied, not replaced" "SELECT full_name FROM public.profiles WHERE id='$A'" "आदित्य पांडे"
deny "meaningless headline"    $A "UPDATE public.profiles SET headline='!!!' WHERE id='$A'"
deny "numeric headline"        $A "UPDATE public.profiles SET headline='12345' WHERE id='$A'"
ok   "real headline"           $A "UPDATE public.profiles SET headline='Computer Science Student | Aspiring Entrepreneur' WHERE id='$A'"
ok   "clearing the optional headline" $A "UPDATE public.profiles SET headline=NULL WHERE id='$A'"
deny "skills with a filler word"   $A "UPDATE public.profiles SET skills=ARRAY['React','free','Python'] WHERE id='$A'"
deny "duplicate skills (case)"     $A "UPDATE public.profiles SET skills=ARRAY['React','react','Python'] WHERE id='$A'"
deny "duplicate skills (spaces)"   $A "UPDATE public.profiles SET skills=ARRAY['React','  React ','Python'] WHERE id='$A'"
deny "numeric-only skill"          $A "UPDATE public.profiles SET skills=ARRAY['React','123','Python'] WHERE id='$A'"
ok   "valid custom skills"         $A "UPDATE public.profiles SET skills=ARRAY['React','Quantum Error Correction','Python'] WHERE id='$A'"
deny "bad username format"         $A "UPDATE public.profiles SET username='a b' WHERE id='$A'"
deny "username taken (other case)" $A "UPDATE public.profiles SET username='BobOther' WHERE id='$A'"
ok   "own username unchanged"      $A "UPDATE public.profiles SET username='annstu' WHERE id='$A'"
deny "insert of someone else's profile" $A "INSERT INTO public.profiles(id,full_name,username) VALUES ('97000000-0000-0000-0000-0000000000ff','Eve Evil','eveevil')"

echo "=== P3. Authorization still holds ==="
eq   "cannot update another person's profile (0 rows)" $A "WITH u AS (UPDATE public.profiles SET headline='Hacked headline' WHERE id='$B' RETURNING 1) SELECT count(*)::text FROM u" 0
deny "cannot grant themselves verified" $A "UPDATE public.profiles SET is_verified=true WHERE id='$A'"

echo "=== P4. Existing (legacy) rows ==="
eqs  "a legacy row keeps its saved values" "SELECT full_name||'/'||headline FROM public.profiles WHERE id='$L'" "x1/123"
ok   "...the owner can change an unrelated field without being forced to fix the rest" $L "UPDATE public.profiles SET bio='Hello there, I build things.' WHERE id='$L'"
eq   "...and it is still not counted as complete (only the username is valid)" $L "SELECT public.profile_completion('$L')->>'percent'" 20
ok   "...and may correct the bad values" $L "UPDATE public.profiles SET full_name='Lee Legacy', headline='Backend Developer' WHERE id='$L'"

echo "=== P5. Completion percentages come from saved, valid data ==="
sql "UPDATE public.profiles SET full_name='Ann Student', headline='Student Developer', skills=ARRAY['React'], avatar_url=NULL WHERE id='$A'" >/dev/null
eq  "name + username + headline" $A "SELECT public.profile_completion('$A')->>'percent'" 60
sql "UPDATE public.profiles SET skills=ARRAY['React','Python'] WHERE id='$A'" >/dev/null
eq  "two skills is still not a skills tick" $A "SELECT public.profile_completion('$A')->>'percent'" 60
sql "UPDATE public.profiles SET skills=ARRAY['React','Python','Figma'] WHERE id='$A'" >/dev/null
eq  "three valid skills" $A "SELECT public.profile_completion('$A')->>'percent'" 80
eq  "...not complete without a photo" $A "SELECT public.profile_completion('$A')->>'complete'" false
sql "UPDATE public.profiles SET avatar_url='https://x.supabase.co/storage/v1/object/public/avatars/$A/me.jpg' WHERE id='$A'" >/dev/null
eq  "with a photo: 100%" $A "SELECT public.profile_completion('$A')->>'percent'" 100
eq  "...complete" $A "SELECT public.profile_completion('$A')->>'complete'" true
sql "ALTER TABLE public.profiles DISABLE TRIGGER profiles_validate_input; UPDATE public.profiles SET skills=ARRAY['React','free','123'] WHERE id='$A'; ALTER TABLE public.profiles ENABLE TRIGGER profiles_validate_input;" >/dev/null
eq  "junk already stored does not count as skills" $A "SELECT public.profile_completion('$A')->>'percent'" 80

echo
echo "=============== RESULT: $PASS passed, $FAIL failed ==============="
[ "$FAIL" -eq 0 ]
