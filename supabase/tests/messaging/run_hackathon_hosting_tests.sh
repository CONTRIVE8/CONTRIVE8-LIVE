#!/bin/bash
# HackRadar hosting workflow (migrations 20261027100000 + 20261027110000 + 20261107100000) at the database level: organizer profile drafts, the form, submit,
# admin review (start / approve / request changes / reject / suspend / restore), history privacy, deadline loophole, public visibility, notifications, email queue.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PSQL="${PSQL:-psql}"; DB="${TEST_DB:-msgtest}"
AD=97000000-0000-0000-0000-000000000001; AD2=97000000-0000-0000-0000-000000000002
O1=98000000-0000-0000-0000-000000000001; O2=98000000-0000-0000-0000-000000000002; U1=98000000-0000-0000-0000-000000000003
PASS=0; FAIL=0
seed() { local o; o=$($PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1); if echo "$o" | grep -qi "error"; then echo "SEED ERROR: $o" | head -3; fi; }
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
deny() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-100))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
denymsg() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "$4"; then echo "PASS  $1  (refused: $4)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected an error mentioning '$4' -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }
anon_deny() { local out; out=$(anon "$2"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }

seed "TRUNCATE auth.users CASCADE; TRUNCATE public.user_roles; TRUNCATE public.notifications; TRUNCATE public.email_outbox;
 INSERT INTO auth.users(id,email) VALUES ('$AD','h1@x.io'),('$AD2','h2@x.io'),('$O1','ho1@x.io'),('$O2','ho2@x.io'),('$U1','hu1@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$AD','Hana Admin','hh_ad'),('$AD2','Hugo Admin','hh_ad2'),('$O1','Orla One','hh_o1'),('$O2','Omar Two','hh_o2'),('$U1','Uri User','hh_u1');
 INSERT INTO public.user_roles(user_id,role) VALUES ('$AD','admin'),('$AD','student'),('$AD2','admin'),('$AD2','student'),('$O1','student'),('$O2','student'),('$U1','student');"
seed "DELETE FROM public.hackathon_details; DELETE FROM public.hackathon_applications; ALTER TABLE public.hackathon_review_history DISABLE TRIGGER hackathon_history_immutable; DELETE FROM public.hackathon_review_history; ALTER TABLE public.hackathon_review_history ENABLE TRIGGER hackathon_history_immutable; DELETE FROM public.hackathon_submissions; DELETE FROM public.organizer_profiles; DELETE FROM public.hackathons WHERE hosted_on_platform;"

echo "=== H1. Organizer profile: can be saved incomplete, completeness is checked later ==="
ok   "H1a. an unfinished profile can be saved as a draft" $O1 "INSERT INTO organizer_profiles(user_id,org_name,org_type) VALUES ('$O1','Draft Club','community');"
eqs  "H1a2. a new organizer profile does not ask any admin to verify it" "SELECT count(*) FROM notifications WHERE target_type='organizer_profile';" 0
eq   "H1b. it shows as incomplete" $O1 "SELECT organizer_profile_state()->>'status';" incomplete
deny "H1c. one profile per user" $O1 "INSERT INTO organizer_profiles(user_id,org_name,org_type) VALUES ('$O1','Second','community');"
deny "H1d. an unknown type is refused" $O2 "INSERT INTO organizer_profiles(user_id,org_name,org_type) VALUES ('$O2','X','spaceship');"
ok   "H1e. NGO and nonprofit are valid types" $O2 "INSERT INTO organizer_profiles(user_id,org_name,org_type) VALUES ('$O2','Helping Hands','ngo');"
deny "H1f. a social link must be http(s)" $O1 "UPDATE organizer_profiles SET social_links=ARRAY['javascript:alert(1)'] WHERE user_id='$O1';"
deny "H1g. a supporting document must be in the owner's folder" $O1 "UPDATE organizer_profiles SET supporting_doc_path='$O2/x.pdf' WHERE user_id='$O1';"
deny "H1h. an organizer cannot verify themselves" $O1 "UPDATE organizer_profiles SET is_verified=true WHERE user_id='$O1';"
eqs  "H1i. ...and the flag stayed false" "SELECT is_verified FROM organizer_profiles WHERE user_id='$O1';" f
eq   "H1j. an NGO needs a website or a document" $O2 "UPDATE organizer_profiles SET description='We run community programmes for students.', contact_name='Omar', contact_email='o@ngo.org', city='Lucknow' WHERE user_id='$O2'; SELECT organizer_profile_state()->'problems'->>0;" "Add the organization's website or upload a supporting document"
ok   "H1k. complete it" $O1 "UPDATE organizer_profiles SET description='A student community that runs hackathons.', contact_name='Orla', contact_email='orla@club.io', city='Lucknow', website='https://club.example.org' WHERE user_id='$O1';"
eq   "H1l. now complete" $O1 "SELECT organizer_profile_state()->>'status';" complete
deny "H1m. another user cannot read someone's state" $U1 "SELECT organizer_profile_state('$O1');"
anon_deny "H1n. a signed-out visitor cannot" "SELECT organizer_profile_state('$O1');"

echo "=== H2. The form: draft, validation on submit ==="
seed "UPDATE organizer_profiles SET contact_email='orla@club.io' WHERE user_id='$O1'"
ok   "H2a. a half-filled draft saves" $O1 "INSERT INTO hackathon_submissions(title,description,start_date,end_date,mode,themes,registration_mode) VALUES ('Draft Hack','short',now()+interval '30 days',now()+interval '32 days','online','{}','platform');"
SUB=$(sql "SELECT id FROM hackathon_submissions WHERE title='Draft Hack'" | tail -1)
eq   "H2b. it is a draft, whatever the client sent" $O1 "SELECT status||'|'||version FROM hackathon_submissions WHERE id='$SUB';" "draft|0"
denymsg "H2c. an incomplete draft cannot be submitted" $O1 "SELECT submit_hackathon_submission('$SUB');" "Please fix"
deny "H2d. a client cannot set the status directly" $O1 "UPDATE hackathon_submissions SET status='approved' WHERE id='$SUB';"
eqs  "H2e. ...and nothing changed" "SELECT status FROM hackathon_submissions WHERE id='$SUB';" draft
deny "H2f. a bad event website is refused" $O1 "UPDATE hackathon_submissions SET event_website='ftp://x' WHERE id='$SUB';"
deny "H2g. another user cannot submit it" $O2 "SELECT submit_hackathon_submission('$SUB');"
FULL="title='Lucknow Build Sprint', tagline='Build something real in 48 hours', description='A forty eight hour build sprint for students across Uttar Pradesh, with mentors.', category='AI', themes=ARRAY['ai'], timezone='Asia/Kolkata', mode='hybrid', venue='SRMCEM Campus', city='Lucknow', country='India', online_instructions='Join the Discord link sent after registration.', banner_path='$O1/b.png', eligibility=ARRAY['students'], rules='Teams of two to four. Original work only.', judging_criteria='Innovation, impact, execution and demo quality.', contact_email='orla@club.io', prize_pool_text='₹50,000', prizes='[{\"place\":\"1st\",\"amount\":\"₹30,000\"},{\"place\":\"2nd\",\"amount\":\"₹20,000\"}]'::jsonb, registration_deadline=now()+interval '20 days', registration_start=now()-interval '1 day', results_date=now()+interval '34 days', team_size_min=2, team_size_max=4, allows_solo=false"
ok   "H2h. fill in the whole form" $O1 "UPDATE hackathon_submissions SET $FULL WHERE id='$SUB';"
seed "UPDATE organizer_profiles SET website=NULL, social_links='{}', previous_events=NULL WHERE user_id='$O2'"
ok   "H2i. chronology error caught: end before start" $O1 "UPDATE hackathon_submissions SET end_date=start_date - interval '1 day' WHERE id='$SUB';"
denymsg "H2j. ...on submit" $O1 "SELECT submit_hackathon_submission('$SUB');" "end date must be after"
ok   "H2k. restore the dates" $O1 "UPDATE hackathon_submissions SET end_date=start_date + interval '2 days' WHERE id='$SUB';"
ok   "H2l. prizes add up to more than the pool" $O1 "UPDATE hackathon_submissions SET prizes='[{\"place\":\"1st\",\"amount\":\"₹40,000\"},{\"place\":\"2nd\",\"amount\":\"₹20,000\"}]'::jsonb WHERE id='$SUB';"
denymsg "H2m. ...is refused on submit" $O1 "SELECT submit_hackathon_submission('$SUB');" "more than the stated prize pool"
ok   "H2n. fix the prizes" $O1 "UPDATE hackathon_submissions SET prizes='[{\"place\":\"1st\",\"amount\":\"₹30,000\"},{\"place\":\"2nd\",\"amount\":\"₹20,000\"}]'::jsonb WHERE id='$SUB';"
ok   "H2o. promising jobs without describing them" $O1 "UPDATE hackathon_submissions SET benefits=ARRAY['jobs'] WHERE id='$SUB';"
denymsg "H2p. ...is refused" $O1 "SELECT submit_hackathon_submission('$SUB');" "internships or jobs"
ok   "H2q. describe them" $O1 "UPDATE hackathon_submissions SET benefits_note='Two paid internships offered by our sponsor.' WHERE id='$SUB';"
ok   "H2r. an unknown timezone" $O1 "UPDATE hackathon_submissions SET timezone='Mars/Base' WHERE id='$SUB';"
denymsg "H2s. ...is refused" $O1 "SELECT submit_hackathon_submission('$SUB');" "timezone"
ok   "H2t. back to a valid one" $O1 "UPDATE hackathon_submissions SET timezone='Asia/Kolkata' WHERE id='$SUB';"

echo "=== H3. Submit ==="
eq   "H3a. a valid form submits" $O1 "SELECT submit_hackathon_submission('$SUB')->>'status';" pending_review
eqs  "H3b. the version counter moved" "SELECT version FROM hackathon_submissions WHERE id='$SUB';" 1
denymsg "H3c. a second submit is refused (no duplicates)" $O1 "SELECT submit_hackathon_submission('$SUB');" "already waiting"
eqs  "H3d. every admin got one persistent notification" "SELECT count(*) FROM notifications WHERE target_type='organizer_review' AND target_id='$SUB';" 2
eqs  "H3e. the organizer got a confirmation" "SELECT count(*) FROM notifications WHERE user_id='$O1' AND target_type='organizer_event' AND target_id='$SUB';" 1
eqs  "H3f. nothing is public yet" "SELECT count(*) FROM hackathons WHERE hosted_on_platform;" 0
deny "H3g. content cannot be edited during review" $O1 "UPDATE hackathon_submissions SET title='Sneaky edit title' WHERE id='$SUB';"
eqs  "H3h. history has one row: submitted" "SELECT string_agg(action,',') FROM hackathon_review_history WHERE submission_id='$SUB';" submitted
deny "H3i. the history table is not readable directly" $O1 "SELECT * FROM hackathon_review_history;"
deny "H3j. ...nor writable" $O1 "INSERT INTO hackathon_review_history(submission_id,actor_role,action) VALUES ('$SUB','admin','approved');"
sqldeny() { local out; out=$(sql "$2"); if echo "$out" | grep -qi "error"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1 (was allowed!)"; FAIL=$((FAIL+1)); fi; }
sqldeny "H3k. even the database owner cannot edit history" "UPDATE hackathon_review_history SET message='x';"
sqldeny "H3l. ...or delete it" "DELETE FROM hackathon_review_history;"

echo "=== H4. Admin queue and review ==="
deny "H4a. an ordinary user cannot list the queue" $U1 "SELECT admin_list_hackathon_submissions();"
deny "H4b. ...or open one" $O1 "SELECT admin_get_hackathon_submission('$SUB');"
deny "H4c. ...or start a review" $O1 "SELECT admin_start_hackathon_review('$SUB');"
deny "H4d. ...or decide" $O1 "SELECT admin_review_hackathon_submission('$SUB','approve','ok');"
anon_deny "H4e. a visitor cannot list the queue" "SELECT admin_list_hackathon_submissions();"
eq   "H4f. the queue finds it" $AD "SELECT admin_list_hackathon_submissions('pending_review',25,0)->>'total';" 1
eq   "H4g. search by title" $AD "SELECT admin_list_hackathon_submissions('all',25,0,'build sprint')->>'total';" 1
eq   "H4h. search by organizer" $AD "SELECT admin_list_hackathon_submissions('all',25,0,'Draft Club')->>'total';" 1
eq   "H4i. search matches nothing" $AD "SELECT admin_list_hackathon_submissions('all',25,0,'zzzz')->>'total';" 0
eq   "H4j. a search is not a pattern (percent matches nothing)" $AD "SELECT admin_list_hackathon_submissions('all',25,0,'%%%')->>'total';" 0
denymsg "H4k. unknown sort refused" $AD "SELECT admin_list_hackathon_submissions('all',25,0,NULL,'drop table');" "Unknown sort"
eq   "H4l. the detail carries flags, history and problems" $AD "SELECT (admin_get_hackathon_submission('$SUB')->'flags' IS NOT NULL)::text||'|'||jsonb_array_length(admin_get_hackathon_submission('$SUB')->'history');" "true|1"
eq   "H4m. the sidebar count includes it" $AD "SELECT (admin_pending_counts()->>'hackathons')::int >= 1;" t
eq   "H4n. an admin picks it up" $AD "SELECT admin_start_hackathon_review('$SUB')->>'status';" under_review
denymsg "H4o. a second admin sees it is taken" $AD2 "SELECT admin_start_hackathon_review('$SUB');" "already being reviewed by Hana"
denymsg "H4q. withdraw is refused" $O1 "SELECT withdraw_hackathon_submission('$SUB');" "not yet picked up"
denymsg "H4r. reject needs a reason" $AD "SELECT admin_review_hackathon_submission('$SUB','reject','');" "reason"
denymsg "H4s. an unknown section is refused" $AD "SELECT admin_review_hackathon_submission('$SUB','request_changes','Fix this please',NULL,ARRAY['nonsense']);" "Unknown form section"
eq   "H4t. request changes with sections" $AD "SELECT admin_review_hackathon_submission('$SUB','request_changes','Please add clearer judging criteria',NULL,ARRAY['tracks','prizes'],'organizer seems new')->>'status';" changes_requested
eqs  "H4u. nothing public" "SELECT count(*) FROM hackathons WHERE hosted_on_platform;" 0
eq   "H4v. the organizer sees the feedback and the sections" $O1 "SELECT (r->>'review_note')||'|'||(r->'review_sections')::text FROM jsonb_array_elements(organizer_dashboard()) r WHERE r->>'id'='$SUB';" 'Please add clearer judging criteria|["tracks", "prizes"]'
eq   "H4w. the organizer's history hides internal notes" $O1 "SELECT (organizer_submission_history('$SUB')::text LIKE '%organizer seems new%')::text;" false
eq   "H4x. the admin's history shows them" $AD "SELECT (admin_get_hackathon_submission('$SUB')::text LIKE '%organizer seems new%')::text;" true
deny "H4y. another user cannot read this organizer's history" $U1 "SELECT organizer_submission_history('$SUB');"
ok   "H4z. the organizer edits (allowed after changes requested)" $O1 "UPDATE hackathon_submissions SET judging_criteria='Innovation 30%, impact 30%, execution 20%, presentation 20%.' WHERE id='$SUB';"
eq   "H4A. and resubmits" $O1 "SELECT submit_hackathon_submission('$SUB')->>'version';" 2
eqs  "H4B. history marks it as a resubmission" "SELECT string_agg(action,',' ORDER BY id) FROM hackathon_review_history WHERE submission_id='$SUB';" "submitted,review_started,changes_requested,resubmitted"

echo "=== H5. Approve, public visibility, permissions ==="
seed "INSERT INTO organizer_profiles(user_id,org_name,org_type,contact_email) VALUES ('$AD','Admin Org','community','a@x.io') ON CONFLICT DO NOTHING;
 INSERT INTO hackathon_submissions(owner_id,title,description,start_date,end_date,mode,themes,status) VALUES ('$AD','Admin Own Event','x',now()+interval '30 days',now()+interval '31 days','online','{}','pending_review');"
ADSUB=$(sql "SELECT id FROM hackathon_submissions WHERE title='Admin Own Event'" | tail -1)
denymsg "H5a. an admin cannot review their own event" $AD "SELECT admin_review_hackathon_submission('$ADSUB','approve','mine');" "own hackathon"
denymsg "H5a2. ...nor pick it up" $AD "SELECT admin_start_hackathon_review('$ADSUB');" "own hackathon"
eqs  "H5a3. the organizer is not verified before the review" "SELECT is_verified FROM organizer_profiles WHERE user_id='$O1';" f
eq   "H5a5. the badge number counts hackathons only" $AD "SELECT (admin_pending_counts()->>'hackathons');" 2
eq   "H5b. approve publishes, and verifies the organizer in the same step" $AD "SELECT admin_review_hackathon_submission('$SUB','approve','Looks genuine','https://p.supabase.co/storage/v1/object/public/hackathon-banners/',NULL,NULL,true)->>'status';" approved
eqs  "H5b2. the organizer is now verified, and the public copy says so" "SELECT o.is_verified::text||'|'||d.organizer_verified::text FROM organizer_profiles o, hackathon_details d WHERE o.user_id='$O1' AND d.organizer_user='$O1';" "true|true"
eqs  "H5b3. verification was audited" "SELECT count(*)>=1 FROM admin_audit_log WHERE action='organizer.verified' AND target_id='$O1';" t
HID=$(sql "SELECT published_hackathon_id FROM hackathon_submissions WHERE id='$SUB'" | tail -1)
eqs  "H5c. it is on HackRadar, verified and active" "SELECT is_verified||'|'||lifecycle||'|'||hosted_on_platform FROM hackathons WHERE id='$HID';" "true|active|true"
eqs  "H5d. the new fields reached the public copy" "SELECT category||'|'||timezone||'|'||(judging_criteria IS NOT NULL) FROM hackathon_details WHERE hackathon_id='$HID';" "AI|Asia/Kolkata|true"
eqs  "H5e. the approved deadline is remembered" "SELECT (approved_registration_deadline IS NOT NULL)::text FROM hackathon_details WHERE hackathon_id='$HID';" true
denymsg "H5f. a decided event cannot be decided twice" $AD2 "SELECT admin_review_hackathon_submission('$SUB','approve');" "waiting for review"
eqs  "H5g. an email was queued for the decision" "SELECT count(*)>0 FROM email_outbox WHERE user_id='$O1';" t
eq   "H5h. the owner gets the decision in-app" $O1 "SELECT count(*) FROM notifications WHERE user_id='$O1' AND title='Your hackathon is live';" 1
echo "=== H6. Live registration loophole, edits of a published event ==="
denymsg "H6a. the deadline cannot be extended from the live controls" $O1 "SELECT organizer_update_registration('$HID', now()+interval '31 days', true, NULL);" "needs a new review"
ok   "H6b. it can be shortened" $O1 "SELECT organizer_update_registration('$HID', now()+interval '10 days', true, NULL);"
denymsg "H6c. ...but then not put back past the approved one" $O1 "SELECT organizer_update_registration('$HID', now()+interval '25 days', true, NULL);" "needs a new review"
deny "H6d. a stranger cannot touch the controls" $U1 "SELECT organizer_update_registration('$HID', now()+interval '5 days', false, NULL);"
ok   "H6e. editing the approved event makes a new draft" $O1 "UPDATE hackathon_submissions SET tagline='Build something real this winter' WHERE id='$SUB';"
eqs  "H6f. the draft is separate" "SELECT status FROM hackathon_submissions WHERE id='$SUB';" draft
eqs  "H6g. the live listing is untouched" "SELECT is_verified||'|'||lifecycle FROM hackathons WHERE id='$HID';" "true|active"
eqs  "H6h. the live copy still has the old tagline" "SELECT tagline FROM hackathon_details WHERE hackathon_id='$HID';" "Build something real in 48 hours"
eqs  "H6i. the edit is in the history" "SELECT count(*) FROM hackathon_review_history WHERE submission_id='$SUB' AND action='edited_after_publication';" 1
as $O1 "DELETE FROM hackathon_submissions WHERE id='$SUB';" >/dev/null
eqs  "H6j. an event that was ever submitted cannot be deleted" "SELECT count(*) FROM hackathon_submissions WHERE id='$SUB';" 1
eq   "H6k. resubmitting the edit goes through review again" $O1 "SELECT submit_hackathon_submission('$SUB')->>'status';" pending_review
eqs  "H6l. the live listing stays visible during re-review" "SELECT is_verified FROM hackathons WHERE id='$HID';" t
eq   "H6m. approve the new version" $AD "SELECT admin_review_hackathon_submission('$SUB','approve','Edit fine','https://p.supabase.co/storage/v1/object/public/hackathon-banners/')->>'status';" approved
eqs  "H6n. the live copy now has the new tagline" "SELECT tagline FROM hackathon_details WHERE hackathon_id='$HID';" "Build something real this winter"

echo "=== H7. Suspend, restore, reject ==="
denymsg "H7a. suspend needs a reason" $AD "SELECT admin_review_hackathon_submission('$SUB','unpublish','');" "reason"
eq   "H7b. suspend takes it off HackRadar" $AD "SELECT admin_review_hackathon_submission('$SUB','unpublish','Reported as misleading')->>'status';" unpublished
eqs  "H7c. hidden but not deleted" "SELECT is_verified||'|'||lifecycle FROM hackathons WHERE id='$HID';" "false|archived"
eq   "H7d. the organizer sees why" $O1 "SELECT r->>'review_note' FROM jsonb_array_elements(organizer_dashboard()) r WHERE r->>'id'='$SUB';" "Reported as misleading"
eq   "H7e. restore brings it back" $AD "SELECT admin_review_hackathon_submission('$SUB','restore','Resolved')->>'status';" approved
eqs  "H7f. listed again" "SELECT is_verified||'|'||lifecycle FROM hackathons WHERE id='$HID';" "true|active"
denymsg "H7g. restore of a live event is refused" $AD "SELECT admin_review_hackathon_submission('$SUB','restore','again');" "Only a suspended event"
deny "H7h. an ordinary user cannot restore" $O1 "SELECT admin_review_hackathon_submission('$SUB','restore','me');"
# a second event for rejection
ok   "H7i. the organizer drafts another event" $O1 "INSERT INTO hackathon_submissions(title,description,start_date,end_date,mode,themes) VALUES ('Second Hack Event','x',now()+interval '40 days',now()+interval '41 days','online','{}');"
SUB2=$(sql "SELECT id FROM hackathon_submissions WHERE title='Second Hack Event'" | tail -1)
FULL2="${FULL/title=\'Lucknow Build Sprint\'/title=\'Second Hack Event\'}"; FULL2="${FULL2/registration_deadline=now()+interval \'20 days\'/registration_deadline=now()+interval \'30 days\'}"; FULL2="${FULL2/results_date=now()+interval \'34 days\'/results_date=now()+interval \'45 days\'}"
seed "UPDATE hackathon_submissions SET $FULL2, start_date=now()+interval '40 days', end_date=now()+interval '41 days' WHERE id='$SUB2'"
eq   "H7j. submit" $O1 "SELECT submit_hackathon_submission('$SUB2')->>'status';" pending_review
eq   "H7k. reject" $AD "SELECT admin_review_hackathon_submission('$SUB2','reject','Not enough information about the organizer')->>'status';" rejected
eqs  "H7l. rejected stays unpublished" "SELECT count(*) FROM hackathons WHERE hosted_on_platform AND title='Second Hack Event';" 0
eq   "H7m. the organizer can edit and resubmit a rejected event" $O1 "UPDATE hackathon_submissions SET description='A longer, clearer description of what this sprint is about and who it serves best.' WHERE id='$SUB2'; SELECT submit_hackathon_submission('$SUB2')->>'status';" pending_review
eqs  "H7n. the rejection stays in the history" "SELECT count(*) FROM hackathon_review_history WHERE submission_id='$SUB2' AND action='rejected';" 1
eq   "H7o. a withdrawn event returns to draft (history kept)" $O1 "SELECT withdraw_hackathon_submission('$SUB2')->>'status';" draft
eqs  "H7p. the audit log holds every admin decision" "SELECT count(*)>=5 FROM admin_audit_log WHERE action LIKE 'hackathon_submission.%';" t
as $O1 "DELETE FROM hackathon_submissions WHERE id='$SUB2';" >/dev/null
eqs  "H7q. a submission with history cannot be deleted" "SELECT count(*) FROM hackathon_submissions WHERE id='$SUB2';" 1

echo "=== H8. Registration window and separation ==="
seed "UPDATE hackathon_details SET registration_start=now()+interval '2 days' WHERE hackathon_id='$HID'"
deny "H8a. no one can register before registration opens" $U1 "SELECT register_for_hackathon('$HID', '{}'::jsonb, NULL);"
seed "UPDATE hackathon_details SET registration_start=now()-interval '1 day' WHERE hackathon_id='$HID'"
eq   "H8b. one organizer cannot see another's events" $O2 "SELECT jsonb_array_length(organizer_dashboard());" 0
deny "H8c. ...nor submit them" $O2 "SELECT submit_hackathon_submission('$SUB');"

echo "=== H9. Removing an organizer profile ==="
denymsg "H9a. someone with no profile has nothing to delete" $U1 "SELECT delete_my_organizer_profile();" "no organizer profile"
denymsg "H9b. an organizer with a live event cannot delete their profile" $O1 "SELECT delete_my_organizer_profile();" "live on HackRadar"
deny "H9c. an ordinary user cannot remove an organizer" $U1 "SELECT admin_delete_organizer('$O1','spam');"
deny "H9d. ...or open the organizer's admin record" $O1 "SELECT admin_get_organizer('$O1');"
anon_deny "H9e. a visitor cannot remove an organizer" "SELECT admin_delete_organizer('$O1','spam');"
denymsg "H9f. an admin cannot remove an organizer who has a live event either" $AD "SELECT admin_delete_organizer('$O1','Reported by several people');" "Suspend them first"
eq   "H9g. the admin record lists the organizer's events and private document" $AD "SELECT jsonb_array_length(admin_get_organizer('$O1')->'events')||'|'||(admin_get_organizer('$O1')->'organizer' ? 'supporting_doc_path')::text;" "2|true"
eq   "H9h. suspend the live event" $AD "SELECT admin_review_hackathon_submission('$SUB','unpublish','Removing the organizer')->>'status';" unpublished
eq   "H9i. the organizer submits their other event" $O1 "SELECT submit_hackathon_submission('$SUB2')->>'status';" pending_review
denymsg "H9j. a reason is required to remove an organizer" $AD "SELECT admin_delete_organizer('$O1','');" "reason"
eq   "H9k. the admin removes the organizer" $AD "SELECT admin_delete_organizer('$O1','Fake organization')->>'pulled_back';" 1
eqs  "H9l. the profile is gone" "SELECT count(*) FROM organizer_profiles WHERE user_id='$O1';" 0
eqs  "H9m. the pending event went back to a draft, nothing was deleted" "SELECT (SELECT status FROM hackathon_submissions WHERE id='$SUB2')||'|'||(SELECT count(*) FROM hackathon_submissions WHERE owner_id='$O1');" "draft|2"
eqs  "H9n. the history records the withdrawal" "SELECT count(*) FROM hackathon_review_history WHERE submission_id='$SUB2' AND action='withdrawn' AND actor_role='admin';" 1
eqs  "H9o. the person was told why" "SELECT count(*) FROM notifications WHERE user_id='$O1' AND title='Your organizer profile was removed' AND message LIKE '%Fake organization%';" 1
eqs  "H9p. it is in the audit log" "SELECT count(*)>=1 FROM admin_audit_log WHERE action='organizer.deleted' AND target_id='$O1';" t
denymsg "H9q. without a profile they cannot submit" $O1 "SELECT submit_hackathon_submission('$SUB2');" "organizer profile"
ok   "H9r. they can create a new profile and carry on" $O1 "INSERT INTO organizer_profiles(user_id,org_name,org_type) VALUES ('$O1','Fresh Start','individual');"
eqs  "H9s. a new profile is not verified" "SELECT is_verified FROM organizer_profiles WHERE user_id='$O1';" f
eq   "H9t. an organizer with nothing live can delete their own profile" $O2 "SELECT (delete_my_organizer_profile()->>'removed');" true
eqs  "H9u. ...and it is gone" "SELECT count(*) FROM organizer_profiles WHERE user_id='$O2';" 0
eq   "H9v. the admin list no longer shows them" $AD "SELECT (SELECT count(*) FROM jsonb_array_elements(admin_list_organizers('all',50,0)->'rows') r WHERE r->>'user_id'='$O2');" 0

echo; echo "Passed: $PASS   Failed: $FAIL"; [ "$FAIL" -eq 0 ]
