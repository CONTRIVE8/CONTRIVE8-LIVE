#!/bin/bash
# Mentor application workflow at the database level (migration 20261029100000_mentor_application_workflow):
# full application -> validated, idempotent submit -> admin notification -> admin review record -> approve / reject / suspend / reinstate,
# role and visibility rules, private notes + history, documents bucket. Runs after run_all.sh has built the database.
# People: AD / AD2 admins, ADB banned admin, S1 applicant, S2 other student, S3 second applicant (rejected, re-applies), S4 third (stays pending),
#         BK a student who books the mentor (for the suspension case).
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PSQL="${PSQL:-psql}"
DB="${TEST_DB:-msgtest}"
AD=65000000-0000-0000-0000-000000000001; AD2=65000000-0000-0000-0000-000000000002; ADB=65000000-0000-0000-0000-000000000003
S1=65100000-0000-0000-0000-000000000001; S2=65100000-0000-0000-0000-000000000002; S3=65100000-0000-0000-0000-000000000003; S4=65100000-0000-0000-0000-000000000004
BK=65100000-0000-0000-0000-000000000005
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
deny() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-90))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }
anondeny() { local out; out=$(anon "$2"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1  (signed-out caller allowed) -> $out"; FAIL=$((FAIL+1)); fi; }
# a complete, valid payload; $1 = extra / overriding JSON merged on top
pay() { local base='{"full_name":"Sam Applicant","headline":"Staff engineer at Acme","organization":"Acme Corp","job_title":"Staff Engineer","industry":"Software","location":"Lucknow, India","professional_email":"sam@acme.io","linkedin_url":"https://linkedin.com/in/sam","links":[{"label":"GitHub","url":"https://github.com/sam"}],"years_experience":9,"bio":"I have built distributed systems for nine years and enjoy teaching.","expertise_areas":["System Design","Leadership"],"skills":["Go","Kubernetes"],"industries":["Fintech"],"experience":[{"company":"Acme Corp","role":"Staff Engineer","start":"2021","description":"Lead the platform team."},{"company":"Beta Ltd","role":"Engineer","start":"2016","end":"2021"}],"education":[{"institution":"IIT Kanpur","degree":"B.Tech","field":"CSE","year":"2016"}],"certifications":[{"name":"CKA","issuer":"CNCF","year":"2020"}],"achievements":"Scaled a payments platform to 10M users.","audiences":["Students","Early founders"],"formats":["online"],"languages":["English","Hindi"],"availability_notes":"Weekday evenings IST","outcomes":"Ship a first production system.","approach":"Project-based, weekly goals.","motivation":"I want to help students avoid the mistakes I made early on.","documents":[],"declaration":true}'; local extra="${1:-}"; [ -z "$extra" ] && extra='{}'; echo "'$base'::jsonb || '$extra'::jsonb"; }

sql "TRUNCATE public.notifications; TRUNCATE public.mentor_sessions CASCADE; TRUNCATE public.mentor_applications CASCADE; TRUNCATE public.mentors CASCADE; TRUNCATE public.user_roles; TRUNCATE auth.users CASCADE; DELETE FROM storage.objects WHERE bucket_id='mentor-application-docs';
 INSERT INTO auth.users(id,email) VALUES ('$AD','ad@x.io'),('$AD2','ad2@x.io'),('$ADB','adb@x.io'),('$S1','s1@x.io'),('$S2','s2@x.io'),('$S3','s3@x.io'),('$S4','s4@x.io'),('$BK','bk@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$AD','Ada Admin','ada'),('$AD2','Ben Admin','ben'),('$ADB','Banned Admin','bad'),('$S1','Sam Profile','sam'),('$S2','Olly Other','olly'),('$S3','Rae Rejected','rae'),('$S4','Pat Pending','pat'),('$BK','Bo Booker','bo');
 UPDATE public.profiles SET is_banned=true WHERE id='$ADB';
 INSERT INTO public.user_roles(user_id,role) VALUES ('$AD','admin'),('$AD2','admin'),('$ADB','admin'),('$S1','student'),('$S2','student'),('$S3','innovator'),('$S4','student'),('$BK','student');" >/dev/null

echo "=== A1. A full application is submitted through one validated function ==="
sql "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('mentor-application-docs','$S1/cv.pdf','$S1');" >/dev/null
ok   "a student uploads a document into their own folder" $S2 "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('mentor-application-docs','$S2/cv.pdf','$S2');"
deny "...but not into someone else's folder" $S2 "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('mentor-application-docs','$S1/evil.pdf','$S2');"
deny "a submit without the declaration is refused" $S1 "SELECT public.submit_mentor_application($(pay '{"declaration":false}'));"
deny "...a bio that is too short" $S1 "SELECT public.submit_mentor_application($(pay '{"bio":"short"}'));"
deny "...a LinkedIn link that is not http(s)" $S1 "SELECT public.submit_mentor_application($(pay '{"linkedin_url":"javascript:alert(1)"}'));"
deny "...no work experience" $S1 "SELECT public.submit_mentor_application($(pay '{"experience":[]}'));"
deny "...no education" $S1 "SELECT public.submit_mentor_application($(pay '{"education":[]}'));"
deny "...no expertise" $S1 "SELECT public.submit_mentor_application($(pay '{"expertise_areas":[]}'));"
deny "...a made-up session format" $S1 "SELECT public.submit_mentor_application($(pay '{"formats":["telepathy"]}'));"
deny "...a supporting link that is not http(s)" $S1 "SELECT public.submit_mentor_application($(pay '{"links":[{"label":"x","url":"ftp://x"}]}'));"
deny "...a document that belongs to someone else" $S1 "SELECT public.submit_mentor_application($(pay "{\"documents\":[{\"path\":\"$S2/cv.pdf\",\"name\":\"cv.pdf\"}]}"));"
deny "...a document that was never uploaded" $S1 "SELECT public.submit_mentor_application($(pay "{\"documents\":[{\"path\":\"$S1/ghost.pdf\",\"name\":\"ghost.pdf\"}]}"));"
deny "...a years value that is not a number" $S1 "SELECT public.submit_mentor_application($(pay '{"years_experience":"lots"}'));"
eqs  "none of the refused attempts left a row behind" "SELECT count(*) FROM public.mentor_applications;" 0
anondeny "a signed-out caller cannot submit" "SELECT public.submit_mentor_application('{}'::jsonb);"
ok   "the applicant submits a complete application with a document" $S1 "SELECT public.submit_mentor_application($(pay "{\"documents\":[{\"path\":\"$S1/cv.pdf\",\"name\":\"cv.pdf\",\"kind\":\"resume\"}]}"));"
APP=$(sql "SELECT id FROM public.mentor_applications WHERE user_id='$S1';")
eqs  "it is stored pending with the submitted details" "SELECT status||'|'||organization||'|'||job_title||'|'||jsonb_array_length(experience)||'|'||jsonb_array_length(education)||'|'||cardinality(languages)||'|'||jsonb_array_length(documents)||'|'||(declaration_accepted_at IS NOT NULL)::text FROM public.mentor_applications WHERE id='$APP';" "pending|Acme Corp|Staff Engineer|2|1|2|1|true"
eqs  "...and the profile was not overwritten by the application" "SELECT full_name FROM public.profiles WHERE id='$S1';" "Sam Profile"

echo "=== A2. Admins are told once, with the right words and link ==="
eqs  "each active admin got exactly one notification" "SELECT count(*) FROM public.notifications WHERE type='mentor_application' AND target_id='$APP';" 2
eqs  "...the two active admins, not the banned one, not the applicant" "SELECT string_agg(user_id::text, ',' ORDER BY user_id) FROM public.notifications WHERE type='mentor_application' AND target_id='$APP';" "$AD,$AD2"
eqs  "the title and message name the applicant" "SELECT title||' | '||message FROM public.notifications WHERE user_id='$AD' AND type='mentor_application';" "New Mentor Application | A new mentor application from Sam Applicant is awaiting review."
eqs  "...with the submission date and the application as the link target" "SELECT (snippet LIKE 'Submitted % UTC')::text||'|'||(target_type='mentor_application')::text||'|'||(target_id='$APP')::text FROM public.notifications WHERE user_id='$AD' AND type='mentor_application';" "true|true|true"
eq   "submitting again (double click, second tab, retry) returns the same application" $S1 "SELECT (public.submit_mentor_application($(pay)))->>'created';" false
eqs  "...still ONE application" "SELECT count(*) FROM public.mentor_applications WHERE user_id='$S1';" 1
eqs  "...and still only two notifications" "SELECT count(*) FROM public.notifications WHERE type='mentor_application' AND target_id='$APP';" 2
sql "DELETE FROM public.notifications WHERE user_id='$AD2' AND type='mentor_application';" >/dev/null
as $S1 "SELECT public.submit_mentor_application($(pay));" >/dev/null
eqs  "a retry sends a lost notification again, exactly once" "SELECT count(*) FROM public.notifications WHERE type='mentor_application' AND target_id='$APP';" 2
eqs  "the submission was written to the review history" "SELECT string_agg(action, ',') FROM public.mentor_application_events WHERE application_id='$APP';" "submitted"

echo "=== A3. Pending applicants get no mentor powers ==="
eqs  "no mentor role was assigned" "SELECT count(*) FROM public.user_roles WHERE user_id='$S1' AND role::text='mentor';" 0
eqs  "...no mentor profile exists" "SELECT count(*) FROM public.mentors WHERE user_id='$S1';" 0
deny "the pending applicant cannot open the mentor dashboard data" $S1 "SELECT public.mentor_dashboard();"
deny "...cannot give themselves the mentor role" $S1 "INSERT INTO public.user_roles(user_id,role) VALUES ('$S1','mentor');"
deny "...cannot approve their own application" $S1 "SELECT public.admin_review_mentor_application('$APP', true, 'me');"
deny "...cannot edit their application status" $S1 "UPDATE public.mentor_applications SET status='approved' WHERE user_id='$S1';"
eqs  "...an edit attempt changed nothing" "SELECT status FROM public.mentor_applications WHERE id='$APP';" pending
eq   "they are not in the mentor directory" $S2 "SELECT (public.mentor_directory())->>'total';" 0

echo "=== A4. Who can read what ==="
eq   "the applicant reads their own application" $S1 "SELECT count(*) FROM public.mentor_applications WHERE id='$APP';" 1
eq   "another student cannot read it" $S2 "SELECT count(*) FROM public.mentor_applications WHERE id='$APP';" 0
deny "a student cannot call the admin queue" $S2 "SELECT public.admin_list_mentor_applications();"
deny "...or the admin review record" $S2 "SELECT public.admin_get_mentor_application('$APP');"
deny "...or approve" $S2 "SELECT public.admin_review_mentor_application('$APP', true, 'x');"
deny "...or suspend" $S2 "SELECT public.admin_suspend_mentor('$APP', 'x');"
deny "...or reinstate" $S2 "SELECT public.admin_reinstate_mentor('$APP');"
deny "the applicant cannot call the admin record for their own application" $S1 "SELECT public.admin_get_mentor_application('$APP');"
eq   "the applicant cannot see the review history table" $S1 "SELECT count(*) FROM public.mentor_application_events;" 0
eq   "...nor the private notes table" $S1 "SELECT count(*) FROM public.mentor_application_private;" 0
anondeny "a signed-out caller cannot read the queue" "SELECT public.admin_list_mentor_applications();"
eq   "an admin can read the history table" $AD "SELECT count(*) FROM public.mentor_application_events;" 1
deny "nobody writes the history table directly" $AD "INSERT INTO public.mentor_application_events(application_id,action) VALUES ('$APP','approved');"
deny "nobody writes the private notes table directly" $AD "INSERT INTO public.mentor_application_private(application_id,admin_notes) VALUES ('$APP','x');"

echo "=== A5. The admin queue and the full review record are real data ==="
ok   "two more people apply" $S3 "SELECT public.submit_mentor_application($(pay '{"full_name":"Rae Rejected","organization":"Zeta Labs","expertise_areas":["Fundraising"]}'));"
ok   "...(second)" $S4 "SELECT public.submit_mentor_application($(pay '{"full_name":"Pat Pending","organization":"Omega Inc","expertise_areas":["Product Management"]}'));"
APR=$(sql "SELECT id FROM public.mentor_applications WHERE user_id='$S3';"); APP4=$(sql "SELECT id FROM public.mentor_applications WHERE user_id='$S4';")
eq   "the queue counts every status" $AD "SELECT (public.admin_list_mentor_applications())->'counts'::text;" '{"all": 3, "pending": 3, "approved": 0, "rejected": 0, "suspended": 0}'
eq   "search by organization finds one application" $AD "SELECT (public.admin_list_mentor_applications(NULL,'zeta'))->>'total';" 1
eq   "search by expertise finds one application" $AD "SELECT (public.admin_list_mentor_applications(NULL,'fundraising'))->>'total';" 1
eq   "search by name finds one application" $AD "SELECT (public.admin_list_mentor_applications(NULL,'Pat'))->>'total';" 1
eq   "the status filter works" $AD "SELECT (public.admin_list_mentor_applications('approved'))->>'total';" 0
eq   "a list row carries name, organization, years and expertise" $AD "SELECT concat_ws('|', i->>'name', i->>'organization', i->>'years_experience') FROM (SELECT (public.admin_list_mentor_applications(NULL,'zeta'))->'items'->0 AS i) q;" "Rae Rejected|Zeta Labs|9"
eq   "the review record includes the applicant's account email" $AD "SELECT (public.admin_get_mentor_application('$APP'))->'account'->>'email';" "s1@x.io"
eq   "...the work experience entries" $AD "SELECT jsonb_array_length((public.admin_get_mentor_application('$APP'))->'application'->'experience');" 2
eq   "...the uploaded document reference" $AD "SELECT (public.admin_get_mentor_application('$APP'))->'application'->'documents'->0->>'path';" "$S1/cv.pdf"
eq   "...the applicant's roles" $AD "SELECT (public.admin_get_mentor_application('$APP'))->'account'->'roles'::text;" '["student"]'
deny "an unknown application is not found" $AD "SELECT public.admin_get_mentor_application(gen_random_uuid());"

echo "=== A6. Reject: a reason is required, kept, private notes stay private ==="
deny "rejecting without a reason is refused" $AD "SELECT public.admin_review_mentor_application('$APR', false, '   ');"
ok   "an admin rejects with a reason and a private note" $AD "SELECT public.admin_review_mentor_application('$APR', false, 'Please add links to your past work', 'Looks thin; maybe re-check in 3 months');"
eqs  "the rejection is stored with reviewer and time" "SELECT status||'|'||admin_feedback||'|'||(reviewed_by='$AD')::text||'|'||(reviewed_at IS NOT NULL)::text FROM public.mentor_applications WHERE id='$APR';" "rejected|Please add links to your past work|true|true"
eqs  "the applicant was told why" "SELECT message FROM public.notifications WHERE user_id='$S3' AND type='mentor_rejected';" "Your mentor application was not approved. Reason: Please add links to your past work You can apply again."
eqs  "no mentor role, no mentor profile" "SELECT (SELECT count(*) FROM public.user_roles WHERE user_id='$S3' AND role::text='mentor')+(SELECT count(*) FROM public.mentors WHERE user_id='$S3');" 0
eq   "the private note is visible to admins" $AD "SELECT (public.admin_get_mentor_application('$APR'))->>'private_notes';" "Looks thin; maybe re-check in 3 months"
eq   "...but the applicant's own row has no trace of it" $S3 "SELECT (to_jsonb(a)::text LIKE '%re-check%')::text FROM public.mentor_applications a WHERE id='$APR';" false
deny "a second decision on the same application is refused" $AD "SELECT public.admin_review_mentor_application('$APR', true, 'changed my mind');"
deny "a second admin cannot decide it again either" $AD2 "SELECT public.admin_review_mentor_application('$APR', false, 'again');"
eqs  "no duplicate rejection notification" "SELECT count(*) FROM public.notifications WHERE user_id='$S3' AND type='mentor_rejected';" 1
ok   "the rejected person may apply again" $S3 "SELECT public.submit_mentor_application($(pay '{"full_name":"Rae Rejected","organization":"Zeta Labs 2"}'));"
eqs  "...as a NEW pending application; the old one is kept" "SELECT string_agg(status, ',' ORDER BY status) FROM public.mentor_applications WHERE user_id='$S3';" "pending,rejected"
eqs  "...and the admins were told about it" "SELECT count(*) FROM public.notifications WHERE type='mentor_application' AND actor_id='$S3';" 4

echo "=== A7. Approve: one transaction, mentor access, public profile ==="
ok   "an admin approves the first applicant" $AD "SELECT public.admin_review_mentor_application('$APP', true, 'Welcome aboard');"
eqs  "mentor role added next to the student role" "SELECT string_agg(role::text, ',' ORDER BY role::text) FROM public.user_roles WHERE user_id='$S1';" "mentor,student"
eqs  "...verified mentor profile, flag set, exactly one row" "SELECT (SELECT count(*) FROM public.mentors WHERE user_id='$S1' AND is_verified)||'|'||(SELECT is_mentor::text FROM public.profiles WHERE id='$S1');" "1|true"
eqs  "...the public background was copied (and carries no private fields)" "SELECT (profile_details ? 'experience')::text||'|'||(profile_details ? 'professional_email')::text||'|'||(profile_details ? 'documents')::text||'|'||(profile_details->>'organization') FROM public.mentors WHERE user_id='$S1';" "true|false|false|Acme Corp"
eqs  "the applicant was notified of the approval, once" "SELECT count(*) FROM public.notifications WHERE user_id='$S1' AND type='mentor_approved';" 1
deny "approving it again is refused" $AD2 "SELECT public.admin_review_mentor_application('$APP', true, 'again');"
eqs  "...and nothing was duplicated (mentor rows, notifications)" "SELECT (SELECT count(*) FROM public.mentors WHERE user_id='$S1')||'|'||(SELECT count(*) FROM public.notifications WHERE user_id='$S1' AND type='mentor_approved');" "1|1"
eq   "the approved mentor appears in Find Mentor" $S2 "SELECT (public.mentor_directory())->>'total';" 1
eq   "the approved mentor can open the mentor dashboard data" $S1 "SELECT (public.mentor_dashboard()) IS NOT NULL;" t
eq   "the public details exclude private data" $S2 "SELECT (public.mentor_public_details((SELECT id FROM public.mentors WHERE user_id='$S1')))->>'organization';" "Acme Corp"
eq   "...and a signed-in member can read them" $S2 "SELECT (public.mentor_public_details((SELECT id FROM public.mentors WHERE user_id='$S1')))->'languages'->>0;" "English"
anondeny "a signed-out caller cannot read the details" "SELECT public.mentor_public_details((SELECT id FROM public.mentors LIMIT 1));"
deny "an approved mentor cannot apply again" $S1 "SELECT public.submit_mentor_application($(pay));"

echo "=== A8. Suspend and reinstate: visibility, booking and role follow the status ==="
M=$(sql "SELECT id FROM public.mentors WHERE user_id='$S1';")
SES=$(sql "INSERT INTO public.mentor_sessions(mentor_id,created_by,title,starts_at,ends_at,timezone,format,status,meeting_room) VALUES ('$M','$BK','Career chat',now()+interval '3 days',now()+interval '3 days 30 minutes','UTC','video','confirmed','room-apply-test') RETURNING id;" | head -1)
sql "INSERT INTO public.mentor_session_participants(session_id,user_id,role,status) VALUES ('$SES','$S1','host','accepted'),('$SES','$BK','participant','accepted');" >/dev/null
deny "suspending needs a reason" $AD "SELECT public.admin_suspend_mentor('$APP', '  ');"
deny "a pending application cannot be suspended" $AD "SELECT public.admin_suspend_mentor('$APP4', 'no');"
ok   "an admin suspends the mentor" $AD "SELECT public.admin_suspend_mentor('$APP', 'Complaint under review', 'Two reports this week');"
eqs  "the application is suspended with the reason" "SELECT status||'|'||admin_feedback FROM public.mentor_applications WHERE id='$APP';" "suspended|Complaint under review"
eqs  "mentor role, flag and verification are all gone" "SELECT (SELECT count(*) FROM public.user_roles WHERE user_id='$S1' AND role::text='mentor')||'|'||(SELECT is_mentor::text FROM public.profiles WHERE id='$S1')||'|'||(SELECT is_verified::text FROM public.mentors WHERE user_id='$S1');" "0|false|false"
eqs  "the mentor profile and history are kept, not deleted" "SELECT (SELECT count(*) FROM public.mentors WHERE user_id='$S1')||'|'||(SELECT count(*) FROM public.mentor_applications WHERE user_id='$S1');" "1|1"
eq   "the mentor left Find Mentor" $S2 "SELECT (public.mentor_directory())->>'total';" 0
deny "...cannot be booked any more" $BK "SELECT public.mentor_book_session('$M', now()+interval '5 days', 30, 'Chat', NULL, 'video');"
deny "...and loses the mentor dashboard" $S1 "SELECT public.mentor_dashboard();"
eqs  "the upcoming session was cancelled" "SELECT status FROM public.mentor_sessions WHERE id='$SES';" cancelled
eqs  "...and the booked student was told" "SELECT count(*) FROM public.notifications WHERE user_id='$BK' AND type='mentor_session' AND title='Session cancelled';" 1
eqs  "the mentor was told about the suspension" "SELECT count(*) FROM public.notifications WHERE user_id='$S1' AND type='mentor_suspended';" 1
eq   "the private note is in the admin record" $AD "SELECT (public.admin_get_mentor_application('$APP'))->>'private_notes';" "Two reports this week"
deny "a suspended mentor cannot simply apply again" $S1 "SELECT public.submit_mentor_application($(pay));"
deny "suspending twice is refused" $AD2 "SELECT public.admin_suspend_mentor('$APP', 'again');"
deny "a student cannot reinstate" $S2 "SELECT public.admin_reinstate_mentor('$APP');"
ok   "an admin reinstates the mentor" $AD "SELECT public.admin_reinstate_mentor('$APP', 'Resolved');"
eqs  "approved again, role, flag and verification are back" "SELECT (SELECT status FROM public.mentor_applications WHERE id='$APP')||'|'||(SELECT count(*) FROM public.user_roles WHERE user_id='$S1' AND role::text='mentor')||'|'||(SELECT is_mentor::text FROM public.profiles WHERE id='$S1')||'|'||(SELECT is_verified::text FROM public.mentors WHERE user_id='$S1');" "approved|1|true|true"
eq   "the mentor is in Find Mentor again" $S2 "SELECT (public.mentor_directory())->>'total';" 1
deny "reinstating an approved mentor is refused" $AD "SELECT public.admin_reinstate_mentor('$APP');"
eq   "the review history lists every decision in order" $AD "SELECT string_agg(e->>'action', ',') FROM jsonb_array_elements((public.admin_get_mentor_application('$APP'))->'history') e;" "submitted,approved,suspended,reinstated"

echo "=== A9. Documents bucket ==="
eq   "the owner can read their own document row" $S1 "SELECT count(*) FROM storage.objects WHERE bucket_id='mentor-application-docs' AND name='$S1/cv.pdf';" 1
eq   "another student cannot" $S2 "SELECT count(*) FROM storage.objects WHERE bucket_id='mentor-application-docs' AND name='$S1/cv.pdf';" 0
eq   "an admin can" $AD "SELECT count(*) FROM storage.objects WHERE bucket_id='mentor-application-docs' AND name='$S1/cv.pdf';" 1
eq   "the owner cannot delete a document that a submitted application points to" $S1 "WITH d AS (DELETE FROM storage.objects WHERE bucket_id='mentor-application-docs' AND name='$S1/cv.pdf' RETURNING 1) SELECT count(*) FROM d;" 0
eq   "...but can delete an unused upload" $S2 "WITH d AS (DELETE FROM storage.objects WHERE bucket_id='mentor-application-docs' AND name='$S2/cv.pdf' RETURNING 1) SELECT count(*) FROM d;" 1
eqs  "the bucket is private with a 10 MB limit" "SELECT public::text||':'||file_size_limit FROM storage.buckets WHERE id='mentor-application-docs';" "false:10485760"

echo "=== A10. Existing data survives ==="
eqs  "no application was lost" "SELECT string_agg(status, ',' ORDER BY status) FROM public.mentor_applications;" "approved,pending,pending,rejected"

echo
echo "=============== MENTOR APPLICATION RESULT: $PASS passed, $FAIL failed ==============="
[ "$FAIL" = "0" ]
