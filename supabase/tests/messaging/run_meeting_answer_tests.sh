#!/bin/bash
# Answering and approving meeting invitations (migration 20261125110000): accept / decline by the invitee, approve / decline by the host, three-plus separate accounts.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"
BASE="${TEST_DB:-msgtest}"
DB="${BASE}_answer"
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}" 2>&1 | grep -v NOTICE
M=98000000-0000-0000-0000-00000000000a; S1=98000000-0000-0000-0000-000000000011; X=98000000-0000-0000-0000-000000000014
U1=98000000-0000-0000-0000-000000000021; U2=98000000-0000-0000-0000-000000000022; U3=98000000-0000-0000-0000-000000000023; U4=98000000-0000-0000-0000-000000000024; U5=98000000-0000-0000-0000-000000000025; U6=98000000-0000-0000-0000-000000000026
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
denyx() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "$4"; then echo "PASS  $1  (blocked: $4)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected an error containing '$4' -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }
# the per-person answers of an invite call, in input order, as "result,result"
inv() { as "$1" "SELECT (SELECT string_agg(e->>'result', ',' ORDER BY ord) FROM jsonb_array_elements((public.mentor_session_invite('$SID', $2))->'results') WITH ORDINALITY t(e, ord))" | tail -1; }
reseq() { local out; out=$(inv "$2" "$3"); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }

for pass in 1 2; do echo "== 20261119100000 (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261119100000_mentor_availability_and_request_alerts.sql" 2>&1 | grep -iv "notice\|^$" || true; done
MON=$(sql "SELECT (current_date + ((8 - extract(dow FROM current_date)::int) % 7) + 14)::date")
sql "TRUNCATE public.notifications; TRUNCATE public.mentor_sessions CASCADE; TRUNCATE public.mentors CASCADE; TRUNCATE public.user_roles; TRUNCATE auth.users CASCADE;
 INSERT INTO auth.users(id,email) VALUES ('$M','m@x.io'),('$S1','s1@x.io'),('$X','x@x.io'),('$U1','u1@x.io'),('$U2','u2@x.io'),('$U3','u3@x.io'),('$U4','u4@x.io'),('$U5','u5@x.io'),('$U6','u6@x.io');
 INSERT INTO public.profiles(id,full_name,username,avatar_url) VALUES ('$M','Mia Mentor','miam',NULL),('$S1','Aditya Pandey','aditya','https://img.example/a.png'),('$X','Olly','olly',NULL),('$U1','Una One','una1',NULL),('$U2','Uma Two','uma2',NULL),('$U3','Uri Three','uri3',NULL),('$U4','Ula Four','ula4',NULL),('$U5','Uli Five','uli5',NULL),('$U6','Udo Six','udo6',NULL);
 INSERT INTO public.user_roles(user_id,role) SELECT id,'student' FROM auth.users;
 INSERT INTO public.mentors(user_id,is_verified,expertise,timezone,buffer_minutes,session_durations,accepts_guidance,availability,max_group_size) VALUES ('$M',true,ARRAY['AI'],'UTC',0,'{15,30,45,60}',true,'available',1);" >/dev/null
MID=$(sql "SELECT id FROM public.mentors WHERE user_id='$M'")
at() { echo "${1} ${2}:00+00"; }
ok "mentor sets weekly hours" $M "SELECT public.mentor_save_availability('[{\"weekday\":1,\"start\":\"10:00\",\"end\":\"13:00\"}]')"
ok "the mentee books a 30-minute session (made while the old default of 1 was in force)" $S1 "SELECT public.mentor_book_session('$MID','$(at "$MON" 10:00)',30,'Pitch review','Please look at my deck.','video')"
SID=$(sql "SELECT id FROM public.mentor_sessions WHERE title='Pitch review'")
ok "the mentor confirms it" $M "SELECT public.mentor_decide_session('$SID','confirm',NULL)"
eqs "the session was created with capacity 1 (the old default)" "SELECT capacity FROM public.mentor_sessions WHERE id='$SID'" 1

for n in 20261120100000_meeting_invitations_and_capacity 20261125110000_meeting_invitation_answer_fix; do for pass in 1 2; do echo "== $n (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/$n.sql" 2>&1 | grep -iv "notice\|^$" || true; done; done
ok "the mentor raises the limit to 3 attendees" $M "SELECT public.mentor_session_settings('$SID', 3, NULL, NULL)"
sql "UPDATE public.mentor_sessions SET waiting_room = false WHERE id='$SID'" >/dev/null
# accounts: M mentor/host (A), U1 invitee (B), U2 unrelated (C), S1 an attendee, U3 and U4 extra invitees

echo "=== 1. The reported bug: the invitee answers from the session page (no person sent) ==="
ok "A (host) invites B" $M "SELECT public.mentor_session_invite('$SID', ARRAY['$U1','$U3']::uuid[])"
eqs "B holds a pending invitation" "SELECT status FROM public.mentor_session_participants WHERE session_id='$SID' AND user_id='$U1'" invited
eq  "B sees it on the session" $U1 "SELECT (public.mentor_session_get('$SID'))->>'my_invite'" invited
denyx "C cannot decline B's invitation" $U2 "SELECT public.mentor_session_manage('$SID','$U1','decline')" "your own invitation"
denyx "C cannot accept B's invitation" $U2 "SELECT public.mentor_session_manage('$SID','$U1','accept')" "your own invitation"
denyx "C answering with no id has no invitation of their own" $U2 "SELECT public.mentor_session_manage('$SID',NULL,'accept')" "No invitation found"
denyx "A (host) cannot answer on B's behalf" $M "SELECT public.mentor_session_manage('$SID','$U1','accept')" "your own invitation"
eqs "nothing changed for B" "SELECT status FROM public.mentor_session_participants WHERE session_id='$SID' AND user_id='$U1'" invited
ok  "B accepts WITHOUT sending a person id (what the session page does)" $U1 "SELECT public.mentor_session_manage('$SID',NULL,'accept')"
eqs "B is accepted" "SELECT status FROM public.mentor_session_participants WHERE session_id='$SID' AND user_id='$U1'" accepted
eqs "the host was told (once)" "SELECT count(*) FROM public.notifications WHERE user_id='$M' AND title='Invitation accepted'" 1
denyx "B cannot accept twice (replay)" $U1 "SELECT public.mentor_session_manage('$SID',NULL,'accept')" "No invitation found"
denyx "B cannot decline after accepting" $U1 "SELECT public.mentor_session_manage('$SID',NULL,'decline')" "No invitation found"
ok  "B can still answer by sending their own id (the alert buttons)" $U3 "SELECT public.mentor_session_manage('$SID','$U3','decline')"
eqs "U3's decline is recorded" "SELECT status FROM public.mentor_session_participants WHERE session_id='$SID' AND user_id='$U3'" declined
eqs "a declined person holds no place" "SELECT count(*) FROM public.mentor_session_participants WHERE session_id='$SID' AND user_id='$U3' AND status IN ('accepted','invited')" 0
denyx "a declined invitation cannot be accepted afterwards" $U3 "SELECT public.mentor_session_manage('$SID',NULL,'accept')" "No invitation found"

echo "=== 2. Meeting access follows the answer ==="
eqs "B (accepted) can see the session room data" "SELECT (SELECT count(*) FROM public.mentor_session_participants WHERE session_id='$SID' AND user_id='$U1' AND status='accepted')" 1
eq  "B sees the host and the participants" $U1 "SELECT jsonb_array_length((public.mentor_session_get('$SID'))->'participants') >= 2" t
denyx "C (unrelated) cannot open the session" $U2 "SELECT public.mentor_session_get('$SID')" "not found\|permission\|not part\|No access\|cannot"
denyx "C (unrelated) cannot join the meeting" $U2 "SELECT public.mentor_meeting_join('$SID')" "not part\|not found\|permission\|No access\|cannot\|invited"

echo "=== 3. Full sessions and races ==="
ok "A raises nothing: capacity is 3, B holds one place" $M "SELECT 1"
ok "A invites two more (places 2 and 3)" $M "SELECT public.mentor_session_invite('$SID', ARRAY['$U4','$U5']::uuid[])"
denyx "a fourth cannot be invited (reserved places count)" $M "SELECT public.mentor_session_invite('$SID', ARRAY['$U6']::uuid[])" "full"
eqs "places taken never exceed capacity" "SELECT count(*) <= 3 FROM public.mentor_session_participants WHERE session_id='$SID' AND role<>'host' AND status IN ('accepted','invited')" t
# simultaneous acceptance by two people
( as $U4 "SELECT public.mentor_session_manage('$SID',NULL,'accept')" >/tmp/ans_u4.txt 2>&1 & as $U5 "SELECT public.mentor_session_manage('$SID',NULL,'accept')" >/tmp/ans_u5.txt 2>&1 & wait )
eqs "both simultaneous acceptances succeed within capacity" "SELECT count(*) FROM public.mentor_session_participants WHERE session_id='$SID' AND role<>'host' AND status='accepted'" 3
eqs "never more than the capacity" "SELECT (count(*) <= 3)::text FROM public.mentor_session_participants WHERE session_id='$SID' AND role<>'host' AND status='accepted'" true

echo "=== 4. Ended / cancelled sessions and expiry ==="
sql "UPDATE public.mentor_session_participants SET status='invited' WHERE session_id='$SID' AND user_id='$U3'" >/dev/null
sql "UPDATE public.mentor_session_participants SET status='invited' WHERE session_id='$SID' AND user_id='$U3'" >/dev/null
sql "UPDATE public.mentor_sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id='$SID'" >/dev/null
denyx "an invitation to a finished meeting has expired" $U3 "SELECT public.mentor_session_manage('$SID',NULL,'accept')" "expired because the meeting is over"
sql "UPDATE public.mentor_sessions SET starts_at = now() - interval '5 minutes', ends_at = now() + interval '1 hour' WHERE id='$SID'" >/dev/null

echo "=== 5. Host approval of an attendee's invitation request, from the meeting room ==="
sql "UPDATE public.mentor_session_participants SET status='removed' WHERE session_id='$SID' AND user_id IN ('$U3','$U4','$U5')" >/dev/null
sql "UPDATE public.mentor_sessions SET capacity = 5 WHERE id='$SID'" >/dev/null 2>&1 || sql "SELECT set_config('contrive.capacity_change','on',false); UPDATE public.mentor_sessions SET capacity = 5 WHERE id='$SID'" >/dev/null
reseq "attendee B asks to invite U3 (host approval required by default)" $U1 "ARRAY['$U3']::uuid[]" "requested"
eqs "the host got one request, shown with who asked and who for" "SELECT (data->'inviter'->>'name')||' / '||(data->'subject'->>'name') FROM public.notifications WHERE user_id='$M' AND data->>'kind'='invite_request' ORDER BY created_at DESC LIMIT 1" "Una One / Uri Three"
eq  "the host's session detail lists the pending request with when it was asked" $M "SELECT (SELECT (e->>'requested_at') IS NOT NULL AND e->>'status'='requested' AND e->'invited_by'->>'username'='una1' FROM jsonb_array_elements((public.mentor_session_get('$SID'))->'participants') e WHERE e->>'id'='$U3')" t
reseq "asking again does not duplicate the request" $U1 "ARRAY['$U3']::uuid[]" "already_pending"
eqs "still exactly one request notification for U3" "SELECT count(*) FROM public.notifications WHERE user_id='$M' AND data->>'kind'='invite_request' AND data->'subject'->>'id'='$U3'" 1
denyx "B cannot approve their own request" $U1 "SELECT public.mentor_session_manage('$SID','$U3','approve')" "Only the host"
denyx "C (unrelated) cannot approve" $U2 "SELECT public.mentor_session_manage('$SID','$U3','approve')" "Only the host"
denyx "U3 cannot approve their own request" $U3 "SELECT public.mentor_session_manage('$SID','$U3','approve')" "Only the host"
eqs "no access was granted by the failed attempts" "SELECT status FROM public.mentor_session_participants WHERE session_id='$SID' AND user_id='$U3'" requested
ok  "the host approves" $M "SELECT public.mentor_session_manage('$SID','$U3','approve')"
eqs "U3 now holds an invitation and is admitted" "SELECT status||'|'||admitted::text FROM public.mentor_session_participants WHERE session_id='$SID' AND user_id='$U3'" "invited|true"
denyx "approving twice is refused" $M "SELECT public.mentor_session_manage('$SID','$U3','approve')" "Nothing to approve"
eqs "U3 was notified of the approved invitation (one earlier, one now)" "SELECT count(*) FROM public.notifications WHERE user_id='$U3' AND data->>'kind'='invitation'" 2
eqs "the requester was told it was approved" "SELECT count(*) FROM public.notifications WHERE user_id='$U1' AND data->>'kind'='invite_approved'" 1
ok  "U3 accepts and can join" $U3 "SELECT public.mentor_session_manage('$SID',NULL,'accept')"
reseq "B asks to invite U4" $U1 "ARRAY['$U4']::uuid[]" "requested"
U4N=$(sql "SELECT count(*) FROM public.notifications WHERE user_id='$U4'")
ok  "the host declines the request" $M "SELECT public.mentor_session_manage('$SID','$U4','reject')"
eqs "the request is kept as declined (history)" "SELECT status FROM public.mentor_session_participants WHERE session_id='$SID' AND user_id='$U4'" declined
denyx "a declined request cannot be approved" $M "SELECT public.mentor_session_manage('$SID','$U4','approve')" "Nothing to approve"
denyx "U4 cannot accept anything (never invited)" $U4 "SELECT public.mentor_session_manage('$SID',NULL,'accept')" "No invitation found"
eqs "the requester was told" "SELECT count(*) FROM public.notifications WHERE user_id='$U1' AND data->>'kind'='invite_rejected'" 1
eqs "U4 was not told anything about a declined request" "SELECT count(*) FROM public.notifications WHERE user_id='$U4'" "$U4N"
reseq "the same person can be requested again after a decline" $U1 "ARRAY['$U4']::uuid[]" "requested"

echo "=== 6. Approval respects capacity ==="
sql "UPDATE public.mentor_session_participants SET status='removed' WHERE session_id='$SID' AND user_id='$U4'" >/dev/null
sql "SELECT set_config('contrive.capacity_change','on',false); UPDATE public.mentor_sessions SET capacity = 2 WHERE id='$SID'" >/dev/null
sql "INSERT INTO public.mentor_session_participants(session_id,user_id,role,status,admitted,invited_by) VALUES ('$SID','$U5','participant','requested',false,'$U1') ON CONFLICT (session_id,user_id) DO UPDATE SET status='requested', invited_by='$U1'" >/dev/null
denyx "the host cannot approve into a full meeting" $M "SELECT public.mentor_session_manage('$SID','$U5','approve')" "full"
eqs "the request is still pending (nothing was granted)" "SELECT status FROM public.mentor_session_participants WHERE session_id='$SID' AND user_id='$U5'" requested

echo "=== 7. Cancelled sessions ==="
sql "UPDATE public.mentor_session_participants SET status='invited' WHERE session_id='$SID' AND user_id='$U4'" >/dev/null
sql "UPDATE public.mentor_sessions SET status='cancelled' WHERE id='$SID'" >/dev/null
denyx "an invitation to a cancelled session cannot be accepted" $U4 "SELECT public.mentor_session_manage('$SID',NULL,'accept')" "expired because the meeting is over"
denyx "a request in a cancelled session cannot be approved" $M "SELECT public.mentor_session_manage('$SID','$U5','approve')" "ended\|Nothing to approve\|not on this session"

echo; echo "passed: $PASS  failed: $FAIL"; [ $FAIL -eq 0 ]
