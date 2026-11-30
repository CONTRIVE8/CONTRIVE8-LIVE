#!/bin/bash
# Learning Studio upgrade (migration 20261022100000_learning_studio_upgrade), at the database level.
# Runs after run_all.sh has built the database. People:
#   AD admin, MA approved mentor whose profiles.is_mentor flag was never set (the reported bug), MB second mentor,
#   PE pending applicant, UV mentors row that is not verified, BN banned approved mentor, ST student.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"
DB="${TEST_DB:-msgtest}"
AD=71000000-0000-0000-0000-000000000001; MA=72000000-0000-0000-0000-000000000001; MB=72000000-0000-0000-0000-000000000002
PE=72000000-0000-0000-0000-000000000003; UV=72000000-0000-0000-0000-000000000004; BN=72000000-0000-0000-0000-000000000005; ST=73000000-0000-0000-0000-000000000001
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
deny() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-90))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }

sql "TRUNCATE public.notifications; TRUNCATE public.learning_content CASCADE; TRUNCATE public.mentors CASCADE; TRUNCATE public.user_roles; TRUNCATE auth.users CASCADE;
 INSERT INTO auth.users(id,email) VALUES ('$AD','sad@x.io'),('$MA','sma@x.io'),('$MB','smb@x.io'),('$PE','spe@x.io'),('$UV','suv@x.io'),('$BN','sbn@x.io'),('$ST','sst@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$AD','Sia Admin','siaadmin'),('$MA','Marta Approved','marta'),('$MB','Milo Mentor','milo'),('$PE','Pia Pending','pia'),('$UV','Uma Unverified','uma'),('$BN','Bo Banned','bo'),('$ST','Stu Student','stu');
 UPDATE public.profiles SET is_banned=true WHERE id='$BN';
 INSERT INTO public.user_roles(user_id,role) VALUES ('$AD','admin'),('$MA','student'),('$MB','student'),('$PE','student'),('$UV','student'),('$BN','student'),('$ST','student');
 INSERT INTO public.mentors(user_id,is_verified,expertise) VALUES ('$MA',true,ARRAY['x']),('$MB',true,ARRAY['x']),('$UV',false,ARRAY['x']),('$BN',true,ARRAY['x']);
 UPDATE public.profiles SET is_mentor=false WHERE id IN ('$MA','$MB','$UV','$BN','$PE');" >/dev/null

echo "=== S1. Approval check: verified mentor is a creator even when the profile flag is stale ==="
eqs "approved mentor with a stale profile flag is a creator" "SELECT public.learning_is_creator('$MA')::text;" true
eqs "admin is a creator" "SELECT public.learning_is_creator('$AD')::text;" true
eqs "a pending applicant (no mentors row) is not" "SELECT public.learning_is_creator('$PE')::text;" false
eqs "a mentors row that is not verified is not" "SELECT public.learning_is_creator('$UV')::text;" false
eqs "a banned mentor is not" "SELECT public.learning_is_creator('$BN')::text;" false
eqs "a student is not" "SELECT public.learning_is_creator('$ST')::text;" false
eqs "a signed-out caller is not" "SELECT public.learning_is_creator(NULL)::text;" false
ok   "the approved mentor creates an article draft" $MA "INSERT INTO learning_content(id,creator_id,type,title,body) VALUES ('74000000-0000-0000-0000-000000000001','$MA','article','Rust ownership explained','x');"
deny "a pending applicant cannot create content" $PE "INSERT INTO learning_content(id,creator_id,type,title) VALUES (gen_random_uuid(),'$PE','article','Sneak');"
deny "an unverified mentors row cannot create content" $UV "INSERT INTO learning_content(id,creator_id,type,title) VALUES (gen_random_uuid(),'$UV','article','Sneak');"
deny "a banned mentor cannot create content" $BN "INSERT INTO learning_content(id,creator_id,type,title) VALUES (gen_random_uuid(),'$BN','article','Sneak');"
deny "a pending applicant cannot open the studio list" $PE "SELECT public.learning_my_content(NULL);"
deny "a student cannot open the studio list" $ST "SELECT public.learning_my_content(NULL);"
sql "UPDATE public.profiles SET is_mentor=false WHERE id='$MA';" >/dev/null
sql "$(cat "$MIG/20261022100000_learning_studio_upgrade.sql")" >/dev/null
eqs "re-running the migration backfills profiles.is_mentor for verified mentors" "SELECT is_mentor::text FROM public.profiles WHERE id='$MA';" true
eqs "...but not for an unverified one" "SELECT is_mentor::text FROM public.profiles WHERE id='$UV';" false

echo "=== S2. Quiz: owner builds it, learners never see the answers, admin sees everything ==="
Q=74000000-0000-0000-0000-0000000000a1; Q1=75000000-0000-0000-0000-000000000001; Q2=75000000-0000-0000-0000-000000000002
ok   "mentor creates a quiz draft" $MA "INSERT INTO learning_content(id,creator_id,type,title,passing_percent) VALUES ('$Q','$MA','quiz','SQL basics quiz',60);"
ok   "mentor adds a question" $MA "INSERT INTO learning_questions(id,content_id,position,kind,prompt,options,points) VALUES ('$Q1','$Q',0,'single','Which clause filters rows?','[{\"id\":\"a\",\"text\":\"WHERE\"},{\"id\":\"b\",\"text\":\"ORDER BY\"}]',2);"
ok   "...with its answer key" $MA "INSERT INTO learning_question_keys(question_id,correct,explanation) VALUES ('$Q1','\"a\"','WHERE filters rows.');"
ok   "mentor adds a true/false question and key" $MA "INSERT INTO learning_questions(id,content_id,position,kind,prompt,options,points) VALUES ('$Q2','$Q',1,'true_false','NULL = NULL is true','[{\"id\":\"true\",\"text\":\"True\"},{\"id\":\"false\",\"text\":\"False\"}]',1); INSERT INTO learning_question_keys(question_id,correct,explanation) VALUES ('$Q2','\"false\"','Use IS NULL.');"
deny "another mentor cannot add a question to it" $MB "INSERT INTO learning_questions(content_id,position,kind,prompt,options) VALUES ('$Q',9,'single','Injected','[]');"
eq   "another mentor cannot read its answer keys" $MB "SELECT count(*) FROM learning_question_keys;" 0
eq   "a student cannot read answer keys (draft)" $ST "SELECT count(*) FROM learning_question_keys;" 0
eq   "the owner can read them" $MA "SELECT count(*) FROM learning_question_keys;" 2
eq   "a student cannot see the draft quiz" $ST "SELECT count(*) FROM learning_content WHERE id='$Q';" 0
ok   "the mentor publishes the quiz" $MA "UPDATE learning_content SET status='published' WHERE id='$Q';"
eq   "a student sees it published" $ST "SELECT count(*) FROM learning_content WHERE id='$Q';" 1
eq   "...but still cannot read the answer keys" $ST "SELECT count(*) FROM learning_question_keys;" 0
eq   "...or the raw question table" $ST "SELECT count(*) FROM learning_questions;" 0
eq   "learning_get for a student never contains a key or explanation" $ST "SELECT ((learning_get('$Q')::text LIKE '%WHERE filters rows%') OR (learning_get('$Q')::text LIKE '%\"correct\"%'))::text;" false
AT=$(as $ST "SELECT public.learning_start_attempt('$Q');" | tail -1)
eqs  "the attempt questions sent to the student carry no answers" "SELECT (('$AT')::text LIKE '%WHERE filters rows%' OR ('$AT')::text LIKE '%\"correct\"%')::text;" false
deny "learning_admin_get is denied to a student (call)" $ST "SELECT public.learning_admin_get('$Q');"
deny "learning_admin_get is denied to the owner mentor" $MA "SELECT public.learning_admin_get('$Q');"
deny "learning_admin_get is denied to another mentor" $MB "SELECT public.learning_admin_get('$Q');"
deny "learning_admin_get is denied to a signed-out caller" "00000000-0000-0000-0000-000000000000" "SELECT public.learning_admin_get('$Q');"
out=$(anon "SELECT public.learning_admin_get('$Q');"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  anon cannot call learning_admin_get"; PASS=$((PASS+1)); else echo "FAIL  anon called learning_admin_get -> $out"; FAIL=$((FAIL+1)); fi
eq   "admin sees the quiz structure with the correct answers" $AD "SELECT jsonb_array_length(public.learning_admin_get('$Q')->'questions')||'|'||(public.learning_admin_get('$Q')->'questions'->0->>'correct')||'|'||(public.learning_admin_get('$Q')->'questions'->0->>'explanation');" '2|a|WHERE filters rows.'
eq   "admin can open a mentor's DRAFT in full" $AD "SELECT public.learning_admin_get('74000000-0000-0000-0000-000000000001')->>'title';" "Rust ownership explained"
eq   "admin_get on a missing id is null, not an error" $AD "SELECT coalesce(public.learning_admin_get(gen_random_uuid())::text,'null');" null
sql "UPDATE learning_content SET media_path='$MA/f.pdf', thumbnail_path='$MA/t.png' WHERE id='74000000-0000-0000-0000-000000000001';" >/dev/null
eq   "admin_get lists the attachments" $AD "SELECT public.learning_admin_get('74000000-0000-0000-0000-000000000001')->'attachments'->>'media_path';" "$MA/f.pdf"

echo "=== S3. Moderation: reason, notification, and the creator keeps access ==="
deny "a mentor cannot moderate" $MA "SELECT public.learning_moderate('$Q','unpublish','because I said so');"
deny "an unpublish needs a reason" $AD "SELECT public.learning_moderate('$Q','unpublish',NULL);"
ok   "admin unpublishes with a reason (request changes)" $AD "SELECT public.learning_moderate('$Q','unpublish','Question 2 is ambiguous, please reword it');"
eq   "students no longer see it" $ST "SELECT count(*) FROM learning_content WHERE id='$Q';" 0
eqs  "the creator was notified" "SELECT count(*) FROM public.notifications WHERE user_id='$MA' AND type='learning' AND target_id='$Q';" 1
eq   "the creator still sees it with status and reason" $MA "SELECT (r->>'status')||'|'||(r->>'moderation_reason') FROM jsonb_array_elements(public.learning_my_content(NULL)) r WHERE r->>'id'='$Q';" "unpublished|Question 2 is ambiguous, please reword it"
ok   "the creator edits and republishes" $MA "UPDATE learning_content SET status='published' WHERE id='$Q';"
ok   "admin removes it with a reason" $AD "SELECT public.learning_moderate('$Q','remove','Duplicate of another quiz');"
eq   "the creator still sees the REMOVED item with its reason" $MA "SELECT (r->>'status')||'|'||(r->>'moderation_status')||'|'||(r->>'moderation_reason') FROM jsonb_array_elements(public.learning_my_content(NULL)) r WHERE r->>'id'='$Q';" "deleted|removed|Duplicate of another quiz"
eq   "another mentor does not see it in their studio list" $MB "SELECT count(*) FROM jsonb_array_elements(public.learning_my_content(NULL)) r WHERE r->>'id'='$Q';" 0
as $MA "UPDATE learning_content SET status='published', title='Back again' WHERE id='$Q';" >/dev/null
eqs  "the creator cannot bring a removed item back" "SELECT status FROM learning_content WHERE id='$Q';" deleted
eq   "a draft the creator deleted themselves is gone for good" $MA "WITH d AS (DELETE FROM learning_content WHERE id='74000000-0000-0000-0000-000000000001' RETURNING 1) SELECT count(*) FROM d;" 1
eq   "...and no longer listed" $MA "SELECT count(*) FROM jsonb_array_elements(public.learning_my_content('draft'));" 0

echo "=== S4. Learner search also finds content by mentor name ==="
P=74000000-0000-0000-0000-0000000000b1
ok   "mentor creates and publishes a link resource" $MB "INSERT INTO learning_content(id,creator_id,type,title,external_url,status) VALUES ('$P','$MB','link','Handy cheat sheet','https://example.com/sheet','draft'); UPDATE learning_content SET status='published' WHERE id='$P';"
eq   "searching the mentor's name finds it" $ST "SELECT jsonb_array_length(public.learning_list('milo')->'items');" 1
eq   "searching a title still works" $ST "SELECT jsonb_array_length(public.learning_list('cheat')->'items');" 1
eq   "an unrelated name finds nothing" $ST "SELECT jsonb_array_length(public.learning_list('zzzz')->'items');" 0
eq   "a wildcard is not a wildcard" $ST "SELECT jsonb_array_length(public.learning_list('%')->'items');" 0
eq   "the type filter works" $ST "SELECT jsonb_array_length(public.learning_list(NULL, ARRAY['quiz'])->'items');" 0

echo
echo "=============== STUDIO RESULT: $PASS passed, $FAIL failed ==============="
[ "$FAIL" = "0" ]
