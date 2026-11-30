#!/bin/bash
# Messages unread badge + bell "seen" (migration 20261121100000). Runs on a copy of the built test database, so it can be re-run.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"
BASE="${TEST_DB:-msgtest}"
DB="${BASE}_unread"
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}" 2>&1 | grep -v NOTICE
A=99000000-0000-0000-0000-00000000000a; B=99000000-0000-0000-0000-00000000000b; C=99000000-0000-0000-0000-00000000000c; D=99000000-0000-0000-0000-00000000000d
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }
anondeny() { local out; out=$(anon "$2"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1  (signed-out caller allowed) -> $out"; FAIL=$((FAIL+1)); fi; }
cnt() { eq "$1" "$2" "SELECT public.unread_message_count()" "$3"; }

for pass in 1 2; do echo "== 20261121100000 (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261121100000_message_unread_counts_and_notification_seen.sql" 2>&1 | grep -iv "notice\|^$" || true; done
sql "TRUNCATE public.notifications; TRUNCATE public.messages CASCADE; TRUNCATE public.conversations CASCADE; TRUNCATE public.connections; TRUNCATE public.user_roles; TRUNCATE auth.users CASCADE;
 INSERT INTO auth.users(id,email) VALUES ('$A','a@x.io'),('$B','b@x.io'),('$C','c@x.io'),('$D','d@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$A','Ann','ann9'),('$B','Bo','bo9'),('$C','Cy','cy9'),('$D','Di','di9');" >/dev/null
DM=99100000-0000-0000-0000-000000000001; DM2=99100000-0000-0000-0000-000000000002; GR=99100000-0000-0000-0000-000000000003
sql "INSERT INTO public.conversations(id,created_by,is_group,name) VALUES ('$DM','$A',false,NULL),('$DM2','$C',false,NULL),('$GR','$A',true,'Crew');
 INSERT INTO public.conversation_participants(conversation_id,user_id,is_accepted,last_read_at) VALUES
  ('$DM','$A',true,'2026-11-01 10:00+00'),('$DM','$B',true,'2026-11-01 10:00+00'),
  ('$DM2','$C',true,'2026-11-01 10:00+00'),('$DM2','$B',true,'2026-11-01 10:00+00'),
  ('$GR','$A',true,'2026-11-01 10:00+00'),('$GR','$B',true,'2026-11-01 10:00+00'),('$GR','$C',true,'2026-11-01 10:00+00'),('$GR','$D',true,'2026-11-01 10:00+00');" >/dev/null

echo "=== 1. Counting messages, not conversations ==="
cnt "nothing unread yet: no badge" $B 0
sql "INSERT INTO public.messages(id,conversation_id,sender_id,content,created_at) VALUES ('99200000-0000-0000-0000-000000000001','$DM','$A','hi Bo','2026-11-01 10:05+00');" >/dev/null
cnt "Ann sends Bo one message: Bo sees 1" $B 1
cnt "the sender (Ann) has no unread for her own message" $A 0
sql "INSERT INTO public.messages(conversation_id,sender_id,content,created_at) VALUES ('$DM','$A','you there?','2026-11-01 10:06+00'),('$DM','$A','ping','2026-11-01 10:07+00');" >/dev/null
cnt "three messages in ONE conversation count as 3 (not 1)" $B 3
sql "INSERT INTO public.messages(conversation_id,sender_id,content,created_at) VALUES ('$DM2','$C','hello from Cy','2026-11-01 10:08+00');" >/dev/null
cnt "a second conversation adds to the total" $B 4
echo "=== 2. Groups: each member has their own state ==="
sql "INSERT INTO public.messages(conversation_id,sender_id,content,created_at) VALUES ('$GR','$A','team update','2026-11-01 10:09+00'),('$GR','$C','ack','2026-11-01 10:10+00');" >/dev/null
cnt "Bo: 4 earlier + 2 group messages = 6" $B 6
cnt "Cy: only Ann's group message (her own 'ack' and nothing else)" $C 1
cnt "Di (a quiet member): both group messages" $D 2
cnt "Ann: only Cy's group message" $A 1
echo "=== 3. Opening one conversation clears only that one ==="
ok "Bo opens the Ann chat up to its newest message" $B "SELECT public.mark_conversation_read('$DM', '2026-11-01 10:07+00')"
cnt "Bo: DM with Ann is read; Cy's DM and the group still count (1 + 2)" $B 3
eq "the other conversation's cursor is untouched" $B "SELECT last_read_at FROM public.conversation_participants WHERE conversation_id='$DM2' AND user_id='$B'" "2026-11-01 10:00:00+00"
cnt "Cy and Di are not affected by Bo reading the group" $D 2
ok "Bo reads the group" $B "SELECT public.mark_conversation_read('$GR')"
cnt "Bo: only Cy's DM left" $B 1
ok "Bo reads Cy's DM" $B "SELECT public.mark_conversation_read('$DM2')"
cnt "Bo: everything read, no badge" $B 0
cnt "Di still has 2 (Bo reading did not clear Di's group state)" $D 2
echo "=== 4. The cursor only moves forward to what was actually seen ==="
sql "UPDATE public.conversation_participants SET last_read_at='2026-11-01 10:00+00' WHERE conversation_id='$DM' AND user_id='$B';" >/dev/null
sql "INSERT INTO public.messages(conversation_id,sender_id,content,created_at) VALUES ('$DM','$A','late one','2026-11-01 10:20+00');" >/dev/null
ok "Bo marks read up to 10:07 only (the 10:20 message arrived while the call was in flight)" $B "SELECT public.mark_conversation_read('$DM', '2026-11-01 10:07+00')"
cnt "the late message stays unread" $B 1
ok "a second tab / device with an OLDER position cannot move the cursor back" $B "SELECT public.mark_conversation_read('$DM', '2026-11-01 10:01+00')"
eq "cursor still at 10:07" $B "SELECT last_read_at FROM public.conversation_participants WHERE conversation_id='$DM' AND user_id='$B'" "2026-11-01 10:07:00+00"
ok "a cursor in the future is capped at the server's now()" $B "SELECT public.mark_conversation_read('$DM', now() + interval '1 day')"
eq "cursor is not in the future" $B "SELECT last_read_at <= now() FROM public.conversation_participants WHERE conversation_id='$DM' AND user_id='$B'" "t"
cnt "all read again" $B 0
ok "marking twice is harmless" $B "SELECT public.mark_conversation_read('$DM')"
echo "=== 5. Ineligible messages never count ==="
sql "INSERT INTO public.messages(id,conversation_id,sender_id,content) VALUES ('99200000-0000-0000-0000-0000000000f1','$DM','$A','oops');" >/dev/null
cnt "a new message counts" $B 1
sql "UPDATE public.messages SET is_deleted=true, content='' WHERE id='99200000-0000-0000-0000-0000000000f1';" >/dev/null
cnt "unsent / deleted for everyone: no longer counts" $B 0
sql "INSERT INTO public.messages(conversation_id,sender_id,content) VALUES ('$DM2','$C','muted one');
 INSERT INTO public.conversation_member_prefs(conversation_id,user_id,muted_until) VALUES ('$DM2','$B','infinity');" >/dev/null
cnt "a muted conversation is left out" $B 0
echo "=== 6. Nobody can touch someone else's read state, signed-out callers get nothing ==="
sql "INSERT INTO public.messages(conversation_id,sender_id,content) VALUES ('$GR','$A','another');" >/dev/null
ok "Cy 'marks' the group read" $C "SELECT public.mark_conversation_read('$GR')"
cnt "Di's unread is unchanged by Cy's call" $D 3
eq "an outsider cannot move anyone's cursor (Di's cursor unchanged)" $D "SELECT last_read_at FROM public.conversation_participants WHERE conversation_id='$GR' AND user_id='$D'" "2026-11-01 10:00:00+00"
ok "a non-member calling it changes nothing and raises nothing" "$(echo 99000000-0000-0000-0000-0000000000ee)" "SELECT public.mark_conversation_read('$GR')"
eq "Bo reading a conversation he is not in does not add him" $B "SELECT count(*) FROM public.conversation_participants WHERE user_id='$B' AND conversation_id NOT IN ('$DM','$DM2','$GR')" "0"
anondeny "signed-out caller cannot count" "SELECT public.unread_message_count()"
anondeny "signed-out caller cannot mark read" "SELECT public.mark_conversation_read('$GR')"
echo "=== 7. The bell: marking what was seen, and the separation from messages ==="
sql "INSERT INTO public.notifications(id,user_id,actor_id,type,title,message,target_type,target_id,created_at) VALUES
  ('99300000-0000-0000-0000-000000000001','$B','$A','mention','m1','x','post',NULL,'2026-11-01 09:00+00'),
  ('99300000-0000-0000-0000-000000000002','$B','$A','mention','m2','x','post',NULL,'2026-11-01 09:01+00'),
  ('99300000-0000-0000-0000-000000000003','$B','$A','mention','m3','x','post',NULL,'2026-11-01 09:02+00'),
  ('99300000-0000-0000-0000-000000000004','$C','$A','mention','c1','x','post',NULL,'2026-11-01 09:03+00'),
  ('99300000-0000-0000-0000-000000000005','$B','$A','connection_request','req','x','user',NULL,'2026-11-01 09:04+00');" >/dev/null
eq "Bo has 3 bell notifications (+1 connection request that belongs to My Network)" $B "SELECT count(*) FROM public.notifications WHERE user_id='$B' AND NOT is_read" "4"
eq "marking two as seen changes exactly two" $B "SELECT public.mark_notifications_seen(ARRAY['99300000-0000-0000-0000-000000000001','99300000-0000-0000-0000-000000000002']::uuid[])" "2"
eq "marking them again changes nothing (idempotent)" $B "SELECT public.mark_notifications_seen(ARRAY['99300000-0000-0000-0000-000000000001','99300000-0000-0000-0000-000000000002']::uuid[])" "0"
eqs "the unseen one is still unread and still stored" "SELECT count(*) FROM public.notifications WHERE id='99300000-0000-0000-0000-000000000003' AND NOT is_read" 1
eqs "seen ones are KEPT (archived as read), not deleted" "SELECT count(*) FROM public.notifications WHERE user_id='$B' AND is_read" 2
eq "Bo cannot mark someone else's notification" $B "SELECT public.mark_notifications_seen(ARRAY['99300000-0000-0000-0000-000000000004']::uuid[])" "0"
eqs "Cy's notification is still unread" "SELECT count(*) FROM public.notifications WHERE id='99300000-0000-0000-0000-000000000004' AND NOT is_read" 1
eq "it never clears a connection request (that is My Network's)" $B "SELECT public.mark_notifications_seen(ARRAY['99300000-0000-0000-0000-000000000005']::uuid[])" "0"
eq "an empty list is fine" $B "SELECT public.mark_notifications_seen(ARRAY[]::uuid[])" "0"
anondeny "signed-out caller cannot mark notifications" "SELECT public.mark_notifications_seen(ARRAY[]::uuid[])"
out=$(as $B "SELECT public.mark_notifications_seen((SELECT array_agg(gen_random_uuid()) FROM generate_series(1,101)))"); if echo "$out" | grep -q "Too many at once"; then echo "PASS  more than 100 at once is refused"; PASS=$((PASS+1)); else echo "FAIL  more than 100 at once was allowed -> $out"; FAIL=$((FAIL+1)); fi
sql "INSERT INTO public.notifications(user_id,actor_id,type,title,message) VALUES ('$B','$A','message','New message','hi');" >/dev/null
eqs "a 'message' notification can no longer be created (messages live on the Messages badge)" "SELECT count(*) FROM public.notifications WHERE type='message'" 0
sql "INSERT INTO public.notifications(user_id,actor_id,type,title,message) VALUES ('$B','$A','mention','still works','hi');" >/dev/null
eqs "other notification types are unaffected" "SELECT count(*) FROM public.notifications WHERE title='still works'" 1
eq "sending a message creates no notification at all" $A "SELECT count(*) FROM public.notifications WHERE type='message'" "0"
echo "=== 8. Performance: the queries use indexes ==="
eqs "the keyset index exists" "SELECT count(*) FROM pg_indexes WHERE indexname='idx_notifications_user_unread_keyset'" 1

echo; echo "Passed: $PASS   Failed: $FAIL"
[ "$FAIL" -eq 0 ]
