#!/bin/bash
# Mentor discovery + mentoring, end to end at the database level (migration 20261021100000_mentor_discovery_simplification).
# Runs after run_all.sh has built the database. People:
#   AD admin, AD2 second admin, ADB banned admin, AP applicant (approved), AR applicant (rejected), AW applicant (left pending),
#   ST1 / ST2 students, OUT an unrelated student.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PSQL="${PSQL:-psql}"
DB="${TEST_DB:-msgtest}"
AD=61000000-0000-0000-0000-000000000001; AD2=61000000-0000-0000-0000-000000000002; ADB=61000000-0000-0000-0000-000000000003
AP=62000000-0000-0000-0000-000000000001; AR=62000000-0000-0000-0000-000000000002; AW=62000000-0000-0000-0000-000000000003
ST1=63000000-0000-0000-0000-000000000001; ST2=63000000-0000-0000-0000-000000000002; OUT=63000000-0000-0000-0000-000000000003
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
deny() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-90))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }

sql "TRUNCATE public.notifications; TRUNCATE public.mentor_sessions CASCADE; TRUNCATE public.mentor_applications CASCADE; TRUNCATE public.mentors CASCADE; TRUNCATE public.user_roles; TRUNCATE auth.users CASCADE;
 INSERT INTO auth.users(id,email) VALUES ('$AD','ad@x.io'),('$AD2','ad2@x.io'),('$ADB','adb@x.io'),('$AP','ap@x.io'),('$AR','ar@x.io'),('$AW','aw@x.io'),('$ST1','s1@x.io'),('$ST2','s2@x.io'),('$OUT','out@x.io');
 INSERT INTO public.profiles(id,full_name,username,skills,headline) VALUES ('$AD','Ada Admin','ada',NULL,NULL),('$AD2','Ben Admin','ben',NULL,NULL),('$ADB','Banned Admin','bad',NULL,NULL),
   ('$AP','Priya Pro','priya',ARRAY['Rust','Kubernetes'],'Staff engineer'),('$AR','Rory Rejected','rory',NULL,NULL),('$AW','Wes Waiting','wes',NULL,NULL),
   ('$ST1','Sara Student','sara',NULL,NULL),('$ST2','Tom Student','tom',NULL,NULL),('$OUT','Olly Outsider','olly',NULL,NULL);
 UPDATE public.profiles SET is_banned=true WHERE id='$ADB';
 INSERT INTO public.user_roles(user_id,role) VALUES ('$AD','admin'),('$AD2','admin'),('$ADB','admin'),('$AP','student'),('$AR','innovator'),('$AW','student'),('$ST1','student'),('$ST2','innovator'),('$OUT','student');" >/dev/null

APPLY="INSERT INTO public.mentor_applications(user_id,expertise_areas,years_experience,linkedin_url,bio,motivation,status)"
echo "=== M1. A mentor application tells the admins, and only the admins ==="
ok   "a student submits a mentor application" $AP "$APPLY VALUES ('$AP',ARRAY['AI/ML','Leadership'],9,NULL,'I have led ML teams for nine years and love teaching.','I want to help students avoid the mistakes I made early on.','pending');"
APP=$(sql "SELECT id FROM public.mentor_applications WHERE user_id='$AP';")
eqs  "each active admin got exactly one notification" "SELECT count(*) FROM public.notifications WHERE type='mentor_application' AND target_id='$APP';" 2
eqs  "...one for each of the two active admins" "SELECT string_agg(user_id::text, ',' ORDER BY user_id) FROM public.notifications WHERE type='mentor_application' AND target_id='$APP';" "$AD,$AD2"
eqs  "a banned admin is not notified" "SELECT count(*) FROM public.notifications WHERE user_id='$ADB' AND type='mentor_application';" 0
eqs  "the applicant is not notified of their own application" "SELECT count(*) FROM public.notifications WHERE user_id='$AP' AND type='mentor_application';" 0
eqs  "students and mentors are not notified" "SELECT count(*) FROM public.notifications WHERE user_id IN ('$ST1','$ST2','$OUT','$AR','$AW') AND type='mentor_application';" 0
eqs  "the message names the applicant" "SELECT message FROM public.notifications WHERE user_id='$AD' AND type='mentor_application';" "A new mentor application from Priya Pro is awaiting review."
eqs  "the notification carries the submission time and the application id as the link target" "SELECT (snippet LIKE 'Submitted % UTC')::text||'|'||(target_type='mentor_application')::text||'|'||(target_id='$APP')::text FROM public.notifications WHERE user_id='$AD' AND type='mentor_application';" "true|true|true"
deny "a second open application from the same person is refused (so no duplicate notification)" $AP "$APPLY VALUES ('$AP',ARRAY['AI/ML'],9,NULL,'Second try with another bio that is long enough.','Second motivation text that is long enough too.','pending');"
eqs  "...and still only two notifications exist" "SELECT count(*) FROM public.notifications WHERE type='mentor_application';" 2
deny "an application created as already approved is refused" $AW "$APPLY VALUES ('$AW',ARRAY['AI/ML'],5,NULL,'This one tries to approve itself directly.','Self approval should never be possible at all.','approved');"
ok   "two more people apply" $AR "$APPLY VALUES ('$AR',ARRAY['Fundraising'],4,NULL,'Four years raising seed rounds for startups.','I would like to coach founders on fundraising.','pending');"
ok   "...(third)" $AW "$APPLY VALUES ('$AW',ARRAY['Product Management'],6,NULL,'Six years of product management in B2B software.','I enjoy helping early teams find their focus.','pending');"
APR=$(sql "SELECT id FROM public.mentor_applications WHERE user_id='$AR';"); APW=$(sql "SELECT id FROM public.mentor_applications WHERE user_id='$AW';")

echo "=== M2. Pending and rejected applicants have no mentor powers ==="
deny "a pending applicant cannot open the mentor dashboard data" $AW "SELECT public.mentor_dashboard();"
deny "...cannot list sessions they host" $AW "SELECT public.mentor_sessions_list('mentor','upcoming');"
deny "...cannot save availability" $AW "SELECT public.mentor_save_availability('[{\"weekday\":1,\"start\":\"09:00\",\"end\":\"10:00\"}]');"
deny "...cannot approve a booking" $AW "SELECT public.mentor_decide_session(gen_random_uuid(),'confirm',NULL);"
deny "...cannot give themselves the mentor role" $AW "INSERT INTO public.user_roles(user_id,role) VALUES ('$AW','mentor');"
deny "...cannot approve their own application" $AW "SELECT public.admin_review_mentor_application('$APW', true, 'me');"
deny "...cannot edit their application status directly" $AW "UPDATE public.mentor_applications SET status='approved' WHERE user_id='$AW';"
deny "...cannot insert themselves into the mentors table" $AW "INSERT INTO public.mentors(user_id,is_verified,expertise) VALUES ('$AW',true,ARRAY['x']);"
deny "...cannot write a story" $AW "INSERT INTO public.mentor_stories(mentor_id,title,content,story_type) VALUES (gen_random_uuid(),'t','c','advice');"
eqs  "they hold no mentor role" "SELECT count(*) FROM public.user_roles WHERE user_id='$AW' AND role::text='mentor';" 0
eq   "the pending applicant is not in the mentor directory" $ST1 "SELECT (public.mentor_directory())->>'total';" 0

echo "=== M3. Admin approves and rejects ==="
deny "a student cannot approve" $ST1 "SELECT public.admin_review_mentor_application('$APW', true, 'x');"
ok   "an admin approves Priya" $AD "SELECT public.admin_review_mentor_application('$APP', true, 'Welcome aboard');"
eqs  "Priya now has the mentor role AND still her student role" "SELECT string_agg(role::text, ',' ORDER BY role::text) FROM public.user_roles WHERE user_id='$AP';" "mentor,student"
eqs  "...is verified" "SELECT is_verified::text FROM public.mentors WHERE user_id='$AP';" true
eqs  "...was notified of the approval" "SELECT count(*) FROM public.notifications WHERE user_id='$AP' AND type='mentor_approved';" 1
ok   "an admin rejects Rory with a reason" $AD "SELECT public.admin_review_mentor_application('$APR', false, 'Please add links to your past work');"
eqs  "Rory has no mentor role" "SELECT count(*) FROM public.user_roles WHERE user_id='$AR' AND role::text='mentor';" 0
eqs  "...was told why" "SELECT message FROM public.notifications WHERE user_id='$AR' AND type='mentor_rejected';" "Your mentor application was not approved. Reason: Please add links to your past work You can apply again."
eqs  "...and the decision is timestamped and attributed" "SELECT (reviewed_at IS NOT NULL)::text||'|'||(reviewed_by='$AD')::text||'|'||status FROM public.mentor_applications WHERE id='$APR';" "true|true|rejected"
deny "a rejected applicant still has no mentor powers" $AR "SELECT public.mentor_dashboard();"
eq   "directory shows Priya only (not the rejected or the pending applicant)" $ST1 "SELECT (public.mentor_directory())->>'total';" 1

echo "=== M4. Directory: search, experience, availability ==="
eq   "search by name" $ST1 "SELECT (public.mentor_directory('priya'))->>'total';" 1
eq   "search by a skill from her profile" $ST1 "SELECT (public.mentor_directory('kubernetes'))->>'total';" 1
eq   "search by expertise" $ST1 "SELECT (public.mentor_directory('leadership'))->>'total';" 1
eq   "no match" $ST1 "SELECT (public.mentor_directory('zzzzz'))->>'total';" 0
eq   "experience filter: 5+ years includes her (9)" $ST1 "SELECT (public.mentor_directory(NULL,NULL,'relevance',false,12,0,5))->>'total';" 1
eq   "experience filter: 12+ years excludes her" $ST1 "SELECT (public.mentor_directory(NULL,NULL,'relevance',false,12,0,12))->>'total';" 0
eq   "the card carries skills and a bookable flag" $ST1 "SELECT (public.mentor_directory())->'items'->0->'skills'->>0 || '|' || ((public.mentor_directory())->'items'->0->>'bookable');" "Rust|false"
eq   "\"open\" needs real availability: none yet, so the filter hides her" $ST1 "SELECT (public.mentor_directory(NULL,NULL,'relevance',true))->>'total';" 0
TW=$(sql "SELECT extract(dow FROM (now() AT TIME ZONE 'UTC' + interval '1 day'))::int;"); TD=$(sql "SELECT (now() AT TIME ZONE 'UTC' + interval '1 day')::date;")
ok   "Priya sets weekly hours" $AP "SELECT public.mentor_save_availability('[{\"weekday\":$TW,\"start\":\"09:00\",\"end\":\"12:00\"}]');"
eq   "now she is bookable and open" $ST1 "SELECT ((public.mentor_directory(NULL,NULL,'relevance',true))->'items'->0->>'bookable');" true
eq   "real slots are offered (4 half-hour slots with buffers)" $ST1 "SELECT jsonb_array_length(public.mentor_available_slots((SELECT id FROM public.mentors WHERE user_id='$AP'),'$TD','$TD',30)->'slots');" 4
sql "UPDATE public.profiles SET is_banned=true WHERE id='$AP';" >/dev/null
eq   "a banned mentor disappears from the directory" $ST1 "SELECT (public.mentor_directory())->>'total';" 0
sql "UPDATE public.profiles SET is_banned=false WHERE id='$AP';" >/dev/null

echo "=== M5. Booking is a request; the mentor decides ==="
M=$(sql "SELECT id FROM public.mentors WHERE user_id='$AP';")
S1=$(sql "SELECT s FROM public.mentor_i_slots('$M','$TD','$TD',30) s ORDER BY s LIMIT 1;")
S2=$(sql "SELECT s FROM public.mentor_i_slots('$M','$TD','$TD',30) s ORDER BY s OFFSET 1 LIMIT 1;")
sql "UPDATE public.mentors SET auto_confirm=true, direct_booking=false WHERE id='$M';" >/dev/null    # the OLD switches: both are now ignored
ok   "a student books a real slot with an objective, even with the old switches set" $ST1 "SELECT public.mentor_book_session('$M','$S1',30,'Review my pitch','I want feedback on my seed pitch deck.','video');"
B1=$(sql "SELECT id FROM public.mentor_sessions WHERE created_by='$ST1' AND starts_at='$S1';")
eqs  "it is only 'requested', has no meeting room, and is not a confirmed session" "SELECT status||'|'||coalesce(meeting_room,'none') FROM public.mentor_sessions WHERE id='$B1';" "requested|none"
eqs  "the mentor was told about the request" "SELECT count(*) FROM public.notifications WHERE user_id='$AP' AND type='mentor_session' AND title='Session request';" 1
eq   "it appears in the mentor's waiting list with the objective" $AP "SELECT (public.mentor_sessions_list('mentor','pending'))->0->>'agenda';" "I want feedback on my seed pitch deck."
eq   "...but not in their upcoming list" $AP "SELECT jsonb_array_length(public.mentor_sessions_list('mentor','upcoming'));" 0
eq   "...and not in the student's upcoming list either" $ST1 "SELECT jsonb_array_length(public.mentor_sessions_list('mentee','upcoming'));" 0
deny "the mentor cannot book themselves" $AP "SELECT public.mentor_book_session('$M','$S2',30,'Self','x','video');"
deny "a time that is not a real slot is refused" $ST2 "SELECT public.mentor_book_session('$M','$TD 09:15+00',30,'Odd time','x','video');"
deny "a pending applicant cannot be booked (no such mentor)" $ST1 "SELECT public.mentor_book_session(gen_random_uuid(),'$S2',30,'Nobody','x','video');"
ok   "a second student asks for the SAME slot (allowed: nothing is confirmed yet)" $ST2 "SELECT public.mentor_book_session('$M','$S1',30,'Career advice','Should I join a startup?','video');"
B2=$(sql "SELECT id FROM public.mentor_sessions WHERE created_by='$ST2' AND starts_at='$S1';")
deny "a student cannot approve a request" $ST1 "SELECT public.mentor_decide_session('$B1','confirm',NULL);"
deny "an outsider cannot see the request" $OUT "SELECT public.mentor_session_get('$B1');"
ok   "the mentor approves the first request" $AP "SELECT public.mentor_decide_session('$B1','confirm','See you then');"
eqs  "it is confirmed with a private room name" "SELECT status||'|'||(char_length(meeting_room) > 40)::text FROM public.mentor_sessions WHERE id='$B1';" "confirmed|true"
eqs  "the student was notified of the approval" "SELECT count(*) FROM public.notifications WHERE user_id='$ST1' AND type='mentor_session' AND title='Session confirmed';" 1
eq   "it now shows as upcoming for the student" $ST1 "SELECT (public.mentor_sessions_list('mentee','upcoming'))->0->>'status';" "confirmed"
eq   "...and for the mentor" $AP "SELECT jsonb_array_length(public.mentor_sessions_list('mentor','upcoming'));" 1
deny "approving the overlapping second request is refused (no double booking)" $AP "SELECT public.mentor_decide_session('$B2','confirm',NULL);"
ok   "the mentor declines the second with a note" $AP "SELECT public.mentor_decide_session('$B2','decline','That slot is taken');"
eqs  "declining creates no confirmed session" "SELECT count(*) FROM public.mentor_sessions WHERE id='$B2' AND status='confirmed';" 0
eqs  "...and tells the student" "SELECT count(*) FROM public.notifications WHERE user_id='$ST2' AND type='mentor_session' AND title='Session declined';" 1
eq   "the declined request is in the student's history with the note" $ST2 "SELECT (public.mentor_sessions_list('mentee','history'))->0->>'decision_note';" "That slot is taken"
deny "a declined request cannot be approved later" $AP "SELECT public.mentor_decide_session('$B2','confirm',NULL);"
if sql "UPDATE public.mentor_sessions SET status='confirmed', meeting_room='forced-room-test' WHERE id='$B2';" 2>&1 | grep -qi "error"; then echo "PASS  the exclusion constraint blocks a forced overlapping confirmation"; PASS=$((PASS+1)); else echo "FAIL  an overlapping confirmation went through"; FAIL=$((FAIL+1)); fi
deny "the browser cannot write sessions directly" $ST1 "UPDATE public.mentor_sessions SET status='completed' WHERE id='$B1';"

echo "=== M6. Meetings: only the two people in the session ==="
sql "UPDATE public.mentor_sessions SET starts_at=now()-interval '1 minute', ends_at=now()+interval '29 minutes' WHERE id='$B1';" >/dev/null
deny "an outsider cannot join" $OUT "SELECT public.mentor_meeting_join('$B1');"
deny "another student with a request cannot join" $ST2 "SELECT public.mentor_meeting_join('$B1');"
deny "an applicant with no mentor powers cannot join" $AW "SELECT public.mentor_meeting_join('$B1');"
ok   "the booked student can join inside the window" $ST1 "SELECT public.mentor_meeting_join('$B1');"
ok   "the mentor can join" $AP "SELECT public.mentor_meeting_join('$B1');"
sql "ALTER TABLE public.mentor_sessions DISABLE TRIGGER trg_mentor_session_guard; UPDATE public.mentor_sessions SET status='confirmed', starts_at=now()+interval '3 hours', ends_at=now()+interval '3 hours 30 minutes' WHERE id='$B1'; ALTER TABLE public.mentor_sessions ENABLE TRIGGER trg_mentor_session_guard;" >/dev/null
deny "...but not hours before the start" $ST1 "SELECT public.mentor_meeting_join('$B1');"
deny "a student cannot leave a review before a session is completed" $ST1 "SELECT public.mentor_submit_review('$B1',5,'great');"

echo "=== M7. Stories: publish, like, comment, share counters ==="
ok   "the approved mentor publishes a story (type 'advice' is now accepted)" $AP "INSERT INTO public.mentor_stories(mentor_id,title,content,story_type,is_published) VALUES ('$M','What I learned scaling a team','Lessons from nine years of building teams.','advice',true);"
ST=$(sql "SELECT id FROM public.mentor_stories WHERE mentor_id='$M';")
ok   "...and a 'learning' story" $AP "INSERT INTO public.mentor_stories(mentor_id,title,content,story_type) VALUES ('$M','Failing fast','Our first launch failed. Here is why.','learning');"
deny "the mentor cannot start a story with a fake like count" $AP "INSERT INTO public.mentor_stories(mentor_id,title,content,story_type,likes_count) VALUES ('$M','Fake','Fake likes.','advice',999);"
deny "a student cannot publish a story" $ST1 "INSERT INTO public.mentor_stories(mentor_id,title,content,story_type) VALUES ('$M','Hijack','not allowed','advice');"
deny "a mentor cannot publish under another mentor's id" $AD "INSERT INTO public.mentor_stories(mentor_id,title,content,story_type) VALUES ('$M','Hijack','not allowed','advice');"
eq   "students see the published stories" $ST1 "SELECT count(*) FROM public.mentor_stories;" 2
ok   "a student likes a story" $ST1 "INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$ST1','story','$ST');"
eqs  "the like count is kept by the server" "SELECT likes_count FROM public.mentor_stories WHERE id='$ST';" 1
deny "liking twice is refused" $ST1 "INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$ST1','story','$ST');"
deny "liking as someone else is refused" $ST1 "INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$ST2','story','$ST');"
ok   "unliking works" $ST1 "DELETE FROM public.likes WHERE user_id='$ST1' AND target_type='story' AND target_id='$ST';"
eqs  "...and the count follows" "SELECT likes_count FROM public.mentor_stories WHERE id='$ST';" 0
ok   "a student comments on a story" $ST1 "INSERT INTO public.comments(user_id,target_type,target_id,content) VALUES ('$ST1','story','$ST','This was really helpful, thank you.');"
eqs  "the comment count is kept by the server" "SELECT comments_count FROM public.mentor_stories WHERE id='$ST';" 1
deny "commenting as someone else is refused" $ST1 "INSERT INTO public.comments(user_id,target_type,target_id,content) VALUES ('$ST2','story','$ST','Impersonation.');"
deny "a student cannot edit the counters" $ST1 "UPDATE public.mentor_stories SET likes_count=500 WHERE id='$ST';"
as $ST1 "UPDATE public.mentor_stories SET title='Defaced' WHERE id='$ST';" >/dev/null
eqs  "a student cannot edit someone's story (nothing changed)" "SELECT (title='Defaced')::text FROM public.mentor_stories WHERE id='$ST';" false
ok   "the author edits their story" $AP "UPDATE public.mentor_stories SET title='What I learned scaling teams' WHERE id='$ST';"
deny "the author cannot edit the counters either" $AP "UPDATE public.mentor_stories SET comments_count=0 WHERE id='$ST';"
ok   "the student deletes their own comment" $ST1 "DELETE FROM public.comments WHERE user_id='$ST1' AND target_type='story';"
eqs  "...and the count follows" "SELECT comments_count FROM public.mentor_stories WHERE id='$ST';" 0
ok   "the author unpublishes one" $AP "UPDATE public.mentor_stories SET is_published=false WHERE id='$ST';"
eq   "students no longer see the unpublished story" $ST1 "SELECT count(*) FROM public.mentor_stories WHERE id='$ST';" 0
eq   "the author still sees it" $AP "SELECT count(*) FROM public.mentor_stories WHERE id='$ST';" 1
sql "UPDATE public.mentors SET is_verified=false WHERE id='$M';" >/dev/null
eq   "stories of a mentor who is no longer verified are hidden" $ST1 "SELECT count(*) FROM public.mentor_stories;" 0
deny "...and that mentor can no longer publish" $AP "INSERT INTO public.mentor_stories(mentor_id,title,content,story_type) VALUES ('$M','Late','Should fail.','advice');"
sql "UPDATE public.mentors SET is_verified=true WHERE id='$M';" >/dev/null

echo "=== M8. Existing data survives ==="
eqs  "applications are all still there (approved, rejected, pending)" "SELECT string_agg(status, ',' ORDER BY status) FROM public.mentor_applications;" "approved,pending,rejected"
eqs  "no mentor row was lost" "SELECT count(*) FROM public.mentors;" 1

echo
echo "=============== MENTOR RESULT: $PASS passed, $FAIL failed ==============="
[ "$FAIL" = "0" ]
