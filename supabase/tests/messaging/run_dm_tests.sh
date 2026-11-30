#!/bin/bash
# One direct conversation per pair of people (migration 20261030100000_one_conversation_per_pair), at the database level:
#   D0  duplicates created by the OLD code are merged and nothing is lost (messages, shared SeedShorts, reactions, read state, "hidden for me", mute)
#   D1  opening a chat reuses the pair's conversation (either person, any number of times)
#   D2  sharing a SeedShort reuses it too; connections skip the request step
#   D3  concurrent creation yields ONE conversation
#   D4  privacy / ban / bad input / signed-out callers
#   D5  access control: nobody reaches a conversation they are not in
#   D6  older clients that insert participants directly cannot create a second chat; groups stay separate
#   D7  leaving and coming back
# Runs after run_all.sh has built the database. Works on a copy, so it can be re-run.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"
BASE="${TEST_DB:-msgtest}"
DB="${BASE}_dm"
if ! $PSQL -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname='${BASE}_dm_tpl'" | grep -q 1; then
  $PSQL -d postgres -q -c "CREATE DATABASE ${BASE}_dm_tpl TEMPLATE ${BASE}" 2>&1 | grep -v NOTICE
fi
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}_dm_tpl" 2>&1 | grep -v NOTICE
A=96000000-0000-0000-0000-00000000000a; B=96000000-0000-0000-0000-00000000000b; C=96000000-0000-0000-0000-00000000000c
D=96000000-0000-0000-0000-00000000000d; E=96000000-0000-0000-0000-00000000000e; F=96000000-0000-0000-0000-00000000000f
G=96000000-0000-0000-0000-000000000010; H=96000000-0000-0000-0000-000000000011; AD=96000000-0000-0000-0000-000000000012
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
deny() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-90))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }
anondeny() { local out; out=$(anon "$2"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1  (signed-out caller allowed) -> $out"; FAIL=$((FAIL+1)); fi; }
# how many direct chats exist between two people (any state)
pairs() { echo "SELECT count(*) FROM public.conversations c WHERE NOT c.is_group AND EXISTS (SELECT 1 FROM public.conversation_participants p WHERE p.conversation_id=c.id AND p.user_id='$1') AND EXISTS (SELECT 1 FROM public.conversation_participants p WHERE p.conversation_id=c.id AND p.user_id='$2');"; }
# unread messages for a person across the chats they share with another person (the app's rule: from the other side, not unsent, after my read cursor)
unread() { echo "SELECT count(*) FROM public.messages m JOIN public.conversation_participants p ON p.conversation_id=m.conversation_id AND p.user_id='$1' WHERE m.sender_id='$2' AND NOT m.is_deleted AND (p.last_read_at IS NULL OR m.created_at > p.last_read_at) AND m.conversation_id IN (SELECT conversation_id FROM public.conversation_participants WHERE user_id='$2');"; }

echo "=== D0. Duplicates made by the old code are merged, and nothing is lost ==="
sql "TRUNCATE public.notifications; TRUNCATE public.messages CASCADE; TRUNCATE public.conversations CASCADE; TRUNCATE public.connections; TRUNCATE public.user_roles; TRUNCATE auth.users CASCADE;
 INSERT INTO auth.users(id,email) VALUES ('$A','a@x.io'),('$B','b@x.io'),('$C','c@x.io'),('$D','d@x.io'),('$E','e@x.io'),('$F','f@x.io'),('$G','g@x.io'),('$H','h@x.io'),('$AD','ad@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$A','Ann Alpha','ann'),('$B','Bo Build','bo'),('$C','Cy Cee','cy'),('$D','Di Dee','di'),('$E','Ed Eee','ed'),('$F','Fay Closed','fay'),('$G','Gus Banned','gus'),('$H','Hal Left','hal'),('$AD','Ada Admin','ada');
 UPDATE public.profiles SET is_banned=true WHERE id='$G';
 INSERT INTO public.user_roles(user_id,role) VALUES ('$AD','admin');
 INSERT INTO public.privacy_settings(user_id,message_policy) VALUES ('$F','nobody');" >/dev/null
SP=97000000-0000-0000-0000-000000000001
sql "INSERT INTO public.shorts(id,creator_id,title,video_url,thumbnail_url,category,is_published,visibility) VALUES ('$SP','$A','Pitch','https://x/v.mp4','https://x/t.jpg','tech',true,'public');" >/dev/null
# Ann and Bo: X1 = the empty request created first ("No messages yet"), X2 = the one with the SeedShort. Bo has one message he has not read, hid one, and reacted to one.
X1=98000000-0000-0000-0000-0000000000a1; X2=98000000-0000-0000-0000-0000000000a2
sql "INSERT INTO public.conversations(id,created_by,is_group,created_at,updated_at) VALUES ('$X1','$A',false,'2026-10-01 10:00+00','2026-10-01 10:00+00'),('$X2','$A',false,'2026-10-02 10:00+00','2026-10-02 12:00+00');
 INSERT INTO public.conversation_participants(conversation_id,user_id,is_accepted,last_read_at) VALUES ('$X1','$A',true,NULL),('$X1','$B',false,NULL),('$X2','$A',true,'2026-10-02 12:00+00'),('$X2','$B',true,'2026-10-02 11:15+00');
 INSERT INTO public.messages(id,conversation_id,sender_id,content,created_at,shared_kind,shared_short_id) VALUES
   ('98100000-0000-0000-0000-000000000001','$X2','$A','hello Bo','2026-10-02 11:00+00',NULL,NULL),
   ('98100000-0000-0000-0000-000000000002','$X2','$A','🎬 Shared a SeedShort','2026-10-02 11:10+00','short','$SP'),
   ('98100000-0000-0000-0000-000000000003','$X2','$B','thanks!','2026-10-02 11:30+00',NULL,NULL),
   ('98100000-0000-0000-0000-000000000004','$X2','$A','did you watch it?','2026-10-02 12:00+00',NULL,NULL);
 INSERT INTO public.message_reactions(message_id,user_id,emoji) VALUES ('98100000-0000-0000-0000-000000000002','$B','🔥');
 INSERT INTO public.conversation_member_prefs(conversation_id,user_id,cleared_at) VALUES ('$X2','$B','2026-10-02 11:05+00');" >/dev/null
# Ann and Cy: both chats hold messages (Y1 more), Cy muted Y2 and has read nothing in either
Y1=98000000-0000-0000-0000-0000000000b1; Y2=98000000-0000-0000-0000-0000000000b2
sql "INSERT INTO public.conversations(id,created_by,is_group,created_at,updated_at) VALUES ('$Y1','$C',false,'2026-10-03 09:00+00','2026-10-03 09:30+00'),('$Y2','$A',false,'2026-10-04 09:00+00','2026-10-05 09:00+00');
 INSERT INTO public.conversation_participants(conversation_id,user_id,is_accepted,last_read_at) VALUES ('$Y1','$A',true,'2026-10-03 09:30+00'),('$Y1','$C',true,'2026-10-03 09:30+00'),('$Y2','$A',true,'2026-10-05 09:00+00'),('$Y2','$C',false,NULL);
 INSERT INTO public.messages(conversation_id,sender_id,content,created_at) VALUES
   ('$Y1','$C','hi Ann','2026-10-03 09:00+00'),('$Y1','$A','hi Cy','2026-10-03 09:10+00'),('$Y1','$C','how are you','2026-10-03 09:20+00'),
   ('$Y2','$A','hey, new chat?','2026-10-05 09:00+00');
 INSERT INTO public.conversation_member_prefs(conversation_id,user_id,muted_until) VALUES ('$Y2','$C','infinity');" >/dev/null
# Bo and Cy: a single chat (must be left exactly as it is). Ann + Hal: a chat Hal left (one participant: identity not verifiable, must not be touched)
Z1=98000000-0000-0000-0000-0000000000c1; L1=98000000-0000-0000-0000-0000000000d1
sql "INSERT INTO public.conversations(id,created_by,is_group) VALUES ('$Z1','$B',false),('$L1','$A',false);
 INSERT INTO public.conversation_participants(conversation_id,user_id,is_accepted) VALUES ('$Z1','$B',true),('$Z1','$C',true),('$L1','$A',true);
 INSERT INTO public.messages(conversation_id,sender_id,content) VALUES ('$Z1','$B','just us'),('$L1','$A','anyone there?');" >/dev/null
# two groups with the same three members and the same name: legitimate, must stay separate
GR1=98000000-0000-0000-0000-0000000000e1; GR2=98000000-0000-0000-0000-0000000000e2
sql "INSERT INTO public.conversations(id,created_by,is_group,name) VALUES ('$GR1','$A',true,'Team'),('$GR2','$A',true,'Team');
 INSERT INTO public.conversation_participants(conversation_id,user_id,is_accepted) VALUES ('$GR1','$A',true),('$GR1','$B',true),('$GR1','$C',true),('$GR2','$A',true),('$GR2','$B',true),('$GR2','$C',true);
 INSERT INTO public.messages(conversation_id,sender_id,content) VALUES ('$GR1','$A','group one'),('$GR2','$A','group two');" >/dev/null
eqs  "BEFORE: Ann and Bo have two direct chats" "$(pairs $A $B)" 2
eqs  "BEFORE: Ann and Cy have two direct chats" "$(pairs $A $C)" 2
MSG_BEFORE=$(sql "SELECT count(*) FROM public.messages;")
UNREAD_BO=$(sql "$(unread $B $A)")
UNREAD_CY=$(sql "$(unread $C $A)")
for pass in 1 2; do echo "== apply 20261030100000_one_conversation_per_pair (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261030100000_one_conversation_per_pair.sql" 2>&1 | grep -iv "^$" || true; done
eqs  "Ann and Bo now have ONE direct chat" "$(pairs $A $B)" 1
eqs  "Ann and Cy now have ONE direct chat" "$(pairs $A $C)" 1
eqs  "the chat that held the SeedShort survived (the empty request was the duplicate)" "SELECT count(*) FROM public.conversations WHERE id='$X2';" 1
eqs  "the empty duplicate is gone" "SELECT count(*) FROM public.conversations WHERE id='$X1';" 0
eqs  "the chat with more messages survived for Ann and Cy" "SELECT count(*) FROM public.conversations WHERE id='$Y1';" 1
eqs  "no message was lost anywhere" "SELECT count(*) FROM public.messages;" "$MSG_BEFORE"
eqs  "Ann and Cy's four messages are all in one chat, in order" "SELECT string_agg(content, ' | ' ORDER BY created_at) FROM public.messages WHERE conversation_id='$Y1';" "hi Ann | hi Cy | how are you | hey, new chat?"
eqs  "the shared SeedShort is still attached to its original" "SELECT shared_kind||'/'||shared_short_id FROM public.messages WHERE id='98100000-0000-0000-0000-000000000002';" "short/$SP"
eqs  "message timestamps are unchanged" "SELECT created_at::text FROM public.messages WHERE id='98100000-0000-0000-0000-000000000003';" "2026-10-02 11:30:00+00"
eqs  "the reaction is still there" "SELECT count(*) FROM public.message_reactions WHERE message_id='98100000-0000-0000-0000-000000000002';" 1
eqs  "Bo's unread count is exactly what it was" "$(unread $B $A)" "$UNREAD_BO"
eqs  "Cy's unread count is exactly what it was" "$(unread $C $A)" "$UNREAD_CY"
eq   "what Bo hid for himself is still hidden from him" $B "SELECT count(*) FROM public.messages WHERE id IN ('98100000-0000-0000-0000-000000000001','98100000-0000-0000-0000-000000000002') ;" 1
eq   "...and not hidden from Ann" $A "SELECT count(*) FROM public.messages WHERE conversation_id='$X2';" 4
eqs  "Cy's mute carried over to the surviving chat" "SELECT muted_until::text FROM public.conversation_member_prefs WHERE conversation_id='$Y1' AND user_id='$C';" "infinity"
eqs  "the conversation is as recent as its newest message" "SELECT (updated_at >= '2026-10-05 09:00+00')::text FROM public.conversations WHERE id='$Y1';" true
eqs  "a chat with one person only is untouched" "SELECT count(*) FROM public.conversations WHERE id='$L1' AND dm_key IS NULL;" 1
eqs  "the single Bo/Cy chat is untouched" "SELECT count(*) FROM public.messages WHERE conversation_id='$Z1';" 1
eqs  "two groups with the same members and name stay two groups" "SELECT count(*) FROM public.conversations WHERE id IN ('$GR1','$GR2');" 2
eqs  "...each keeping its own messages" "SELECT count(*) FROM public.messages WHERE conversation_id IN ('$GR1','$GR2');" 2
eqs  "groups never get a pair key" "SELECT count(*) FROM public.conversations WHERE is_group AND dm_key IS NOT NULL;" 0
eqs  "the merge is written down: one row per removed duplicate" "SELECT count(*) FROM public.conversation_merge_log;" 2
eqs  "...with how many messages moved" "SELECT sum(messages_moved) FROM public.conversation_merge_log;" 1
eq   "an ordinary person sees nothing of the merge log" $A "SELECT count(*) FROM public.conversation_merge_log;" 0
eq   "an admin can read it" $AD "SELECT count(*) FROM public.conversation_merge_log;" 2
eqs  "a second pair key is impossible at the database level" "SELECT count(*) FROM pg_indexes WHERE indexname='uq_conversations_dm_key';" 1
deny "...inserting a conversation with a key that is taken is refused" $A "INSERT INTO public.conversations(created_by,is_group,dm_key) VALUES ('$A',false,(SELECT dm_key FROM public.conversations WHERE id='$X2'));"

echo "=== D1. Opening a chat reuses the pair's conversation ==="
eq   "Ann opens Bo: gets the existing chat (with the SeedShort)" $A "SELECT public.get_or_create_direct_conversation('$B');" "$X2"
eq   "...Bo opens Ann: the same chat" $B "SELECT public.get_or_create_direct_conversation('$A');" "$X2"
eq   "...again, and again: still the same" $A "SELECT public.get_or_create_direct_conversation('$B') = public.get_or_create_direct_conversation('$B');" t
eq   "Ann opens Cy: the surviving chat" $A "SELECT public.get_or_create_direct_conversation('$C');" "$Y1"
eqs  "opening chats created nothing new" "SELECT count(*) FROM public.conversations WHERE NOT is_group;" 4
eq   "Ann opens a new person (Di): a chat is created" $A "SELECT (public.get_or_create_direct_conversation('$D') IS NOT NULL)::text;" true
DIA=$(sql "SELECT id FROM public.conversations WHERE dm_key=public.dm_pair_key('$A','$D');")
eqs  "...Ann's side is accepted, Di's is a message request" "SELECT string_agg(user_id::text||'='||is_accepted::text, ',' ORDER BY user_id) FROM public.conversation_participants WHERE conversation_id='$DIA';" "$A=true,$D=false"
eq   "...Ann opens Di twenty more times: still that one chat" $A "SELECT count(DISTINCT public.get_or_create_direct_conversation('$D')) FROM generate_series(1,20);" 1
eqs  "...exactly one chat between them" "$(pairs $A $D)" 1
eq   "an empty chat reads as empty" $A "SELECT count(*) FROM public.messages WHERE conversation_id='$DIA';" 0
eq   "Di sees the request in their list" $D "SELECT count(*) FROM public.conversation_participants WHERE conversation_id='$DIA' AND user_id='$D' AND NOT is_accepted;" 1
ok   "Ann sends a message in it" $A "INSERT INTO public.messages(conversation_id,sender_id,content) VALUES ('$DIA','$A','hello Di');"
eq   "...and opening again does not add a chat" $A "SELECT (public.get_or_create_direct_conversation('$D') = '$DIA')::text;" true
eqs  "...still exactly one chat" "$(pairs $A $D)" 1

echo "=== D2. Sharing a SeedShort reuses the conversation ==="
sql "INSERT INTO public.connections(user_a,user_b) VALUES (LEAST('$A'::uuid,'$D'::uuid),GREATEST('$A'::uuid,'$D'::uuid)),(LEAST('$A'::uuid,'$B'::uuid),GREATEST('$A'::uuid,'$B'::uuid)),(LEAST('$A'::uuid,'$E'::uuid),GREATEST('$A'::uuid,'$E'::uuid));" >/dev/null
eq   "Ann shares the SeedShort with Di (who already has a request chat with her)" $A "SELECT (public.share_to_connection('$D',NULL,'https://app/short/$SP',NULL,'$SP') = '$DIA')::text;" true
eqs  "...it went into the existing chat, not a new one" "$(pairs $A $D)" 1
eqs  "...with the earlier message and the share together" "SELECT string_agg(content, ' | ' ORDER BY created_at) FROM public.messages WHERE conversation_id='$DIA';" "hello Di | 🎬 Shared a SeedShort"
eqs  "...and Di no longer has to accept a request from a connection" "SELECT is_accepted::text FROM public.conversation_participants WHERE conversation_id='$DIA' AND user_id='$D';" true
eq   "Ann shares with Bo: it lands in the chat they already have" $A "SELECT (public.share_to_connection('$B','look','https://app/short/$SP',NULL,'$SP') = '$X2')::text;" true
eqs  "...still one chat between Ann and Bo" "$(pairs $A $B)" 1
eqs  "...and the conversation moved to the front (its updated time is now)" "SELECT (updated_at > now() - interval '1 minute')::text FROM public.conversations WHERE id='$X2';" true
eq   "Ann shares with Ed, a connection she never chatted with: ONE chat is created, request step skipped" $A "SELECT (public.share_to_connection('$E',NULL,'https://app/short/$SP',NULL,'$SP') IS NOT NULL)::text;" true
eqs  "...one chat, both sides accepted" "SELECT count(*) FROM public.conversation_participants p JOIN public.conversations c ON c.id=p.conversation_id WHERE c.dm_key=public.dm_pair_key('$A','$E') AND p.is_accepted;" 2
eq   "Ed replies by opening a chat with Ann: the same one" $E "SELECT (public.get_or_create_direct_conversation('$A') = (SELECT id FROM public.conversations WHERE dm_key=public.dm_pair_key('$A','$E')))::text;" true
deny "sharing with someone who is not a connection is still refused" $A "SELECT public.share_to_connection('$C',NULL,'https://app/short/$SP',NULL,'$SP');"
eqs  "...and created nothing" "$(pairs $A $C)" 1

echo "=== D3. Simultaneous requests produce one conversation ==="
TMP=$(mktemp -d)
sql "INSERT INTO public.connections(user_a,user_b) VALUES (LEAST('$B'::uuid,'$D'::uuid),GREATEST('$B'::uuid,'$D'::uuid));" >/dev/null
# 12 callers at once: six from each side of a brand-new pair (Bo / Di)
for i in 1 2 3 4 5 6; do
  ( as "$B" "SELECT public.get_or_create_direct_conversation('$D');" > "$TMP/b$i" 2>&1 ) &
  ( as "$D" "SELECT public.get_or_create_direct_conversation('$B');" > "$TMP/d$i" 2>&1 ) &
done
wait
eqs  "twelve simultaneous opens: exactly one chat exists" "$(pairs $B $D)" 1
eqs  "...every caller got the same conversation id and none failed" "SELECT '$(cat $TMP/b* $TMP/d* | sort -u | tr '\n' ',')' ~ '^[0-9a-f-]{36},$';" t
eqs  "...two participants, no more" "SELECT count(*) FROM public.conversation_participants p JOIN public.conversations c ON c.id=p.conversation_id WHERE c.dm_key=public.dm_pair_key('$B','$D');" 2
rm -f "$TMP"/*
# a share and an open racing each other for a pair with no chat yet (Ann / Hal, connected)
sql "INSERT INTO public.connections(user_a,user_b) VALUES (LEAST('$A'::uuid,'$H'::uuid),GREATEST('$A'::uuid,'$H'::uuid));" >/dev/null
for i in 1 2 3 4; do
  ( as "$A" "SELECT public.share_to_connection('$H',NULL,'https://app/short/$SP',NULL,'$SP');" > "$TMP/s$i" 2>&1 ) &
  ( as "$H" "SELECT public.get_or_create_direct_conversation('$A');" > "$TMP/o$i" 2>&1 ) &
  ( as "$A" "SELECT public.get_or_create_direct_conversation('$H');" > "$TMP/p$i" 2>&1 ) &
done
wait
eqs  "shares and opens racing: still one chat" "SELECT count(*) FROM public.conversations c WHERE NOT c.is_group AND c.dm_key=public.dm_pair_key('$A','$H') AND EXISTS (SELECT 1 FROM public.conversation_participants p WHERE p.conversation_id=c.id AND p.user_id='$H');" 1
eqs  "...no caller failed" "SELECT count(*) FROM (SELECT 1) x WHERE '$(cat $TMP/* | tr '\n' ' ')' ~* 'error';" 0
eqs  "...all four shares are in that one chat" "SELECT count(*) FROM public.messages m JOIN public.conversations c ON c.id=m.conversation_id WHERE c.dm_key=public.dm_pair_key('$A','$H') AND m.shared_kind='short';" 4
rm -rf "$TMP"

echo "=== D4. Privacy, bans, bad input, signed-out callers ==="
deny "someone who accepts messages from nobody cannot be opened" $A "SELECT public.get_or_create_direct_conversation('$F');"
eqs  "...and nothing was created for them" "SELECT count(*) FROM public.conversations WHERE dm_key=public.dm_pair_key('$A','$F');" 0
deny "a banned person cannot be opened" $A "SELECT public.get_or_create_direct_conversation('$G');"
deny "you cannot open a chat with yourself" $A "SELECT public.get_or_create_direct_conversation('$A');"
deny "a made-up person is refused" $A "SELECT public.get_or_create_direct_conversation('99999999-9999-9999-9999-999999999999');"
deny "a missing person is refused" $A "SELECT public.get_or_create_direct_conversation(NULL);"
anondeny "a signed-out caller cannot open chats" "SELECT public.get_or_create_direct_conversation('$A');"
anondeny "...or share" "SELECT public.share_to_connection('$A',NULL,'x',NULL,'$SP');"
deny "the internal helper is not callable by members" $A "SELECT public.dm_ensure_conversation('$A','$F',true);"
deny "...so nobody can open a chat on someone else's behalf" $C "SELECT public.dm_ensure_conversation('$A','$B',true);"
eq   "Fay (messages from nobody) can still open a chat to someone else" $F "SELECT (public.get_or_create_direct_conversation('$A') IS NOT NULL)::text;" true

echo "=== D5. Nobody reaches a conversation they are not in ==="
eq   "Cy cannot read Ann and Bo's messages" $C "SELECT count(*) FROM public.messages WHERE conversation_id='$X2';" 0
eq   "...cannot see their conversation" $C "SELECT count(*) FROM public.conversations WHERE id='$X2';" 0
eq   "...cannot see who is in it" $C "SELECT count(*) FROM public.conversation_participants WHERE conversation_id='$X2';" 0
deny "...cannot add themselves to it" $C "INSERT INTO public.conversation_participants(conversation_id,user_id) VALUES ('$X2','$C');"
deny "...cannot post into it" $C "INSERT INTO public.messages(conversation_id,sender_id,content) VALUES ('$X2','$C','hi');"
deny "...cannot post into it pretending to be Ann" $C "INSERT INTO public.messages(conversation_id,sender_id,content) VALUES ('$X2','$A','spoof');"
deny "...cannot move a message into their own chat" $A "UPDATE public.messages SET conversation_id='$Y1' WHERE id='98100000-0000-0000-0000-000000000001';"
as "$A" "UPDATE public.conversations SET dm_key=NULL WHERE id='$X2';" >/dev/null 2>&1
eqs  "...cannot change or clear a pair key by hand" "SELECT (dm_key IS NOT NULL)::text FROM public.conversations WHERE id='$X2';" true
deny "...not even by naming a different one in a direct insert" $A "INSERT INTO public.conversations(created_by,is_group,dm_key) VALUES ('$A',false,'anything');"
deny "...nor plant a key that would block two other people" $C "INSERT INTO public.conversations(created_by,is_group,dm_key) VALUES ('$C',false,public.dm_pair_key('$D','$F'));"
eq   "a signed-in stranger sees none of Ann's chats" $E "SELECT count(*) FROM public.conversations WHERE id IN ('$X2','$Y1','$DIA');" 0
r=$(anon "SELECT count(*) FROM public.conversations;"); if [ "$r" = "0" ] || echo "$r" | grep -qi "error\|permission"; then echo "PASS  a signed-out caller sees no conversations (=$r)"; PASS=$((PASS+1)); else echo "FAIL  signed-out caller saw conversations -> $r"; FAIL=$((FAIL+1)); fi

echo "=== D6. Older clients cannot create a second chat; groups stay separate ==="
CV=$(as "$C" "INSERT INTO public.conversations(created_by,is_group) VALUES ('$C',false) RETURNING id;" | head -1)
deny "the old app path (insert chat, then both people) is refused for a pair that already has one" $C "INSERT INTO public.conversation_participants(conversation_id,user_id,is_accepted) VALUES ('$CV','$C',true),('$CV','$A',false);"
eqs  "...and the pair still has one chat" "$(pairs $A $C)" 1
CV2=$(as "$C" "INSERT INTO public.conversations(created_by,is_group) VALUES ('$C',false) RETURNING id;" | head -1)
ok   "the old path still works for a pair with no chat yet (Cy and Ed)" $C "INSERT INTO public.conversation_participants(conversation_id,user_id,is_accepted) VALUES ('$CV2','$C',true),('$CV2','$E',false);"
eqs  "...and the key was set for it" "SELECT dm_key FROM public.conversations WHERE id='$CV2';" "$(sql "SELECT public.dm_pair_key('$C','$E');")"
eq   "...so opening that pair now returns it" $C "SELECT (public.get_or_create_direct_conversation('$E') = '$CV2')::text;" true
for n in 1 2; do
  G=$(as "$A" "INSERT INTO public.conversations(created_by,is_group,name) VALUES ('$A',true,'Crew') RETURNING id;" | head -1)
  ok "a group can still be created with the same people ($n)" $A "INSERT INTO public.conversation_participants(conversation_id,user_id,is_accepted) VALUES ('$G','$A',true),('$G','$B',true),('$G','$C',true);"
done
eqs  "two groups 'Crew' with the same members exist" "SELECT count(*) FROM public.conversations WHERE is_group AND name='Crew';" 2
sql "INSERT INTO public.conversation_participants(conversation_id,user_id,is_accepted) VALUES ('$DIA','$B',true);" >/dev/null
eqs  "a third person in a non-group chat ends its pair status (the key is cleared)" "SELECT count(*) FROM public.conversations WHERE id='$DIA' AND dm_key IS NULL;" 1

echo "=== D7. Leaving and coming back ==="
eq   "Bo deletes (leaves) the chat with Ann" $B "WITH d AS (DELETE FROM public.conversation_participants WHERE conversation_id='$X2' AND user_id='$B' RETURNING 1) SELECT count(*) FROM d;" 1
eq   "Ann opens Bo again: the same chat, not a new one" $A "SELECT (public.get_or_create_direct_conversation('$B') = '$X2')::text;" true
eqs  "...Bo is back in it" "SELECT count(*) FROM public.conversation_participants WHERE conversation_id='$X2' AND user_id='$B';" 1
eq   "...and what Bo deleted does not reappear for him" $B "SELECT count(*) FROM public.messages WHERE conversation_id='$X2';" 0
eq   "...Ann still has the whole history" $A "SELECT count(*) FROM public.messages WHERE conversation_id='$X2';" 5
ok   "Ann writes again" $A "INSERT INTO public.messages(conversation_id,sender_id,content) VALUES ('$X2','$A','welcome back');"
eq   "...and Bo sees only the new message" $B "SELECT count(*) FROM public.messages WHERE conversation_id='$X2';" 1
eqs  "...in the one chat they share" "SELECT count(*) FROM public.conversations WHERE dm_key=public.dm_pair_key('$A','$B');" 1

echo; echo "RESULT: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
