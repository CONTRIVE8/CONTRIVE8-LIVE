#!/bin/bash
# Learning moderation (migration 20261104100000_learning_moderation), at the database level.
# Mentors publish directly; users report; admins dismiss / request changes / hide / reject / restore; every action is logged.
# Runs after run_all.sh has applied the migration. People: AD, AD2 admins; MA, MB mentors; S1, S2, S3 students.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PSQL="${PSQL:-psql}"
DB="${TEST_DB:-msgtest}"
AD=81000000-0000-0000-0000-000000000001; AD2=81000000-0000-0000-0000-000000000002
MA=82000000-0000-0000-0000-000000000001; MB=82000000-0000-0000-0000-000000000002
S1=83000000-0000-0000-0000-000000000001; S2=83000000-0000-0000-0000-000000000002; S3=83000000-0000-0000-0000-000000000003
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
deny() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-90))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }
anon_eq() { local out; out=$(anon "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
anon_deny() { local out; out=$(anon "$2"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }

sql "TRUNCATE public.notifications; TRUNCATE public.content_reports CASCADE; TRUNCATE public.learning_content CASCADE; TRUNCATE public.mentors CASCADE; TRUNCATE public.user_roles; TRUNCATE auth.users CASCADE;
 INSERT INTO auth.users(id,email) VALUES ('$AD','ad@x.io'),('$AD2','ad2@x.io'),('$MA','ma@x.io'),('$MB','mb@x.io'),('$S1','s1@x.io'),('$S2','s2@x.io'),('$S3','s3@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$AD','Ada Admin','mod_ada'),('$AD2','Ari Admin','mod_ari'),('$MA','Mia Mentor','mod_mia'),('$MB','Max Mentor','mod_max'),('$S1','Sam One','mod_s1'),('$S2','Sue Two','mod_s2'),('$S3','Sid Three','mod_s3');
 INSERT INTO public.user_roles(user_id,role) VALUES ('$AD','admin'),('$AD2','admin'),('$MA','student'),('$MB','student'),('$S1','student'),('$S2','student'),('$S3','student');
 INSERT INTO public.mentors(user_id,is_verified,expertise) VALUES ('$MA',true,ARRAY['x']),('$MB',true,ARRAY['x']);
 UPDATE public.profiles SET is_mentor=true WHERE id IN ('$MA','$MB');" >/dev/null

A=84000000-0000-0000-0000-0000000000a1   # article: the main subject
D=84000000-0000-0000-0000-0000000000d1   # an unpublished draft
BODY="This is a complete article body that is certainly long enough to be published by a mentor."

echo "=== M1. Mentors publish directly: no approval step ==="
ok   "a mentor saves an unfinished draft" $MA "INSERT INTO learning_content(id,creator_id,type,title,body) VALUES ('$D','$MA','article','Work in progress','short');"
deny "...and cannot publish it while it is unfinished" $MA "UPDATE learning_content SET status='published' WHERE id='$D';"
ok   "a mentor creates an article" $MA "INSERT INTO learning_content(id,creator_id,type,title,body) VALUES ('$A','$MA','article','Intro to graphs','$BODY');"
ok   "...edits it as a draft" $MA "UPDATE learning_content SET description='All about graphs' WHERE id='$A';"
ok   "...and publishes it themselves" $MA "UPDATE learning_content SET status='published' WHERE id='$A';"
eqs  "it is published at once (no queue, no pending anything)" "SELECT status||'|'||(published_at IS NOT NULL)::text||'|'||moderation_status FROM learning_content WHERE id='$A';" "published|true|none"
eqs  "publishing created no report, review item or admin notification" "SELECT (SELECT count(*) FROM content_reports)||'|'||(SELECT count(*) FROM notifications);" "0|0"
ok   "the mentor edits the published item and it updates in place" $MA "UPDATE learning_content SET title='Intro to graphs (2nd ed.)' WHERE id='$A';"
eq   "learners see the updated title" $S1 "SELECT title FROM learning_content WHERE id='$A';" "Intro to graphs (2nd ed.)"

echo "=== M2. Published content shows in Learning; drafts stay private ==="
eq   "a student finds it in the Learning list" $S1 "SELECT count(*) FROM jsonb_array_elements(learning_list('graphs')->'items') x WHERE x->>'id'='$A';" 1
eq   "a student can open it" $S1 "SELECT learning_get('$A')->>'title';" "Intro to graphs (2nd ed.)"
anon_eq "a visitor can read it too" "SELECT count(*) FROM learning_content WHERE id='$A';" 1
eq   "a student cannot read the draft" $S1 "SELECT count(*) FROM learning_content WHERE id='$D';" 0
eq   "...learning_get returns nothing for it" $S1 "SELECT coalesce(learning_get('$D')::text,'null');" null
anon_eq "...a visitor cannot read the draft" "SELECT count(*) FROM learning_content WHERE id='$D';" 0
eq   "...another mentor cannot read the draft" $MB "SELECT count(*) FROM learning_content WHERE id='$D';" 0
eq   "the owner can" $MA "SELECT count(*) FROM learning_content WHERE id='$D';" 1
eq   "an admin can inspect the draft without publishing it" $AD "SELECT learning_admin_get('$D')->>'status';" draft
eq   "...the default admin list hides drafts" $AD "SELECT count(*) FROM jsonb_array_elements(learning_admin_list()->'items') x WHERE x->>'id'='$D';" 0
eq   "...and lists them when asked" $AD "SELECT count(*) FROM jsonb_array_elements(learning_admin_list(NULL,'draft')->'items') x WHERE x->>'id'='$D';" 1

echo "=== M3. Reporting: validated, saved, deduplicated, rate-limited ==="
RP() { echo "INSERT INTO content_reports(reporter_id,content_type,content_id,reason,description) VALUES ('$1','learning','$2','$3',$4);"; }
anon_deny "a visitor cannot report" "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$S1','learning','$A','spam');"
deny "a made-up category is refused" $S1 "$(RP $S1 $A made_up NULL)"
deny "'other' needs an explanation" $S1 "$(RP $S1 $A other NULL)"
deny "...a one-word explanation is too short" $S1 "$(RP $S1 $A other "'meh'")"
deny "an explanation over 1000 characters is refused" $S1 "$(RP $S1 $A misleading "repeat('x',1001)")"
deny "a mentor cannot report their own content" $MA "$(RP $MA $A spam NULL)"
deny "a draft cannot be reported (it is not public)" $S1 "$(RP $S1 $D spam NULL)"
deny "a person cannot file a report in someone else's name" $S1 "$(RP $S2 $A spam NULL)"
deny "an unknown content id is refused" $S1 "$(RP $S1 85000000-0000-0000-0000-000000000009 spam NULL)"
ok   "a student reports: misleading information" $S1 "$(RP $S1 $A misleading "'The graph theorem in section 2 is wrong'")"
eqs  "it is saved against the content and the reporter, pending" "SELECT reporter_id::text||'|'||content_type||'|'||reason||'|'||status FROM content_reports WHERE content_id='$A';" "$S1|learning|misleading|pending"
deny "reporting the same content twice is refused" $S1 "$(RP $S1 $A spam NULL)"
eqs  "reporting did not remove or unpublish the content" "SELECT status||'|'||moderation_status FROM learning_content WHERE id='$A';" "published|none"
eq   "the content is still visible to learners" $S2 "SELECT count(*) FROM learning_content WHERE id='$A';" 1
ok   "a second student reports it: copyright" $S2 "$(RP $S2 $A copyright "'Copied from a textbook'")"
eqs  "both reports are stored" "SELECT count(*) FROM content_reports WHERE content_id='$A';" 2
eq   "a student cannot read other people's reports" $S1 "SELECT count(*) FROM content_reports;" 1
eq   "the mentor cannot read reports about their content" $MA "SELECT count(*) FROM content_reports;" 0
deny "a student cannot change a report's status" $S1 "UPDATE content_reports SET status='dismissed' WHERE reporter_id='$S1';"
ok   "a student tries to insert an already-resolved report" $S3 "INSERT INTO content_reports(reporter_id,content_type,content_id,reason,status,resolution) VALUES ('$S3','learning','$A','spam','resolved','forged');"
eqs  "...it was stored as pending without the forged note" "SELECT status||'|'||coalesce(resolution,'-') FROM content_reports WHERE reporter_id='$S3';" "pending|-"
# rate limit: 10 reports a day; the 11th is refused
sql "INSERT INTO learning_content(id,creator_id,type,title,external_url,status) SELECT gen_random_uuid(),'$MB','link','Bulk '||g,'https://x.io','published' FROM generate_series(1,11) g;" >/dev/null
for id in $(sql "SELECT id FROM learning_content WHERE title LIKE 'Bulk %' ORDER BY title LIMIT 10;"); do as $S1 "$(RP $S1 $id spam NULL)" >/dev/null; done
eqs  "ten reports in a day is the limit (the 10th one is already refused, so 10 are stored)" "SELECT count(*) FROM content_reports WHERE reporter_id='$S1';" 10
LAST=$(sql "SELECT id FROM learning_content WHERE title LIKE 'Bulk %' ORDER BY title DESC LIMIT 1;")
deny "the next one is refused (rate limit)" $S1 "$(RP $S1 $LAST spam NULL)"
sql "DELETE FROM content_reports WHERE content_id IN (SELECT id FROM learning_content WHERE title LIKE 'Bulk %'); DELETE FROM learning_content WHERE title LIKE 'Bulk %'; DELETE FROM content_reports WHERE reporter_id='$S3';" >/dev/null

echo "=== M4. Reports reach the admin queue and notify admins ==="
eqs  "every admin got exactly one notification for the content (one per hour, not one per report)" "SELECT count(*) FROM notifications WHERE target_type='learning_review' AND target_id='$A' AND user_id IN ('$AD','$AD2') AND title='Learning content reported';" 2
eqs  "no student or mentor was notified of the report" "SELECT count(*) FROM notifications WHERE target_type='learning_review' AND user_id NOT IN ('$AD','$AD2');" 0
eq   "the queue lists both reports with the content and reporter" $AD "SELECT jsonb_array_length(learning_admin_reports('pending')->'items');" 2
eq   "...each knows how many other reports the content has" $AD "SELECT (learning_admin_reports('pending')->'items'->0->>'other_reports');" 1
eq   "...and shows the category and reporter" $AD "SELECT x->>'reason'||'|'||(x->'reporter'->>'username') FROM jsonb_array_elements(learning_admin_reports('pending')->'items') x WHERE x->>'reason'='misleading';" "misleading|mod_s1"
eq   "...counts by status are real" $AD "SELECT learning_admin_reports('all')->'counts'->>'pending';" 2
deny "a mentor cannot open the queue" $MA "SELECT learning_admin_reports('pending');"
deny "a student cannot open the queue" $S1 "SELECT learning_admin_reports('pending');"
anon_deny "a visitor cannot open the queue" "SELECT learning_admin_reports('pending');"
deny "a student cannot open the review record" $S1 "SELECT learning_admin_get('$A');"
eq   "an admin inspects the item with its details, reports and creator" $AD "SELECT (r->>'title')||'|'||(r->>'status')||'|'||jsonb_array_length(r->'reports')||'|'||(r->'creator'->>'username')||'|'||(r->>'published_at' IS NOT NULL)::text FROM (SELECT learning_admin_get('$A') r) q;" "Intro to graphs (2nd ed.)|published|2|mod_mia|true"

echo "=== M5. Dismissing a report ==="
R1=$(sql "SELECT id FROM content_reports WHERE reporter_id='$S1' AND content_id='$A';")
R2=$(sql "SELECT id FROM content_reports WHERE reporter_id='$S2' AND content_id='$A';")
deny "a student cannot dismiss" $S1 "SELECT learning_moderate('$A','dismiss_report','nope','$R1');"
deny "a mentor cannot dismiss reports about their own content" $MA "SELECT learning_moderate('$A','dismiss_report','nope','$R1');"
deny "dismissing needs a report" $AD "SELECT learning_moderate('$A','dismiss_report','x',NULL);"
deny "a report about another item is refused" $AD "SELECT learning_moderate('$D','dismiss_report','x','$R1');"
ok   "the admin dismisses one report with an internal note" $AD "SELECT learning_moderate('$A','dismiss_report','Section 2 is correct; reporter misread it','$R1');"
eqs  "the report is dismissed and the note is kept" "SELECT status||'|'||resolution||'|'||(reviewed_by='$AD')::text||'|'||(resolved_at IS NOT NULL)::text FROM content_reports WHERE id='$R1';" "dismissed|Section 2 is correct; reporter misread it|true|true"
eqs  "the content is untouched: still published, no moderation" "SELECT status||'|'||moderation_status||'|'||coalesce(moderated_by::text,'-') FROM learning_content WHERE id='$A';" "published|none|-"
eqs  "the other report is still open" "SELECT status FROM content_reports WHERE id='$R2';" pending
eqs  "the dismissal is in the history, tied to the report" "SELECT action||'|'||(report_id='$R1')::text||'|'||(actor_id='$AD')::text||'|'||from_moderation||'>'||to_moderation FROM learning_moderation_log WHERE content_id='$A';" "dismiss_report|true|true|none>none"
deny "a closed report cannot be dismissed twice" $AD "SELECT learning_moderate('$A','dismiss_report','again','$R1');"
eq   "the mentor does not see the admin's internal note in the history" $MA "SELECT count(*) FROM learning_moderation_log WHERE content_id='$A';" 0
eq   "...nor in the item they open" $MA "SELECT jsonb_array_length(learning_get('$A')->'moderation_log');" 0
eq   "the admin does" $AD "SELECT jsonb_array_length(learning_admin_get('$A')->'moderation_log');" 1
eqs  "the reporter was thanked" "SELECT count(*) FROM notifications WHERE user_id='$S1' AND title='Thanks for your report';" 1
eqs  "the mentor was NOT notified about a dismissed report" "SELECT count(*) FROM notifications WHERE user_id='$MA';" 0

echo "=== M6. Requesting changes: explanation required, mentor told, content stays up ==="
deny "no explanation: refused" $AD "SELECT learning_moderate('$A','request_changes',NULL,'$R2');"
deny "a vague one-word explanation: refused" $AD "SELECT learning_moderate('$A','request_changes','fix','$R2');"
deny "a student cannot request changes" $S1 "SELECT learning_moderate('$A','request_changes','Please cite the source properly','$R2');"
ok   "the admin requests changes with an explanation" $AD "SELECT learning_moderate('$A','request_changes','Please cite the textbook you took section 2 from, or rewrite it','$R2');"
eqs  "moderation says changes requested; publication is unchanged" "SELECT status||'|'||moderation_status||'|'||moderation_reason FROM learning_content WHERE id='$A';" "published|changes_requested|Please cite the textbook you took section 2 from, or rewrite it"
eq   "learners can still see it (no automatic takedown)" $S2 "SELECT count(*) FROM learning_content WHERE id='$A';" 1
eqs  "the report moved to reviewed" "SELECT status FROM content_reports WHERE id='$R2';" reviewed
eqs  "the mentor got an in-app notification with the title, the decision, the explanation and a link to the studio" "SELECT (title LIKE 'Changes requested: Intro to graphs%')::text||'|'||(snippet LIKE 'Please cite the textbook%')::text||'|'||target_type||'|'||(target_id='$A')::text FROM notifications WHERE user_id='$MA' AND type='learning';" "true|true|learning_studio|true"
eq   "the mentor reads the explanation on the item" $MA "SELECT learning_get('$A')->>'moderation_reason';" "Please cite the textbook you took section 2 from, or rewrite it"
eq   "...and in their studio list" $MA "SELECT r->>'moderation_status' FROM jsonb_array_elements(learning_my_content(NULL)) r WHERE r->>'id'='$A';" changes_requested
ok   "the mentor edits the content" $MA "UPDATE learning_content SET body='$BODY Source: Cormen, Introduction to Algorithms, ch. 22.' WHERE id='$A';"
as $MA "UPDATE learning_content SET moderation_status='none', moderation_reason=NULL, changes_completed_at=now() WHERE id='$A';" >/dev/null
eqs  "the mentor cannot clear the request or fake completion by editing the row" "SELECT moderation_status||'|'||(changes_completed_at IS NULL)::text FROM learning_content WHERE id='$A';" "changes_requested|true"
deny "another mentor cannot mark someone else's changes done" $MB "SELECT learning_mark_changes_done('$A','done');"
deny "a student cannot" $S1 "SELECT learning_mark_changes_done('$A','done');"
deny "no changes were requested on the draft" $MA "SELECT learning_mark_changes_done('$D','done');"
ok   "the mentor says the changes are done" $MA "SELECT learning_mark_changes_done('$A','Added the citation to section 2');"
eqs  "it is recorded, with their note" "SELECT (changes_completed_at IS NOT NULL)::text||'|'||changes_completed_note FROM learning_content WHERE id='$A';" "true|Added the citation to section 2"
eqs  "every admin was told" "SELECT count(*) FROM notifications WHERE title='Changes completed' AND user_id IN ('$AD','$AD2');" 2
eq   "the admin queue shows that the mentor says it's done" $AD "SELECT (x->'content'->>'changes_completed_at' IS NOT NULL)::text FROM jsonb_array_elements(learning_admin_reports('reviewed')->'items') x LIMIT 1;" true
deny "closing a case needs an open request" $AD "SELECT learning_moderate('$D','resolve',NULL,NULL);"
ok   "the admin closes the case" $AD "SELECT learning_moderate('$A','resolve','Citation added',NULL);"
eqs  "moderation is back to none, the request marker is cleared" "SELECT status||'|'||moderation_status||'|'||coalesce(moderation_reason,'-')||'|'||(changes_completed_at IS NULL)::text FROM learning_content WHERE id='$A';" "published|none|-|true"
eqs  "the report is resolved" "SELECT status FROM content_reports WHERE id='$R2';" resolved
eqs  "the mentor was told the restriction was lifted" "SELECT count(*) FROM notifications WHERE user_id='$MA' AND title LIKE 'Changes accepted%';" 1

echo "=== M7. Hiding temporarily, and restoring ==="
ok   "a learner reports it again later (earlier reports are closed)" $S1 "$(RP $S1 $A harmful "'Unsafe instructions'")"
R3=$(sql "SELECT id FROM content_reports WHERE reporter_id='$S1' AND content_id='$A' AND status='pending';")
deny "hiding needs a reason" $AD "SELECT learning_moderate('$A','hide','','$R3');"
deny "a mentor cannot hide their own content through the admin API" $MA "SELECT learning_moderate('$A','hide','pretend','$R3');"
ok   "the admin hides it for safety" $AD "SELECT learning_moderate('$A','hide','Pending a safety check of the instructions','$R3');"
eqs  "it is unpublished and marked hidden" "SELECT status||'|'||moderation_status FROM learning_content WHERE id='$A';" "unpublished|hidden"
eq   "learners cannot see it" $S2 "SELECT count(*) FROM learning_content WHERE id='$A';" 0
eq   "...learning_get hides it" $S2 "SELECT coalesce(learning_get('$A')::text,'null');" null
anon_eq "...and so do visitors" "SELECT count(*) FROM learning_content WHERE id='$A';" 0
eq   "...it is gone from the Learning list" $S2 "SELECT count(*) FROM jsonb_array_elements(learning_list('graphs')->'items') x WHERE x->>'id'='$A';" 0
eq   "the mentor still sees it with the reason" $MA "SELECT (r->>'status')||'|'||(r->>'moderation_status')||'|'||(r->>'moderation_reason') FROM jsonb_array_elements(learning_my_content(NULL)) r WHERE r->>'id'='$A';" "unpublished|hidden|Pending a safety check of the instructions"
as $MA "UPDATE learning_content SET status='published' WHERE id='$A';" >/dev/null
eqs  "the mentor CANNOT republish hidden content" "SELECT status FROM learning_content WHERE id='$A';" unpublished
deny "...it is refused with a clear error" $MA "UPDATE learning_content SET status='published' WHERE id='$A';"
as $MA "UPDATE learning_content SET status='draft' WHERE id='$A';" >/dev/null
deny "...a detour through draft does not help" $MA "UPDATE learning_content SET status='published' WHERE id='$A';"
ok   "the mentor can still edit it while it is hidden" $MA "UPDATE learning_content SET description='Rewritten safely' WHERE id='$A';"
eqs  "the report was resolved with the hide" "SELECT status FROM content_reports WHERE id='$R3';" resolved
eqs  "the mentor was notified with the reason" "SELECT count(*) FROM notifications WHERE user_id='$MA' AND title LIKE 'Temporarily hidden%' AND snippet LIKE 'Pending a safety%';" 1
deny "only an admin can restore" $MA "SELECT learning_moderate('$A','restore',NULL,NULL);"
ok   "the admin restores it" $AD "SELECT learning_moderate('$A','restore',NULL,NULL);"
eqs  "it is public again" "SELECT status||'|'||moderation_status||'|'||coalesce(moderation_reason,'-') FROM learning_content WHERE id='$A';" "published|none|-"
eq   "learners see it again" $S2 "SELECT count(*) FROM learning_content WHERE id='$A';" 1
eqs  "the mentor was told the restriction is lifted" "SELECT count(*) FROM notifications WHERE user_id='$MA' AND title LIKE 'Restriction lifted%';" 1

echo "=== M8. Rejecting: reason required, not public, history kept, mentor cannot bypass ==="
ok   "a second report arrives" $S2 "$(RP $S2 $A inappropriate "'Offensive examples'")"
R4=$(sql "SELECT id FROM content_reports WHERE reporter_id='$S2' AND status='pending' AND content_id='$A';")
deny "rejecting needs a reason" $AD "SELECT learning_moderate('$A','reject',NULL,'$R4');"
deny "a student cannot reject" $S1 "SELECT learning_moderate('$A','reject','I dislike it','$R4');"
ok   "the admin rejects it with a reason" $AD "SELECT learning_moderate('$A','reject','Offensive examples in section 3','$R4');"
eqs  "the reason is stored; status is the soft-deleted state; nothing is physically deleted" "SELECT status||'|'||moderation_status||'|'||moderation_reason||'|'||(deleted_at IS NOT NULL)::text FROM learning_content WHERE id='$A';" "deleted|rejected|Offensive examples in section 3|true"
eq   "learners cannot see it" $S1 "SELECT count(*) FROM learning_content WHERE id='$A';" 0
eq   "...learning_get returns nothing" $S1 "SELECT coalesce(learning_get('$A')::text,'null');" null
anon_eq "...a visitor's direct query returns nothing" "SELECT count(*) FROM learning_content WHERE id='$A';" 0
eq   "...another mentor sees nothing" $MB "SELECT count(*) FROM learning_content WHERE id='$A';" 0
eq   "the owner can still read it (and the reason)" $MA "SELECT learning_get('$A')->>'moderation_reason';" "Offensive examples in section 3"
eq   "an admin can still open the full record and its history" $AD "SELECT jsonb_array_length(learning_admin_get('$A')->'moderation_log') >= 5;" t
as $MA "UPDATE learning_content SET status='published', title='Back again' WHERE id='$A';" >/dev/null
eqs  "the mentor cannot republish rejected content" "SELECT status||'|'||title FROM learning_content WHERE id='$A';" "deleted|Intro to graphs (2nd ed.)"
deny "...the attempt errors out" $MA "UPDATE learning_content SET status='published' WHERE id='$A';"
deny "...editing is refused too" $MA "UPDATE learning_content SET description='sneaky edit' WHERE id='$A';"
eq   "...and deleting it is not possible (only drafts can be deleted)" $MA "WITH d AS (DELETE FROM learning_content WHERE id='$A' RETURNING 1) SELECT count(*) FROM d;" 0
deny "hiding something already rejected is refused" $AD "SELECT learning_moderate('$A','hide','again please','$R4');"
eqs  "the mentor was notified of the rejection with the reason" "SELECT count(*) FROM notifications WHERE user_id='$MA' AND title LIKE 'Content rejected%' AND snippet LIKE 'Offensive examples%';" 1
ok   "an admin can reverse a mistaken rejection" $AD "SELECT learning_moderate('$A','restore',NULL,NULL);"
eqs  "...it comes back unpublished for the mentor to republish" "SELECT status||'|'||moderation_status FROM learning_content WHERE id='$A';" "unpublished|none"
ok   "the mentor republishes after the admin's restore" $MA "UPDATE learning_content SET status='published' WHERE id='$A';"

echo "=== M9. History and audit ==="
eqs  "every action is in the history, oldest first" "SELECT string_agg(action, ',' ORDER BY created_at, id) FROM learning_moderation_log WHERE content_id='$A';" "dismiss_report,request_changes,changes_completed,resolve,hide,restore,reject,restore"
eqs  "each entry has the previous and resulting moderation status" "SELECT string_agg(coalesce(from_moderation,'?')||'>'||coalesce(to_moderation,'?'), ',' ORDER BY created_at, id) FROM learning_moderation_log WHERE content_id='$A';" "none>none,none>changes_requested,changes_requested>changes_requested,changes_requested>none,none>hidden,hidden>none,none>rejected,rejected>none"
eqs  "...and the publication status before and after" "SELECT string_agg(coalesce(from_status,'?')||'>'||coalesce(to_status,'?'), ',' ORDER BY created_at, id) FROM learning_moderation_log WHERE content_id='$A';" "published>published,published>published,published>published,published>published,published>unpublished,draft>published,published>deleted,deleted>unpublished"
eqs  "...the administrator is recorded on admin actions" "SELECT count(*) FROM learning_moderation_log WHERE content_id='$A' AND action <> 'changes_completed' AND actor_id='$AD';" 7
eqs  "...the mentor's own entry carries the mentor's id" "SELECT count(*) FROM learning_moderation_log WHERE action='changes_completed' AND actor_id='$MA';" 1
eqs  "...and entries tied to a report keep its id" "SELECT count(*) FROM learning_moderation_log WHERE content_id='$A' AND report_id IS NOT NULL;" 4
eqs  "earlier decisions are never overwritten: each is its own row" "SELECT count(*) FROM learning_moderation_log WHERE content_id='$A';" 8
deny "nobody can rewrite the history from the API (admin)" $AD "UPDATE learning_moderation_log SET reason='edited' WHERE content_id='$A';"
deny "...nor delete it (admin)" $AD "DELETE FROM learning_moderation_log WHERE content_id='$A';"
deny "...nor the mentor" $MA "UPDATE learning_moderation_log SET reason='edited' WHERE content_id='$A';"
deny "...nor forge an entry" $MA "INSERT INTO learning_moderation_log(content_id,actor_id,action,reason) VALUES ('$A','$AD','restore','forged');"
deny "...nor an admin forge one directly" $AD "INSERT INTO learning_moderation_log(content_id,actor_id,action,reason) VALUES ('$A','$AD','reject','forged');"
eq   "a student reads no history" $S1 "SELECT count(*) FROM learning_moderation_log;" 0
eq   "the mentor reads the decisions about their content (not the internal dismissal)" $MA "SELECT count(*) FROM learning_moderation_log WHERE content_id='$A';" 7
deny "an admin cannot rewrite a report from the API either" $AD "UPDATE content_reports SET status='dismissed' WHERE id='$R3';"

echo "=== M10. Permissions: other people's content, and the admin API ==="
ok   "mentor B creates their own item" $MB "INSERT INTO learning_content(id,creator_id,type,title,external_url,status) VALUES ('84000000-0000-0000-0000-0000000000b1','$MB','link','Max resource','https://example.com/r','draft');"
as $MB "UPDATE learning_content SET status='published' WHERE id='84000000-0000-0000-0000-0000000000b1';" >/dev/null
as $MA "UPDATE learning_content SET title='Hijacked' WHERE id='84000000-0000-0000-0000-0000000000b1';" >/dev/null
eqs  "mentor A cannot edit mentor B's content" "SELECT title FROM learning_content WHERE id='84000000-0000-0000-0000-0000000000b1';" "Max resource"
eq   "...nor delete it" $MA "WITH d AS (DELETE FROM learning_content WHERE id='84000000-0000-0000-0000-0000000000b1' RETURNING 1) SELECT count(*) FROM d;" 0
as $MA "UPDATE learning_content SET status='unpublished' WHERE id='84000000-0000-0000-0000-0000000000b1';" >/dev/null
eqs  "...nor unpublish it" "SELECT status FROM learning_content WHERE id='84000000-0000-0000-0000-0000000000b1';" published
deny "a mentor cannot moderate another mentor's content" $MA "SELECT learning_moderate('84000000-0000-0000-0000-0000000000b1','hide','competitor',NULL);"
anon_deny "a visitor cannot moderate" "SELECT learning_moderate('84000000-0000-0000-0000-0000000000b1','hide','x',NULL);"
anon_deny "a visitor cannot mark changes done" "SELECT learning_mark_changes_done('84000000-0000-0000-0000-0000000000b1','x');"
deny "an unknown action is refused" $AD "SELECT learning_moderate('84000000-0000-0000-0000-0000000000b1','vaporise','x',NULL);"
out=$(sql "UPDATE learning_content SET moderation_status='removed' WHERE id='84000000-0000-0000-0000-0000000000b1';"); if echo "$out" | grep -qi "error"; then echo "PASS  the retired status values cannot be stored any more"; PASS=$((PASS+1)); else echo "FAIL  a retired status value was accepted -> $out"; FAIL=$((FAIL+1)); fi
eqs  "the status vocabulary is the new one" "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='learning_content_moderation_status_check';" "CHECK ((moderation_status = ANY (ARRAY['none'::text, 'changes_requested'::text, 'hidden'::text, 'rejected'::text])))"
eq   "unrelated content is unaffected by all of the above" $S1 "SELECT count(*) FROM learning_content WHERE id='84000000-0000-0000-0000-0000000000b1';" 1
eqs  "there is exactly one learning_moderate (no ambiguous overloads; 3-argument calls use the default)" "SELECT count(*) FROM pg_proc WHERE proname='learning_moderate' AND pronargs=4;" 1

echo "=== M11. The migration is safe to run again and keeps existing data ==="
BEFORE=$(sql "SELECT count(*) FROM learning_content;")
sql "$(cat "$DIR/../../migrations/20261104100000_learning_moderation.sql")" >/dev/null
eqs  "re-running changes no content" "SELECT count(*) FROM learning_content;" "$BEFORE"
eqs  "...or the history" "SELECT count(*) FROM learning_moderation_log WHERE content_id='$A';" 8
eqs  "...or the reports" "SELECT count(*) FROM content_reports WHERE content_id='$A';" 4

echo
echo "=============== MODERATION RESULT: $PASS passed, $FAIL failed ==============="
[ "$FAIL" = "0" ]
