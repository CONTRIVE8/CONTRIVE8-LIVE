#!/bin/bash
# Persistent mentor availability + request alerts (migration 20261119100000), on top of the booking/duration migrations.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"
BASE="${TEST_DB:-msgtest}"
DB="${BASE}_alerts"
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}" 2>&1 | grep -v NOTICE
M=98000000-0000-0000-0000-00000000000a; M2=98000000-0000-0000-0000-00000000000b; S1=98000000-0000-0000-0000-000000000011; S2=98000000-0000-0000-0000-000000000012; X=98000000-0000-0000-0000-000000000014
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
denyx() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "$4"; then echo "PASS  $1  (blocked: $4)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected an error containing '$4' -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }

for pass in 1 2; do echo "== 20261119100000_mentor_availability_and_request_alerts (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261119100000_mentor_availability_and_request_alerts.sql" 2>&1 | grep -iv "notice\|^$" || true; done
MON=$(sql "SELECT (current_date + ((8 - extract(dow FROM current_date)::int) % 7) + 14)::date")
sql "TRUNCATE public.notifications; TRUNCATE public.mentor_sessions CASCADE; TRUNCATE public.mentors CASCADE; TRUNCATE public.user_roles; TRUNCATE auth.users CASCADE;
 INSERT INTO auth.users(id,email) VALUES ('$M','m@x.io'),('$M2','m2@x.io'),('$S1','s1@x.io'),('$S2','s2@x.io'),('$X','x@x.io');
 INSERT INTO public.profiles(id,full_name,username,avatar_url) VALUES ('$M','Mia Mentor','miam',NULL),('$M2','Max Mentor','maxm',NULL),('$S1','Aditya Pandey','aditya','https://img.example/a.png'),('$S2','Tom','tomst',NULL),('$X','Olly','olly',NULL);
 INSERT INTO public.user_roles(user_id,role) VALUES ('$M','student'),('$M2','student'),('$S1','student'),('$S2','student'),('$X','student');
 INSERT INTO public.mentors(user_id,is_verified,expertise,timezone,buffer_minutes,session_durations,accepts_guidance,availability) VALUES ('$M',true,ARRAY['AI'],'UTC',0,'{15,30,45,60}',true,'available'),('$M2',true,ARRAY['AI'],'UTC',0,'{15,30}',true,'available');" >/dev/null
MID=$(sql "SELECT id FROM public.mentors WHERE user_id='$M'"); MID2=$(sql "SELECT id FROM public.mentors WHERE user_id='$M2'")
at() { echo "${1} ${2}:00+00"; }
HRS="[{\"weekday\":1,\"start\":\"10:00\",\"end\":\"12:00\"}]"
ok "mentor 1 sets weekly hours" $M "SELECT public.mentor_save_availability('$HRS')"
ok "mentor 2 sets weekly hours" $M2 "SELECT public.mentor_save_availability('$HRS')"

echo "=== A. Persistent status ==="
sql "ALTER TABLE public.mentors DISABLE TRIGGER USER; UPDATE public.mentors SET availability='busy' WHERE user_id='$M'; ALTER TABLE public.mentors ENABLE TRIGGER USER" >/dev/null
$PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261119100000_mentor_availability_and_request_alerts.sql" 2>&1 | grep -iv "notice\|^$" || true
eqs "a legacy 'busy' mentor is migrated to available (it was already bookable)" "SELECT availability FROM public.mentors WHERE user_id='$M'" available
eqs "only the two statuses remain" "SELECT count(*) FROM public.mentors WHERE availability NOT IN ('available','unavailable')" 0
denyx "a third status is refused" $M "SELECT public.mentor_set_availability_status('busy')" "Available or Unavailable"
denyx "a null status is refused" $M "SELECT public.mentor_set_availability_status(NULL)" "Available or Unavailable"
denyx "the direct column write is closed (a settings save can never carry a stale status)" $M "UPDATE public.mentors SET availability='unavailable' WHERE user_id='$M'" "permission denied"
denyx "a non-mentor cannot call the status function" $X "SELECT public.mentor_set_availability_status('unavailable')" "mentor"
eq  "a mentor can read the status" $M "SELECT (public.mentor_availability_status())->>'availability'" available
ok  "a normal settings save leaves the status alone" $M "UPDATE public.mentors SET bio='Hello there' WHERE user_id='$M'"
eq  "...still available" $M "SELECT (public.mentor_availability_status())->>'availability'" available
eqs "no scheduled job or cron touches availability" "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND pg_get_functiondef(p.oid) ~* 'UPDATE public.mentors SET availability' AND p.prokind='f' AND p.proname NOT IN ('mentor_set_availability_status')" 0

echo "=== B. Available: students can book inside the weekly hours ==="
eq "the card shows the mentor as bookable" $S1 "SELECT (public.mentor_directory('mia'))->'items'->0->>'bookable'" true
eq "slots exist inside the hours" $S1 "SELECT (jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',30))->'slots') > 0)::text" true
ok "S1 requests a 30-minute session" $S1 "SELECT public.mentor_book_session('$MID','$(at "$MON" 10:00)',30,'Pitch review','Please look at my deck.','video')"
denyx "Available does not override the weekly hours (outside = refused)" $S2 "SELECT public.mentor_book_session('$MID','$(at "$MON" 07:00)',30,'Early call','A sufficiently long note.','video')" "just taken\|not available"

echo "=== C. Request alert ==="
eqs "exactly one alert for the mentor" "SELECT count(*) FROM public.notifications WHERE user_id='$M' AND type='mentor_session_request_received'" 1
eqs "no second plain 'Session request' alert" "SELECT count(*) FROM public.notifications WHERE user_id='$M' AND title='Session request'" 0
eqs "message names the student and the length" "SELECT message FROM public.notifications WHERE user_id='$M' AND type='mentor_session_request_received'" "Aditya Pandey has requested a 30-minute mentoring session with you."
eqs "payload carries student, username, avatar, time, duration, format, request id" "SELECT (data->'student'->>'name')||'|'||(data->'student'->>'username')||'|'||(data->'student'->>'avatar_url')||'|'||(data->>'duration_minutes')||'|'||(data->>'format')||'|'||(data->>'session_id' = target_id::text)::text FROM public.notifications WHERE user_id='$M' AND type='mentor_session_request_received'" "Aditya Pandey|aditya|https://img.example/a.png|30|video|true"
eqs "the student gets no such alert" "SELECT count(*) FROM public.notifications WHERE user_id='$S1' AND type='mentor_session_request_received'" 0
eqs "another mentor gets none (recipient isolation)" "SELECT count(*) FROM public.notifications WHERE user_id='$M2'" 0
eq  "the mentor sees it" $M "SELECT count(*) FROM public.notifications WHERE type='mentor_session_request_received'" 1
eq  "other users cannot read it (RLS)" $S2 "SELECT count(*) FROM public.notifications WHERE type='mentor_session_request_received'" 0
eq  "the badge counts it as pending + unread" $M "SELECT (public.mentor_request_badge())->>'pending_unread'" 1
eq  "...and as pending" $M "SELECT (public.mentor_request_badge())->>'pending'" 1
eq  "a mentor with no requests has a zero badge" $M2 "SELECT (public.mentor_request_badge())->>'pending_unread'" 0
ok  "a second student requests" $S2 "SELECT public.mentor_book_session('$MID','$(at "$MON" 10:30)',30,'Second ask','A sufficiently long note.','video')"
eq  "badge is now 2" $M "SELECT (public.mentor_request_badge())->>'pending_unread'" 2
ok  "S1 requests a second slot (the same student more than once)" $S1 "SELECT public.mentor_book_session('$MID','$(at "$MON" 11:00)',30,'Follow-up','A sufficiently long note.','video')"
eq  "badge is now 3 (one alert per request)" $M "SELECT (public.mentor_request_badge())->>'pending_unread'" 3
SID1=$(sql "SELECT id FROM public.mentor_sessions WHERE title='Pitch review'")
sql "INSERT INTO public.notifications (user_id, actor_id, type, title, message, target_type, target_id, data, dedupe_key) VALUES ('$M','$S1','mentor_session_request_received','x','x','mentor_request','$SID1','{}','mentor_request:$SID1') ON CONFLICT DO NOTHING" >/dev/null
eqs "re-creating an alert for the same request is idempotent" "SELECT count(*) FROM public.notifications WHERE user_id='$M' AND target_id='$SID1' AND type='mentor_session_request_received'" 1
denyx "a client cannot forge an alert for someone else" $S2 "INSERT INTO public.notifications (user_id, actor_id, type, title, message) VALUES ('$M','$X','mentor_session_request_received','Fake','Fake')" "row-level security\|violates"
denyx "a recipient cannot edit alert content" $M "UPDATE public.notifications SET data='{}' WHERE type='mentor_session_request_received'" "Only the read state"

echo "=== D. Opening requests marks alerts read; requests stay pending ==="
eq  "opening ONE request marks one alert read" $M "SELECT public.mentor_mark_requests_seen('$SID1')" 1
eq  "badge drops to 2" $M "SELECT (public.mentor_request_badge())->>'pending_unread'" 2
eq  "...but the request is still pending (total pending 3)" $M "SELECT (public.mentor_request_badge())->>'pending'" 3
eqs "...and its status is unchanged" "SELECT status FROM public.mentor_sessions WHERE id='$SID1'" requested
eq  "opening the page marks the rest read" $M "SELECT public.mentor_mark_requests_seen()" 2
eq  "badge is 0" $M "SELECT (public.mentor_request_badge())->>'pending_unread'" 0
eq  "...pending is still 3" $M "SELECT (public.mentor_request_badge())->>'pending'" 3
eqs "history is never deleted" "SELECT count(*) FROM public.notifications WHERE user_id='$M' AND type='mentor_session_request_received'" 3
eq  "a stranger's call marks nothing of the mentor's" $S2 "SELECT public.mentor_mark_requests_seen()" 0

echo "=== E. Lifecycle ==="
ok  "the mentor declines the first request" $M "SELECT public.mentor_decide_session('$SID1','decline','Not a fit')"
eq  "pending falls to 2" $M "SELECT (public.mentor_request_badge())->>'pending'" 2
eqs "the student is told" "SELECT count(*) FROM public.notifications WHERE user_id='$S1' AND target_id='$SID1'" 1
eqs "the mentor's alert history is kept" "SELECT count(*) FROM public.notifications WHERE user_id='$M' AND target_id='$SID1'" 1
SID2=$(sql "SELECT id FROM public.mentor_sessions WHERE title='Second ask'")
ok  "the student withdraws before it was answered" $S2 "SELECT public.mentor_cancel_session('$SID2','changed my mind')"
eq  "the withdrawn request leaves the pending count" $M "SELECT (public.mentor_request_badge())->>'pending'" 1
eqs "the mentor is told it was withdrawn" "SELECT count(*) FROM public.notifications WHERE user_id='$M' AND target_id='$SID2' AND type<>'mentor_session_request_received'" 1
eqs "the original alert is still in history" "SELECT count(*) FROM public.notifications WHERE user_id='$M' AND target_id='$SID2' AND type='mentor_session_request_received'" 1
sql "UPDATE public.notifications SET is_read=false WHERE user_id='$M'" >/dev/null
eq  "an unread alert for a withdrawn request is not counted" $M "SELECT (public.mentor_request_badge())->>'pending_unread'" 1

echo "=== F. Unavailable: blocks new requests, keeps existing sessions ==="
SID3=$(sql "SELECT id FROM public.mentor_sessions WHERE title='Follow-up'")
ok  "the mentor accepts the follow-up first" $M "SELECT public.mentor_decide_session('$SID3','confirm',NULL)"
denyx "a confirmed slot still blocks a new request (booking conflicts keep working)" $S2 "SELECT public.mentor_book_session('$MID','$(at "$MON" 11:00)',30,'Clash','A sufficiently long note.','video')" "just taken\|not available"
ok  "mentor sets Unavailable" $M "SELECT public.mentor_set_availability_status('unavailable')"
eq  "status saved with a timestamp" $M "SELECT ((public.mentor_availability_status())->>'availability')||'|'||((public.mentor_availability_status())->>'updated_at' IS NOT NULL)::text" "unavailable|true"
eq  "the card says it is not bookable" $S2 "SELECT (public.mentor_directory('mia'))->'items'->0->>'bookable'" false
eq  "no slots are offered" $S2 "SELECT coalesce(jsonb_array_length((public.mentor_available_slots('$MID','$MON','$MON',30))->'slots'),0)" 0
denyx "a new booking is refused by the server (direct API call)" $S2 "SELECT public.mentor_book_session('$MID','$(at "$MON" 11:30)',30,'Late ask','A sufficiently long note.','video')" "unavailable"
denyx "a new guidance request is refused too" $S2 "SELECT public.mentor_create_request('$MID','guidance','A question here','Could you help me with this please?')" "not accepting new requests"
eqs "the accepted session is untouched" "SELECT status FROM public.mentor_sessions WHERE id='$SID3'" confirmed
eq  "...and still listed for the student" $S1 "SELECT count(*) FROM jsonb_array_elements(public.mentor_sessions_list('mentee','upcoming')) e WHERE e->>'id'='$SID3'" 1
ok  "the mentor can still manage it (cancel)" $M "SELECT public.mentor_cancel_session('$SID3','something came up')"
ok  "a settings save while Unavailable" $M "UPDATE public.mentors SET bio='Updated bio text' WHERE user_id='$M'"
eq  "...does not flip the status" $M "SELECT (public.mentor_availability_status())->>'availability'" unavailable
eq  "...and any later time (no reset)" $M "SELECT (public.mentor_availability_status())->>'availability'" unavailable

echo "=== G. Back to Available ==="
ok  "mentor sets Available again" $M "SELECT public.mentor_set_availability_status('available')"
ok  "a new valid request works again" $S2 "SELECT public.mentor_book_session('$MID','$(at "$MON" 11:30)',30,'Late ask','A sufficiently long note.','video')"
eq  "...and raises the badge (old alerts for answered/withdrawn requests are not counted)" $M "SELECT (public.mentor_request_badge())->>'pending_unread'" 1
eqs "weekly hours rows are untouched by all of this" "SELECT count(*) FROM public.mentor_availability WHERE mentor_id='$MID'" 1
eqs "the mentor's time zone is untouched" "SELECT timezone FROM public.mentors WHERE id='$MID'" UTC

echo "=== H. A whole week planned once: every day bookable, nothing resets ==="
WEEK='[{"weekday":0,"start":"10:00","end":"12:00"},{"weekday":1,"start":"06:00","end":"23:00"},{"weekday":2,"start":"06:00","end":"23:00"},{"weekday":3,"start":"06:00","end":"23:00"},{"weekday":4,"start":"06:00","end":"23:00"},{"weekday":5,"start":"06:00","end":"23:00"},{"weekday":6,"start":"09:00","end":"13:00"},{"weekday":2,"start":"23:30","end":"24:00"}]'
ok  "the mentor saves all seven days at once (one day with two ranges)" $M "SELECT public.mentor_save_availability('$WEEK')"
eqs "eight ranges are stored, one per range" "SELECT count(*) FROM public.mentor_availability WHERE mentor_id='$MID'" 8
eqs "all seven weekdays are present" "SELECT count(DISTINCT weekday) FROM public.mentor_availability WHERE mentor_id='$MID'" 7
for n in 0 1 2 3 4 5 6; do
  D=$(sql "SELECT ('$MON'::date + $n)")
  eq "slots exist on day +$n of the week" $S1 "SELECT (jsonb_array_length((public.mentor_available_slots('$MID','$D','$D',30))->'slots') > 0)::text" true
done
eq  "Sunday offers only its own 10:00-12:00 (four 30-min slots)" $S1 "SELECT jsonb_array_length((public.mentor_available_slots('$MID','$(sql "SELECT ('$MON'::date + 6)")','$(sql "SELECT ('$MON'::date + 6)")',30))->'slots')" 4
eq  "the status is still Available after saving the whole week" $M "SELECT (public.mentor_availability_status())->>'availability'" available
ok  "saving the week again with the same hours changes nothing" $M "SELECT public.mentor_save_availability('$WEEK')"
eqs "...still eight ranges" "SELECT count(*) FROM public.mentor_availability WHERE mentor_id='$MID'" 8

echo; echo "RESULT: $PASS passed, $FAIL failed"; [ "$FAIL" = 0 ]
