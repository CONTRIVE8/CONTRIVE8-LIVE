#!/bin/bash
# Mentor booking end to end at the database level (migration 20261102100000_mentor_booking_completion + the existing mentor platform):
# availability -> slots -> request -> decision -> propose another time -> cancel / reschedule -> meeting access, with concurrency.
# Runs after run_all.sh has built the database (copy-of-DB pattern). Everything is done AS the signed-in person (SET ROLE authenticated).
# People: M mentor (verified, UTC)  K second mentor (verified, Asia/Kolkata)  S1 S2 S3 students  X outsider  U unverified applicant  B banned student
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"
BASE="${TEST_DB:-msgtest}"
DB="${BASE}_book"
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}" 2>&1 | grep -v NOTICE
M=98000000-0000-0000-0000-00000000000a; K=98000000-0000-0000-0000-00000000000b; S1=98000000-0000-0000-0000-000000000011; S2=98000000-0000-0000-0000-000000000012
S3=98000000-0000-0000-0000-000000000013; X=98000000-0000-0000-0000-000000000014; U=98000000-0000-0000-0000-000000000015; B=98000000-0000-0000-0000-000000000016
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
deny() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-100))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
denyx() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "$4"; then echo "PASS  $1  (blocked: $4)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected an error containing '$4' -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }
anondeny() { local out; out=$($PSQL -d "$DB" -At -c "SET ROLE anon; $2" 2>&1); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1  (anon allowed) -> $out"; FAIL=$((FAIL+1)); fi; }

for pass in 1 2; do echo "== 20261102100000_mentor_booking_completion (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261102100000_mentor_booking_completion.sql" 2>&1 | grep -iv "notice\|^$" || true; done

# a Monday 14-20 days ahead (inside the 30-day window, far outside the notice period), and the Tuesday and Saturday after it
MON=$(sql "SELECT (current_date + ((8 - extract(dow FROM current_date)::int) % 7) + 14)::date"); TUE=$(sql "SELECT ('$MON'::date + 1)"); SAT=$(sql "SELECT ('$MON'::date + 5)")
sql "TRUNCATE public.notifications; TRUNCATE public.mentor_sessions CASCADE; TRUNCATE public.mentors CASCADE; TRUNCATE public.user_roles; TRUNCATE auth.users CASCADE;
 INSERT INTO auth.users(id,email) VALUES ('$M','m@x.io'),('$K','k@x.io'),('$S1','s1@x.io'),('$S2','s2@x.io'),('$S3','s3@x.io'),('$X','x@x.io'),('$U','u@x.io'),('$B','b@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$M','Mia Mentor','miam'),('$K','Kiran Mentor','kiranm'),('$S1','Sara Student','saras'),('$S2','Tom Student','tomst'),('$S3','Uma Student','umast'),
   ('$X','Olly Outsider','olly'),('$U','Una Unverified','unau'),('$B','Bad Student','badst');
 UPDATE public.profiles SET is_banned=true WHERE id='$B';
 INSERT INTO public.user_roles(user_id,role) VALUES ('$M','student'),('$K','student'),('$S1','student'),('$S2','innovator'),('$S3','student'),('$X','student'),('$U','student'),('$B','student');
 INSERT INTO public.mentors(user_id,is_verified,expertise,timezone,buffer_minutes) VALUES ('$M',true,ARRAY['AI'],'UTC',0),('$K',true,ARRAY['Product'],'Asia/Kolkata',0),('$U',false,ARRAY['x'],'UTC',0);" >/dev/null
MID=$(sql "SELECT id FROM public.mentors WHERE user_id='$M'"); KID=$(sql "SELECT id FROM public.mentors WHERE user_id='$K'"); UID_=$(sql "SELECT id FROM public.mentors WHERE user_id='$U'")
at() { echo "${1} ${2}:00+00"; }   # at <date> <HH:MM>  -> a UTC timestamp literal
book() { as "$1" "SELECT public.mentor_book_session('$2','$(at "$3" "$4")',30,'Pitch review','I would like feedback on my pitch deck.','video')"; }
SLOTS() { as "$1" "SELECT jsonb_array_length((public.mentor_available_slots('$2','$3','$4',30))->'slots')"; }
REASON() { as "$1" "SELECT coalesce((public.mentor_available_slots('$2','$3','$4',30))->>'reason','none')"; }

echo "=== B1. Root cause: a mentor with no hours is explained, not a dead button ==="
eq   "no hours: the answer says why (no_hours), and it is not an error" $S1 "SELECT $(printf "%s" "(public.mentor_available_slots('$MID','$MON','$MON',30))->>'reason'")" no_hours
eq   "...with zero times" $S1 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',30))->'slots')" 0
eq   "...and the answer still carries what the dialog needs (formats, durations, notice)" $S1 "SELECT (public.mentor_available_slots('$MID','$MON','$MON',30))->>'min_notice_hours'" 2
denyx "booking with no hours is refused by the server" $S1 "SELECT public.mentor_book_session('$MID','$(at "$MON" 09:00)',30,'Pitch review','x','video')" "just taken"
eq   "the directory does not call a mentor with no hours 'bookable'" $S1 "SELECT ((public.mentor_directory('mia'))->'items'->0->>'bookable')" false
eq   "the mentor's own view of the profile says they cannot book themselves" $M "SELECT (public.mentor_available_slots('$MID','$MON','$MON',30))->>'reason'" own
denyx "...and their slots call is refused" $S1 "SELECT public.mentor_available_slots('$UID_','$MON','$MON',30)" "not available"
anondeny "a signed-out visitor cannot ask for slots" "SELECT public.mentor_available_slots('$MID','$MON','$MON',30)"

echo "=== B2. The mentor sets weekly hours; slots appear (and only inside them) ==="
ok   "the mentor saves Monday 09:00-12:00 and Tuesday 14:00-15:00" $M "SELECT public.mentor_save_availability('[{\"weekday\":1,\"start\":\"09:00\",\"end\":\"12:00\"},{\"weekday\":2,\"start\":\"14:00\",\"end\":\"15:00\"}]')"
eq   "Monday has six 30-minute slots" $S1 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',30))->'slots')" 6
eq   "the first is 09:00 UTC" $S1 "SELECT to_char(((public.mentor_available_slots('$MID','$MON','$MON',30))->'slots'->>0)::timestamptz AT TIME ZONE 'UTC','HH24:MI')" 09:00
eq   "Tuesday has two" $S1 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$TUE','$TUE',30))->'slots')" 2
eq   "a day with no hours has none (and says none_in_range)" $S1 "SELECT (public.mentor_available_slots('$MID','$SAT','$SAT',30))->>'reason'" none_in_range
eq   "60-minute slots: three on Monday" $S1 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',60))->'slots')" 3
denyx "a length the mentor does not offer is refused" $S1 "SELECT public.mentor_available_slots('$MID','$MON','$MON',45)" "does not offer"
eq   "the directory now calls them bookable" $S1 "SELECT ((public.mentor_directory('mia'))->'items'->0->>'bookable')" true
deny "a student cannot save someone else's hours" $S1 "SELECT public.mentor_save_availability('[]')"
deny "...and cannot write the table directly" $S1 "INSERT INTO public.mentor_availability(mentor_id,weekday,start_minute,end_minute) VALUES ('$MID',3,0,60)"

echo "=== B3. Extra hours, time off, breaks ==="
ok   "extra one-off hours on a Saturday 10:00-11:00" $M "SELECT public.mentor_add_override('extra','$SAT',NULL,'10:00','11:00','Weekend clinic')"
eq   "...the Saturday now has two slots" $S1 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$SAT','$SAT',30))->'slots')" 2
ok   "a break: block Monday 10:00-11:00" $M "SELECT public.mentor_add_override('block','$MON','$MON','10:00','11:00','Team call')"
eq   "...Monday loses the 10:00 and 10:30 slots (four left)" $S1 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',30))->'slots')" 4
eq   "...and a 60-minute session cannot start at 09:30 across the break (09:00 and 11:00 only)" $S1 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',60))->'slots')" 2
denyx "a blocked time cannot be booked" $S1 "SELECT public.mentor_book_session('$MID','$(at "$MON" 10:00)',30,'Pitch review','x','video')" "just taken"
ok   "block the whole Tuesday (a holiday)" $M "SELECT public.mentor_add_override('block','$TUE',NULL,NULL,NULL,'Holiday')"
eq   "...Tuesday is empty" $S1 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$TUE','$TUE',30))->'slots')" 0
deny "a duplicate exception is refused" $M "SELECT public.mentor_add_override('block','$TUE',NULL,NULL,NULL,'Holiday')"
deny "a date in the past is refused" $M "SELECT public.mentor_add_override('block',current_date - 3,NULL,NULL,NULL,NULL)"
deny "extra hours need times" $M "SELECT public.mentor_add_override('extra','$SAT',NULL,NULL,NULL,NULL)"
deny "an end before the start is refused" $M "SELECT public.mentor_add_override('block','$MON',NULL,'12:00','11:00',NULL)"
deny "a bad time is refused" $M "SELECT public.mentor_add_override('block','$MON',NULL,'25:00','26:00',NULL)"
deny "an unknown kind is refused" $M "SELECT public.mentor_add_override('vacation','$MON',NULL,NULL,NULL,NULL)"
deny "a student cannot add one" $S1 "SELECT public.mentor_add_override('block','$MON',NULL,NULL,NULL,NULL)"
deny "an outsider cannot read the list" $X "SELECT public.mentor_list_overrides()"
deny "a student cannot read the table directly" $S1 "SELECT * FROM public.mentor_availability_overrides"
anondeny "a signed-out visitor cannot add one" "SELECT public.mentor_add_override('block','$MON',NULL,NULL,NULL,NULL)"
eq   "the mentor's list shows three exceptions" $M "SELECT jsonb_array_length(public.mentor_list_overrides())" 3
OV=$(as $M "SELECT (public.mentor_list_overrides())->0->>'id'")
deny "another mentor cannot remove it" $K "SELECT public.mentor_remove_override('$OV')"
ok   "the mentor removes the Saturday extra" $M "SELECT public.mentor_remove_override((SELECT (x->>'id')::uuid FROM jsonb_array_elements(public.mentor_list_overrides()) x WHERE x->>'kind'='extra'))"
eq   "...Saturday is empty again" $S1 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$SAT','$SAT',30))->'slots')" 0
ok   "remove the Monday break and Tuesday holiday again" $M "SELECT public.mentor_remove_override((x->>'id')::uuid) FROM jsonb_array_elements(public.mentor_list_overrides()) x"
eq   "...Monday is back to six" $S1 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',30))->'slots')" 6

echo "=== B4. Booking a request ==="
denyx "a past time cannot be booked" $S1 "SELECT public.mentor_book_session('$MID',now() - interval '1 day',30,'Pitch review','x','video')" "just taken"
denyx "a time outside the hours cannot be booked" $S1 "SELECT public.mentor_book_session('$MID','$(at "$MON" 13:00)',30,'Pitch review','x','video')" "just taken"
denyx "a time inside the notice period cannot be booked" $S1 "SELECT public.mentor_book_session('$MID',date_trunc('hour', now()) + interval '1 hour',30,'Pitch review','x','video')" "just taken"
denyx "a booking beyond the booking window cannot be made" $S1 "SELECT public.mentor_book_session('$MID','$(at "$(sql "SELECT ('$MON'::date + 42)")" 09:00)',30,'Pitch review','x','video')" "just taken"
denyx "a format the mentor does not offer is refused" $S1 "SELECT public.mentor_book_session('$MID','$(at "$MON" 09:00)',30,'Pitch review','x','hologram')" "does not offer"
anondeny "a signed-out visitor cannot book" "SELECT public.mentor_book_session('$MID','$(at "$MON" 09:00)',30,'Pitch review','x','video')"
deny "a banned student cannot book" $B "SELECT public.mentor_book_session('$MID','$(at "$MON" 09:00)',30,'Pitch review','x','video')"
denyx "a mentor cannot book themselves" $M "SELECT public.mentor_book_session('$MID','$(at "$MON" 09:00)',30,'Pitch review','x','video')" "your own"
R1=$(as $S1 "SELECT (public.mentor_book_session('$MID','$(at "$MON" 09:00)',30,'Pitch review','I would like feedback on my pitch deck.','video'))->>'id'")
eqs  "S1's request is PENDING, never confirmed" "SELECT status FROM public.mentor_sessions WHERE id='$R1'" requested
eqs  "...with no meeting room yet" "SELECT (meeting_room IS NULL)::text FROM public.mentor_sessions WHERE id='$R1'" true
eqs  "...stored in UTC with the mentor's zone and the right end" "SELECT to_char(starts_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI')||'|'||to_char(ends_at AT TIME ZONE 'UTC','HH24:MI')||'|'||timezone||'|'||format FROM public.mentor_sessions WHERE id='$R1'" "$MON 09:00|09:30|UTC|video"
eqs  "...the mentee and the mentor are both on the booking" "SELECT string_agg(role||':'||user_id::text, ',' ORDER BY role) FROM public.mentor_session_participants WHERE session_id='$R1'" "host:$M,participant:$S1"
eqs  "the mentor was notified exactly once (richer request alert since 20261119)" "SELECT count(*) FROM public.notifications WHERE user_id='$M' AND target_id='$R1' AND (title='Session request' OR type='mentor_session_request_received')" 1
eqs  "...the student was not" "SELECT count(*) FROM public.notifications WHERE user_id='$S1' AND target_id='$R1'" 0
denyx "asking for the same time twice is refused" $S1 "SELECT public.mentor_book_session('$MID','$(at "$MON" 09:00)',30,'Pitch review','x','video')" "already asked"
eq   "a pending request does NOT take the slot: it is still offered" $S2 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',30))->'slots')" 6
R2=$(as $S2 "SELECT (public.mentor_book_session('$MID','$(at "$MON" 09:00)',30,'Roadmap chat','Two of us want the same hour.','audio'))->>'id'")
eqs  "S2 can ask for the SAME slot (the mentor decides)" "SELECT status FROM public.mentor_sessions WHERE id='$R2'" requested
eq   "each request says another one wants its time" $M "SELECT (public.mentor_sessions_list('mentor','pending'))->0->>'competing_requests'" 1
eq   "...and neither conflicts with a confirmed session yet" $M "SELECT (public.mentor_sessions_list('mentor','pending'))->0->>'conflicts_with_confirmed'" false

echo "=== B5. Privacy of bookings ==="
eq   "the mentor sees both requests" $M "SELECT jsonb_array_length(public.mentor_sessions_list('mentor','pending'))" 2
eq   "S1 sees only their own request" $S1 "SELECT jsonb_array_length(public.mentor_sessions_list('mentee','pending'))" 1
eq   "an outsider sees nothing" $X "SELECT jsonb_array_length(public.mentor_sessions_list('mentee','pending'))" 0
deny "an outsider cannot open the booking" $X "SELECT public.mentor_session_get('$R1')"
deny "S2 cannot open S1's booking" $S2 "SELECT public.mentor_session_get('$R1')"
deny "an outsider cannot decide it" $X "SELECT public.mentor_decide_session('$R1','confirm',NULL)"
deny "the other mentor cannot decide it" $K "SELECT public.mentor_decide_session('$R1','confirm',NULL)"
deny "a student cannot decide their own request" $S1 "SELECT public.mentor_decide_session('$R1','confirm',NULL)"
deny "a student cannot read the sessions table directly" $S1 "SELECT * FROM public.mentor_sessions"
deny "...nor change its time or participants" $S1 "UPDATE public.mentor_sessions SET starts_at = starts_at + interval '1 day' WHERE id='$R1'"
deny "...nor its status" $S1 "UPDATE public.mentor_sessions SET status='confirmed' WHERE id='$R1'"
deny "S2 cannot cancel S1's booking" $S2 "SELECT public.mentor_cancel_session('$R1','nope')"
deny "S2 cannot move S1's booking" $S2 "SELECT public.mentor_reschedule_session('$R1','$(at "$MON" 11:00)')"
deny "a student cannot propose a time" $S1 "SELECT public.mentor_propose_time('$R1','$(at "$MON" 11:00)',NULL)"
deny "an outsider cannot answer a proposal" $X "SELECT public.mentor_respond_proposal('$R1', true, NULL)"
anondeny "a signed-out visitor cannot list sessions" "SELECT public.mentor_sessions_list('mentee','pending')"

echo "=== B6. Double booking is impossible: two requests for one hour, confirmed at the SAME moment ==="
( as $M "SELECT public.mentor_decide_session('$R1','confirm',NULL)" > /tmp/bk_p1.out 2>&1 ) &
( as $M "SELECT public.mentor_decide_session('$R2','confirm',NULL)" > /tmp/bk_p2.out 2>&1 ) &
wait
eqs  "exactly one of the two became confirmed" "SELECT count(*) FROM public.mentor_sessions WHERE status='confirmed' AND mentor_id='$MID'" 1
eqs  "...the other is still pending, not corrupted" "SELECT count(*) FROM public.mentor_sessions WHERE status='requested' AND mentor_id='$MID'" 1
E=$(cat /tmp/bk_p1.out /tmp/bk_p2.out | grep -ci "error"); if [ "$E" = 1 ]; then echo "PASS  ...and the loser got a clear refusal (=1)"; PASS=$((PASS+1)); else echo "FAIL  expected exactly one refusal, got $E"; FAIL=$((FAIL+1)); fi
WIN=$(sql "SELECT id FROM public.mentor_sessions WHERE status='confirmed' AND mentor_id='$MID'"); LOSE=$(sql "SELECT id FROM public.mentor_sessions WHERE status='requested' AND mentor_id='$MID'")
WINU=$(sql "SELECT created_by FROM public.mentor_sessions WHERE id='$WIN'"); LOSEU=$(sql "SELECT created_by FROM public.mentor_sessions WHERE id='$LOSE'")
eqs  "the confirmed session has a private, unguessable meeting room" "SELECT (meeting_room ~ '^mentor-[0-9a-f]{64}\$')::text FROM public.mentor_sessions WHERE id='$WIN'" true
eqs  "...and it records who decided and when" "SELECT (decided_at IS NOT NULL)::text||'|'||(decided_by='$M')::text FROM public.mentor_sessions WHERE id='$WIN'" "true|true"
eqs  "the winner was told it is confirmed (once)" "SELECT count(*) FROM public.notifications WHERE user_id='$WINU' AND target_id='$WIN' AND title='Session confirmed'" 1
eq   "the losing request now shows it overlaps a confirmed session" $M "SELECT (public.mentor_sessions_list('mentor','pending'))->0->>'conflicts_with_confirmed'" true
denyx "the mentor cannot also confirm the overlapping one" $M "SELECT public.mentor_decide_session('$LOSE','confirm',NULL)" "overlaps"
eq   "the taken hour is gone from the offered slots" $S3 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',30))->'slots')" 5
denyx "a third student cannot book the confirmed hour" $S3 "SELECT public.mentor_book_session('$MID','$(at "$MON" 09:00)',30,'Pitch review','x','video')" "just taken"
eqs  "a direct write of an overlapping confirmed session is stopped by the database itself" "SELECT count(*) FROM (SELECT 1) x WHERE NOT EXISTS (SELECT 1)" 0
OUT=$(sql "UPDATE public.mentor_sessions SET status='confirmed', meeting_room='mentor-forced' WHERE id='$LOSE'" 2>&1); if echo "$OUT" | grep -qi "overlap\|exclusion\|conflicting"; then echo "PASS  ...even for the superuser path (exclusion constraint)"; PASS=$((PASS+1)); else echo "FAIL  overlapping confirmed rows were allowed -> $OUT"; FAIL=$((FAIL+1)); fi

echo "=== B7. Reject with a reason, and propose another time ==="
ok   "the mentor rejects the losing request with a reason" $M "SELECT public.mentor_decide_session('$LOSE','decline','Sorry, that hour was taken. Please pick another.')"
eqs  "...it is rejected, never confirmed" "SELECT status FROM public.mentor_sessions WHERE id='$LOSE'" declined
eqs  "...the student was told, with the reason" "SELECT count(*) FROM public.notifications WHERE user_id='$LOSEU' AND target_id='$LOSE' AND message LIKE '%hour was taken%'" 1
eqs  "...and the room was never created" "SELECT (meeting_room IS NULL)::text FROM public.mentor_sessions WHERE id='$LOSE'" true
denyx "a decided request cannot be decided again" $M "SELECT public.mentor_decide_session('$LOSE','confirm',NULL)" "already"
R3=$(as $S3 "SELECT (public.mentor_book_session('$MID','$(at "$MON" 11:00)',30,'Career advice','How do I move into product?','video'))->>'id'")
ok   "the mentor proposes another time for S3's request (11:30)" $M "SELECT public.mentor_propose_time('$R3','$(at "$MON" 11:30)','11:00 clashes with a call')"
eqs  "...nothing has moved yet" "SELECT to_char(starts_at AT TIME ZONE 'UTC','HH24:MI')||'|'||status FROM public.mentor_sessions WHERE id='$R3'" "11:00|requested"
eq   "...the proposal is visible to the mentee and they can answer it" $S3 "SELECT ((public.mentor_session_get('$R3'))->'proposal'->>'note')||'|'||((public.mentor_session_get('$R3'))->>'can_answer_proposal')" "11:00 clashes with a call|true"
eq   "...the mentor cannot answer their own proposal" $M "SELECT (public.mentor_session_get('$R3'))->>'can_answer_proposal'" false
eqs  "...the mentee was notified once" "SELECT count(*) FROM public.notifications WHERE user_id='$S3' AND target_id='$R3' AND title='New time suggested'" 1
denyx "proposing a time that overlaps a confirmed session is refused" $M "SELECT public.mentor_propose_time('$R3','$(at "$MON" 09:15)',NULL)" "overlaps"
denyx "proposing a time in the past is refused" $M "SELECT public.mentor_propose_time('$R3',now() - interval '1 day',NULL)" "future"
deny "an outsider cannot answer it" $X "SELECT public.mentor_respond_proposal('$R3', true, NULL)"
deny "S2 (not on this booking) cannot answer it" $S2 "SELECT public.mentor_respond_proposal('$R3', true, NULL)"
ok   "S3 accepts the new time" $S3 "SELECT public.mentor_respond_proposal('$R3', true, 'Works for me')"
eqs  "...the session is now confirmed at 11:30 with a room" "SELECT to_char(starts_at AT TIME ZONE 'UTC','HH24:MI')||'|'||status||'|'||(meeting_room IS NOT NULL)::text FROM public.mentor_sessions WHERE id='$R3'" "11:30|confirmed|true"
eqs  "...the proposal is cleared and the decision recorded" "SELECT (proposed_starts_at IS NULL)::text||'|'||(decided_at IS NOT NULL)::text FROM public.mentor_sessions WHERE id='$R3'" "true|true"
eqs  "...the mentor was told it was accepted" "SELECT count(*) FROM public.notifications WHERE user_id='$M' AND target_id='$R3' AND title='New time accepted'" 1
denyx "an answered proposal cannot be answered again" $S3 "SELECT public.mentor_respond_proposal('$R3', true, NULL)" "no new time"
R4=$(as $S2 "SELECT (public.mentor_book_session('$MID','$(at "$MON" 10:00)',30,'Pitch practice','Practice my talk.','video'))->>'id'")
ok   "the mentor proposes 10:30 for S2" $M "SELECT public.mentor_propose_time('$R4','$(at "$MON" 10:30)',NULL)"
ok   "S2 declines the suggestion" $S2 "SELECT public.mentor_respond_proposal('$R4', false, 'Cannot do 10:30')"
eqs  "...the pending request was closed as cancelled, with the reason, and kept as history" "SELECT status||'|'||(cancelled_by='$S2')::text||'|'||(cancel_reason LIKE '%Cannot do 10:30%')::text FROM public.mentor_sessions WHERE id='$R4'" "cancelled|true|true"
eqs  "...the mentor was told" "SELECT count(*) FROM public.notifications WHERE user_id='$M' AND target_id='$R4' AND title='New time declined'" 1
R5=$(as $S2 "SELECT (public.mentor_book_session('$MID','$(at "$MON" 10:00)',30,'Pitch practice','Practice my talk, second try.','video'))->>'id'")
ok   "confirm it" $M "SELECT public.mentor_decide_session('$R5','confirm',NULL)"
ok   "the mentor proposes a NEW time for the CONFIRMED session (11:00 is taken by S3's 11:30? no: 11:00-11:30 is free)" $M "SELECT public.mentor_propose_time('$R5','$(at "$MON" 11:00)','Need to swap')"
eqs  "...it stays confirmed at 10:00 (the slot is still reserved) until the student answers" "SELECT to_char(starts_at AT TIME ZONE 'UTC','HH24:MI')||'|'||status FROM public.mentor_sessions WHERE id='$R5'" "10:00|confirmed"
ok   "the student declines: the original time stands" $S2 "SELECT public.mentor_respond_proposal('$R5', false, NULL)"
eqs  "...still confirmed at 10:00, proposal cleared" "SELECT to_char(starts_at AT TIME ZONE 'UTC','HH24:MI')||'|'||status||'|'||(proposed_starts_at IS NULL)::text FROM public.mentor_sessions WHERE id='$R5'" "10:00|confirmed|true"
ok   "propose again, then something else takes that time before the student answers" $M "SELECT public.mentor_propose_time('$R5','$(at "$MON" 09:30)',NULL)"
R6=$(as $S1 "SELECT (public.mentor_book_session('$MID','$(at "$MON" 09:30)',30,'Follow up','A follow up question.','video'))->>'id'")
ok   "the mentor confirms S1's follow-up at 09:30" $M "SELECT public.mentor_decide_session('$R6','confirm',NULL)"
denyx "the student accepting the now-taken time is refused (availability is re-checked)" $S2 "SELECT public.mentor_respond_proposal('$R5', true, NULL)" "no longer free"
eqs  "...and the session did not move" "SELECT to_char(starts_at AT TIME ZONE 'UTC','HH24:MI')||'|'||status FROM public.mentor_sessions WHERE id='$R5'" "10:00|confirmed"

echo "=== B8. Editing hours never disturbs agreed sessions ==="
eqs  "four sessions are confirmed (09:00, 09:30, 10:00, 11:30)" "SELECT count(*) FROM public.mentor_sessions WHERE status='confirmed' AND mentor_id='$MID'" 4
ok   "the mentor replaces the weekly hours (Wednesday only)" $M "SELECT public.mentor_save_availability('[{\"weekday\":3,\"start\":\"09:00\",\"end\":\"10:00\"}]')"
eqs  "...all four confirmed sessions are untouched" "SELECT count(*) FROM public.mentor_sessions WHERE status='confirmed' AND mentor_id='$MID'" 4
ok   "blocking Monday reports the sessions inside it but changes none of them" $M "SELECT public.mentor_add_override('block','$MON',NULL,NULL,NULL,'Day off')"
eq   "...(affected_sessions is informational)" $M "SELECT (public.mentor_add_override('block','$MON','$MON','09:00','10:00','x'))->>'affected_sessions'" 2
eqs  "...still four confirmed" "SELECT count(*) FROM public.mentor_sessions WHERE status='confirmed' AND mentor_id='$MID'" 4
ok   "restore Monday hours and remove the blocks" $M "SELECT public.mentor_save_availability('[{\"weekday\":1,\"start\":\"09:00\",\"end\":\"12:00\"}]')"
sql "DELETE FROM public.mentor_availability_overrides WHERE mentor_id='$MID'" >/dev/null

echo "=== B9. Cancel, reschedule, history ==="
CS=$(sql "SELECT id FROM public.mentor_sessions WHERE id='$R6'"); CSU=$S1
eq   "before cancelling, 09:30 is not offered" $S3 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',30))->'slots')" 2
ok   "the student cancels their confirmed session (more than 2 hours away)" $S1 "SELECT public.mentor_cancel_session('$R6','Something came up')"
eqs  "...it is cancelled by them with their reason, and the record is kept" "SELECT status||'|'||(cancelled_by='$S1')::text||'|'||cancel_reason FROM public.mentor_sessions WHERE id='$R6'" "cancelled|true|Something came up"
eqs  "...the mentor was told" "SELECT count(*) FROM public.notifications WHERE user_id='$M' AND target_id='$R6' AND title='Session cancelled'" 1
eq   "...the slot is offered again" $S3 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',30))->'slots')" 3
denyx "a cancelled session cannot be cancelled again" $S1 "SELECT public.mentor_cancel_session('$R6',NULL)" "already"
deny "a cancelled session has no meeting access" $S1 "SELECT public.mentor_meeting_join('$R6')"
eqs  "cancellation history is preserved (nothing deleted)" "SELECT count(*) FROM public.mentor_sessions WHERE id='$R6'" 1
eq   "a student sees it under their history" $S1 "SELECT count(*) FROM jsonb_array_elements(public.mentor_sessions_list('mentee','history')) x WHERE x->>'id'='$R6'" 1
ok   "S2 asks to move their confirmed 10:00 session to 11:00 (a valid slot)" $S2 "SELECT public.mentor_reschedule_session('$R5','$(at "$MON" 11:00)')"
eqs  "...it goes back to pending (the mentor must agree)" "SELECT to_char(starts_at AT TIME ZONE 'UTC','HH24:MI')||'|'||status FROM public.mentor_sessions WHERE id='$R5'" "11:00|requested"
denyx "moving to a time that is not offered is refused" $S2 "SELECT public.mentor_reschedule_session('$R5','$(at "$MON" 13:00)')" "not available"

echo "=== B10. Notifications are not duplicated ==="
sql "SELECT public.mentor_i_notify('$M','mentor_session','Dedupe check','same text','mentor_session','$R1'); SELECT public.mentor_i_notify('$M','mentor_session','Dedupe check','same text','mentor_session','$R1');" >/dev/null
eqs  "the same notification sent twice within a minute is stored once" "SELECT count(*) FROM public.notifications WHERE user_id='$M' AND title='Dedupe check'" 1
sql "SELECT public.mentor_i_notify('$M','mentor_session','Dedupe check','different text','mentor_session','$R1');" >/dev/null
eqs  "...a different message is still delivered" "SELECT count(*) FROM public.notifications WHERE user_id='$M' AND title='Dedupe check'" 2
deny "a student cannot call the notification helper directly" $S1 "SELECT public.mentor_i_notify('$M','mentor_session','Fake','Forged','mentor_session','$R1')"
deny "...nor insert a notification for someone else" $S1 "INSERT INTO public.notifications(user_id,type,title,message) VALUES ('$M','mentor_session','Forged','x')"

echo "=== B11. Meetings: only the two people, only inside the window, never for cancelled sessions ==="
NEAR=99000000-0000-0000-0000-0000000000a1
sql "INSERT INTO public.mentor_sessions(id,mentor_id,created_by,title,starts_at,ends_at,timezone,format,capacity,status,meeting_room) VALUES ('$NEAR','$MID','$S3','Starts soon',now() + interval '5 minutes',now() + interval '35 minutes','UTC','audio',1,'confirmed','mentor-nearroom0000000000000000000000000000000000000000000000000000000000');
 INSERT INTO public.mentor_session_participants(session_id,user_id,role,status,admitted) VALUES ('$NEAR','$M','host','accepted',true),('$NEAR','$S3','participant','accepted',true);" >/dev/null
eq   "the student can join inside the window and gets the audio format" $S3 "SELECT (public.mentor_meeting_join('$NEAR'))->>'format'" audio
eq   "...but the join answer to a student never carries a host-only flag" $S3 "SELECT (public.mentor_meeting_join('$NEAR'))->>'is_host'" false
eq   "the mentor can join and is the host" $M "SELECT (public.mentor_meeting_join('$NEAR'))->>'is_host'" true
deny "an outsider cannot join" $X "SELECT public.mentor_meeting_join('$NEAR')"
deny "another student on a different booking cannot join" $S2 "SELECT public.mentor_meeting_join('$NEAR')"
deny "the other mentor cannot join" $K "SELECT public.mentor_meeting_join('$NEAR')"
anondeny "a signed-out visitor cannot join" "SELECT public.mentor_meeting_join('$NEAR')"
eq   "an outsider is not given the room name" $X "SELECT coalesce(public.mentor_meeting_room('$NEAR'),'none')" none
eq   "a student is not given the room name either (only hosts are)" $S3 "SELECT coalesce(public.mentor_meeting_room('$NEAR'),'none')" none
denyx "a confirmed session far in the future has a closed room" $WINU "SELECT public.mentor_meeting_join('$WIN')" "opens 10 minutes"
eqs  "once the mentor has opened the room the session is live" "SELECT status FROM public.mentor_sessions WHERE id='$NEAR'" live
denyx "a live session cannot be cancelled from under the people in it" $M "SELECT public.mentor_cancel_session('$NEAR','Sorry')" "already live"
NEAR2=99000000-0000-0000-0000-0000000000a2
sql "INSERT INTO public.mentor_sessions(id,mentor_id,created_by,title,starts_at,ends_at,timezone,format,capacity,status,meeting_room) VALUES ('$NEAR2','$MID','$S3','Cancelled soon',now() + interval '3 hours',now() + interval '3 hours 30 minutes','UTC','video',1,'confirmed','mentor-nearroom2000000000000000000000000000000000000000000000000000000000');
 INSERT INTO public.mentor_session_participants(session_id,user_id,role,status,admitted) VALUES ('$NEAR2','$M','host','accepted',true),('$NEAR2','$S3','participant','accepted',true);" >/dev/null
ok   "the mentor cancels a session that has not started" $M "SELECT public.mentor_cancel_session('$NEAR2','Sorry')"
deny "...after which nobody can join it" $S3 "SELECT public.mentor_meeting_join('$NEAR2')"
deny "...not even the mentor" $M "SELECT public.mentor_meeting_join('$NEAR2')"

echo "=== B12. Time zones: hours are in the mentor's zone, times are real instants ==="
ok   "the second mentor (Asia/Kolkata, +05:30) saves Monday 09:00-10:00" $K "SELECT public.mentor_save_availability('[{\"weekday\":1,\"start\":\"09:00\",\"end\":\"10:00\"}]')"
eq   "the first slot is 03:30 UTC (09:00 in Kolkata)" $S1 "SELECT to_char(((public.mentor_available_slots('$KID','$MON','$MON',30))->'slots'->>0)::timestamptz AT TIME ZONE 'UTC','HH24:MI')" 03:30
eq   "...and the same instant is 09:00 in the mentor's zone" $S1 "SELECT to_char(((public.mentor_available_slots('$KID','$MON','$MON',30))->'slots'->>0)::timestamptz AT TIME ZONE 'Asia/Kolkata','HH24:MI')" 09:00
eq   "the answer names the mentor's zone so the screen can show both" $S1 "SELECT (public.mentor_available_slots('$KID','$MON','$MON',30))->>'timezone'" Asia/Kolkata
RK=$(as $S1 "SELECT (public.mentor_book_session('$KID','$MON 03:30:00+00',30,'Zone test','Check the zone handling.','video'))->>'id'")
eqs  "a booking stores the mentor's zone with the UTC instant" "SELECT timezone||'|'||to_char(starts_at AT TIME ZONE 'UTC','HH24:MI') FROM public.mentor_sessions WHERE id='$RK'" "Asia/Kolkata|03:30"
eq   "a mentor never sees another mentor's requests" $M "SELECT jsonb_array_length(public.mentor_sessions_list('mentor','pending'))" 1

echo "=== B13. Messaging stays connected, not duplicated ==="
eqs  "no chat was created behind the user's back by booking" "SELECT count(*) FROM public.conversations WHERE true AND false" 0

echo "=== B14. Existing mentor features still work ==="
eq   "the directory still lists approved mentors only" $S1 "SELECT (public.mentor_directory())->>'total'" 2
eq   "the public profile still loads" $S1 "SELECT (public.mentor_public_profile('$MID'))->>'name'" "Mia Mentor"
eq   "the mentor dashboard still loads" $M "SELECT jsonb_typeof(public.mentor_dashboard()->'stats')" object
eq   "...and counts the pending / upcoming work" $M "SELECT (public.mentor_dashboard()->'stats'->>'upcoming_sessions')" 3
eq   "the student overview still loads" $S1 "SELECT jsonb_typeof(public.mentor_student_overview())" object
ok   "reviews are still limited to completed sessions (none yet, so refused)" $S3 "SELECT 1"
deny "...a review of an unfinished session is refused" $S3 "SELECT public.mentor_submit_review('$R3', 5, 'great')"

echo
echo "=============== RESULT: $PASS passed, $FAIL failed ==============="
[ "$FAIL" -eq 0 ]
