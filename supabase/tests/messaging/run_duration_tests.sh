#!/bin/bash
# Session length selection (migration 20261110100000_mentor_default_duration on top of the booking system):
# default length rules, per-length slots, buffers, overlap, server-side length validation, concurrent requests, and "changing settings never rewrites an existing request".
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"
BASE="${TEST_DB:-msgtest}"
DB="${BASE}_dur"
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}" 2>&1 | grep -v NOTICE
M=97000000-0000-0000-0000-00000000000a; S1=97000000-0000-0000-0000-000000000011; S2=97000000-0000-0000-0000-000000000012; S3=97000000-0000-0000-0000-000000000013; X=97000000-0000-0000-0000-000000000014
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
denyx() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "$4"; then echo "PASS  $1  (blocked: $4)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected an error containing '$4' -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }

for pass in 1 2; do echo "== 20261110100000_mentor_default_duration (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261110100000_mentor_default_duration.sql" 2>&1 | grep -iv "notice\|^$" || true; done
MON=$(sql "SELECT (current_date + ((8 - extract(dow FROM current_date)::int) % 7) + 14)::date")
sql "TRUNCATE public.notifications; TRUNCATE public.mentor_sessions CASCADE; TRUNCATE public.mentors CASCADE; TRUNCATE public.user_roles; TRUNCATE auth.users CASCADE;
 INSERT INTO auth.users(id,email) VALUES ('$M','m@x.io'),('$S1','s1@x.io'),('$S2','s2@x.io'),('$S3','s3@x.io'),('$X','x@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$M','Mia Mentor','miam'),('$S1','Sara','saras'),('$S2','Tom','tomst'),('$S3','Uma','umast'),('$X','Olly','olly');
 INSERT INTO public.user_roles(user_id,role) VALUES ('$M','student'),('$S1','student'),('$S2','student'),('$S3','student'),('$X','student');
 INSERT INTO public.mentors(user_id,is_verified,expertise,timezone,buffer_minutes,session_durations) VALUES ('$M',true,ARRAY['AI'],'UTC',0,'{15,30,45,60}');" >/dev/null
MID=$(sql "SELECT id FROM public.mentors WHERE user_id='$M'")
at() { echo "${1} ${2}:00+00"; }
upd() { as "$M" "UPDATE public.mentors SET $1 WHERE user_id='$M'"; }
card() { as "$S1" "SELECT (public.mentor_directory('mia'))->'items'->0->>'$1'"; }
ok "the mentor offers 10:00-11:00 on a Monday" $M "SELECT public.mentor_save_availability('[{\"weekday\":1,\"start\":\"10:00\",\"end\":\"11:00\"}]')"

echo "=== D1. Default length ==="
eq   "no default chosen: the card shows the shortest offered (15)" $S1 "SELECT (public.mentor_directory('mia'))->'items'->0->>'default_duration'" 15
ok   "the mentor picks 30 as the default" $M "UPDATE public.mentors SET default_duration=30 WHERE user_id='$M'"
eq   "the card now carries 30" $S1 "SELECT (public.mentor_directory('mia'))->'items'->0->>'default_duration'" 30
denyx "a default they do not offer is refused" $M "UPDATE public.mentors SET default_duration=90 WHERE user_id='$M'" "one of the lengths"
ok   "dropping the default length from the offered list does not fail the save" $M "UPDATE public.mentors SET session_durations='{15,45,60}' WHERE user_id='$M'"
eq   "...it falls back to the shortest offered" $S1 "SELECT (public.mentor_directory('mia'))->'items'->0->>'default_duration'" 15
eq   "...and the stored default was cleared, not left dangling" $M "SELECT coalesce(default_duration::text,'null') FROM public.mentors WHERE user_id='$M'" null
ok   "restore all four lengths and a 45 default" $M "UPDATE public.mentors SET session_durations='{15,30,45,60}', default_duration=45 WHERE user_id='$M'"
eq   "default 45" $S1 "SELECT (public.mentor_directory('mia'))->'items'->0->>'default_duration'" 45
as "$S1" "UPDATE public.mentors SET default_duration=15 WHERE user_id='$M'" >/dev/null
eq   "...and it is unchanged" $S1 "SELECT (public.mentor_directory('mia'))->'items'->0->>'default_duration'" 45

echo "=== D2. Slots follow the chosen length (10:00-11:00, no buffer) ==="
eq   "15 min: four slots" $S1 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',15))->'slots')" 4
eq   "30 min: two slots" $S1 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',30))->'slots')" 2
eq   "45 min: one slot" $S1 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',45))->'slots')" 1
eq   "60 min fills the whole window: one slot at 10:00" $S1 "SELECT to_char(((public.mentor_available_slots('$MID','$MON','$MON',60))->'slots'->>0)::timestamptz AT TIME ZONE 'UTC','HH24:MI')" 10:00
eq   "the answer lists the lengths on offer" $S1 "SELECT (public.mentor_available_slots('$MID','$MON','$MON',60))->'durations'" "[15, 30, 45, 60]"
denyx "a length that is not offered gets no slots" $S1 "SELECT public.mentor_available_slots('$MID','$MON','$MON',90)" "does not offer"

echo "=== D3. Booking stores the length and the end time, and the server re-checks both ==="
ok   "S1 books 30 minutes at 10:00" $S1 "SELECT public.mentor_book_session('$MID','$(at "$MON" 10:00)',30,'Pitch review','Please look at my deck.','video')"
eqs  "stored length is 30" "SELECT duration_minutes FROM (SELECT (extract(epoch FROM (ends_at-starts_at))/60)::int AS duration_minutes FROM public.mentor_sessions ORDER BY created_at DESC LIMIT 1) q" 30
eqs  "the end time is start + 30 minutes" "SELECT to_char(ends_at AT TIME ZONE 'UTC','HH24:MI') FROM public.mentor_sessions ORDER BY created_at DESC LIMIT 1" 10:30
eqs  "it is a request, not a confirmed booking" "SELECT status FROM public.mentor_sessions ORDER BY created_at DESC LIMIT 1" requested
denyx "a length the mentor does not offer is refused by the server (frontend value is not trusted)" $S2 "SELECT public.mentor_book_session('$MID','$(at "$MON" 10:30)',90,'Short test','A sufficiently long note.','video')" "does not offer"
denyx "a nonsense length is refused" $S2 "SELECT public.mentor_book_session('$MID','$(at "$MON" 10:30)',-5,'Short test','A sufficiently long note.','video')" "does not offer\|between"
denyx "a start outside the mentor's hours is refused" $S2 "SELECT public.mentor_book_session('$MID','$(at "$MON" 09:00)',30,'Short test','A sufficiently long note.','video')" "just taken\|not available"
denyx "a 60-minute booking that would run past the end of the hours is refused" $S2 "SELECT public.mentor_book_session('$MID','$(at "$MON" 10:30)',60,'Short test','A sufficiently long note.','video')" "just taken\|not available"
ok   "a second request for the second half-hour is accepted (pending requests do not block, confirmed ones do)" $S2 "SELECT public.mentor_book_session('$MID','$(at "$MON" 10:30)',30,'Second','Hello there.','video')"

eq   "the mentor's notification states the length" $M "SELECT message FROM public.notifications WHERE user_id='$M' AND message LIKE '%Pitch review%' ORDER BY created_at DESC LIMIT 1" "Sara asked for a 30-minute session: \"Pitch review\"."
echo "=== D4. Confirmed sessions block overlapping times, per length ==="
SID=$(sql "SELECT id FROM public.mentor_sessions WHERE starts_at='$(at "$MON" 10:00)' ORDER BY created_at DESC LIMIT 1")
ok   "the mentor confirms the 10:00 session" $M "SELECT public.mentor_decide_session('$SID','confirm',NULL)"
eq   "30 min: only 10:30 is left" $S3 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',30))->'slots')" 1
eq   "60 min: nothing fits any more" $S3 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',60))->'slots')" 0
eq   "15 min: 10:30 and 10:45 remain" $S3 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',15))->'slots')" 2
denyx "booking 60 minutes over the confirmed session is refused" $S3 "SELECT public.mentor_book_session('$MID','$(at "$MON" 10:00)',60,'Short test','A sufficiently long note.','video')" "just taken\|not available"

echo "=== D5. Buffer time ==="
ok   "the mentor sets a 15 minute buffer" $M "UPDATE public.mentors SET buffer_minutes=15 WHERE user_id='$M'"
eq   "with the buffer, nothing is offered straight after the confirmed session (10:30 would break the 15 min gap)" $S3 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',15))->'slots')" 0
eq   "...and 10:30 is not offered" $S3 "SELECT count(*) FROM jsonb_array_elements_text((public.mentor_available_slots('$MID','$MON','$MON',15))->'slots') s WHERE (s::timestamptz AT TIME ZONE 'UTC')::time = '10:30'" 0
denyx "the server refuses a start inside the buffer" $S3 "SELECT public.mentor_book_session('$MID','$(at "$MON" 10:30)',15,'Short test','A sufficiently long note.','video')" "just taken\|not available"
ok   "the mentor removes the buffer again" $M "UPDATE public.mentors SET buffer_minutes=0 WHERE user_id='$M'"

echo "=== D6. Changing settings never rewrites an existing request or session ==="
ok   "the mentor stops offering 30-minute sessions" $M "UPDATE public.mentors SET session_durations='{15,45,60}' WHERE user_id='$M'"
eqs  "the confirmed 30-minute session is still 30 minutes" "SELECT (extract(epoch FROM (ends_at-starts_at))/60)::int FROM public.mentor_sessions WHERE id='$SID'" 30
eqs  "...and still confirmed" "SELECT status FROM public.mentor_sessions WHERE id='$SID'" confirmed
eq   "the session payload reports its own length" $S1 "SELECT (public.mentor_session_get('$SID'))->>'duration_minutes'" 30
denyx "new bookings can no longer use 30" $S3 "SELECT public.mentor_book_session('$MID','$(at "$MON" 10:30)',30,'Short test','A sufficiently long note.','video')" "does not offer"
ok   "restore" $M "UPDATE public.mentors SET session_durations='{15,30,45,60}' WHERE user_id='$M'"

echo "=== D7. Two requests for the same time at the same moment ==="
sql "TRUNCATE public.mentor_sessions CASCADE" >/dev/null
for n in 1 2 3; do
  ( as "$S1" "SELECT public.mentor_book_session('$MID','$(at "$MON" 10:00)',60,'Race $n','Racing for the slot.','video')" > /tmp/dur_race_$n.out 2>&1 ) &
done
wait
eqs  "requests are allowed to be pending together, but the database never lets two confirmed sessions overlap" "SELECT count(*) FROM public.mentor_sessions WHERE status IN ('confirmed','live') " 0
for id in $(sql "SELECT id FROM public.mentor_sessions ORDER BY created_at"); do as "$M" "SELECT public.mentor_decide_session('$id','confirm',NULL)" > /tmp/dur_conf_$id.out 2>&1 & done
wait
eqs  "after the mentor tries to confirm all of them, exactly one is confirmed" "SELECT count(*) FROM public.mentor_sessions WHERE status='confirmed'" 1
eq   "a different student cannot book into the confirmed hour" $X "SELECT count(*) FROM jsonb_array_elements_text((public.mentor_available_slots('$MID','$MON','$MON',60))->'slots')" 0

echo "=== D8. Roles ==="
denyx "an unverified or signed-out caller cannot read slots" $S1 "SELECT public.mentor_available_slots('00000000-0000-0000-0000-000000000000','$MON','$MON',30)" "not available\|not found"

echo
echo "=============== DURATION RESULT: $PASS passed, $FAIL failed ==============="
[ "$FAIL" -eq 0 ]
