#!/bin/bash
# Platform feedback (Student/Innovator + Mentor), admin replies and notifications: database-level security tests.
# Runs after run_all.sh has built the database. Acts as four signed-in people: S (student), T (another student), M (mentor), D (admin).
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PSQL="${PSQL:-psql}"
DB="${TEST_DB:-msgtest}"
S=51000000-0000-0000-0000-000000000001; T=52000000-0000-0000-0000-000000000002; M=53000000-0000-0000-0000-000000000003; D=54000000-0000-0000-0000-000000000004
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
asanon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
deny() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-90))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }

sql "TRUNCATE public.platform_feedback CASCADE; TRUNCATE public.notifications; TRUNCATE public.user_roles; TRUNCATE auth.users CASCADE;
 INSERT INTO auth.users VALUES ('$S'),('$T'),('$M'),('$D');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$S','Sara Student','sara'),('$T','Tom Student','tom'),('$M','Maya Mentor','maya'),('$D','Dev Admin','dev');
 INSERT INTO public.user_roles(user_id,role) VALUES ('$S','student'),('$T','innovator'),('$M','mentor'),('$D','admin');" >/dev/null

SUB="SELECT public.submit_platform_feedback"
echo "=== F1. Submitting: verified author + audience ==="
ok   "student submits student feedback" $S "$SUB('student',4,'ai_cofounder','feature_request','Remember my goals','The co-founder forgets what I said last week.','Keep a goals list',NULL,'{}'::jsonb,'aaaaaaaa-1111-0000-0000-000000000001');"
eqs  "stored author is the signed-in user, audience student" "SELECT user_id::text||audience FROM public.platform_feedback LIMIT 1" "${S}student"
deny "a mentor cannot submit as a student" $M "$SUB('student',5,'overall','general','Hello there','This is my mentor trying student form.');"
deny "a student cannot submit as a mentor" $S "$SUB('mentor',5,'overall_mentor','general','Hello there','This is a student trying the mentor form.');"
deny "an admin cannot submit feedback" $D "$SUB('student',5,'overall','general','Hello there','Admins do not submit feedback here.');"
deny "a signed-out caller cannot submit" "00000000-0000-0000-0000-000000000000" "$SUB('student',5,'overall','general','Hello there','Nobody is signed in here at all.');"
ok   "mentor submits mentor feedback with structured answers" $M "$SUB('mentor',3,'mentorship_sessions','usability','Scheduling is slow','Picking a slot takes too many taps for me.',NULL,NULL,'{\"ease\":\"hard\",\"needs_most\":\"mentorship_sessions\",\"tools_sufficient\":\"mostly\",\"wanted_capability\":\"Recurring slots\"}'::jsonb,'bbbbbbbb-1111-0000-0000-000000000001');"
eqs  "mentor row has audience mentor" "SELECT audience FROM public.platform_feedback WHERE user_id='$M'" "mentor"

echo "=== F2. Validation ==="
deny "mentor category is refused on the student form" $S "$SUB('student',4,'mentor_analytics','general','A valid title','A message that is long enough.');"
deny "student category is refused on the mentor form" $M "$SUB('mentor',4,'hackradar','general','A valid title','A message that is long enough.');"
deny "rating 0 refused" $S "$SUB('student',0,'overall','general','A valid title','A message that is long enough.');"
deny "rating 6 refused" $S "$SUB('student',6,'overall','general','A valid title','A message that is long enough.');"
deny "unknown feedback type refused" $S "$SUB('student',4,'overall','rant','A valid title','A message that is long enough.');"
deny "title too short" $S "$SUB('student',4,'overall','general','Hi','A message that is long enough.');"
deny "message too short" $S "$SUB('student',4,'overall','general','A valid title','short');"
deny "student cannot send mentor-only answers" $S "$SUB('student',4,'overall','general','A valid title','A message that is long enough.',NULL,NULL,'{\"ease\":\"easy\"}'::jsonb);"
deny "unknown answer key refused" $M "$SUB('mentor',4,'overall_mentor','general','A valid title','A message that is long enough.',NULL,NULL,'{\"admin\":\"yes\"}'::jsonb);"
deny "bad ease value refused" $M "$SUB('mentor',4,'overall_mentor','general','A valid title','A message that is long enough.',NULL,NULL,'{\"ease\":\"super\"}'::jsonb);"

echo "=== F3. Duplicates and flood limits ==="
eq   "same token returns the stored row (duplicate=true)" $S "SELECT ($SUB('student',4,'ai_cofounder','feature_request','Remember my goals','The co-founder forgets what I said last week.','Keep a goals list',NULL,'{}'::jsonb,'aaaaaaaa-1111-0000-0000-000000000001'))->>'duplicate';" "true"
eqs  "still one row for the student" "SELECT count(*) FROM public.platform_feedback WHERE user_id='$S'" "1"
eq   "same words within ten minutes are not stored twice" $S "SELECT ($SUB('student',2,'overall','general','Remember my goals','The co-founder forgets what I said last week.'))->>'duplicate';" "true"
for i in 2 3 4 5; do ok "student feedback #$i" $S "$SUB('student',3,'overall','general','Another note $i','Message number $i for the flood test.');"; done
deny "sixth in a day is refused" $S "$SUB('student',3,'overall','general','Another note 6','Message number 6 for the flood test.');"

echo "=== F4. Row level security: no browser writes, no peeking ==="
deny "direct INSERT into platform_feedback is blocked" $S "INSERT INTO public.platform_feedback(user_id,audience,rating,category,feedback_type,title,message) VALUES ('$S','student',5,'overall','general','Direct insert','Direct insert message');"
deny "direct UPDATE of status is blocked" $S "UPDATE public.platform_feedback SET status='resolved' WHERE user_id='$S';"
deny "direct UPDATE of audience is blocked" $M "UPDATE public.platform_feedback SET audience='student' WHERE user_id='$M';"
deny "direct DELETE is blocked" $S "DELETE FROM public.platform_feedback WHERE user_id='$S';"
deny "direct INSERT of a reply is blocked" $S "INSERT INTO public.platform_feedback_replies(feedback_id,admin_id,body) SELECT id,'$S','fake admin reply' FROM public.platform_feedback LIMIT 1;"
deny "forging a notification for someone else is blocked" $S "INSERT INTO public.notifications(user_id,actor_id,type,title) VALUES ('$T','$S','feedback_reply','Admin replied to your feedback');"
eq   "another student sees none of S's rows" $T "SELECT count(*) FROM public.platform_feedback;" "0"
eq   "a student sees only their own rows" $S "SELECT count(*) FROM public.platform_feedback;" "5"
eq   "the mentor sees only the mentor's row" $M "SELECT count(*) FROM public.platform_feedback;" "1"
eq   "my_platform_feedback(student) is the caller's rows only" $T "SELECT jsonb_array_length(public.my_platform_feedback('student'));" "0"
eq   "an admin can read all rows" $D "SELECT count(*) FROM public.platform_feedback;" "6"
deny "anon cannot call submit" "$S" "RESET ROLE; SET ROLE anon; $SUB('student',4,'overall','general','Anon title','Anon message long enough.');"

echo "=== F5. Admin workspaces never mix audiences ==="
LIST="SELECT public.admin_list_platform_feedback"
eq   "student workspace has only student rows" $D "SELECT count(*) FROM jsonb_array_elements(($LIST('student'))->'rows') r WHERE r->>'audience' <> 'student';" "0"
eq   "student workspace total" $D "SELECT ($LIST('student'))->>'total';" "5"
eq   "mentor workspace total" $D "SELECT ($LIST('mentor'))->>'total';" "1"
eq   "mentor workspace has only mentor rows" $D "SELECT count(*) FROM jsonb_array_elements(($LIST('mentor'))->'rows') r WHERE r->>'audience' <> 'mentor';" "0"
eq   "rows carry the clickable identity (username)" $D "SELECT ($LIST('mentor'))->'rows'->0->'person'->>'username';" "maya"
eq   "rows never expose an email" $D "SELECT (($LIST('mentor'))->'rows'->0->'person') ? 'email';" "f"
eq   "mentor row shows the verified role" $D "SELECT ($LIST('mentor'))->'rows'->0->>'role';" "Mentor"
eq   "search by username" $D "SELECT ($LIST('student','sara'))->>'total';" "5"
eq   "search by display name finds nothing for a mentor in the student view" $D "SELECT ($LIST('student','maya'))->>'total';" "0"
eq   "filter by rating" $D "SELECT ($LIST('student',NULL,4))->>'total';" "1"
eq   "filter by category" $D "SELECT ($LIST('student',NULL,NULL,'ai_cofounder'))->>'total';" "1"
eq   "filter by type" $D "SELECT ($LIST('student',NULL,NULL,NULL,'feature_request'))->>'total';" "1"
eq   "filter by status" $D "SELECT ($LIST('student',NULL,NULL,NULL,NULL,'new'))->>'total';" "5"
eq   "future date range is empty" $D "SELECT ($LIST('student',NULL,NULL,NULL,NULL,NULL,current_date+5,current_date+9))->>'total';" "0"
eq   "today's date range finds all" $D "SELECT ($LIST('student',NULL,NULL,NULL,NULL,NULL,current_date,current_date))->>'total';" "5"
eq   "sort by rating (highest first)" $D "SELECT ($LIST('student',NULL,NULL,NULL,NULL,NULL,NULL,NULL,'rating_desc'))->'rows'->0->>'rating';" "4"
eq   "pagination: 2 per page" $D "SELECT jsonb_array_length(($LIST('student',NULL,NULL,NULL,NULL,NULL,NULL,NULL,'newest',2,0))->'rows');" "2"
eq   "pagination: last page" $D "SELECT jsonb_array_length(($LIST('student',NULL,NULL,NULL,NULL,NULL,NULL,NULL,'newest',2,4))->'rows');" "1"
deny "a student cannot call the admin list" $S "$LIST('student');"
deny "a mentor cannot call the admin list" $M "$LIST('mentor');"
deny "a student cannot read the admin summary" $S "SELECT public.admin_platform_feedback_summary();"
eq   "summary: student total" $D "SELECT (public.admin_platform_feedback_summary())->'student'->>'total';" "5"
eq   "summary: mentor new" $D "SELECT (public.admin_platform_feedback_summary())->'mentor'->>'new';" "1"
eq   "summary: mentor average rating" $D "SELECT (public.admin_platform_feedback_summary())->'mentor'->>'avg_rating';" "3.00"
eq   "pending counts include new feedback" $D "SELECT (public.admin_pending_counts())->>'feedback';" "6"

echo "=== F6. Admin replies + notifications ==="
FB=$(sql "SELECT id FROM public.platform_feedback WHERE user_id='$S' AND title='Remember my goals'")
MFB=$(sql "SELECT id FROM public.platform_feedback WHERE user_id='$M'")
REPLY="SELECT public.admin_reply_platform_feedback"
deny "a student cannot reply as admin" $S "$REPLY('$FB','I am secretly an admin');"
deny "a mentor cannot reply as admin" $M "$REPLY('$FB','I am secretly an admin');"
deny "empty reply refused" $D "$REPLY('$FB','   ');"
deny "reply to a missing item refused" $D "$REPLY('99999999-0000-0000-0000-000000000009','Hello there');"
ok   "admin replies" $D "$REPLY('$FB','Thanks Sara, a goals list is on our roadmap.','cccccccc-1111-0000-0000-000000000001');"
eqs  "status moved to replied" "SELECT status FROM public.platform_feedback WHERE id='$FB'" "replied"
eqs  "exactly one notification, for the original author" "SELECT count(*) FROM public.notifications WHERE type='feedback_reply' AND user_id='$S'" "1"
eqs  "nobody else was notified" "SELECT count(*) FROM public.notifications WHERE type='feedback_reply' AND user_id<>'$S'" "0"
eqs  "notification deep-links to the student My Feedback" "SELECT target_type||':'||(target_id='$FB')::text FROM public.notifications WHERE type='feedback_reply'" "feedback_student:true"
eqs  "notification text names the admin reply and the feedback title" "SELECT (message LIKE 'replied as Admin to your feedback%Remember my goals%')::text FROM public.notifications WHERE type='feedback_reply'" "true"
eqs  "notification carries a safe preview of the reply" "SELECT snippet FROM public.notifications WHERE type='feedback_reply'" "Thanks Sara, a goals list is on our roadmap."
eqs  "notification names the admin as actor" "SELECT (actor_id='$D')::text FROM public.notifications WHERE type='feedback_reply'" "true"
eq   "retrying with the same token says duplicate" $D "SELECT ($REPLY('$FB','Thanks Sara, a goals list is on our roadmap.','cccccccc-1111-0000-0000-000000000001'))->>'duplicate';" "true"
eqs  "retry created no second reply" "SELECT count(*) FROM public.platform_feedback_replies WHERE feedback_id='$FB'" "1"
eqs  "retry created no second notification" "SELECT count(*) FROM public.notifications WHERE type='feedback_reply'" "1"
ok   "admin sends a follow-up" $D "$REPLY('$FB','Follow-up: we shipped a first version.','cccccccc-1111-0000-0000-000000000002');"
eqs  "two replies, two notifications" "SELECT (SELECT count(*) FROM public.platform_feedback_replies WHERE feedback_id='$FB')||'/'||(SELECT count(*) FROM public.notifications WHERE type='feedback_reply')" "2/2"
eq   "reply_count kept" $S "SELECT reply_count FROM public.platform_feedback WHERE id='$FB';" "2"
eq   "unread indicator is on before opening" $S "SELECT (jsonb_path_query_first(public.my_platform_feedback('student'), '\$[*] ? (@.id == \"$FB\")'))->>'unread_reply';" "true"
eq   "thread shows replies in order (first)" $S "SELECT (public.my_platform_feedback_thread('$FB'))->'replies'->0->>'body';" "Thanks Sara, a goals list is on our roadmap."
eq   "thread shows replies in order (second)" $S "SELECT (public.my_platform_feedback_thread('$FB'))->'replies'->1->>'body';" "Follow-up: we shipped a first version."
eq   "reply carries the admin identity" $S "SELECT (public.my_platform_feedback_thread('$FB'))->'replies'->0->'admin'->>'name';" "Dev Admin"
eqs  "opening the thread marked both notifications read" "SELECT count(*) FROM public.notifications WHERE type='feedback_reply' AND is_read" "2"
eq   "unread indicator is gone after opening" $S "SELECT (jsonb_path_query_first(public.my_platform_feedback('student'), '\$[*] ? (@.id == \"$FB\")'))->>'unread_reply';" "false"
deny "another student cannot open S's thread" $T "SELECT public.my_platform_feedback_thread('$FB');"
deny "a student cannot open a mentor's thread" $S "SELECT public.my_platform_feedback_thread('$MFB');"
eq   "another student sees no replies by table either" $T "SELECT count(*) FROM public.platform_feedback_replies;" "0"
ok   "admin replies to the mentor" $D "$REPLY('$MFB','Thanks Maya: recurring slots are being designed.');"
eqs  "mentor notification goes to the mentor and deep-links to the mentor page" "SELECT user_id||':'||target_type FROM public.notifications WHERE target_id='$MFB'" "${M}:feedback_mentor"
eq   "the mentor can read the reply" $M "SELECT (public.my_platform_feedback_thread('$MFB'))->'replies'->0->>'body';" "Thanks Maya: recurring slots are being designed."

echo "=== F7. Status management ==="
deny "a student cannot change status" $S "SELECT public.admin_set_platform_feedback_status('$FB','resolved');"
deny "invalid status refused" $D "SELECT public.admin_set_platform_feedback_status('$FB','done');"
ok   "admin sets under_review without replying" $D "SELECT public.admin_set_platform_feedback_status('$FB','under_review');"
eqs  "status changed, reply count untouched" "SELECT status||reply_count FROM public.platform_feedback WHERE id='$FB'" "under_review2"
ok   "admin resolves" $D "SELECT public.admin_set_platform_feedback_status('$FB','resolved');"
ok   "a reply after resolving keeps it resolved" $D "$REPLY('$FB','One more note.');"
eqs  "still resolved" "SELECT status FROM public.platform_feedback WHERE id='$FB'" "resolved"
eqs  "actions were audited" "SELECT count(*) FROM public.admin_audit_log WHERE action IN ('feedback.reply','feedback.status')" "6"

echo "=== F8. Analytics (real rows, separate per audience) ==="
AN="SELECT public.admin_platform_feedback_analytics"
deny "a student cannot read analytics" $S "$AN('student');"
eq   "student analytics total" $D "SELECT ($AN('student'))->>'total';" "5"
eq   "mentor analytics total" $D "SELECT ($AN('mentor'))->>'total';" "1"
eq   "rating distribution has five buckets" $D "SELECT jsonb_array_length(($AN('student'))->'rating_distribution');" "5"
eq   "rating distribution sums to total" $D "SELECT sum((e->>'count')::int) FROM jsonb_array_elements(($AN('student'))->'rating_distribution') e;" "5"
eq   "mentor categories hold only mentor rows" $D "SELECT ($AN('mentor'))->'categories'->0->>'category';" "mentorship_sessions"
eq   "trend covers the window" $D "SELECT jsonb_array_length(($AN('student',30))->'trend');" "30"
eq   "trend counts today's submissions" $D "SELECT (($AN('student',30))->'trend'->29->>'count');" "5"

echo; echo "=============== FEEDBACK RESULT: $PASS passed, $FAIL failed ==============="
[ "$FAIL" = "0" ]
