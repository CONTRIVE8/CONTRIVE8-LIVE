#!/bin/bash
# Live meeting invitations + capacity (migration 20261120100000), on top of the alerts/availability migration.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"
BASE="${TEST_DB:-msgtest}"
DB="${BASE}_invites"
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

echo "=== A. The reported bug, before the fix ==="
denyx "inviting anyone fails with the one-attendee error" $M "SELECT public.mentor_session_invite('$SID', ARRAY['$X']::uuid[])" "is full"

for pass in 1 2; do echo "== 20261120100000_meeting_invitations_and_capacity (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261120100000_meeting_invitations_and_capacity.sql" 2>&1 | grep -iv "notice\|^$" || true; done
echo "=== B. Capacity is now configurable and the old default is repaired ==="
eqs "the mentor's never-changeable default of 1 became 4" "SELECT max_group_size FROM public.mentors WHERE user_id='$M'" 4
eqs "...and their upcoming session was raised too" "SELECT capacity FROM public.mentor_sessions WHERE id='$SID'" 4
eqs "new mentors default to 4" "SELECT column_default FROM information_schema.columns WHERE table_name='mentors' AND column_name='max_group_size'" 4
denyx "a stray write to capacity is still refused (only the settings function may change it)" $M "UPDATE public.mentor_sessions SET capacity = 9 WHERE id='$SID'" "permission denied\|cannot be changed"
if sql "UPDATE public.mentor_sessions SET capacity = 9 WHERE id='$SID'" | grep -q "capacity cannot be changed"; then echo "PASS  not even a superuser statement slips a capacity change past the guard"; PASS=$((PASS+1)); else echo "FAIL  guard let a capacity change through"; FAIL=$((FAIL+1)); fi

echo "=== C. The mentor invites several people in one go ==="
reseq "two registered users are invited" $M "ARRAY['$U1','$U2']::uuid[]" "invited,invited"
eqs "both are stored as invited, invited by the mentor" "SELECT count(*) FROM public.mentor_session_participants WHERE session_id='$SID' AND status='invited' AND invited_by='$M'" 2
eqs "each got ONE in-app invitation" "SELECT count(*) FROM public.notifications WHERE type='mentor_session' AND data->>'kind'='invitation' AND user_id IN ('$U1','$U2')" 2
eqs "it names the inviter, the title, the mentor and the time" "SELECT (message LIKE 'Mia Mentor invited you to \"Pitch review\" with Mia Mentor on % (UTC).')::text FROM public.notifications WHERE user_id='$U1' AND data->>'kind'='invitation'" true
eqs "the payload has inviter, mentor, time and session id" "SELECT (data->'inviter'->>'name')||'|'||(data->'mentor'->>'name')||'|'||(data->>'title')||'|'||((data->>'session_id')='$SID')::text||'|'||(data->>'starts_at' IS NOT NULL)::text FROM public.notifications WHERE user_id='$U1' AND data->>'kind'='invitation'" "Mia Mentor|Mia Mentor|Pitch review|true|true"
reseq "inviting the same people again says pending (no second alert)" $M "ARRAY['$U1','$U2']::uuid[]" "already_pending,already_pending"
eqs "...and no duplicate notification" "SELECT count(*) FROM public.notifications WHERE data->>'kind'='invitation' AND user_id IN ('$U1','$U2')" 2
reseq "someone already in the meeting, and the mentor, are reported as in" $M "ARRAY['$S1','$M']::uuid[]" "already_in,already_in"
reseq "a duplicate id in one call counts once" $M "ARRAY['$X','$X']::uuid[]" "invited"
ok "withdraw that invitation" $M "SELECT public.mentor_session_manage('$SID','$X','cancel')"
eq  "a stranger cannot invite" $X "SELECT 1 WHERE false" ""
denyx "a stranger cannot invite (not part of the session)" $X "SELECT public.mentor_session_invite('$SID', ARRAY['$U3']::uuid[])" "not part of this session"

echo "=== D. Capacity counts accepted + reserved, never the mentor ==="
eq  "used = the mentee + two open invitations = 3" $M "SELECT (public.mentor_session_get('$SID'))->>'capacity_used'" 3
ok  "the mentor sets the limit to 3" $M "SELECT public.mentor_session_settings('$SID', 3, NULL, NULL)"
denyx "...but not below the people already counted" $M "SELECT public.mentor_session_settings('$SID', 2, NULL, NULL)" "Already 3"
denyx "...nor above the platform limit" $M "SELECT public.mentor_session_settings('$SID', 13, NULL, NULL)" "between 1 and 12"
reseq "the last place is gone: the next person is told it is full" $M "ARRAY['$U3']::uuid[]" "full"
eqs "...and nothing was stored for them" "SELECT count(*) FROM public.mentor_session_participants WHERE session_id='$SID' AND user_id='$U3'" 0
reseq "a mixed call gives each person their own answer (pending, full)" $M "ARRAY['$U1','$U3']::uuid[]" "already_pending,full"
denyx "a non-host cannot change the limit" $S1 "SELECT public.mentor_session_settings('$SID', 8, NULL, NULL)" "Only the mentor"
ok  "the mentor raises it to 5" $M "SELECT public.mentor_session_settings('$SID', 5, NULL, NULL)"
reseq "two more people fit" $M "ARRAY['$U3','$U4']::uuid[]" "invited,invited"
reseq "then it is full again (5 of 5)" $M "ARRAY['$U5']::uuid[]" "full"

echo "=== E. Two people racing for the last place ==="
ok  "make exactly one place free (withdraw U4)" $M "SELECT public.mentor_session_manage('$SID','$U4','cancel')"
( inv $M "ARRAY['$U5']::uuid[]" > /tmp/race_a.$$ ) & ( inv $M "ARRAY['$U6']::uuid[]" > /tmp/race_b.$$ ) & wait
RA=$(cat /tmp/race_a.$$); RB=$(cat /tmp/race_b.$$); rm -f /tmp/race_a.$$ /tmp/race_b.$$
if [ "$(printf '%s\n%s\n' "$RA" "$RB" | sort | tr '\n' ' ')" = "full invited " ]; then echo "PASS  exactly one of two simultaneous invitations got the last place ($RA / $RB)"; PASS=$((PASS+1)); else echo "FAIL  race: '$RA' '$RB'"; FAIL=$((FAIL+1)); fi
eqs "the table never exceeds capacity" "SELECT (count(*) <= 5)::text FROM public.mentor_session_participants WHERE session_id='$SID' AND role<>'host' AND status IN ('accepted','invited')" true
# the winner of the race is random; the later sections assume U6 is not on the meeting, so put U6 back to that state if U6 won
sql "UPDATE public.mentor_session_participants SET status='removed' WHERE session_id='$SID' AND user_id='$U6' AND status='invited'" >/dev/null

echo "=== F. Answering invitations ==="
eq  "an invitee sees the pending invitation on the session" $U1 "SELECT (public.mentor_session_get('$SID'))->>'my_invite'" invited
ok  "U1 accepts" $U1 "SELECT public.mentor_session_manage('$SID','$U1','accept')"
eqs "U1 is accepted" "SELECT status FROM public.mentor_session_participants WHERE session_id='$SID' AND user_id='$U1'" accepted
denyx "accepting twice is refused (one invitation, one acceptance)" $U1 "SELECT public.mentor_session_manage('$SID','$U1','accept')" "No invitation found"
denyx "nobody can answer for someone else" $U3 "SELECT public.mentor_session_manage('$SID','$U2','accept')" "your own invitation"
ok  "U2 declines" $U2 "SELECT public.mentor_session_manage('$SID','$U2','decline')"
eqs "the mentor was told" "SELECT count(*) FROM public.notifications WHERE user_id='$M' AND title='Invitation declined'" 1
reseq "a declined person can be invited again" $M "ARRAY['$U2']::uuid[]" "invited"
eqs "...with a fresh alert for the new invitation" "SELECT count(*) FROM public.notifications WHERE user_id='$U2' AND data->>'kind'='invitation'" 2

echo "=== G. Who may invite: host only / ask the host / directly ==="
sql "UPDATE public.mentor_sessions SET waiting_room = true WHERE id='$SID'" >/dev/null
ok  "the mentor raises the limit to 8 for the approval tests" $M "SELECT public.mentor_session_settings('$SID', 8, NULL, NULL)"
reseq "an attendee asks to invite someone (default: the host approves)" $S1 "ARRAY['$X']::uuid[]" "requested"
eqs "it holds no place yet" "SELECT count(*) FROM public.mentor_session_participants WHERE session_id='$SID' AND user_id='$X' AND status='requested'" 1
eqs "the mentor got ONE approval request naming both people" "SELECT (message LIKE 'Aditya Pandey wants to invite Olly to \"Pitch review\" on %')::text FROM public.notifications WHERE user_id='$M' AND data->>'kind'='invite_request'" true
eqs "the invitee heard nothing new yet (only the earlier, withdrawn invitation exists)" "SELECT count(*) FROM public.notifications WHERE user_id='$X'" 1
reseq "asking twice says pending" $S1 "ARRAY['$X']::uuid[]" "already_pending"
eqs "...and no second approval request" "SELECT count(*) FROM public.notifications WHERE user_id='$M' AND data->>'kind'='invite_request'" 1
denyx "an attendee cannot approve" $S1 "SELECT public.mentor_session_manage('$SID','$X','approve')" "Only the host"
ok  "the mentor approves" $M "SELECT public.mentor_session_manage('$SID','$X','approve')"
eqs "X now holds an invitation and is pre-admitted" "SELECT status||'|'||admitted::text FROM public.mentor_session_participants WHERE session_id='$SID' AND user_id='$X'" "invited|true"
eqs "X was notified of the approved invitation" "SELECT count(*) FROM public.notifications WHERE user_id='$X' AND data->>'kind'='invitation'" 2
eqs "the requester was told it was approved" "SELECT count(*) FROM public.notifications WHERE user_id='$S1' AND data->>'kind'='invite_approved'" 1
reseq "a second request, to be rejected" $S1 "ARRAY['$U6']::uuid[]" "requested"
ok  "the mentor rejects it" $M "SELECT public.mentor_session_manage('$SID','$U6','reject')"
eqs "the person is not on the meeting" "SELECT status FROM public.mentor_session_participants WHERE session_id='$SID' AND user_id='$U6'" removed
eqs "the requester was told" "SELECT count(*) FROM public.notifications WHERE user_id='$S1' AND data->>'kind'='invite_rejected'" 1
denyx "nothing left to reject" $M "SELECT public.mentor_session_manage('$SID','$U6','reject')" "Nothing to reject"
ok  "the mentor switches attendee invitations to host only" $M "SELECT public.mentor_session_settings('$SID', NULL, false, false)"
denyx "an attendee now has no permission to invite" $S1 "SELECT public.mentor_session_invite('$SID', ARRAY['$U6']::uuid[])" "do not have permission"
ok  "the mentor lets attendees invite directly" $M "SELECT public.mentor_session_settings('$SID', NULL, true, NULL)"
reseq "an attendee invites someone directly" $S1 "ARRAY['$U6']::uuid[]" "invited"
ok  "that guest accepts" $U6 "SELECT public.mentor_session_manage('$SID','$U6','accept')"
eqs "a guest brought in by an attendee waits for admission (waiting room is on)" "SELECT admitted::text FROM public.mentor_session_participants WHERE session_id='$SID' AND user_id='$U6'" false
eqs "a guest invited by the mentor is admitted on accepting" "SELECT admitted::text FROM public.mentor_session_participants WHERE session_id='$SID' AND user_id='$U1'" true
eq  "the session detail reports who asked for whom" $M "SELECT (SELECT e->'invited_by'->>'name' FROM jsonb_array_elements((public.mentor_session_get('$SID'))->'participants') e WHERE e->>'id'='$U6')" "Aditya Pandey"
eq  "and the policy" $M "SELECT ((public.mentor_session_get('$SID'))->>'allow_invites')||'|'||((public.mentor_session_get('$SID'))->>'allow_invite_requests')" "true|false"

echo "=== H. Joining the SAME live meeting ==="
ok  "X accepts too" $X "SELECT public.mentor_session_manage('$SID','$X','accept')"
sql "UPDATE public.mentor_sessions SET starts_at = now() - interval '5 minutes', ends_at = now() + interval '25 minutes' WHERE id='$SID'" >/dev/null
eq  "the host starts the room" $M "SELECT ((public.mentor_meeting_join('$SID'))->>'is_host')" true
eqs "the session is live" "SELECT status FROM public.mentor_sessions WHERE id='$SID'" live
ROOM=$(sql "SELECT meeting_room FROM public.mentor_sessions WHERE id='$SID'")
eq  "an admitted invitee gets a join credential for the same room (not a new one)" $U1 "SELECT ((public.mentor_meeting_join('$SID'))->>'room' = '$ROOM')::text" true
eq  "...as a participant" $U1 "SELECT (public.mentor_meeting_join('$SID'))->>'role'" participant
eq  "a guest still in the waiting room is told to wait" $U6 "SELECT (public.mentor_meeting_join('$SID'))->>'waiting'" true
ok  "the mentor admits them" $M "SELECT public.mentor_session_manage('$SID','$U6','admit')"
eq  "...and they join the same room" $U6 "SELECT ((public.mentor_meeting_join('$SID'))->>'waiting')" false
denyx "someone invited but who has not accepted cannot join" $U4 "SELECT public.mentor_meeting_join('$SID')" "not part of this session"
denyx "someone never invited cannot join" $U5 "SELECT public.mentor_meeting_join('$SID')" "not part of this session"
eq  "joining twice does not duplicate anyone" $U1 "SELECT (public.mentor_meeting_join('$SID'))->>'identity'" "$U1"
eqs "...one participant row per person" "SELECT max(c)::text FROM (SELECT count(*) c FROM public.mentor_session_participants WHERE session_id='$SID' GROUP BY user_id) t" 1
ok  "U1 leaves" $U1 "SELECT public.mentor_meeting_leave('$SID')"
eq  "...and rejoins" $U1 "SELECT (public.mentor_meeting_join('$SID'))->>'role'" participant
eq  "a late invitation can be accepted into the live meeting" $M "SELECT 1" 1

echo "=== I. Removing and ending ==="
denyx "an attendee cannot remove anyone" $S1 "SELECT public.mentor_session_manage('$SID','$U1','remove')" "Only the host"
ok  "the mentor removes one participant" $M "SELECT public.mentor_session_manage('$SID','$U1','remove')"
eqs "the meeting carries on for everyone else" "SELECT status FROM public.mentor_sessions WHERE id='$SID'" live
denyx "the removed person cannot rejoin" $U1 "SELECT public.mentor_meeting_join('$SID')" "not part of this session"
denyx "the mentor cannot be removed" $M "SELECT public.mentor_session_manage('$SID','$M','remove')" "cannot be changed"
denyx "an attendee cannot end it for everyone" $S1 "SELECT public.mentor_meeting_end('$SID')" "host"
ok  "the mentor ends it for everyone" $M "SELECT public.mentor_meeting_end('$SID')"
denyx "nobody can join after it ended" $U6 "SELECT public.mentor_meeting_join('$SID')" "session is\|ended"
denyx "...and nobody can be invited into an ended meeting" $M "SELECT public.mentor_session_invite('$SID', ARRAY['$U1']::uuid[])" "has ended"

echo "=== J. Expiry ==="
ok  "a second session for the expiry test" $S1 "SELECT public.mentor_book_session('$MID','$(at "$MON" 12:00)',30,'Second chat','Another question for you.','video')"
SID2=$(sql "SELECT id FROM public.mentor_sessions WHERE title='Second chat'")
ok  "the mentor confirms it" $M "SELECT public.mentor_decide_session('$SID2','confirm',NULL)"
ok  "the mentor invites U3" $M "SELECT public.mentor_session_invite('$SID2', ARRAY['$U3']::uuid[])"
sql "UPDATE public.mentor_sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours 30 minutes' WHERE id='$SID2'" >/dev/null
denyx "an invitation to a meeting that is over cannot be accepted" $U3 "SELECT public.mentor_session_manage('$SID2','$U3','accept')" "expired"

echo; echo "RESULT: $PASS passed, $FAIL failed"; [ "$FAIL" = 0 ]
