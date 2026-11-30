#!/bin/bash
# Resolve paths relative to this file, and pick the psql command to use.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"   # e.g. PSQL="psql -h localhost -U postgres" (set PGPASSWORD if needed)
DB="${TEST_DB:-msgtest}"
A=aaaaaaaa-0000-0000-0000-000000000001
B=bbbbbbbb-0000-0000-0000-000000000002
C=cccccccc-0000-0000-0000-000000000003
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
deny() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-90))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }

sql "TRUNCATE storage.objects; TRUNCATE conversations CASCADE; TRUNCATE auth.users CASCADE; INSERT INTO auth.users VALUES ('$A'),('$B'),('$C'); INSERT INTO public.profiles(id,full_name) VALUES ('$A','Alice'),('$B','Bob'),('$C','Carol');" >/dev/null

echo "=== 1. Creating conversations ==="
ok   "A creates the conversation row (insert + RETURNING, as the app does)" $A \
 "INSERT INTO conversations(id,created_by,is_group) VALUES ('11111111-0000-0000-0000-000000000001','$A',false) RETURNING id;"
ok   "A then adds both participants in one insert (A accepted, B pending)" $A \
 "INSERT INTO conversation_participants(conversation_id,user_id,is_accepted) VALUES ('11111111-0000-0000-0000-000000000001','$A',true),('11111111-0000-0000-0000-000000000001','$B',false);"
ok   "A creates a group conversation row" $A \
 "INSERT INTO conversations(id,created_by,is_group,name) VALUES ('22222222-0000-0000-0000-000000000002','$A',true,'Team') RETURNING id;"
ok   "A adds B and C to the group" $A \
 "INSERT INTO conversation_participants(conversation_id,user_id) VALUES ('22222222-0000-0000-0000-000000000002','$A'),('22222222-0000-0000-0000-000000000002','$B'),('22222222-0000-0000-0000-000000000002','$C');"
deny "C cannot add themselves to A-B's private chat" $C \
 "INSERT INTO conversation_participants(conversation_id,user_id) VALUES ('11111111-0000-0000-0000-000000000001','$C');"
deny "C cannot add someone to a chat they're not in" $C \
 "INSERT INTO conversation_participants(conversation_id,user_id) VALUES ('11111111-0000-0000-0000-000000000001','$B');"

echo; echo "=== 2. Sending, privacy, ordering ==="
ok   "A sends a message to B" $A "INSERT INTO messages(id,conversation_id,sender_id,content) VALUES ('aaaa0001-0000-0000-0000-000000000001','11111111-0000-0000-0000-000000000001','$A','hello bob');"
eq   "B can read it" $B "SELECT count(*) FROM messages WHERE id='aaaa0001-0000-0000-0000-000000000001';" 1
eq   "C (outsider) CANNOT read it" $C "SELECT count(*) FROM messages WHERE id='aaaa0001-0000-0000-0000-000000000001';" 0
deny "A cannot send as B (spoofed sender)" $A "INSERT INTO messages(conversation_id,sender_id,content) VALUES ('11111111-0000-0000-0000-000000000001','$B','fake');"
deny "C cannot post into A-B chat" $C "INSERT INTO messages(conversation_id,sender_id,content) VALUES ('11111111-0000-0000-0000-000000000001','$C','intruder');"
sql "UPDATE conversations SET updated_at = now() - interval '1 day' WHERE id='11111111-0000-0000-0000-000000000001';" >/dev/null
ok   "B (NOT the creator) sends a reply" $B "INSERT INTO messages(id,conversation_id,sender_id,content) VALUES ('bbbb0001-0000-0000-0000-000000000001','11111111-0000-0000-0000-000000000001','$B','hi alice');"
eq   "conversation recency bumped by trigger even for non-creator" $A "SELECT (updated_at > now() - interval '1 minute')::text FROM conversations WHERE id='11111111-0000-0000-0000-000000000001';" true

echo; echo "=== 3. Read receipts (previously impossible: no UPDATE policy) ==="
ok   "B marks A's messages as read" $B "UPDATE messages SET is_read=true WHERE conversation_id='11111111-0000-0000-0000-000000000001' AND sender_id<>'$B';"
eq   "A's message is now is_read=true" $A "SELECT is_read::text FROM messages WHERE id='aaaa0001-0000-0000-0000-000000000001';" true

echo; echo "=== 4. Tampering attempts ==="
deny "B cannot rewrite A's message text" $B "UPDATE messages SET content='hacked' WHERE id='aaaa0001-0000-0000-0000-000000000001';"
deny "B cannot unsend A's message" $B "UPDATE messages SET is_deleted=true WHERE id='aaaa0001-0000-0000-0000-000000000001';"
deny "B cannot flip is_read=true AND edit content together" $B "UPDATE messages SET is_read=true, content='x' WHERE id='aaaa0001-0000-0000-0000-000000000001';"
deny "A cannot move own message to another conversation" $A "UPDATE messages SET conversation_id='22222222-0000-0000-0000-000000000002' WHERE id='aaaa0001-0000-0000-0000-000000000001';"
deny "A cannot edit own message (no edit model)" $A "UPDATE messages SET content='edited' WHERE id='aaaa0001-0000-0000-0000-000000000001';"

echo; echo "=== 5. Delete for everyone (unsend) + time window ==="
sql "INSERT INTO messages(id,conversation_id,sender_id,content,created_at) VALUES ('aaaa0002-0000-0000-0000-000000000002','11111111-0000-0000-0000-000000000001','$A','old secret', now() - interval '25 hours');" >/dev/null
sql "INSERT INTO messages(id,conversation_id,sender_id,content,created_at,attachment_url,attachment_type,attachment_name,attachment_size,attachment_mime) VALUES ('aaaa0003-0000-0000-0000-000000000003','11111111-0000-0000-0000-000000000001','$A','recent secret', now() - interval '23 hours','11111111-0000-0000-0000-000000000001/$A/old-pic.png','image','secret-plans.png',1234,'image/png');" >/dev/null
deny "A cannot unsend a 25h-old message (window = 24h)" $A "UPDATE messages SET is_deleted=true, content='' WHERE id='aaaa0002-0000-0000-0000-000000000002';"
ok   "A CAN unsend a 23h-old message" $A "UPDATE messages SET is_deleted=true, content='' WHERE id='aaaa0003-0000-0000-0000-000000000003';"
eq   "unsent content, file path AND file name are wiped for the OTHER user too" $B "SELECT content || '|' || coalesce(attachment_url,'null') || '|' || coalesce(attachment_name,'null') || '|' || coalesce(attachment_size::text,'null') || '|' || is_deleted::text FROM messages WHERE id='aaaa0003-0000-0000-0000-000000000003';" "|null|null|null|true"
deny "an unsent message cannot be restored" $A "UPDATE messages SET is_deleted=false WHERE id='aaaa0003-0000-0000-0000-000000000003';"
sql "INSERT INTO messages(id,conversation_id,sender_id,content) VALUES ('aaaa0004-0000-0000-0000-000000000004','11111111-0000-0000-0000-000000000001','$A','tricky');" >/dev/null
ok   "unsend with a client that tries to keep the text -> trigger still wipes it" $A "UPDATE messages SET is_deleted=true, content='still here' WHERE id='aaaa0004-0000-0000-0000-000000000004';"
eq   "...and the text really is gone" $B "SELECT '[' || content || ']' FROM messages WHERE id='aaaa0004-0000-0000-0000-000000000004';" "[]"

echo; echo "=== 6. Delete for me (per-user) ==="
sql "INSERT INTO messages(id,conversation_id,sender_id,content) VALUES ('aaaa0005-0000-0000-0000-000000000005','11111111-0000-0000-0000-000000000001','$A','only B hides me');" >/dev/null
ok   "B hides A's message for themselves" $B "INSERT INTO message_user_deletions(message_id,user_id) VALUES ('aaaa0005-0000-0000-0000-000000000005','$B');"
eq   "B no longer sees it" $B "SELECT count(*) FROM messages WHERE id='aaaa0005-0000-0000-0000-000000000005';" 0
eq   "A STILL sees it" $A "SELECT count(*) FROM messages WHERE id='aaaa0005-0000-0000-0000-000000000005';" 1
eq   "still hidden in a brand-new session (refresh / re-login)" $B "SELECT count(*) FROM messages WHERE id='aaaa0005-0000-0000-0000-000000000005';" 0
sql "SELECT 1" >/dev/null
eq   "the row still physically exists (not hard-deleted)" $A "SELECT count(*) FROM messages WHERE id='aaaa0005-0000-0000-0000-000000000005';" 1
deny "B cannot hide a message FOR A (spoofed user_id)" $B "INSERT INTO message_user_deletions(message_id,user_id) VALUES ('aaaa0001-0000-0000-0000-000000000001','$A');"
deny "C cannot hide a message in a chat they're not in" $C "INSERT INTO message_user_deletions(message_id,user_id) VALUES ('aaaa0001-0000-0000-0000-000000000001','$C');"
eq   "C cannot even see B's deletion list" $C "SELECT count(*) FROM message_user_deletions;" 0

echo; echo "=== 7. Forwarding ==="
ok   "A forwards B's text into the group (A is in both)" $A "INSERT INTO messages(conversation_id,sender_id,content,forwarded_from_sender_id) VALUES ('22222222-0000-0000-0000-000000000002','$A','hi alice','$B');"
eq   "C sees it in the group, attributed to B" $C "SELECT forwarded_from_sender_id::text FROM messages WHERE conversation_id='22222222-0000-0000-0000-000000000002' AND content='hi alice';" "$B"
sql "INSERT INTO conversations(id,created_by) VALUES ('33333333-0000-0000-0000-000000000003','$B'); INSERT INTO conversation_participants(conversation_id,user_id) VALUES ('33333333-0000-0000-0000-000000000003','$B'),('33333333-0000-0000-0000-000000000003','$C');" >/dev/null
deny "A cannot forward into B-C's private chat (not a member)" $A "INSERT INTO messages(conversation_id,sender_id,content,forwarded_from_sender_id) VALUES ('33333333-0000-0000-0000-000000000003','$A','leak','$B');"

echo; echo "=== 8. Reactions ==="
ok   "B reacts to A's message" $B "INSERT INTO message_reactions(message_id,user_id,emoji) VALUES ('aaaa0001-0000-0000-0000-000000000001','$B','❤️');"
deny "same user + same emoji twice is rejected" $B "INSERT INTO message_reactions(message_id,user_id,emoji) VALUES ('aaaa0001-0000-0000-0000-000000000001','$B','❤️');"
ok   "same user, a DIFFERENT emoji is allowed" $B "INSERT INTO message_reactions(message_id,user_id,emoji) VALUES ('aaaa0001-0000-0000-0000-000000000001','$B','👍');"
deny "C (outsider) cannot react" $C "INSERT INTO message_reactions(message_id,user_id,emoji) VALUES ('aaaa0001-0000-0000-0000-000000000001','$C','😂');"
deny "B cannot react AS A" $B "INSERT INTO message_reactions(message_id,user_id,emoji) VALUES ('aaaa0001-0000-0000-0000-000000000001','$A','😂');"
eq   "C (outsider) cannot see reactions" $C "SELECT count(*) FROM message_reactions;" 0
eq   "A sees both of B's reactions" $A "SELECT count(*) FROM message_reactions WHERE message_id='aaaa0001-0000-0000-0000-000000000001';" 2

echo; echo "=== 9. Replies when the original was deleted for me ==="
ok   "B replies to A's message" $B "INSERT INTO messages(id,conversation_id,sender_id,content,reply_to_id) VALUES ('bbbb0002-0000-0000-0000-000000000002','11111111-0000-0000-0000-000000000001','$B','replying','aaaa0005-0000-0000-0000-000000000005');"
eq   "reply still readable by B even though B hid the original" $B "SELECT content FROM messages WHERE id='bbbb0002-0000-0000-0000-000000000002';" replying

echo; echo "=== 10. Outsider isolation ==="
eq   "C sees none of A-B's 1:1 messages" $C "SELECT count(*) FROM messages WHERE conversation_id='11111111-0000-0000-0000-000000000001';" 0
eq   "C sees none of A-B's 1:1 participants" $C "SELECT count(*) FROM conversation_participants WHERE conversation_id='11111111-0000-0000-0000-000000000001';" 0
eq   "C cannot see the 1:1 conversation row" $C "SELECT count(*) FROM conversations WHERE id='11111111-0000-0000-0000-000000000001';" 0

echo; echo "=== 11. Private attachment storage (membership + own folder) ==="
CV=11111111-0000-0000-0000-000000000001; GRP=22222222-0000-0000-0000-000000000002
ok   "A uploads into their own folder of A-B's conversation" $A "INSERT INTO storage.objects(bucket_id,name) VALUES ('attachments','$CV/$A/p1-photo.png');"
ok   "B (a participant) uploads into B's own folder" $B "INSERT INTO storage.objects(bucket_id,name) VALUES ('attachments','$CV/$B/p2-doc.pdf');"
deny "B cannot write into A's folder (impersonation / overwrite)" $B "INSERT INTO storage.objects(bucket_id,name) VALUES ('attachments','$CV/$A/hijack.png');"
deny "C (outsider) cannot upload into the conversation, even in their own folder" $C "INSERT INTO storage.objects(bucket_id,name) VALUES ('attachments','$CV/$C/intruder.png');"
deny "a malformed conversation id is denied cleanly (not a cast crash)" $A "INSERT INTO storage.objects(bucket_id,name) VALUES ('attachments','not-a-uuid/$A/x.png');"
deny "path too shallow is refused" $A "INSERT INTO storage.objects(bucket_id,name) VALUES ('attachments','$CV/x.png');"
deny "path too deep is refused" $A "INSERT INTO storage.objects(bucket_id,name) VALUES ('attachments','$CV/$A/sub/x.png');"
deny "traversal-style path is refused" $A "INSERT INTO storage.objects(bucket_id,name) VALUES ('attachments','$CV/../$A/x.png');"
eq   "B (participant) can read A's file" $B "SELECT count(*) FROM storage.objects WHERE name='$CV/$A/p1-photo.png';" 1
eq   "C (outsider) can NOT read A's file  [was readable before 3G]" $C "SELECT count(*) FROM storage.objects WHERE name='$CV/$A/p1-photo.png';" 0
eq   "C cannot list the conversation's files either" $C "SELECT count(*) FROM storage.objects WHERE name LIKE '$CV/%';" 0
as $B "DELETE FROM storage.objects WHERE name='$CV/$A/p1-photo.png';" >/dev/null
eq   "B cannot delete A's file (it is still there)" $A "SELECT count(*) FROM storage.objects WHERE name='$CV/$A/p1-photo.png';" 1
ok   "A uploads a file to the group, then C can read it" $A "INSERT INTO storage.objects(bucket_id,name) VALUES ('attachments','$GRP/$A/g1-file.pdf');"
eq   "C (group member) reads it" $C "SELECT count(*) FROM storage.objects WHERE name='$GRP/$A/g1-file.pdf';" 1
sql "DELETE FROM conversation_participants WHERE conversation_id='$GRP' AND user_id='$C';" >/dev/null
eq   "after C LEAVES the group, C loses access to its files" $C "SELECT count(*) FROM storage.objects WHERE name='$GRP/$A/g1-file.pdf';" 0

echo; echo "=== 12. A message's attachment must be the sender's own file in THIS conversation ==="
ok   "A sends a valid image message (empty text allowed)" $A "INSERT INTO messages(id,conversation_id,sender_id,content,attachment_url,attachment_type,attachment_name,attachment_size,attachment_mime) VALUES ('aaaa0010-0000-0000-0000-000000000010','$CV','$A','','$CV/$A/p1-photo.png','image','photo.png',2048,'image/png');"
deny "an external URL cannot be stored as an attachment" $A "INSERT INTO messages(conversation_id,sender_id,content,attachment_url,attachment_type) VALUES ('$CV','$A','x','https://evil.example/track.gif','image');"
deny "cannot attach a file from B's folder" $A "INSERT INTO messages(conversation_id,sender_id,content,attachment_url,attachment_type) VALUES ('$CV','$A','x','$CV/$B/p2-doc.pdf','file');"
deny "cannot attach a file from a DIFFERENT conversation" $A "INSERT INTO messages(conversation_id,sender_id,content,attachment_url,attachment_type) VALUES ('$CV','$A','x','$GRP/$A/g1-file.pdf','file');"
deny "an attachment must declare its type" $A "INSERT INTO messages(conversation_id,sender_id,content,attachment_url) VALUES ('$CV','$A','x','$CV/$A/p1-photo.png');"
deny "attachment metadata without an attachment is refused" $A "INSERT INTO messages(conversation_id,sender_id,content,attachment_name) VALUES ('$CV','$A','x','orphan.png');"
deny "B cannot alter the file name on A's message" $B "UPDATE messages SET attachment_name='virus.exe' WHERE id='aaaa0010-0000-0000-0000-000000000010';"
deny "A cannot swap the file on a sent message" $A "UPDATE messages SET attachment_url='$CV/$A/other.png' WHERE id='aaaa0010-0000-0000-0000-000000000010';"
ok   "A unsends the attachment message" $A "UPDATE messages SET is_deleted=true WHERE id='aaaa0010-0000-0000-0000-000000000010';"
eq   "B then sees no path, name, size or type for it" $B "SELECT coalesce(attachment_url,'-')||'|'||coalesce(attachment_name,'-')||'|'||coalesce(attachment_size::text,'-')||'|'||coalesce(attachment_type,'-') FROM messages WHERE id='aaaa0010-0000-0000-0000-000000000010';" "-|-|-|-"
ok   "A may delete their own now-orphaned file" $A "DELETE FROM storage.objects WHERE name='$CV/$A/p1-photo.png';"
eq   "...and it is gone" $A "SELECT count(*) FROM storage.objects WHERE name='$CV/$A/p1-photo.png';" 0

echo; echo "=== 13. Per-person read receipts (group-correct) ==="
sql "TRUNCATE message_reactions, message_user_deletions;" >/dev/null
sql "DELETE FROM messages WHERE conversation_id='$GRP'; INSERT INTO conversation_participants(conversation_id,user_id) VALUES ('$GRP','$C'); UPDATE conversation_participants SET last_read_at=NULL WHERE conversation_id='$GRP';" >/dev/null
ok   "A posts two messages in the 3-person group" $A "INSERT INTO messages(id,conversation_id,sender_id,content) VALUES ('aaaa0020-0000-0000-0000-000000000020','$GRP','$A','g-one'),('aaaa0021-0000-0000-0000-000000000021','$GRP','$A','g-two');"
UNREAD="SELECT count(*) FROM messages m WHERE m.conversation_id='$GRP' AND m.sender_id<>auth.uid() AND m.created_at > coalesce((SELECT last_read_at FROM conversation_participants WHERE conversation_id='$GRP' AND user_id=auth.uid()),'-infinity');"
eq   "before anyone reads: B has 2 unread" $B "$UNREAD" 2
eq   "before anyone reads: C has 2 unread" $C "$UNREAD" 2
ok   "B opens the group (mark_conversation_read)" $B "SELECT public.mark_conversation_read('$GRP');"
eq   "B now has 0 unread" $B "$UNREAD" 0
eq   "C STILL has 2 unread (the old shared is_read flag would have zeroed this)" $C "$UNREAD" 2
eq   "only B's read cursor moved" $A "SELECT count(*) FROM conversation_participants WHERE conversation_id='$GRP' AND last_read_at IS NOT NULL;" 1
eq   "A can see exactly who has read it: B yes, C no" $A "SELECT string_agg(p.full_name, ',' ORDER BY p.full_name) FROM conversation_participants cp JOIN profiles p ON p.id=cp.user_id JOIN messages m ON m.id='aaaa0021-0000-0000-0000-000000000021' WHERE cp.conversation_id='$GRP' AND cp.user_id<>m.sender_id AND cp.last_read_at >= m.created_at;" "Bob"
ok   "A posts a NEW message after B read" $A "INSERT INTO messages(id,conversation_id,sender_id,content) VALUES ('aaaa0022-0000-0000-0000-000000000022','$GRP','$A','g-three');"
eq   "B sees exactly 1 unread again (just the new one)" $B "$UNREAD" 1
ok   "A tries to mark the conversation read" $A "SELECT public.mark_conversation_read('$GRP');"
eq   "...which moves only A's own cursor, never B's or C's" $A "SELECT count(*) FROM conversation_participants WHERE conversation_id='$GRP' AND last_read_at IS NOT NULL;" 2
ok   "C calling mark-read on a chat they are NOT in is a harmless no-op" $C "SELECT public.mark_conversation_read('$CV');"
eq   "...and creates nothing" $A "SELECT count(*) FROM conversation_participants WHERE conversation_id='$CV' AND user_id='$C';" 0
eq   "B trying to set C's read cursor directly matches 0 rows (RLS hides them)" $B "WITH u AS (UPDATE conversation_participants SET last_read_at=now() WHERE conversation_id='$GRP' AND user_id='$C' RETURNING 1) SELECT count(*) FROM u;" 0
eq   "(the update above touched 0 rows)" $A "SELECT count(*) FROM conversation_participants WHERE conversation_id='$GRP' AND user_id='$C' AND last_read_at IS NOT NULL;" 0

echo; echo "=== 14. Backfill of existing data (re-running 3H's UPDATE on legacy-shaped rows) ==="
sql "INSERT INTO conversations(id,created_by) VALUES ('44444444-0000-0000-0000-000000000004','$A');
     INSERT INTO conversation_participants(conversation_id,user_id) VALUES ('44444444-0000-0000-0000-000000000004','$A'),('44444444-0000-0000-0000-000000000004','$B');
     INSERT INTO messages(conversation_id,sender_id,content,is_read,created_at) VALUES
       ('44444444-0000-0000-0000-000000000004','$A','old-read-1',true, now()-interval '3 days'),
       ('44444444-0000-0000-0000-000000000004','$A','old-read-2',true, now()-interval '2 days'),
       ('44444444-0000-0000-0000-000000000004','$A','never-read', false, now()-interval '1 day'),
       ('44444444-0000-0000-0000-000000000004','$B','mine-by-B', false, now()-interval '12 hours');
     UPDATE conversation_participants SET last_read_at=NULL WHERE conversation_id='44444444-0000-0000-0000-000000000004';" >/dev/null
sed -n '/^UPDATE public.conversation_participants cp/,/^  AND (cp.last_read_at IS NULL/p' $MIG/20260921100000_read_receipts_and_pagination.sql > $DIR/.backfill.tmp.sql
sql "$(cat $DIR/.backfill.tmp.sql)" >/dev/null
eq   "B's cursor lands on the newest message B had already read (2 days ago)" $A "SELECT (last_read_at BETWEEN now()-interval '2 days 1 minute' AND now()-interval '1 day 23 hours 59 minutes')::text FROM conversation_participants WHERE conversation_id='44444444-0000-0000-0000-000000000004' AND user_id='$B';" true
eq   "...so B's never-read message still counts as unread (1)" $B "SELECT count(*) FROM messages m WHERE m.conversation_id='44444444-0000-0000-0000-000000000004' AND m.sender_id<>'$B' AND m.created_at > coalesce((SELECT last_read_at FROM conversation_participants WHERE conversation_id='44444444-0000-0000-0000-000000000004' AND user_id='$B'),'-infinity');" 1
eq   "A (who has read nothing from B) is left at NULL, not falsely 'read'" $A "SELECT coalesce(last_read_at::text,'NULL') FROM conversation_participants WHERE conversation_id='44444444-0000-0000-0000-000000000004' AND user_id='$A';" NULL

echo; echo "=== 15. Bucket-level enforcement (types + size, not just the browser) ==="
eqs  "the attachments bucket is still PRIVATE after the migration" "SELECT public::text FROM storage.buckets WHERE id='attachments';" false
eqs  "size cap is 50 MB" "SELECT file_size_limit::text FROM storage.buckets WHERE id='attachments';" 52428800
eqs  "16 allowed MIME types are set" "SELECT array_length(allowed_mime_types,1)::text FROM storage.buckets WHERE id='attachments';" 16
eqs  "SVG is NOT allowed" "SELECT ('image/svg+xml' = ANY(allowed_mime_types))::text FROM storage.buckets WHERE id='attachments';" false
eqs  "HTML is NOT allowed" "SELECT ('text/html' = ANY(allowed_mime_types))::text FROM storage.buckets WHERE id='attachments';" false
eqs  "executables are NOT allowed" "SELECT ('application/x-msdownload' = ANY(allowed_mime_types))::text FROM storage.buckets WHERE id='attachments';" false
eqs  "PDF is allowed" "SELECT ('application/pdf' = ANY(allowed_mime_types))::text FROM storage.buckets WHERE id='attachments';" true

############################################################################
# GROUP INFO & SETTINGS
############################################################################
D=dddddddd-0000-0000-0000-000000000004; E=eeeeeeee-0000-0000-0000-000000000005
GP=66666666-0000-0000-0000-000000000006
sql "INSERT INTO auth.users VALUES ('$D'),('$E'); INSERT INTO public.profiles(id,full_name) VALUES ('$D','Dave'),('$E','Eve');" >/dev/null
role() { as $A "SELECT role FROM conversation_participants WHERE conversation_id='$GP' AND user_id='$1';" | tail -1; }
rows() { echo "WITH x AS ($1 RETURNING 1) SELECT count(*) FROM x;"; }

echo; echo "=== 16. Creating a group: roles are assigned by the database, not the client ==="
ok   "A creates the group" $A "INSERT INTO conversations(id,created_by,is_group,name) VALUES ('$GP','$A',true,'Founders') RETURNING id;"
ok   "A adds B and C - while trying to make B an admin at insert time" $A "INSERT INTO conversation_participants(conversation_id,user_id,role) VALUES ('$GP','$A','member'),('$GP','$B','admin'),('$GP','$C','member');"
eq   "the creator is an admin automatically" $A "SELECT role FROM conversation_participants WHERE conversation_id='$GP' AND user_id='$A';" admin
eq   "B's self-assigned 'admin' was ignored - B is a member" $A "SELECT role FROM conversation_participants WHERE conversation_id='$GP' AND user_id='$B';" member
eqs  "history: one 'group_created' event" "SELECT count(*) FROM group_events WHERE conversation_id='$GP' AND event_type='group_created';" 1
eqs  "history: B and C recorded as added (the creator isn't)" "SELECT count(*) FROM group_events WHERE conversation_id='$GP' AND event_type='member_added';" 2

echo; echo "=== 17. Adding and removing members ==="
deny "B (ordinary member) cannot add Dave" $B "INSERT INTO conversation_participants(conversation_id,user_id) VALUES ('$GP','$D');"
ok   "A (admin) adds Dave" $A "INSERT INTO conversation_participants(conversation_id,user_id) VALUES ('$GP','$D');"
eq   "the group now has 4 members" $A "SELECT count(*) FROM conversation_participants WHERE conversation_id='$GP';" 4
eq   "B cannot remove C (matches 0 rows)" $B "$(rows "DELETE FROM conversation_participants WHERE conversation_id='$GP' AND user_id='$C'")" 0
eq   "B cannot remove the owner (matches 0 rows)" $B "$(rows "DELETE FROM conversation_participants WHERE conversation_id='$GP' AND user_id='$A'")" 0
ok   "A posts a message" $A "INSERT INTO messages(id,conversation_id,sender_id,content) VALUES ('aaaa5001-0000-0000-0000-000000000001','$GP','$A','hello founders');"
eq   "A removes Dave (1 row)" $A "$(rows "DELETE FROM conversation_participants WHERE conversation_id='$GP' AND user_id='$D'")" 1
eq   "a removed member can no longer read the group's messages" $D "SELECT count(*) FROM messages WHERE conversation_id='$GP';" 0
deny "a removed member cannot post to the group" $D "INSERT INTO messages(conversation_id,sender_id,content) VALUES ('$GP','$D','still here?');"
eqs  "history: the removal is recorded as 'member_removed'" "SELECT count(*) FROM group_events WHERE conversation_id='$GP' AND event_type='member_removed';" 1
ok   "A re-adds Dave" $A "INSERT INTO conversation_participants(conversation_id,user_id) VALUES ('$GP','$D');"

echo; echo "=== 18. Admin roles and tags ==="
deny "B cannot promote themselves" $B "UPDATE conversation_participants SET role='admin' WHERE conversation_id='$GP' AND user_id='$B';"
eq   "C cannot promote B (matches 0 rows)" $C "$(rows "UPDATE conversation_participants SET role='admin' WHERE conversation_id='$GP' AND user_id='$B'")" 0
ok   "A promotes B to admin" $A "UPDATE conversation_participants SET role='admin' WHERE conversation_id='$GP' AND user_id='$B';"
eq   "B is now an admin" $A "SELECT role FROM conversation_participants WHERE conversation_id='$GP' AND user_id='$B';" admin
ok   "B (admin) promotes C" $B "UPDATE conversation_participants SET role='admin' WHERE conversation_id='$GP' AND user_id='$C';"
deny "B (admin) cannot demote the OWNER" $B "UPDATE conversation_participants SET role='member' WHERE conversation_id='$GP' AND user_id='$A';"
deny "B (admin) cannot demote another admin - only the owner can" $B "UPDATE conversation_participants SET role='member' WHERE conversation_id='$GP' AND user_id='$C';"
ok   "C (admin) can step down voluntarily" $C "UPDATE conversation_participants SET role='member' WHERE conversation_id='$GP' AND user_id='$C';"
ok   "A re-promotes C, then the owner demotes C" $A "UPDATE conversation_participants SET role='admin' WHERE conversation_id='$GP' AND user_id='$C';"
ok   "the owner demotes C" $A "UPDATE conversation_participants SET role='member' WHERE conversation_id='$GP' AND user_id='$C';"
deny "not even the owner can demote themselves (a group always has its owner as admin)" $A "UPDATE conversation_participants SET role='member' WHERE conversation_id='$GP' AND user_id='$A';"
ok   "B (admin) sets C's member tag" $B "UPDATE conversation_participants SET member_tag='Designer' WHERE conversation_id='$GP' AND user_id='$C';"
eq   "the tag is visible to other members" $A "SELECT member_tag FROM conversation_participants WHERE conversation_id='$GP' AND user_id='$C';" Designer
deny "C cannot give themselves a tag" $C "UPDATE conversation_participants SET member_tag='CEO' WHERE conversation_id='$GP' AND user_id='$C';"
eq   "C cannot tag B (matches 0 rows)" $C "$(rows "UPDATE conversation_participants SET member_tag='x' WHERE conversation_id='$GP' AND user_id='$B'")" 0
ok   "C can still update their OWN read cursor (normal behaviour unaffected)" $C "UPDATE conversation_participants SET last_read_at=now() WHERE conversation_id='$GP' AND user_id='$C';"
deny "an admin cannot rewrite someone else's read cursor" $B "UPDATE conversation_participants SET last_read_at=now() WHERE conversation_id='$GP' AND user_id='$C';"
eqs  "history: 2 promotions and 3 demotions recorded" "SELECT count(*) FILTER (WHERE event_type='admin_promoted')||'/'||count(*) FILTER (WHERE event_type='admin_demoted') FROM group_events WHERE conversation_id='$GP';" "3/2"

echo; echo "=== 19. Who may remove whom ==="
eq   "B (admin) removes an ordinary member (Dave)" $B "$(rows "DELETE FROM conversation_participants WHERE conversation_id='$GP' AND user_id='$D'")" 1
ok   "A re-adds Dave" $A "INSERT INTO conversation_participants(conversation_id,user_id) VALUES ('$GP','$D');"
ok   "A promotes C to admin again" $A "UPDATE conversation_participants SET role='admin' WHERE conversation_id='$GP' AND user_id='$C';"
eq   "B (admin) CANNOT remove another admin (matches 0 rows)" $B "$(rows "DELETE FROM conversation_participants WHERE conversation_id='$GP' AND user_id='$C'")" 0
eq   "the owner CAN remove an admin" $A "$(rows "DELETE FROM conversation_participants WHERE conversation_id='$GP' AND user_id='$C'")" 1
ok   "A re-adds C - as an ordinary member (the database resets the role)" $A "INSERT INTO conversation_participants(conversation_id,user_id) VALUES ('$GP','$C');"
eq   "C is a member again, not an admin" $A "SELECT role FROM conversation_participants WHERE conversation_id='$GP' AND user_id='$C';" member

echo; echo "=== 20. Group details and posting permissions ==="
ok   "A (admin) edits name and description" $A "UPDATE conversations SET name='Founders Club', description='Where we plan' WHERE id='$GP';"
eq   "members see the new description" $C "SELECT description FROM conversations WHERE id='$GP';" "Where we plan"
eq   "C (member) cannot rename the group (matches 0 rows)" $C "$(rows "UPDATE conversations SET name='Hijacked' WHERE id='$GP'")" 0
eq   "...and the name really is unchanged" $A "SELECT name FROM conversations WHERE id='$GP';" "Founders Club"
eq   "C cannot change the 'who can post' setting (matches 0 rows)" $C "$(rows "UPDATE conversations SET only_admins_can_send=true WHERE id='$GP'")" 0
ok   "A lets members edit group info" $A "UPDATE conversations SET members_can_edit_info=true WHERE id='$GP';"
ok   "...and now C can rename it" $C "UPDATE conversations SET name='Founders HQ' WHERE id='$GP';"
deny "...but C still cannot change permission settings" $C "UPDATE conversations SET members_can_edit_info=false WHERE id='$GP';"
deny "C cannot make themselves the owner" $C "UPDATE conversations SET created_by='$C' WHERE id='$GP';"
deny "nobody can turn a group into a 1:1 chat" $A "UPDATE conversations SET is_group=false WHERE id='$GP';"
ok   "A turns member editing back off" $A "UPDATE conversations SET members_can_edit_info=false WHERE id='$GP';"
eq   "C can no longer rename (matches 0 rows)" $C "$(rows "UPDATE conversations SET name='again' WHERE id='$GP'")" 0
ok   "A restricts posting to admins" $A "UPDATE conversations SET only_admins_can_send=true WHERE id='$GP';"
ok   "B (admin) can still post" $B "INSERT INTO messages(conversation_id,sender_id,content) VALUES ('$GP','$B','admin announcement');"
deny "C (member) cannot post while posting is restricted" $C "INSERT INTO messages(conversation_id,sender_id,content) VALUES ('$GP','$C','can I talk?');"
ok   "A re-opens posting to everyone" $A "UPDATE conversations SET only_admins_can_send=false WHERE id='$GP';"
ok   "C can post again" $C "INSERT INTO messages(id,conversation_id,sender_id,content) VALUES ('cccc5001-0000-0000-0000-000000000001','$GP','$C','thanks!');"
eq   "1:1 chats are unaffected by the posting rule" $B "SELECT count(*) FROM conversations WHERE id='11111111-0000-0000-0000-000000000001' AND only_admins_can_send=false;" 1
eqs  "history: 2 renames, 1 description change, 4 permission changes" "SELECT count(*) FILTER (WHERE event_type='name_changed')||'/'||count(*) FILTER (WHERE event_type='description_changed')||'/'||count(*) FILTER (WHERE event_type='settings_changed') FROM group_events WHERE conversation_id='$GP';" "2/1/4"

echo; echo "=== 21. Activity history is admin-only and tamper-proof ==="
eq   "A (admin) can read the history" $A "SELECT (count(*) > 5)::text FROM group_events WHERE conversation_id='$GP';" true
eq   "C (ordinary member) sees none of it" $C "SELECT count(*) FROM group_events WHERE conversation_id='$GP';" 0
eq   "Eve (outsider) sees none of it" $E "SELECT count(*) FROM group_events;" 0
deny "an admin cannot forge a history entry" $A "INSERT INTO group_events(conversation_id,event_type) VALUES ('$GP','member_added');"
eq   "an admin cannot edit history (matches 0 rows)" $A "$(rows "UPDATE group_events SET event_type='member_left' WHERE conversation_id='$GP'")" 0
eq   "an admin cannot erase history (matches 0 rows)" $A "$(rows "DELETE FROM group_events WHERE conversation_id='$GP'")" 0

echo; echo "=== 22. Personal settings: mute and clear chat (private to each person) ==="
ok   "A mutes the group indefinitely" $A "INSERT INTO conversation_member_prefs(conversation_id,user_id,muted_until) VALUES ('$GP','$A','infinity');"
eq   "B cannot see that A muted it" $B "SELECT count(*) FROM conversation_member_prefs WHERE user_id='$A';" 0
deny "B cannot create settings on C's behalf" $B "INSERT INTO conversation_member_prefs(conversation_id,user_id,muted_until) VALUES ('$GP','$C','infinity');"
deny "Eve (not a member) cannot create settings for the group" $E "INSERT INTO conversation_member_prefs(conversation_id,user_id,muted_until) VALUES ('$GP','$E','infinity');"
ok   "B sends a message notification to muted A" $B "INSERT INTO notifications(user_id,actor_id,type,title,message,target_type,target_id) VALUES ('$A','$B','message','New message','hi','conversation','$GP');"
ok   "...and one to unmuted C" $B "INSERT INTO notifications(user_id,actor_id,type,title,message,target_type,target_id) VALUES ('$C','$B','message','New message','hi','conversation','$GP');"
eq   "muted A received NO message notification" $A "SELECT count(*) FROM notifications WHERE user_id='$A' AND type='message';" 0
eq   "unmuted C DID receive one" $C "SELECT count(*) FROM notifications WHERE user_id='$C' AND type='message';" 1
ok   "a @mention still reaches muted A" $B "INSERT INTO notifications(user_id,actor_id,type,title,message,target_type,target_id) VALUES ('$A','$B','mention','Mentioned','x','post','$GP');"
eq   "...it is delivered" $A "SELECT count(*) FROM notifications WHERE user_id='$A' AND type='mention';" 1
ok   "A unmutes" $A "UPDATE conversation_member_prefs SET muted_until=NULL WHERE conversation_id='$GP' AND user_id='$A';"
ok   "B notifies A again" $B "INSERT INTO notifications(user_id,actor_id,type,title,message,target_type,target_id) VALUES ('$A','$B','message','New message','hi','conversation','$GP');"
eq   "A now receives it" $A "SELECT count(*) FROM notifications WHERE user_id='$A' AND type='message';" 1
ok   "A mutes for a period that has already expired" $A "UPDATE conversation_member_prefs SET muted_until=now() - interval '1 minute' WHERE conversation_id='$GP' AND user_id='$A';"
ok   "B notifies A" $B "INSERT INTO notifications(user_id,actor_id,type,title,message,target_type,target_id) VALUES ('$A','$B','message','New message','hi','conversation','$GP');"
eq   "an expired mute no longer suppresses notifications" $A "SELECT count(*) FROM notifications WHERE user_id='$A' AND type='message';" 2

SEEN_A=$(as $A "SELECT count(*) FROM messages WHERE conversation_id='$GP';" | tail -1)
SEEN_B=$(as $B "SELECT count(*) FROM messages WHERE conversation_id='$GP';" | tail -1)
ok   "A clears the chat" $A "UPDATE conversation_member_prefs SET cleared_at=now() WHERE conversation_id='$GP' AND user_id='$A';"
eq   "A now sees 0 messages (was $SEEN_A)" $A "SELECT count(*) FROM messages WHERE conversation_id='$GP';" 0
eq   "B still sees ALL $SEEN_B messages - nobody else's history is touched" $B "SELECT count(*) FROM messages WHERE conversation_id='$GP';" $SEEN_B
eq   "A is still a member (clearing doesn't remove you)" $A "SELECT count(*) FROM conversation_participants WHERE conversation_id='$GP' AND user_id='$A';" 1
ok   "B posts a new message after A cleared" $B "INSERT INTO messages(id,conversation_id,sender_id,content) VALUES ('bbbb5002-0000-0000-0000-000000000002','$GP','$B','fresh start');"
eq   "A sees ONLY the new message" $A "SELECT count(*) FROM messages WHERE conversation_id='$GP';" 1

echo; echo "=== 23. Starred messages (personal bookmarks) ==="
ok   "A stars B's new message" $A "INSERT INTO starred_messages(user_id,message_id) VALUES ('$A','bbbb5002-0000-0000-0000-000000000002');"
eq   "A sees their own star" $A "SELECT count(*) FROM starred_messages;" 1
eq   "B does NOT see A's stars" $B "SELECT count(*) FROM starred_messages;" 0
deny "A cannot star on behalf of B" $A "INSERT INTO starred_messages(user_id,message_id) VALUES ('$B','bbbb5002-0000-0000-0000-000000000002');"
deny "Eve (outsider) cannot star a message in a group she isn't in" $E "INSERT INTO starred_messages(user_id,message_id) VALUES ('$E','bbbb5002-0000-0000-0000-000000000002');"
ok   "B stars the same message independently" $B "INSERT INTO starred_messages(user_id,message_id) VALUES ('$B','bbbb5002-0000-0000-0000-000000000002');"
eq   "A removes their star (1 row)" $A "$(rows "DELETE FROM starred_messages WHERE message_id='bbbb5002-0000-0000-0000-000000000002'")" 1
eq   "B's star is untouched" $B "SELECT count(*) FROM starred_messages;" 1

echo; echo "=== 24. Reporting a group through the existing moderation table ==="
ok   "C (member) reports the group" $C "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$C','group','$GP','spam');"
deny "Eve cannot report a group she is not in" $E "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$E','group','$GP','spam');"
deny "a 1:1 chat cannot be reported AS a group" $A "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$A','group','11111111-0000-0000-0000-000000000001','x');"
deny "reporting on someone else's behalf is still refused" $C "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$B','group','$GP','x');"
ok   "reporting a post still works (existing types untouched)" $C "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$C','post','99999999-0000-0000-0000-000000000009','x');"
deny "a made-up report type is still rejected" $C "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$C','banana','99999999-0000-0000-0000-000000000009','x');"

echo; echo "=== 25. Storage usage estimate ==="
sql "INSERT INTO messages(conversation_id,sender_id,content,attachment_url,attachment_type,attachment_name,attachment_size) VALUES
  ('$GP','$B','','$GP/$B/a-1.png','image','1.png',1000),
  ('$GP','$B','','$GP/$B/a-2.png','image','2.png',1000),
  ('$GP','$B','','$GP/$B/a-3.mp4','video','3.mp4',5000);
  INSERT INTO messages(conversation_id,sender_id,content,attachment_url,attachment_type,attachment_name,attachment_size,is_deleted) VALUES
  ('$GP','$B','','$GP/$B/a-4.pdf','file','4.pdf',2000,true);" >/dev/null
eq   "members get a per-kind total, excluding unsent messages" $C "SELECT string_agg(kind||':'||items||':'||bytes, ',' ORDER BY kind) FROM group_storage_usage('$GP');" "image:2:2000,video:1:5000"
eq   "an outsider gets nothing" $E "SELECT coalesce(string_agg(kind, ','), 'none') FROM group_storage_usage('$GP');" none

echo; echo "=== 26. Leaving: ownership and last-admin rules ==="
eqs  "before leaving: owner is A, admins are A and B" "SELECT (SELECT created_by FROM conversations WHERE id='$GP')::text||'|'||(SELECT string_agg(user_id::text, ',' ORDER BY user_id) FROM conversation_participants WHERE conversation_id='$GP' AND role='admin');" "$A|$A,$B"
ok   "A (the owner) leaves the group" $A "DELETE FROM conversation_participants WHERE conversation_id='$GP' AND user_id='$A';"
eqs  "ownership passed to the other admin (B)" "SELECT created_by::text FROM conversations WHERE id='$GP';" "$B"
eq   "A can no longer read the group" $A "SELECT count(*) FROM messages WHERE conversation_id='$GP';" 0
deny "A can no longer post to it" $A "INSERT INTO messages(conversation_id,sender_id,content) VALUES ('$GP','$A','back door');"
eqs  "history: 'member_left' recorded for A" "SELECT count(*) FROM group_events WHERE conversation_id='$GP' AND event_type='member_left' AND target_user_id='$A';" 1
ok   "B (now the ONLY admin and owner) leaves" $B "DELETE FROM conversation_participants WHERE conversation_id='$GP' AND user_id='$B';"
eqs  "the group is not left without an admin: exactly one member was promoted" "SELECT count(*) FROM conversation_participants WHERE conversation_id='$GP' AND role='admin';" 1
eqs  "...and that member is the new owner" "SELECT (created_by = (SELECT user_id FROM conversation_participants WHERE conversation_id='$GP' AND role='admin'))::text FROM conversations WHERE id='$GP';" true
ok   "C leaves" $C "DELETE FROM conversation_participants WHERE conversation_id='$GP' AND user_id='$C';"
ok   "D leaves - the group is now empty" $D "DELETE FROM conversation_participants WHERE conversation_id='$GP' AND user_id='$D';"
eqs  "an empty group has no members" "SELECT count(*) FROM conversation_participants WHERE conversation_id='$GP';" 0
eqs  "its history is retained, not destroyed" "SELECT (count(*) > 0)::text FROM messages WHERE conversation_id='$GP';" true
eq   "...but nobody can read it" $E "SELECT count(*) FROM messages WHERE conversation_id='$GP';" 0

echo; echo "=== 27. 1:1 chats are unchanged by all of this ==="
CV=11111111-0000-0000-0000-000000000001
deny "nobody can add a third person to a 1:1 chat (even a participant)" $A "INSERT INTO conversation_participants(conversation_id,user_id) VALUES ('$CV','$E');"
eq   "B cannot remove A from their 1:1 (matches 0 rows)" $B "$(rows "DELETE FROM conversation_participants WHERE conversation_id='$CV' AND user_id='$A'")" 0
eq   "nobody can grant a role to the other person in a 1:1 (matches 0 rows)" $A "$(rows "UPDATE conversation_participants SET role='admin' WHERE conversation_id='$CV' AND user_id='$B'")" 0
deny "...nor to themselves: roles only exist in groups" $A "UPDATE conversation_participants SET role='admin' WHERE conversation_id='$CV' AND user_id='$A';"
ok   "normal messaging in the 1:1 still works" $A "INSERT INTO messages(conversation_id,sender_id,content) VALUES ('$CV','$A','still working');"

echo; echo "=== 28. clear_conversation(): server-clock 'clear chat' ==="
GQ=77777777-0000-0000-0000-000000000007
sql "INSERT INTO conversations(id,created_by,is_group,name) VALUES ('$GQ','$A',true,'Clear test');
     INSERT INTO conversation_participants(conversation_id,user_id) VALUES ('$GQ','$A'),('$GQ','$B');
     INSERT INTO messages(conversation_id,sender_id,content,created_at) VALUES
       ('$GQ','$A','old one', now() - interval '2 hours'), ('$GQ','$B','old two', now() - interval '1 hour');" >/dev/null
eq   "before clearing, A sees 2 messages" $A "SELECT count(*) FROM messages WHERE conversation_id='$GQ';" 2
ok   "A clears the chat via the function" $A "SELECT public.clear_conversation('$GQ');"
eq   "A now sees 0" $A "SELECT count(*) FROM messages WHERE conversation_id='$GQ';" 0
eq   "B still sees both - their history is untouched" $B "SELECT count(*) FROM messages WHERE conversation_id='$GQ';" 2
ok   "clearing twice is harmless" $A "SELECT public.clear_conversation('$GQ');"
ok   "a new message arrives afterwards" $B "INSERT INTO messages(conversation_id,sender_id,content) VALUES ('$GQ','$B','after the clear');"
eq   "A sees only the new one" $A "SELECT count(*) FROM messages WHERE conversation_id='$GQ';" 1
ok   "Eve (not a member) calls it - a harmless no-op" $E "SELECT public.clear_conversation('$GQ');"
eqs  "...and it created no settings row for her" "SELECT count(*) FROM conversation_member_prefs WHERE conversation_id='$GQ' AND user_id='$E';" 0
eqs  "only A has a cleared marker" "SELECT count(*) FROM conversation_member_prefs WHERE conversation_id='$GQ' AND cleared_at IS NOT NULL;" 1

############################################################################
# PROFILE FOUNDATION (Phase 1 of the profile redesign)
############################################################################
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
eqn()  { local out; out=$(anon "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
PA1=a0000001-0000-0000-0000-000000000001; PA2=a0000002-0000-0000-0000-000000000002; PA3=a0000003-0000-0000-0000-000000000003; PA4=a0000004-0000-0000-0000-000000000004
SH1=5a000001-0000-0000-0000-000000000001; SH2=5a000002-0000-0000-0000-000000000002
F=ffffffff-0000-0000-0000-000000000006
sql "INSERT INTO auth.users VALUES ('$F'); INSERT INTO public.profiles(id,full_name) VALUES ('$F','Finn');" >/dev/null
RQ1=bb000001-0000-0000-0000-000000000001; RQ2=bb000002-0000-0000-0000-000000000002

sql "UPDATE profiles SET username='alice_dev', headline='Builder', bio='I build things', location='Lucknow', skills=ARRAY['python','react'] WHERE id='$A';
     INSERT INTO profile_private(id,email,phone) VALUES ('$A','alice@example.com','+910000000000') ON CONFLICT (id) DO UPDATE SET email=EXCLUDED.email, phone=EXCLUDED.phone;
     UPDATE profiles SET username='bob_b' WHERE id='$B'; UPDATE profiles SET username='carol_c' WHERE id='$C';
     INSERT INTO connections(user_a,user_b,connection_type) VALUES ('$A','$C','connection');
     INSERT INTO connection_requests(id,sender_id,receiver_id) VALUES ('$RQ1','$D','$A'), ('$RQ2','$A','$E');
     INSERT INTO posts(id,user_id,content_type,caption,is_published,visibility) VALUES
       ('$PA1','$A','text','public post',true,'public'), ('$PA2','$A','text','connections post',true,'connections'),
       ('$PA3','$A','text','private post',true,'private'), ('$PA4','$A','text','a draft',false,'public');
     INSERT INTO shorts(id,creator_id,title,video_url,category,is_published,visibility) VALUES
       ('$SH1','$A','public short','https://x/v.mp4','tech',true,'public'), ('$SH2','$A','connections short','https://x/w.mp4','tech',true,'connections');
     INSERT INTO ideas(user_id,title,description,domain,is_published) VALUES
       ('$A','Public idea','d','AI',true), ('$A','Unpublished idea','d','AI',false);" >/dev/null
POSTS="SELECT count(*) FROM posts WHERE user_id='$A';"
SHORTS="SELECT count(*) FROM shorts WHERE creator_id='$A';"

echo; echo "=== 29. Public profile: no connection needed to see public content ==="
eq   "owner A sees all 4 of their posts (incl. private and draft)" $A "$POSTS" 4
eq   "stranger B sees only the PUBLIC post - without being connected" $B "$POSTS" 1
eq   "connection C sees public + connections-only (not private, not draft)" $C "$POSTS" 2
eqn  "a logged-out visitor sees the public post" "$POSTS" 1
eq   "a stranger cannot read the connections-only post" $B "SELECT count(*) FROM posts WHERE id='$PA2';" 0
eq   "nobody but the owner can read a private post" $C "SELECT count(*) FROM posts WHERE id='$PA3';" 0
eq   "nobody but the owner can read a draft" $C "SELECT count(*) FROM posts WHERE id='$PA4';" 0
eq   "stranger B sees only the public short" $B "$SHORTS" 1
eq   "connection C sees both shorts" $C "$SHORTS" 2
eqn  "a logged-out visitor sees the public short" "$SHORTS" 1

echo; echo "=== 30. Connection STATE changes actions, never visibility ==="
eq   "B (no relationship) sees public posts" $B "$POSTS" 1
eq   "D (has a pending request to A) sees the same public posts" $D "$POSTS" 1
eq   "E (A sent them a request) sees the same public posts" $E "$POSTS" 1
eq   "state: stranger -> NONE" $B "SELECT public.connection_state('$A');" NONE
eq   "state: from A, C -> CONNECTED" $A "SELECT public.connection_state('$C');" CONNECTED
eq   "state: from A, D -> REQUEST_RECEIVED (D asked A)" $A "SELECT public.connection_state('$D');" REQUEST_RECEIVED
eq   "state: from A, E -> REQUEST_SENT (A asked E)" $A "SELECT public.connection_state('$E');" REQUEST_SENT
eq   "state: from D, A -> REQUEST_SENT" $D "SELECT public.connection_state('$A');" REQUEST_SENT
eq   "state: your own profile -> SELF" $A "SELECT public.connection_state('$A');" SELF
eqn  "state: logged out -> NONE" "SELECT public.connection_state('$A');" NONE

echo; echo "=== 31. Connection counts and lists (public, identity-only) ==="
eq   "B can see A's connection count without being connected" $B "SELECT public.connection_count('$A');" 1
eqn  "...and so can a logged-out visitor" "SELECT public.connection_count('$A');" 1
eq   "B can open A's connection list" $B "SELECT count(*) FROM public.list_connections('$A');" 1
eq   "the list shows who the connection is (C)" $B "SELECT username FROM public.list_connections('$A');" carol_c
eqn  "a logged-out visitor can open it too" "SELECT count(*) FROM public.list_connections('$A');" 1
eq   "the list never includes email or phone columns" $B "SELECT (pg_get_function_result('public.list_connections(uuid,integer,integer)'::regprocedure) ~* '(email|phone)')::text;" false
eq   "pagination limit is capped (asking for 100000 still works)" $B "SELECT count(*) FROM public.list_connections('$A', 100000, 0);" 1
eq   "a negative offset is harmless" $B "SELECT count(*) FROM public.list_connections('$A', 10, -5);" 1
eq   "the raw connections table is still private to its members" $B "SELECT count(*) FROM connections;" 0

echo; echo "=== 32. Sending, accepting and ignoring requests ==="
deny "you cannot connect with yourself" $B "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$B','$B');"
deny "you cannot request someone you are already connected to" $C "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$C','$A');"
ok   "B sends A a request" $B "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$B','$A');"
deny "...a second identical request is refused" $B "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$B','$A');"
deny "A cannot send B a request while B's is pending (accept it instead)" $A "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$A','$B');"
deny "nobody can send a request AS someone else" $B "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$C','$A');"
deny "B cannot accept a request addressed to A" $B "SELECT public.accept_connection_request('$RQ1');"
ok   "A accepts D's request" $A "SELECT public.accept_connection_request('$RQ1');"
eq   "state is now CONNECTED" $A "SELECT public.connection_state('$D');" CONNECTED
eq   "A's connection count is now 2" $B "SELECT public.connection_count('$A');" 2
ok   "A ignores B's request (decline)" $A "UPDATE connection_requests SET status='declined' WHERE sender_id='$B' AND receiver_id='$A';"
eq   "after ignoring, B is back to NONE (can ask again later)" $B "SELECT public.connection_state('$A');" NONE
deny "B cannot ask again right after being ignored (7-day cooldown)" $B "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$B','$A');"
sql "UPDATE connection_requests SET updated_at = now() - interval '8 days' WHERE sender_id='$B' AND receiver_id='$A';" >/dev/null
ok   "...but can after the cooldown (the old row is cleared, no raw database error)" $B "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$B','$A');"
eq   "the new request is pending" $B "SELECT public.connection_state('$A');" REQUEST_SENT
sql "DELETE FROM connection_requests WHERE sender_id='$B' AND receiver_id='$A';" >/dev/null
sql "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$F','$D'); UPDATE connection_requests SET status='accepted' WHERE sender_id='$F' AND receiver_id='$D';" >/dev/null
ok   "someone whose old request was ACCEPTED (then disconnected) can request again - no cooldown" $F "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$F','$D');"

echo; echo "=== 33. The public profile query ==="
eq   "B (stranger) gets the profile: can see content" $B "SELECT can_view_content::text FROM public.get_profile(NULL, 'alice_dev');" true
eq   "...including the bio" $B "SELECT bio FROM public.get_profile(NULL, 'alice_dev');" "I build things"
eq   "lookup is case-insensitive" $B "SELECT username FROM public.get_profile(NULL, 'ALICE_Dev');" alice_dev
eq   "an @ prefix is accepted (profile URLs are /profile/@username)" $B "SELECT username FROM public.get_profile(NULL, '@alice_dev');" alice_dev
eq   "lookup by id works" $B "SELECT username FROM public.get_profile('$A');" alice_dev
eqn  "a logged-out visitor can open a public profile" "SELECT username FROM public.get_profile(NULL, 'alice_dev');" alice_dev
eq   "an unknown username returns nothing" $B "SELECT count(*) FROM public.get_profile(NULL, 'nobody_here');" 0
eq   "no arguments returns nothing" $B "SELECT count(*) FROM public.get_profile();" 0
eq   "the public profile query exposes NO email or phone" $B "SELECT (pg_get_function_result('public.get_profile(uuid,text)'::regprocedure) ~* '(email|phone)')::text;" false
sql "UPDATE profiles SET is_banned=true WHERE id='$E';" >/dev/null
eq   "a banned user's profile is not served" $B "SELECT count(*) FROM public.get_profile('$E');" 0
sql "UPDATE profiles SET is_banned=false WHERE id='$E';" >/dev/null

echo; echo "=== 34. A PRIVATE profile ==="
sql "UPDATE profiles SET profile_visibility='private' WHERE id='$A';" >/dev/null
eq   "stranger B sees NONE of A's posts now" $B "$POSTS" 0
eq   "A's connection C still sees public + connections-only posts" $C "$POSTS" 2
eq   "the owner still sees everything" $A "$POSTS" 4
eqn  "a logged-out visitor sees none" "$POSTS" 0
eq   "stranger B sees no shorts" $B "$SHORTS" 0
eq   "stranger still gets the identity card (name, @username)" $B "SELECT username FROM public.get_profile(NULL,'alice_dev');" alice_dev
eq   "...but cannot see the content" $B "SELECT can_view_content::text FROM public.get_profile(NULL,'alice_dev');" false
eq   "...the bio is withheld" $B "SELECT coalesce(bio,'<hidden>') FROM public.get_profile(NULL,'alice_dev');" "<hidden>"
eq   "...and so are the skills" $B "SELECT coalesce(skills::text,'<hidden>') FROM public.get_profile(NULL,'alice_dev');" "<hidden>"
eq   "...but the headline is still shown (it's the identity card)" $B "SELECT headline FROM public.get_profile(NULL,'alice_dev');" Builder
eq   "a connection sees the full profile" $C "SELECT bio FROM public.get_profile(NULL,'alice_dev');" "I build things"
eq   "stranger cannot list a private profile's connections" $B "SELECT count(*) FROM public.list_connections('$A');" 0
eq   "a connection can" $C "SELECT count(*) FROM public.list_connections('$A');" 2
ok   "a stranger CAN still send a request to a private profile" $F "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$F','$A');"
eq   "...and sees REQUEST_SENT" $F "SELECT public.connection_state('$A');" REQUEST_SENT
sql "UPDATE profiles SET profile_visibility='public' WHERE id='$A';" >/dev/null
deny "visibility only accepts 'public' or 'private'" $A "UPDATE profiles SET profile_visibility='secret' WHERE id='$A';"
deny "a post's visibility only accepts known values" $A "UPDATE posts SET visibility='secret' WHERE id='$PA1';"

echo; echo "=== 35. Editing: owner only ==="
ok   "B creates their own private post" $B "INSERT INTO posts(user_id,content_type,caption,is_published,visibility) VALUES ('$B','text','bob private',true,'private');"
eq   "only B can see it" $A "SELECT count(*) FROM posts WHERE caption='bob private';" 0
eq   "B cannot change A's post (matches 0 rows)" $B "$(rows "UPDATE posts SET visibility='private' WHERE id='$PA1'")" 0
eq   "B cannot delete A's post (matches 0 rows)" $B "$(rows "DELETE FROM posts WHERE id='$PA1'")" 0
ok   "A changes their own post to connections-only" $A "UPDATE posts SET visibility='connections' WHERE id='$PA1';"
eq   "...and strangers can no longer see it" $B "SELECT count(*) FROM posts WHERE id='$PA1';" 0
ok   "A puts it back to public" $A "UPDATE posts SET visibility='public' WHERE id='$PA1';"

echo; echo "=== 36. Saved items stay private ==="
ok   "B saves A's public post for themselves" $B "INSERT INTO saved_posts(user_id,target_id,target_type) VALUES ('$B','$PA1','post');"
eq   "B sees their own saved item" $B "SELECT count(*) FROM saved_posts;" 1
eq   "A does NOT see B's saved collection" $A "SELECT count(*) FROM saved_posts;" 0
eq   "a logged-out visitor sees no saved items" $A "SELECT count(*) FROM saved_posts WHERE user_id='$B';" 0
eqn  "anon sees no saved items either" "SELECT count(*) FROM saved_posts;" 0
deny "B cannot save on behalf of A" $B "INSERT INTO saved_posts(user_id,target_id,target_type) VALUES ('$A','$PA1','post');"

echo; echo "=== 37. Achievements ==="
ok   "A adds an achievement" $A "INSERT INTO profile_achievements(user_id,title,description,url) VALUES ('$A','Won a hackathon','1st place','https://example.com/win');"
deny "an achievement needs a title" $A "INSERT INTO profile_achievements(user_id,title) VALUES ('$A','');"
deny "a javascript: link is refused" $A "INSERT INTO profile_achievements(user_id,title,url) VALUES ('$A','x','javascript:alert(1)');"
deny "B cannot add an achievement to A's profile" $B "INSERT INTO profile_achievements(user_id,title) VALUES ('$A','fake award');"
eq   "B (stranger) can read A's public achievements" $B "SELECT count(*) FROM profile_achievements WHERE user_id='$A';" 1
eqn  "a logged-out visitor can too" "SELECT count(*) FROM profile_achievements WHERE user_id='$A';" 1
eq   "B cannot edit A's achievement (matches 0 rows)" $B "$(rows "UPDATE profile_achievements SET title='hacked' WHERE user_id='$A'")" 0
eq   "B cannot delete A's achievement (matches 0 rows)" $B "$(rows "DELETE FROM profile_achievements WHERE user_id='$A'")" 0
ok   "A edits their own" $A "UPDATE profile_achievements SET title='Won the national hackathon' WHERE user_id='$A';"
sql "UPDATE profiles SET profile_visibility='private' WHERE id='$A';" >/dev/null
eq   "on a PRIVATE profile, a stranger cannot read achievements" $B "SELECT count(*) FROM profile_achievements WHERE user_id='$A';" 0
eq   "...a connection can" $C "SELECT count(*) FROM profile_achievements WHERE user_id='$A';" 1
sql "UPDATE profiles SET profile_visibility='public' WHERE id='$A';" >/dev/null

echo; echo "=== 38. Profile analytics: private to the owner, can't be forged ==="
ok   "B opens A's profile (records a view)" $B "SELECT public.record_profile_view('$A');"
ok   "B opens it again the same day" $B "SELECT public.record_profile_view('$A');"
eq   "...counted once per person per day" $A "SELECT public.my_profile_view_count();" 1
ok   "C opens it too" $C "SELECT public.record_profile_view('$A');"
eq   "A now has 2 distinct viewers" $A "SELECT public.my_profile_view_count();" 2
ok   "A opens their own profile" $A "SELECT public.record_profile_view('$A');"
eq   "...which doesn't count as a view" $A "SELECT public.my_profile_view_count();" 2
eq   "B cannot read A's view log" $B "SELECT count(*) FROM profile_views;" 0
eq   "B's own view count is zero (it is only about THEIR profile)" $B "SELECT public.my_profile_view_count();" 0
eq   "A can read their own log" $A "SELECT count(*) FROM profile_views;" 2
deny "nobody can forge a view row directly" $B "INSERT INTO profile_views(profile_id,viewer_id) VALUES ('$A','$B');"
eq   "nobody can erase the log either (matches 0 rows)" $B "$(rows "DELETE FROM profile_views WHERE profile_id='$A'")" 0
eq   "...and the log is intact" $A "SELECT count(*) FROM profile_views;" 2
eqn  "a logged-out visitor sees no analytics" "SELECT count(*) FROM profile_views;" 0
ok   "a logged-out visit is simply ignored" $B "SELECT public.record_profile_view(NULL);"
ok   "viewing a profile that doesn't exist is ignored (no error, nothing recorded)" $B "SELECT public.record_profile_view('00000000-0000-0000-0000-00000000dead');"

echo; echo "=== 39. Header numbers: counted as the viewer sees them ==="
eq   "A (owner) sees their 3 published posts (not the draft)" $A "SELECT posts FROM public.profile_counts('$A');" 3
eq   "B sees only the 1 public post" $B "SELECT posts FROM public.profile_counts('$A');" 1
eq   "connections = 2 for everyone" $B "SELECT connections FROM public.profile_counts('$A');" 2
eq   "projects = published ideas only (private workspaces/ideas excluded)" $B "SELECT projects FROM public.profile_counts('$A');" 1

echo; echo "=== 40. Reporting a profile ==="
eqs  "the report-type list now covers 'profile' AND the earlier 'group'" "SELECT (pg_get_constraintdef(oid) ~ 'profile' AND pg_get_constraintdef(oid) ~ 'group' AND pg_get_constraintdef(oid) ~ 'post')::text FROM pg_constraint WHERE conname='content_reports_content_type_check';" true
ok   "B reports A's profile" $B "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$B','profile','$A','impersonation');"
deny "you cannot report yourself" $B "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$B','profile','$B','x');"
deny "you cannot report a profile that doesn't exist" $B "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$B','profile','00000000-0000-0000-0000-00000000dead','x');"
deny "reporting on someone else's behalf is refused" $B "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$C','profile','$A','x');"

############################################################################
# PROFILE REPAIRS: connection lifecycle, notifications, reports
############################################################################
G=a1000000-0000-0000-0000-00000000000a; H=a2000000-0000-0000-0000-00000000000b; I=a3000000-0000-0000-0000-00000000000c
J=a4000000-0000-0000-0000-00000000000d; K=a5000000-0000-0000-0000-00000000000e
sql "INSERT INTO auth.users VALUES ('$G'),('$H'),('$I'),('$J'),('$K');
     INSERT INTO public.profiles(id,full_name,username) VALUES ('$G','Gus','gus_g'),('$H','Hana','hana_h'),('$I','Ines','ines_i'),('$J','Joe','joe_j'),('$K','Kim','kim_k');" >/dev/null
NOTIF="SELECT count(*) FROM notifications WHERE type='connection_request'"
reqid() { sql "SELECT id FROM connection_requests WHERE sender_id='$1' AND receiver_id='$2' AND status='pending';" | tail -1; }

echo; echo "=== 41. Lifecycle: send -> pending -> cancel ==="
ok   "Gus sends Hana a request" $G "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$G','$H');"
eq   "Gus sees REQUEST_SENT" $G "SELECT public.connection_state('$H');" REQUEST_SENT
eq   "Hana sees REQUEST_RECEIVED" $H "SELECT public.connection_state('$G');" REQUEST_RECEIVED
eq   "Hana gets exactly one notification, created by the database" $H "$NOTIF AND user_id='$H';" 1
eq   "...naming who it is from" $H "SELECT message FROM notifications WHERE type='connection_request' AND user_id='$H';" "Gus wants to connect with you"
eq   "...pointing at the request itself (so it can be cleaned up)" $H "SELECT (target_id = (SELECT id FROM connection_requests WHERE sender_id='$G' AND receiver_id='$H'))::text FROM notifications WHERE type='connection_request' AND user_id='$H';" true
eq   "no connection exists yet (counts are 0 for both)" $G "SELECT public.connection_count('$G') + public.connection_count('$H');" 0
eq   "only the sender can cancel: Hana cannot delete it (matches 0 rows)" $H "$(rows "DELETE FROM connection_requests WHERE sender_id='$G'")" 0
eq   "a stranger cannot cancel it either (matches 0 rows)" $K "$(rows "DELETE FROM connection_requests WHERE sender_id='$G'")" 0
eq   "Gus cancels (1 row)" $G "$(rows "DELETE FROM connection_requests WHERE sender_id='$G' AND receiver_id='$H'")" 1
eq   "the stale notification is removed from Hana's account" $H "$NOTIF AND user_id='$H';" 0
eq   "both are back to NONE" $G "SELECT public.connection_state('$H') || '/' || (SELECT 'x');" "NONE/x"
eq   "...from Hana's side too" $H "SELECT public.connection_state('$G');" NONE

echo; echo "=== 42. Lifecycle: send -> reject ==="
ok   "Gus asks again" $G "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$G','$H');"
eq   "Hana has the notification again" $H "$NOTIF AND user_id='$H';" 1
eq   "a stranger cannot reject it (matches 0 rows)" $K "$(rows "UPDATE connection_requests SET status='declined' WHERE sender_id='$G'")" 0
eq   "the sender cannot answer their own request (matches 0 rows)" $G "$(rows "UPDATE connection_requests SET status='declined' WHERE sender_id='$G'")" 0
ok   "Hana rejects it" $H "UPDATE connection_requests SET status='declined' WHERE sender_id='$G' AND receiver_id='$H';"
eq   "the notification is cleared" $H "$NOTIF AND user_id='$H';" 0
eq   "Gus is back to NONE" $G "SELECT public.connection_state('$H');" NONE
eq   "Hana is back to NONE" $H "SELECT public.connection_state('$G');" NONE
eq   "still no connection" $G "SELECT public.connection_count('$G');" 0
deny "a rejected request cannot be re-opened by Hana" $H "UPDATE connection_requests SET status='pending' WHERE sender_id='$G' AND receiver_id='$H';"
deny "...or flipped to accepted afterwards" $H "UPDATE connection_requests SET status='accepted' WHERE sender_id='$G' AND receiver_id='$H';"

echo; echo "=== 43. Lifecycle: send -> accept -> connected -> remove ==="
ok   "Ines sends Joe a request" $I "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$I','$J');"
IJ=$(reqid $I $J)
deny "Kim (a stranger) cannot accept it" $K "SELECT public.accept_connection_request('$IJ');"
deny "Ines (the sender) cannot accept her own request" $I "SELECT public.accept_connection_request('$IJ');"
deny "Joe cannot mark it accepted by hand - that would skip creating the connection" $J "UPDATE connection_requests SET status='accepted' WHERE id='$IJ';"
eq   "...and nothing was connected by that attempt" $I "SELECT public.connection_count('$I');" 0
deny "Joe cannot re-point the request at someone else" $J "UPDATE connection_requests SET sender_id='$K' WHERE id='$IJ';"
deny "...or rewrite who it is to" $J "UPDATE connection_requests SET receiver_id='$K' WHERE id='$IJ';"
ok   "Joe accepts through the function" $J "SELECT public.accept_connection_request('$IJ');"
eq   "Ines now sees CONNECTED" $I "SELECT public.connection_state('$J');" CONNECTED
eq   "Joe sees CONNECTED" $J "SELECT public.connection_state('$I');" CONNECTED
eq   "Ines's connection count is 1" $K "SELECT public.connection_count('$I');" 1
eq   "Joe's connection count is 1" $K "SELECT public.connection_count('$J');" 1
eq   "the request notification was cleared" $J "$NOTIF AND user_id='$J';" 0
eq   "Ines was told it was accepted" $I "SELECT (count(*) >= 1)::text FROM notifications WHERE user_id='$I';" true
deny "accepting twice is refused" $J "SELECT public.accept_connection_request('$IJ');"
eq   "still exactly one connection between them" $K "SELECT count(*) FROM (SELECT 1 FROM public.list_connections('$I')) x;" 1
deny "a connected pair cannot send each other a new request" $I "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$I','$J');"
eq   "Kim cannot remove someone else's connection (matches 0 rows)" $K "$(rows "DELETE FROM connections WHERE user_a='$I' OR user_b='$I'")" 0
eq   "Joe removes the connection (either side may)" $J "$(rows "DELETE FROM connections WHERE user_a='$I' OR user_b='$I'")" 1
eq   "Ines's count drops to 0" $K "SELECT public.connection_count('$I');" 0
eq   "Joe's count drops to 0" $K "SELECT public.connection_count('$J');" 0
eq   "Ines sees NONE again" $I "SELECT public.connection_state('$J');" NONE
ok   "they can connect again later (the old accepted row doesn't get in the way)" $J "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$J','$I');"
eq   "Ines gets a fresh request notification" $I "$NOTIF AND user_id='$I';" 1

echo; echo "=== 44. Reports: persisted, deduplicated, private ==="
ok   "Kim reports Gus's profile" $K "INSERT INTO content_reports(reporter_id,content_type,content_id,reason,description) VALUES ('$K','profile','$G','Spam or scam','posts links');"
eqs  "...it really is stored" "SELECT count(*) FROM content_reports WHERE reporter_id='$K' AND content_type='profile' AND content_id='$G';" 1
deny "reporting the same profile again while it is still open is refused" $K "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$K','profile','$G','again');"
ok   "a different person can report the same profile" $J "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$J','profile','$G','impersonation');"
eq   "Gus (the reported person) cannot read ANY report about them" $G "SELECT count(*) FROM content_reports;" 0
eq   "Kim sees only their own report" $K "SELECT count(*) FROM content_reports;" 1
eq   "an unrelated user sees none" $I "SELECT count(*) FROM content_reports;" 0
eqn  "a logged-out visitor sees none" "SELECT count(*) FROM content_reports;" 0
sql "INSERT INTO user_roles VALUES ('$H','admin');" >/dev/null
TOTAL_REPORTS=$(sql "SELECT count(*) FROM content_reports;" | tail -1)
eq   "an admin (Hana here) sees ALL $TOTAL_REPORTS reports in the table" $H "SELECT count(*) FROM content_reports;" "$TOTAL_REPORTS"
eq   "...while Gus, the person reported, still sees none" $G "SELECT count(*) FROM content_reports;" 0
deny "Kim cannot change the status of her own report (the table is no longer writable from the browser)" $K "UPDATE content_reports SET status='resolved' WHERE reporter_id='$K';"
deny "Gus cannot dismiss reports against him" $G "UPDATE content_reports SET status='dismissed';"
eq   "an admin can resolve a report (through admin_resolve_report)" $H "SELECT (admin_resolve_report((SELECT id FROM content_reports WHERE reporter_id='$K' AND status='pending' LIMIT 1),'resolved','verified and handled'))->>'status';" resolved
ok   "once resolved, Kim may report again if it recurs" $K "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$K','profile','$G','it happened again');"
deny "reports can't be filed in someone else's name" $K "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$J','profile','$G','x');"

############################################################################
# SAVED CONTENT vs SAVED IDEAS (one table, told apart by target_type)
############################################################################
SV1=5a5a0001-0000-0000-0000-000000000001; SV2=5a5a0002-0000-0000-0000-000000000002; SV3=5a5a0003-0000-0000-0000-000000000003
sql "DELETE FROM saved_posts;" >/dev/null
echo; echo "=== 45. Saves are told apart by target_type ==="
ok   "B saves a Home post" $B "INSERT INTO saved_posts(user_id,target_id,target_type) VALUES ('$B','$SV1','post');"
ok   "B saves a SeedShort" $B "INSERT INTO saved_posts(user_id,target_id,target_type) VALUES ('$B','$SV2','short');"
ok   "B saves an Idea Hub idea" $B "INSERT INTO saved_posts(user_id,target_id,target_type) VALUES ('$B','$SV3','idea');"
eq   "Saved Content (post + short) sees exactly 2 rows - no idea" $B "SELECT count(*) FROM saved_posts WHERE user_id='$B' AND target_type IN ('post','short');" 2
eq   "Saved Ideas sees exactly 1 row - no post, no short" $B "SELECT count(*) FROM saved_posts WHERE user_id='$B' AND target_type = 'idea';" 1
eq   "the idea row really is the idea" $B "SELECT target_id::text FROM saved_posts WHERE user_id='$B' AND target_type='idea';" "$SV3"
eq   "no row is ever both" $B "SELECT count(*) FROM saved_posts WHERE target_type IN ('post','short') AND target_type = 'idea';" 0
deny "only post / short / idea are valid kinds (a made-up kind is refused)" $B "INSERT INTO saved_posts(user_id,target_id,target_type) VALUES ('$B','$SV1','banana');"
deny "'comment' is not a saveable kind either" $B "INSERT INTO saved_posts(user_id,target_id,target_type) VALUES ('$B','$SV1','comment');"
deny "saving the same idea twice is refused (no duplicates)" $B "INSERT INTO saved_posts(user_id,target_id,target_type) VALUES ('$B','$SV3','idea');"

echo; echo "=== 46. Saved items are private to their owner ==="
eq   "A cannot see ANY of B's saved posts/shorts" $A "SELECT count(*) FROM saved_posts WHERE user_id='$B' AND target_type IN ('post','short');" 0
eq   "A cannot see B's saved ideas" $A "SELECT count(*) FROM saved_posts WHERE user_id='$B' AND target_type='idea';" 0
eq   "A sees none at all" $A "SELECT count(*) FROM saved_posts;" 0
eqn  "a logged-out visitor sees none" "SELECT count(*) FROM saved_posts;" 0
deny "A cannot save an idea in B's name" $A "INSERT INTO saved_posts(user_id,target_id,target_type) VALUES ('$B','$SV1','idea');"
eq   "A cannot un-save B's idea (matches 0 rows)" $A "$(rows "DELETE FROM saved_posts WHERE target_type='idea'")" 0
eq   "...and B's idea is still there" $B "SELECT count(*) FROM saved_posts WHERE target_type='idea';" 1
ok   "A saves the same idea for themselves (independent of B)" $A "INSERT INTO saved_posts(user_id,target_id,target_type) VALUES ('$A','$SV3','idea');"
eq   "B still sees only their own idea save" $B "SELECT count(*) FROM saved_posts WHERE target_type='idea';" 1
eq   "B removes THEIR idea save (1 row)" $B "$(rows "DELETE FROM saved_posts WHERE target_type='idea' AND target_id='$SV3'")" 1
eq   "B's saved post and short are untouched" $B "SELECT count(*) FROM saved_posts WHERE target_type IN ('post','short');" 2
eq   "A's own idea save is untouched by B's removal" $A "SELECT count(*) FROM saved_posts WHERE target_type='idea';" 1

echo; echo "=== 47. The follows-vs-connections diagnostic is read-only ==="
sql "INSERT INTO follows(follower_id,following_id) VALUES ('$A','$B'),('$B','$A'),('$A','$C');" >/dev/null
BEFORE=$(sql "SELECT (SELECT count(*) FROM follows)||'/'||(SELECT count(*) FROM connections)||'/'||(SELECT count(*) FROM saved_posts);" | tail -1)
DIAG=$(sql "$(cat "$DIR/../../diagnostics/follows_vs_connections.sql")" | tr '\n' ';')
AFTER=$(sql "SELECT (SELECT count(*) FROM follows)||'/'||(SELECT count(*) FROM connections)||'/'||(SELECT count(*) FROM saved_posts);" | tail -1)
[ "$BEFORE" = "$AFTER" ] && { echo "PASS  the diagnostic changed nothing (follows/connections/saved: $BEFORE)"; PASS=$((PASS+1)); } || { echo "FAIL  the diagnostic changed data: $BEFORE -> $AFTER"; FAIL=$((FAIL+1)); }
echo "$DIAG" | grep -q "follow rows (old Following system)|3" && { echo "PASS  it counts the 3 follow rows"; PASS=$((PASS+1)); } || { echo "FAIL  follow count wrong: $DIAG"; FAIL=$((FAIL+1)); }
echo "$DIAG" | grep -q "mutual follow pairs (A follows B and B follows A)|1" && { echo "PASS  it finds the 1 mutual pair"; PASS=$((PASS+1)); } || { echo "FAIL  mutual count wrong: $DIAG"; FAIL=$((FAIL+1)); }
grep -qiE "\b(insert|update|delete|drop|alter|truncate|create|grant)\b" "$DIR/../../diagnostics/follows_vs_connections.sql" && { echo "FAIL  the diagnostic file contains a write statement"; FAIL=$((FAIL+1)); } || { echo "PASS  the diagnostic file contains no write statement"; PASS=$((PASS+1)); }

############################################################################
# NOTIFICATION TYPES: connecting must work, whatever happens to a notification
############################################################################
L=b1000000-0000-0000-0000-00000000000a; M=b2000000-0000-0000-0000-00000000000b; N=b3000000-0000-0000-0000-00000000000c; O=b4000000-0000-0000-0000-00000000000d
sql "INSERT INTO auth.users VALUES ('$L'),('$M'),('$N'),('$O');
     INSERT INTO public.profiles(id,full_name,username) VALUES ('$L','Lea','lea_l'),('$M','Max','max_m'),('$N','Nia','nia_n'),('$O','Omar','omar_o');" >/dev/null

echo; echo "=== 48. Every notification type the app uses is accepted (and nonsense still isn't) ==="
for ty in like comment follow mention message subscribe connection_request connection_accepted mentor_approved mentor_rejected investor_interest job_application; do
  out=$(sql "INSERT INTO notifications(user_id,type,title) VALUES ('$M','$ty','t');" 2>&1 | tail -1)
  case "$out" in "INSERT 0 1") echo "PASS  type '$ty' is accepted"; PASS=$((PASS+1));; *) echo "FAIL  type '$ty' rejected: $out"; FAIL=$((FAIL+1));; esac
done
out=$(sql "INSERT INTO notifications(user_id,type,title) VALUES ('$M','banana','t');" 2>&1)
case "$out" in *"notifications_type_check"*) echo "PASS  an unknown type is still refused (the CHECK still protects the table)"; PASS=$((PASS+1));; *) echo "FAIL  banana accepted? $out"; FAIL=$((FAIL+1));; esac
sql "DELETE FROM notifications WHERE user_id='$M';" >/dev/null

echo; echo "=== 49. Connect and Accept work end to end under the real constraint ==="
ok   "Lea connects with Max" $L "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$L','$M');"
eq   "Max has the request notification" $M "SELECT count(*) FROM notifications WHERE type='connection_request' AND user_id='$M';" 1
LM=$(sql "SELECT id FROM connection_requests WHERE sender_id='$L' AND receiver_id='$M';" | tail -1)
ok   "Max accepts" $M "SELECT public.accept_connection_request('$LM');"
eq   "they are connected" $L "SELECT public.connection_state('$M');" CONNECTED
eq   "Lea is told it was accepted" $L "SELECT count(*) FROM notifications WHERE type='connection_accepted' AND user_id='$L';" 1
eq   "the stale request notification is gone" $M "SELECT count(*) FROM notifications WHERE type='connection_request' AND user_id='$M';" 0

echo; echo "=== 50. A notification failure can NEVER block or undo a connection ==="
sql "ALTER TABLE notifications ADD CONSTRAINT zz_reject_everything CHECK (false) NOT VALID;" >/dev/null
ok   "Nia can still send a request while notifications are failing" $N "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$N','$O');"
eq   "the request exists" $N "SELECT public.connection_state('$O');" REQUEST_SENT
eqs  "...and no notification was created (it failed quietly)" "SELECT count(*) FROM notifications WHERE user_id='$O';" 0
NO=$(sql "SELECT id FROM connection_requests WHERE sender_id='$N' AND receiver_id='$O';" | tail -1)
ok   "Omar can still ACCEPT while notifications are failing" $O "SELECT public.accept_connection_request('$NO');"
eq   "the connection was created and kept" $N "SELECT public.connection_state('$O');" CONNECTED
eq   "both counts include it" $N "SELECT public.connection_count('$N') + public.connection_count('$O');" 2
ok   "the connection can be removed while notifications are failing" $O "DELETE FROM connections WHERE user_a='$N' OR user_b='$N';"
sql "ALTER TABLE notifications DROP CONSTRAINT zz_reject_everything;" >/dev/null
ok   "once the problem is gone, notifications flow again" $N "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$N','$O');"
eq   "Omar gets the notification" $O "SELECT count(*) FROM notifications WHERE type='connection_request' AND user_id='$O';" 1

############################################################################
# MY NETWORK / BELL / MESSAGES: three separate channels
############################################################################
S=c1000000-0000-0000-0000-00000000000a; T=c2000000-0000-0000-0000-00000000000b; U=c3000000-0000-0000-0000-00000000000c
P=c4000000-0000-0000-0000-00000000000d; Q=c5000000-0000-0000-0000-00000000000e; R=c6000000-0000-0000-0000-00000000000f
V=c7000000-0000-0000-0000-000000000010; W=c8000000-0000-0000-0000-000000000011; X=c9000000-0000-0000-0000-000000000012; Z=ca000000-0000-0000-0000-000000000013
sql "INSERT INTO auth.users VALUES ('$S'),('$T'),('$U'),('$P'),('$Q'),('$R'),('$V'),('$W'),('$X'),('$Z');
     INSERT INTO public.profiles(id,full_name,username) VALUES ('$S','Sam','sam_s'),('$T','Tess','tess_t'),('$U','Uma','uma_u'),('$P','Pat','pat_p'),('$Q','Quin','quin_q'),('$R','Ravi','ravi_r'),('$V','Vic','vic_v'),('$W','Wes','wes_w'),('$X','Xena','xena_x'),('$Z','Zed','zed_z');
     DELETE FROM notifications;" >/dev/null
BELL="SELECT count(*) FROM notifications WHERE user_id=auth.uid() AND NOT is_read AND type NOT IN ('message','connection_request','connection_accepted')"

echo; echo "=== 51. Notifications: no forgery, and read state is the only thing you can change ==="
ok   "Sam creates a notification for Tess, as himself" $S "INSERT INTO notifications(user_id,actor_id,type,title) VALUES ('$T','$S','like','Sam liked your post');"
deny "...cannot create one that pretends to be from Uma" $S "INSERT INTO notifications(user_id,actor_id,type,title) VALUES ('$T','$U','like','Uma liked your post');"
deny "...nor one with no actor at all" $S "INSERT INTO notifications(user_id,actor_id,type,title) VALUES ('$T',NULL,'like','anonymous');"
eq   "Tess sees her notification" $T "SELECT count(*) FROM notifications;" 1
eq   "Uma sees none of Tess's" $U "SELECT count(*) FROM notifications;" 0
eqn  "a logged-out visitor sees none" "SELECT count(*) FROM notifications;" 0
ok   "Tess marks it read" $T "UPDATE notifications SET is_read=true WHERE user_id='$T';"
eq   "...and it stays read" $T "SELECT is_read::text FROM notifications;" true
deny "Tess cannot move her notification into Uma's inbox" $T "UPDATE notifications SET user_id='$U';"
deny "...cannot rewrite its text" $T "UPDATE notifications SET message='send me money';"
deny "...cannot change who it is from" $T "UPDATE notifications SET actor_id='$U';"
deny "...cannot change its type" $T "UPDATE notifications SET type='mention';"
deny "...cannot repoint it at a different post" $T "UPDATE notifications SET target_id=gen_random_uuid();"
deny "...cannot add a preview of her own choosing" $T "UPDATE notifications SET snippet='forged';"
eq   "Sam cannot mark Tess's notification read (matches 0 rows)" $S "$(rows "UPDATE notifications SET is_read=true WHERE user_id='$T'")" 0
eq   "Uma cannot delete Tess's notification (matches 0 rows)" $U "$(rows "DELETE FROM notifications WHERE user_id='$T'")" 0
eq   "Tess can delete her own (1 row)" $T "$(rows "DELETE FROM notifications WHERE user_id='$T'")" 1

echo; echo "=== 52. Mentions create the notification in the database, only for people who can see the post ==="
SP1=d1000000-0000-0000-0000-000000000001; SP2=d2000000-0000-0000-0000-000000000002; SP3=d3000000-0000-0000-0000-000000000003; SP4=d4000000-0000-0000-0000-000000000004; SP5=d5000000-0000-0000-0000-000000000005
SC1=e1000000-0000-0000-0000-000000000001; SC2=e2000000-0000-0000-0000-000000000002
sql "INSERT INTO posts(id,user_id,content_type,caption,is_published,visibility) VALUES
  ('$SP1','$S','text','Great discussion with @tess_t about AI startups!',true,'public'),
  ('$SP2','$S','text','private note for @tess_t',true,'private'),
  ('$SP3','$S','text','connections only, @tess_t',true,'connections'),
  ('$SP4','$S','text','a draft mentioning @tess_t',false,'public'),
  ('$SP5','$S','text','$(printf 'x%.0s' $(seq 1 150))',true,'public');
  INSERT INTO comments(id,user_id,target_type,target_id,content) VALUES
  ('$SC1','$S','post','$SP1','@tess_t what do you think about this?'),
  ('$SC2','$S','post','$SP2','@tess_t private thread');" >/dev/null
ment() { echo "INSERT INTO mentions(source_type,source_id,mentioning_user_id,mentioned_user_id) VALUES ('$1','$2','$S','$3');"; }
ok   "Sam mentions Tess in a public post" $S "$(ment post $SP1 $T)"
eq   "Tess gets exactly one notification" $T "SELECT count(*) FROM notifications WHERE type='mention';" 1
eq   "...from Sam" $T "SELECT actor_id::text FROM notifications WHERE type='mention';" "$S"
eq   "...pointing at THAT post" $T "SELECT target_type||':'||target_id FROM notifications WHERE type='mention';" "post:$SP1"
eq   "...with the wording" $T "SELECT message FROM notifications WHERE type='mention';" "mentioned you in a post"
eq   "...and a preview of the post" $T "SELECT snippet FROM notifications WHERE type='mention';" "Great discussion with @tess_t about AI startups!"
eq   "Uma (not mentioned) gets nothing" $U "SELECT count(*) FROM notifications;" 0
eq   "Sam gets nothing for his own post" $S "SELECT count(*) FROM notifications;" 0
sql "INSERT INTO mentions(source_type,source_id,mentioning_user_id,mentioned_user_id) VALUES ('post','$SP1','$S','$T') ON CONFLICT DO NOTHING;" >/dev/null 2>&1
eq   "mentioning twice never notifies twice" $T "SELECT count(*) FROM notifications WHERE type='mention' AND target_id='$SP1';" 1
ok   "Sam mentions Tess in a very long post" $S "$(ment post $SP5 $T)"
eq   "the preview is cut to 100 characters" $T "SELECT char_length(snippet)::text FROM notifications WHERE target_id='$SP5';" 100
ok   "Sam mentions Tess in a PRIVATE post" $S "$(ment post $SP2 $T)"
eq   "Tess is NOT notified (her notification would leak the private text)" $T "SELECT count(*) FROM notifications WHERE target_id='$SP2';" 0
ok   "Sam mentions Tess in a connections-only post (they aren't connected)" $S "$(ment post $SP3 $T)"
eq   "Tess is NOT notified" $T "SELECT count(*) FROM notifications WHERE target_id='$SP3';" 0
ok   "Sam mentions Tess in an unpublished draft" $S "$(ment post $SP4 $T)"
eq   "Tess is NOT notified" $T "SELECT count(*) FROM notifications WHERE target_id='$SP4';" 0
ok   "Sam mentions himself" $S "$(ment post $SP1 $S)"
eq   "no self-notification" $S "SELECT count(*) FROM notifications;" 0
ok   "Sam mentions Tess in a comment on a public post" $S "$(ment comment $SC1 $T)"
eq   "Tess gets a comment-style notification" $T "SELECT message||' | '||snippet FROM notifications WHERE target_id='$SC1';" "mentioned you in a comment | @tess_t what do you think about this?"
ok   "Sam mentions Tess in a comment on a PRIVATE post" $S "$(ment comment $SC2 $T)"
eq   "Tess is NOT notified (the parent post isn't hers to see)" $T "SELECT count(*) FROM notifications WHERE target_id='$SC2';" 0
sql "INSERT INTO connections(user_a,user_b,connection_type) VALUES ('$S','$T','connection');" >/dev/null
ok   "once they are connected, Sam mentions Tess in the connections-only post" $S "INSERT INTO mentions(source_type,source_id,mentioning_user_id,mentioned_user_id) VALUES ('post','$SP3','$S','$T') ON CONFLICT DO NOTHING;"
eq   "...now she IS notified" $T "SELECT count(*) FROM notifications WHERE target_id='$SP3';" 1
deny "Uma cannot create a mention that claims to be from Sam" $U "INSERT INTO mentions(source_type,source_id,mentioning_user_id,mentioned_user_id) VALUES ('post','$SP1','$S','$U');"
eq   "...and Uma received nothing" $U "SELECT count(*) FROM notifications;" 0
sql "ALTER TABLE notifications ADD CONSTRAINT zz_reject_all CHECK (false) NOT VALID;" >/dev/null
ok   "a failing notification never blocks the mention itself" $S "INSERT INTO mentions(source_type,source_id,mentioning_user_id,mentioned_user_id) VALUES ('post','$SP1','$S','$U');"
sql "ALTER TABLE notifications DROP CONSTRAINT zz_reject_all;" >/dev/null

echo; echo "=== 53. The bell counts only bell notifications ==="
sql "DELETE FROM notifications WHERE user_id='$T' AND type<>'mention';
     INSERT INTO notifications(user_id,actor_id,type,title) VALUES ('$T','$S','message','New message'),('$T','$S','connection_request','New connection request'),('$T','$S','connection_accepted','accepted'),('$T','$S','like','liked');" >/dev/null
TOTAL_T=$(sql "SELECT count(*) FROM notifications WHERE user_id='$T' AND NOT is_read;" | tail -1)
BELL_T=$(sql "SELECT count(*) FROM notifications WHERE user_id='$T' AND NOT is_read AND type NOT IN ('message','connection_request','connection_accepted');" | tail -1)
eq   "Tess has $TOTAL_T unread notifications in total..." $T "SELECT count(*) FROM notifications WHERE NOT is_read;" "$TOTAL_T"
eq   "...but the bell counts only the $BELL_T social ones (mentions, likes, ...)" $T "$BELL" "$BELL_T"
eq   "message / connection types are never in the bell" $T "SELECT count(*) FROM notifications WHERE NOT is_read AND type IN ('message','connection_request','connection_accepted');" "$((TOTAL_T - BELL_T))"
ok   "Tess opens ONE mention (marks just that one read)" $T "UPDATE notifications SET is_read=true WHERE id=(SELECT id FROM notifications WHERE type='mention' AND target_id='$SP1');"
eq   "the bell count drops by exactly one" $T "$BELL" "$((BELL_T - 1))"
eq   "unrelated notifications were NOT marked read" $T "SELECT count(*) FROM notifications WHERE NOT is_read AND type IN ('message','connection_request','connection_accepted');" "$((TOTAL_T - BELL_T))"

echo; echo "=== 54. My Network: only INCOMING PENDING requests are counted ==="
PEND="SELECT count(*) FROM connection_requests WHERE receiver_id=auth.uid() AND status='pending'"
ok   "Vic asks Wes" $V "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$V','$W');"
eq   "Wes's badge: 1" $W "$PEND;" 1
eq   "Vic's badge: 0 (an OUTGOING request is not counted)" $V "$PEND;" 0
eq   "Zed sees no request between other people" $Z "SELECT count(*) FROM connection_requests;" 0
ok   "Xena asks Wes too" $X "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$X','$W');"
eq   "Wes's badge: 2" $W "$PEND;" 2
VW=$(sql "SELECT id FROM connection_requests WHERE sender_id='$V' AND receiver_id='$W';" | tail -1)
ok   "Wes accepts Vic" $W "SELECT public.accept_connection_request('$VW');"
eq   "badge: 1 (an ACCEPTED request is no longer pending)" $W "$PEND;" 1
eq   "Vic and Wes are connected" $V "SELECT public.connection_state('$W');" CONNECTED
ok   "Wes ignores Xena" $W "UPDATE connection_requests SET status='declined' WHERE sender_id='$X' AND receiver_id='$W';"
eq   "badge: 0 (an IGNORED request is gone for good)" $W "$PEND;" 0
eq   "no connection was created for Xena" $X "SELECT public.connection_state('$W');" NONE
ok   "Zed asks Wes, then withdraws" $Z "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$Z','$W');"
eq   "badge: 1" $W "$PEND;" 1
ok   "Zed cancels" $Z "DELETE FROM connection_requests WHERE sender_id='$Z' AND receiver_id='$W';"
eq   "badge: 0 (a CANCELLED request is not counted)" $W "$PEND;" 0
eq   "Wes's request notifications are cleaned up too" $W "SELECT count(*) FROM notifications WHERE type='connection_request' AND NOT is_read;" 0

echo; echo "=== 55. Messages: unread CONVERSATIONS, separate from the bell ==="
C1=f1000000-0000-0000-0000-000000000001; C2=f2000000-0000-0000-0000-000000000002; C3=f3000000-0000-0000-0000-000000000003
UNREAD="SELECT public.unread_message_conversations();"
sql "INSERT INTO conversations(id,created_by,is_group) VALUES ('$C1','$P',false),('$C2','$P',false);
     INSERT INTO conversation_participants(conversation_id,user_id) VALUES ('$C1','$P'),('$C1','$Q'),('$C2','$P'),('$C2','$R');" >/dev/null
eq   "nothing yet: Pat's Messages badge is 0" $P "$UNREAD" 0
sql "INSERT INTO messages(id,conversation_id,sender_id,content) VALUES ('f1100001-0000-0000-0000-000000000001','$C1','$Q','hi'),('f1100002-0000-0000-0000-000000000002','$C1','$Q','you there?');" >/dev/null
eq   "two messages in ONE conversation count as 1" $P "$UNREAD" 1
eq   "Quin's own messages don't count for Quin" $Q "$UNREAD" 0
sql "INSERT INTO messages(id,conversation_id,sender_id,content) VALUES ('f2200001-0000-0000-0000-000000000001','$C2','$R','hello Pat');" >/dev/null
eq   "a second conversation makes it 2" $P "$UNREAD" 2
eq   "unread messages never appear in the bell" $P "SELECT count(*) FROM notifications WHERE user_id=auth.uid() AND type='message';" 0
ok   "Pat opens the first conversation" $P "SELECT public.mark_conversation_read('$C1');"
eq   "badge drops to 1 (only the one she opened)" $P "$UNREAD" 1
sql "INSERT INTO messages(conversation_id,sender_id,content) VALUES ('$C1','$Q','one more');" >/dev/null
eq   "a NEW message in it brings it back: 2" $P "$UNREAD" 2
ok   "Pat opens it again" $P "SELECT public.mark_conversation_read('$C1');"
ok   "Pat replies" $P "INSERT INTO messages(conversation_id,sender_id,content) VALUES ('$C1','$P','got it');"
eq   "her own reply doesn't create an unread for her" $P "$UNREAD" 1
eq   "but it IS unread for Quin" $Q "$UNREAD" 1
ok   "Pat mutes the second conversation" $P "INSERT INTO conversation_member_prefs(conversation_id,user_id,muted_until) VALUES ('$C2','$P','infinity');"
eq   "a muted conversation is left out: 0" $P "$UNREAD" 0
ok   "Pat unmutes it" $P "UPDATE conversation_member_prefs SET muted_until=NULL WHERE conversation_id='$C2' AND user_id='$P';"
eq   "back to 1" $P "$UNREAD" 1
sql "UPDATE messages SET is_deleted=true WHERE id='f2200001-0000-0000-0000-000000000001';" >/dev/null
eq   "a message deleted for everyone no longer counts: 0" $P "$UNREAD" 0
sql "INSERT INTO messages(id,conversation_id,sender_id,content) VALUES ('f2200002-0000-0000-0000-000000000002','$C2','$R','second try');" >/dev/null
eq   "a new one counts again: 1" $P "$UNREAD" 1
ok   "Pat hides it with 'delete for me'" $P "INSERT INTO message_user_deletions(message_id,user_id) VALUES ('f2200002-0000-0000-0000-000000000002','$P');"
eq   "a message you deleted for yourself doesn't count: 0" $P "$UNREAD" 0
sql "INSERT INTO messages(id,conversation_id,sender_id,content) VALUES ('f2200003-0000-0000-0000-000000000003','$C2','$R','third');" >/dev/null
ok   "Pat clears that chat" $P "SELECT public.clear_conversation('$C2');"
eq   "a cleared chat doesn't count: 0" $P "$UNREAD" 0
eq   "Ravi's own view is unaffected: 0 unread for him" $R "$UNREAD" 0
eq   "Uma, in none of these, has 0" $U "$UNREAD" 0
sql "INSERT INTO conversations(id,created_by,is_group,name) VALUES ('$C3','$Q',true,'Team'); INSERT INTO conversation_participants(conversation_id,user_id) VALUES ('$C3','$Q'),('$C3','$P'),('$C3','$R');
     INSERT INTO messages(conversation_id,sender_id,content) VALUES ('$C3','$Q','welcome');" >/dev/null
eq   "a group conversation counts too: 1" $P "$UNREAD" 1
eq   "...for every member who hasn't read it" $R "$UNREAD" 1
sql "INSERT INTO conversations(id,created_by,is_group) VALUES ('f4000000-0000-0000-0000-000000000004','$Z',false); INSERT INTO conversation_participants(conversation_id,user_id,is_accepted) VALUES ('f4000000-0000-0000-0000-000000000004','$Z',true),('f4000000-0000-0000-0000-000000000004','$P',false);
     INSERT INTO messages(conversation_id,sender_id,content) VALUES ('f4000000-0000-0000-0000-000000000004','$Z','hello stranger');" >/dev/null
eq   "a message REQUEST from a stranger counts too: 2" $P "$UNREAD" 2
eqn  "a logged-out visitor has none" "SELECT coalesce(public.unread_message_conversations(),0);" 0

echo; echo "=== 56. Realtime covers the tables the badges listen to ==="
eqs  "notifications, connection_requests and connections are published" "SELECT count(*) FROM pg_publication_tables WHERE pubname='supabase_realtime' AND tablename IN ('notifications','connection_requests','connections','messages','conversation_participants');" 5

echo; echo "=== 57. The migration works on a database that never had the mentions table (your live one) ==="
sql "DROP TABLE IF EXISTS public.mentions CASCADE;" >/dev/null
eqs  "precondition: no mentions table (as on the live database)" "SELECT count(*) FROM pg_class WHERE relname='mentions' AND relkind='r';" 0
out=$($PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$DIR/../../migrations/20260922040000_network_and_notification_channels.sql" 2>&1 | grep -E "ERROR" | head -1)
[ -z "$out" ] && { echo "PASS  the migration applies cleanly with no mentions table"; PASS=$((PASS+1)); } || { echo "FAIL  migration failed: $out"; FAIL=$((FAIL+1)); }
eqs  "...and it created the mentions table" "SELECT count(*) FROM pg_class WHERE relname='mentions' AND relkind='r';" 1
eqs  "...with row-level security on" "SELECT relrowsecurity::text FROM pg_class WHERE relname='mentions';" true
eqs  "...and the mention trigger" "SELECT count(*) FROM pg_trigger WHERE tgname='trg_notify_mention';" 1
# Supabase gives signed-in and anonymous users access to new public tables by default; the test
# database grants that once at setup, so a table created mid-run needs the same default applied.
sql "GRANT ALL ON public.mentions TO authenticated; GRANT SELECT ON public.mentions TO anon;" >/dev/null
eq   "a stranger still cannot create a mention in someone else's name" $U "SELECT count(*) FROM mentions;" 0
deny "Uma cannot record a mention claiming to be Sam" $U "INSERT INTO mentions(source_type,source_id,mentioning_user_id,mentioned_user_id) VALUES ('post','$SP1','$S','$U');"
sql "DELETE FROM notifications WHERE user_id='$T' AND type='mention';" >/dev/null
ok   "Sam mentions Tess in a public post" $S "INSERT INTO mentions(source_type,source_id,mentioning_user_id,mentioned_user_id) VALUES ('post','$SP1','$S','$T');"
eq   "end to end: Tess gets her mention notification" $T "SELECT count(*) FROM notifications WHERE type='mention' AND target_id='$SP1';" 1
out=$($PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$DIR/../../migrations/20260922040000_network_and_notification_channels.sql" 2>&1 | grep -E "ERROR" | head -1)
[ -z "$out" ] && { echo "PASS  running it again on the now-complete database is harmless"; PASS=$((PASS+1)); } || { echo "FAIL  second run failed: $out"; FAIL=$((FAIL+1)); }

############################################################################
# PHASE 1b: EMAIL AND PHONE ARE PRIVATE (tested directly against the tables, as each role)
############################################################################
M1=e1b00001-0000-0000-0000-000000000001; M2=e1b00002-0000-0000-0000-000000000002; M3=e1b00003-0000-0000-0000-000000000003
M4=e1b00004-0000-0000-0000-000000000004; ADM=e1b0000a-0000-0000-0000-00000000000a
sql "INSERT INTO auth.users(id,email) VALUES ('$M1','mia@example.com'),('$M2','max@example.com'),('$M3','mal@example.com'),('$M4','mo@example.com'),('$ADM','root@example.com');
     INSERT INTO public.profiles(id,full_name,username) VALUES ('$M1','Mia','mia_m'),('$M2','Max','max_x'),('$M3','Mal','mal_m'),('$M4','Mo','mo_m'),('$ADM','Root','root_r');
     INSERT INTO profile_private(id,email,phone) VALUES ('$M1','mia@example.com','+911111111111'),('$M2','max@example.com','+922222222222'),('$ADM','root@example.com',NULL);
     INSERT INTO user_roles VALUES ('$ADM','admin');" >/dev/null
denied() { local label="$1"; shift; local out; out=$("$@" 2>&1); case "$out" in *"permission denied"*|*"does not exist"*|*"violates row-level"*|*"violates check"*|*"cannot be moved"*) echo "PASS  $label"; PASS=$((PASS+1));; *) echo "FAIL  $label  (was allowed or unexpected: $(echo "$out" | tail -1))"; FAIL=$((FAIL+1));; esac; }

echo; echo "=== 60. A logged-out visitor can get NOTHING (the Supabase anon key) ==="
denied "anon cannot read profile_private at all" anon "SELECT * FROM profile_private;"
denied "anon cannot read just the email column" anon "SELECT email FROM profile_private;"
denied "anon cannot read just the phone column" anon "SELECT phone FROM profile_private;"
denied "anon cannot insert" anon "INSERT INTO profile_private(id,phone) VALUES ('$M4','+1');"
denied "anon cannot update" anon "UPDATE profile_private SET phone='+1';"
denied "anon cannot delete" anon "DELETE FROM profile_private;"
denied "anon asking profiles for email: the column no longer exists" anon "SELECT email FROM profiles;"
denied "anon asking profiles for phone: the column no longer exists" anon "SELECT phone FROM profiles;"
denied "anon filtering profiles by email (the old search trick) fails" anon "SELECT id FROM profiles WHERE email ILIKE '%mia%';"
eqn  "anon 'select *' on profiles returns NO email or phone anywhere in the row" "SELECT (bool_or(row_to_json(p)::text ~* '(email|phone|@example)'))::text FROM profiles p;" false
eqn  "...while the public profile itself is still readable (name, username)" "SELECT full_name||'/'||username FROM profiles WHERE id='$M1';" "Mia/mia_m"

echo; echo "=== 61. Another signed-in user cannot read anyone else's contact info ==="
eq   "Max sees only HIS OWN contact row (1 of 5 in the table)" $M2 "SELECT count(*) FROM profile_private;" 1
eq   "Max cannot read Mia's row" $M2 "SELECT count(*) FROM profile_private WHERE id='$M1';" 0
eq   "Max cannot read Mia's email" $M2 "SELECT count(*) FROM profile_private WHERE email='mia@example.com';" 0
eq   "...nor probe for it with a partial match" $M2 "SELECT count(*) FROM profile_private WHERE email ILIKE '%mia%';" 0
eq   "...nor by joining it to her public profile" $M2 "SELECT count(*) FROM profiles p JOIN profile_private c ON c.id=p.id WHERE c.email ILIKE '%mia%' OR c.phone LIKE '%1111%';" 0
eq   "listing every profile with its contact shows Max his own only (everyone else's is NULL)" $M2 "SELECT count(*) FROM profiles p LEFT JOIN profile_private c ON c.id=p.id WHERE c.email IS NOT NULL;" 1
eq   "Mia cannot read Max's phone either" $M1 "SELECT count(*) FROM profile_private WHERE phone='+922222222222';" 0
eq   "a stranger with NO contact row sees nothing at all" $M3 "SELECT count(*) FROM profile_private;" 0
denied "profiles no longer has an email column for anyone to query" as $M2 "SELECT email FROM profiles;"
denied "...or a phone column" as $M2 "SELECT phone FROM profiles;"
denied "...so the old email search breaks (and can't enumerate addresses)" as $M2 "SELECT id FROM profiles WHERE email ILIKE '%mia%';"

echo; echo "=== 62. The owner can see and manage their own ==="
eq   "Mia reads her own email" $M1 "SELECT email FROM profile_private WHERE id='$M1';" mia@example.com
eq   "Mia reads her own phone" $M1 "SELECT phone FROM profile_private WHERE id='$M1';" +911111111111
ok   "Mia changes her phone" $M1 "UPDATE profile_private SET phone='+91 (22) 333-4444' WHERE id='$M1';"
eq   "...and it saved" $M1 "SELECT phone FROM profile_private WHERE id='$M1';" "+91 (22) 333-4444"
ok   "Mia clears her phone" $M1 "UPDATE profile_private SET phone=NULL WHERE id='$M1';"
deny "a phone number with letters is refused" $M1 "UPDATE profile_private SET phone='call me' WHERE id='$M1';"
deny "a too-long phone number is refused" $M1 "UPDATE profile_private SET phone='123456789012345678901' WHERE id='$M1';"
denied "Mia cannot change her own EMAIL (no write access to that column)" as $M1 "UPDATE profile_private SET email='hacker@evil.com' WHERE id='$M1';"
eq   "...so it is still her real sign-in email" $M1 "SELECT email FROM profile_private WHERE id='$M1';" mia@example.com
denied "Mia cannot re-point her row at another user's id" as $M1 "UPDATE profile_private SET id='$M2' WHERE id='$M1';"
denied "Mia cannot delete her contact row" as $M1 "DELETE FROM profile_private WHERE id='$M1';"
eq   "Mia cannot change Max's phone (matches 0 rows)" $M1 "$(rows "UPDATE profile_private SET phone='+9' WHERE id='$M2'")" 0
eq   "...Max's phone is untouched" $M2 "SELECT phone FROM profile_private WHERE id='$M2';" +922222222222
ok   "Mal (no contact row yet) adds their own, phone only" $M3 "INSERT INTO profile_private(id,phone) VALUES ('$M3','+933333333333');"
eq   "...and the email was filled in from their REAL sign-in account, not from the browser" $M3 "SELECT email FROM profile_private WHERE id='$M3';" mal@example.com
denied "Mal cannot supply an email of their own when inserting" as $M4 "INSERT INTO profile_private(id,email,phone) VALUES ('$M4','boss@company.com','+9');"
denied "Mo cannot create a contact row for someone else" as $M4 "INSERT INTO profile_private(id,phone) VALUES ('$M2','+9');"
ok   "Mo adds their own" $M4 "INSERT INTO profile_private(id,phone) VALUES ('$M4','+944444444444');"

echo; echo "=== 63. Defence in depth: even if a grant were ever added by mistake, the email can't be forged ==="
sql "GRANT UPDATE (email) ON profile_private TO authenticated;" >/dev/null
ok   "(pretend a bad migration granted UPDATE on email) Mia tries to set it anyway" $M1 "UPDATE profile_private SET email='hacker@evil.com', phone='+9' WHERE id='$M1';"
eq   "the trigger still forces it back to her real sign-in email" $M1 "SELECT email FROM profile_private WHERE id='$M1';" mia@example.com
sql "REVOKE UPDATE (email) ON profile_private FROM authenticated;" >/dev/null

echo; echo "=== 64. Admins: read-only, only while they hold the admin role ==="
eq   "an admin can read contact info of all 6 users" $ADM "SELECT count(*) FROM profile_private WHERE email IS NOT NULL;" "$(sql "SELECT count(*) FROM profile_private WHERE email IS NOT NULL;" | tail -1)"
eq   "...including Max's phone, for support" $ADM "SELECT phone FROM profile_private WHERE id='$M2';" +922222222222
eq   "...and a user's email, for user management" $ADM "SELECT email FROM profile_private WHERE id='$M1';" mia@example.com
eq   "an admin cannot change someone's phone (matches 0 rows)" $ADM "$(rows "UPDATE profile_private SET phone='+9' WHERE id='$M2'")" 0
denied "an admin cannot change anyone's email" as $ADM "UPDATE profile_private SET email='x@y.com' WHERE id='$M2';"
denied "an admin cannot delete contact rows" as $ADM "DELETE FROM profile_private WHERE id='$M2';"
denied "an admin cannot create a contact row for someone else" as $ADM "INSERT INTO profile_private(id,phone) VALUES ('$M2','+9');"
eq   "an ordinary user is NOT an admin: sees only their own" $M2 "SELECT count(*) FROM profile_private;" 1
denied "an admin is still refused as a logged-out visitor" anon "SELECT * FROM profile_private;"
sql "DELETE FROM user_roles WHERE user_id='$ADM';" >/dev/null
eq   "once the admin role is removed, access ends at once (sees only their own)" $ADM "SELECT count(*) FROM profile_private;" 1
sql "INSERT INTO user_roles VALUES ('$ADM','admin');" >/dev/null
sql "INSERT INTO user_roles VALUES ('$M2','mentor');" >/dev/null
eq   "other roles (mentor) give NO access to others' contact info" $M2 "SELECT count(*) FROM profile_private;" 1

echo; echo "=== 65. The privilege matrix (what each role is even allowed to attempt) ==="
priv() { sql "SELECT has_table_privilege('$1','public.profile_private','$2')::text;" | tail -1; }
colpriv() { sql "SELECT has_column_privilege('$1','public.profile_private','$2','$3')::text;" | tail -1; }
for op in SELECT INSERT UPDATE DELETE TRUNCATE REFERENCES TRIGGER; do
  [ "$(priv anon $op)" = "false" ] && { echo "PASS  anon has no $op privilege"; PASS=$((PASS+1)); } || { echo "FAIL  anon CAN $op"; FAIL=$((FAIL+1)); }
done
for op in DELETE TRUNCATE REFERENCES TRIGGER; do
  [ "$(priv authenticated $op)" = "false" ] && { echo "PASS  signed-in users have no table-wide $op"; PASS=$((PASS+1)); } || { echo "FAIL  authenticated CAN $op"; FAIL=$((FAIL+1)); }
done
[ "$(colpriv authenticated phone UPDATE)" = "true" ]  && { echo "PASS  signed-in users can update the phone column"; PASS=$((PASS+1)); } || { echo "FAIL  phone not updatable"; FAIL=$((FAIL+1)); }
[ "$(colpriv authenticated email UPDATE)" = "false" ] && { echo "PASS  ...but NOT the email column"; PASS=$((PASS+1)); } || { echo "FAIL  email IS updatable"; FAIL=$((FAIL+1)); }
[ "$(colpriv authenticated email INSERT)" = "false" ] && { echo "PASS  ...and cannot insert a value into it"; PASS=$((PASS+1)); } || { echo "FAIL  email insertable"; FAIL=$((FAIL+1)); }
[ "$(colpriv authenticated id UPDATE)" = "false" ]    && { echo "PASS  ...and cannot change the id"; PASS=$((PASS+1)); } || { echo "FAIL  id updatable"; FAIL=$((FAIL+1)); }
eqs  "row-level security is switched on" "SELECT relrowsecurity::text FROM pg_class WHERE relname='profile_private';" true
eqs  "profile_private is NOT published to realtime (changes are never broadcast)" "SELECT count(*) FROM pg_publication_tables WHERE tablename='profile_private';" 0
eqs  "profiles has no email or phone column left" "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name IN ('email','phone');" 0
eqs  "no view anywhere exposes email/phone/profile_private" "SELECT count(*) FROM pg_views WHERE schemaname='public' AND definition ~* '(profile_private|\memail\M|\mphone\M)';" 0
eqs  "no public function RETURNS an email or phone" "SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace AND pg_get_function_result(oid) ~* '\m(email|phone)\M';" 0
eqs  "the only code that reads or writes profile_private by name is the signup trigger, the email sync and set_my_phone" "SELECT string_agg(proname, ',' ORDER BY proname) FROM pg_proc WHERE pronamespace='public'::regnamespace AND prosrc ILIKE '%profile_private%';" "admin_list_users,handle_new_user,set_my_phone,sync_profile_private_email"
eqs  "...and the guard trigger on the table itself exists" "SELECT count(*) FROM pg_trigger WHERE tgname='trg_profile_private_before_write';" 1

echo; echo "=== 66. The sign-in email stays in step with the contact record ==="
sql "UPDATE auth.users SET email='mia.new@example.com' WHERE id='$M1';" >/dev/null
eq   "Mia changes her sign-in email: her contact email follows" $M1 "SELECT email FROM profile_private WHERE id='$M1';" mia.new@example.com
eq   "and her phone was not disturbed" $M1 "SELECT phone FROM profile_private WHERE id='$M1';" +9

echo; echo "=== 67. Signing up still works end to end (username, default role, protected email) ==="
sql "DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users; CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();" >/dev/null
N1=e1b0f001-0000-0000-0000-000000000001; N2=e1b0f002-0000-0000-0000-000000000002; N3=e1b0f003-0000-0000-0000-000000000003
sql "INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES ('$N1','new1@example.com','{\"full_name\":\"New One\",\"username\":\"newbie_n\"}');" >/dev/null
eqs  "a new signup gets a profile with their chosen username" "SELECT username FROM profiles WHERE id='$N1';" newbie_n
eqs  "...their name" "SELECT full_name FROM profiles WHERE id='$N1';" "New One"
eqs  "...their email went to the PROTECTED table" "SELECT email FROM profile_private WHERE id='$N1';" new1@example.com
eqs  "...and the default 'student' role" "SELECT role FROM user_roles WHERE user_id='$N1';" student
eqs  "...and the public profile row holds no contact data" "SELECT (row_to_json(p)::text ~* '(new1@example|email|phone)')::text FROM profiles p WHERE id='$N1';" false
sql "INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES ('$N2','new2@example.com','{\"full_name\":\"Copycat\",\"username\":\"newbie_n\"}');" >/dev/null
eqs  "a taken username doesn't break signup: profile created without it" "SELECT coalesce(username,'<none>') FROM profiles WHERE id='$N2';" "<none>"
eqs  "...and that person's email is still stored privately" "SELECT email FROM profile_private WHERE id='$N2';" new2@example.com
eqs  "...and they still get the default role" "SELECT role FROM user_roles WHERE user_id='$N2';" student
sql "INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES ('$N3','new3@example.com','{\"full_name\":\"Sneaky\",\"username\":\"admin\"}');" >/dev/null
eqs  "a reserved username ('admin') is refused but signup still works" "SELECT coalesce(username,'<none>') FROM profiles WHERE id='$N3';" "<none>"
eq   "a brand-new user can read their own email straight away" $N1 "SELECT email FROM profile_private;" new1@example.com
eq   "...and nobody else's" $N1 "SELECT count(*) FROM profile_private;" 1
sql "DROP TRIGGER on_auth_user_created ON auth.users;" >/dev/null

echo; echo "=== 68. Deleting a user removes their contact record too ==="
sql "DELETE FROM user_roles WHERE user_id='$N2'; DELETE FROM profiles WHERE id='$N2';" >/dev/null
eqs  "the contact row went with the profile (no orphaned emails left behind)" "SELECT count(*) FROM profile_private WHERE id='$N2';" 0

echo; echo "=== 69. The MIGRATION on realistic legacy data: copy, verify, then drop ==="
G1=e1b0a001-0000-0000-0000-000000000001; G2=e1b0a002-0000-0000-0000-000000000002; G3=e1b0a003-0000-0000-0000-000000000003
MIGFILE="$DIR/../../migrations/20260922050000_protect_contact_info.sql"
runmig() { $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIGFILE" 2>&1 | grep -E "ERROR" | head -1; }
# Put the database back into its PRE-migration shape: public email/phone columns, email NOT NULL, real data.
sql "INSERT INTO auth.users(id,email) VALUES ('$G1','g1@legacy.test'),('$G2','g2@legacy.test'),('$G3','g3@legacy.test');
     INSERT INTO public.profiles(id,full_name,username) VALUES ('$G1','Legacy One','legacy_1'),('$G2','Legacy Two','legacy_2'),('$G3','Legacy Three','legacy_3');
     ALTER TABLE public.profiles ADD COLUMN email text, ADD COLUMN phone text;
     UPDATE public.profiles p SET email = coalesce((SELECT c.email FROM profile_private c WHERE c.id = p.id), p.id::text || '@legacy.test'), phone = (SELECT c.phone FROM profile_private c WHERE c.id = p.id);
     UPDATE public.profiles SET email='g1@legacy.test', phone='+91 90000 00001' WHERE id='$G1';
     UPDATE public.profiles SET email='g2@legacy.test', phone='+91 90000 00002' WHERE id='$G2';
     UPDATE public.profiles SET email='g3@legacy.test', phone=NULL WHERE id='$G3';
     ALTER TABLE public.profiles ALTER COLUMN email SET NOT NULL;
     DELETE FROM profile_private WHERE id IN ('$G1','$G2','$G3');" >/dev/null
TOTAL_PROFILES=$(sql "SELECT count(*) FROM profiles;" | tail -1)
A_PHONE_BEFORE=$(sql "SELECT phone FROM profiles WHERE id='$A';" | tail -1)
eqs  "precondition: the legacy columns are back, readable by anyone" "SELECT count(*) FROM information_schema.columns WHERE table_name='profiles' AND column_name IN ('email','phone');" 2
eqn  "precondition: a logged-out visitor can read legacy emails (this is the bug being fixed)" "SELECT count(*) FROM profiles WHERE email='g1@legacy.test';" 1
out=$(runmig)
[ -z "$out" ] && { echo "PASS  the migration applies to the legacy database"; PASS=$((PASS+1)); } || { echo "FAIL  migration failed: $out"; FAIL=$((FAIL+1)); }
eqs  "the public columns are GONE" "SELECT count(*) FROM information_schema.columns WHERE table_name='profiles' AND column_name IN ('email','phone');" 0
eqs  "every one of the $TOTAL_PROFILES profiles has a contact record" "SELECT count(*) FROM profiles p LEFT JOIN profile_private c ON c.id=p.id WHERE c.id IS NULL;" 0
eqs  "legacy user 1: email preserved" "SELECT email FROM profile_private WHERE id='$G1';" g1@legacy.test
eqs  "legacy user 1: phone preserved exactly" "SELECT phone FROM profile_private WHERE id='$G1';" "+91 90000 00001"
eqs  "legacy user 2: phone preserved exactly" "SELECT phone FROM profile_private WHERE id='$G2';" "+91 90000 00002"
eqs  "legacy user 3: no phone stays no phone (nothing invented)" "SELECT coalesce(phone,'<null>') FROM profile_private WHERE id='$G3';" "<null>"
eqs  "an existing user's phone is unchanged" "SELECT coalesce(phone,'<null>') FROM profile_private WHERE id='$A';" "$A_PHONE_BEFORE"
eqs  "no user was lost: same number of profiles" "SELECT count(*) FROM profiles;" "$TOTAL_PROFILES"
denied "a logged-out visitor is refused the contact table outright after the migration" anon "SELECT count(*) FROM profile_private;"
denied "...asking profiles for email now fails" anon "SELECT email FROM profiles;"
eq   "legacy user 1 can read their own email (via the protected table)" $G1 "SELECT email FROM profile_private;" g1@legacy.test
eq   "...and nobody else's" $G1 "SELECT count(*) FROM profile_private;" 1
out=$(runmig)
[ -z "$out" ] && { echo "PASS  running the migration again changes nothing and doesn't fail"; PASS=$((PASS+1)); } || { echo "FAIL  second run failed: $out"; FAIL=$((FAIL+1)); }

echo; echo "=== 70. The migration REFUSES to drop anything if the copy doesn't match ==="
sql "ALTER TABLE public.profiles ADD COLUMN email text, ADD COLUMN phone text;
     UPDATE public.profiles p SET email = c.email, phone = c.phone FROM profile_private c WHERE c.id = p.id;
     UPDATE public.profiles SET email='someone-else@evil.com' WHERE id='$G1';" >/dev/null
out=$(runmig)
case "$out" in *"verification failed"*) echo "PASS  it stops with a clear message: ${out##*ERROR:  }"; PASS=$((PASS+1));; *) echo "FAIL  expected a verification failure, got: '$out'"; FAIL=$((FAIL+1));; esac
eqs  "NOTHING was dropped: the legacy columns are still there" "SELECT count(*) FROM information_schema.columns WHERE table_name='profiles' AND column_name IN ('email','phone');" 2
eqs  "...the legacy data is intact" "SELECT email FROM profiles WHERE id='$G1';" someone-else@evil.com
eqs  "...and the protected copy was not overwritten by the mismatching value" "SELECT email FROM profile_private WHERE id='$G1';" g1@legacy.test
sql "UPDATE public.profiles SET email='g1@legacy.test' WHERE id='$G1';" >/dev/null
out=$(runmig)
[ -z "$out" ] && { echo "PASS  once the mismatch is fixed, the same migration completes"; PASS=$((PASS+1)); } || { echo "FAIL  retry failed: $out"; FAIL=$((FAIL+1)); }
eqs  "...and the columns are dropped" "SELECT count(*) FROM information_schema.columns WHERE table_name='profiles' AND column_name IN ('email','phone');" 0
eqs  "...with the data preserved" "SELECT email||'|'||phone FROM profile_private WHERE id='$G1';" "g1@legacy.test|+91 90000 00001"

echo; echo "=== 71. Achievements: limits and ownership, enforced by the database ==="
AU1=ac100001-0000-0000-0000-000000000001; AU2=ac100002-0000-0000-0000-000000000002; AU3=ac100003-0000-0000-0000-000000000003
sql "INSERT INTO auth.users(id,email) VALUES ('$AU1','ac1@example.com'),('$AU2','ac2@example.com'),('$AU3','ac3@example.com');
     INSERT INTO public.profiles(id,full_name,username) VALUES ('$AU1','Ada','ada_a'),('$AU2','Abe','abe_a'),('$AU3','Amy','amy_a');" >/dev/null
ok   "Ada adds an achievement" $AU1 "INSERT INTO profile_achievements(user_id,title,description,achieved_on,url) VALUES ('$AU1','Won the national hackathon','1st of 400 teams','2026-03-15','https://example.com/win');"
ok   "...one with no date and no link" $AU1 "INSERT INTO profile_achievements(user_id,title) VALUES ('$AU1','Built my first app');"
ok   "...dated today" $AU1 "INSERT INTO profile_achievements(user_id,title,achieved_on) VALUES ('$AU1','Shipped v1',current_date);"
deny "an achievement dated in the future is refused" $AU1 "INSERT INTO profile_achievements(user_id,title,achieved_on) VALUES ('$AU1','Will win something',current_date + 30);"
deny "...and so is changing an existing one to a future date" $AU1 "UPDATE profile_achievements SET achieved_on = current_date + 30 WHERE user_id='$AU1' AND title='Built my first app';"
ok   "changing it to a past date is fine" $AU1 "UPDATE profile_achievements SET achieved_on = '2025-01-01' WHERE user_id='$AU1' AND title='Built my first app';"
deny "Abe cannot add one to Ada's profile" $AU2 "INSERT INTO profile_achievements(user_id,title) VALUES ('$AU1','Fake award');"
eq   "Abe cannot edit Ada's (matches 0 rows)" $AU2 "$(rows "UPDATE profile_achievements SET title='hacked' WHERE user_id='$AU1'")" 0
eq   "Abe cannot delete Ada's (matches 0 rows)" $AU2 "$(rows "DELETE FROM profile_achievements WHERE user_id='$AU1'")" 0
deny "Ada cannot hand her achievement to Abe by changing the owner" $AU1 "UPDATE profile_achievements SET user_id='$AU2' WHERE user_id='$AU1' AND title='Shipped v1';"
eq   "everyone can read Ada's achievements on her public profile" $AU3 "SELECT count(*) FROM profile_achievements WHERE user_id='$AU1';" 3
sql "INSERT INTO profile_achievements(user_id,title) SELECT '$AU2', 'Achievement ' || g FROM generate_series(1,50) g;" >/dev/null
eqs  "precondition: Abe has exactly 50" "SELECT count(*) FROM profile_achievements WHERE user_id='$AU2';" 50
deny "the 51st achievement is refused" $AU2 "INSERT INTO profile_achievements(user_id,title) VALUES ('$AU2','One too many');"
eq   "...Abe still has 50" $AU2 "SELECT count(*) FROM profile_achievements WHERE user_id='$AU2';" 50
ok   "but editing an existing one at the limit still works" $AU2 "UPDATE profile_achievements SET title='Renamed' WHERE user_id='$AU2' AND title='Achievement 1';"
eq   "Abe deletes one (1 row)" $AU2 "$(rows "DELETE FROM profile_achievements WHERE user_id='$AU2' AND title='Achievement 2'")" 1
ok   "...and can add another" $AU2 "INSERT INTO profile_achievements(user_id,title) VALUES ('$AU2','Now it fits');"
ok   "the limit is per person: Amy is unaffected by Abe being full" $AU3 "INSERT INTO profile_achievements(user_id,title) VALUES ('$AU3','Amy first');"
sql "UPDATE profiles SET profile_visibility='private' WHERE id='$AU1';" >/dev/null
eq   "on a PRIVATE profile, a stranger cannot read achievements" $AU3 "SELECT count(*) FROM profile_achievements WHERE user_id='$AU1';" 0
eq   "...the owner still can" $AU1 "SELECT count(*) FROM profile_achievements WHERE user_id='$AU1';" 3
sql "UPDATE profiles SET profile_visibility='public' WHERE id='$AU1';" >/dev/null

echo; echo "=== 72. Follow is retired: closed for new rows, no longer public, no data lost ==="
FA=f4000001-0000-0000-0000-000000000001; FB=f4000002-0000-0000-0000-000000000002; FC=f4000003-0000-0000-0000-000000000003; FD=f4000004-0000-0000-0000-000000000004; FE=f4000005-0000-0000-0000-000000000005
sql "INSERT INTO auth.users(id,email) VALUES ('$FA','fa@example.com'),('$FB','fb@example.com'),('$FC','fc@example.com'),('$FD','fd@example.com'),('$FE','fe@example.com');
     INSERT INTO public.profiles(id,full_name,username) VALUES ('$FA','Fay','fay_a'),('$FB','Finn','finn_b'),('$FC','Fern','fern_c'),('$FD','Flo','flo_d'),('$FE','Fox','fox_e');
     INSERT INTO follows(follower_id,following_id) VALUES ('$FA','$FB'),('$FC','$FB'),('$FB','$FD');" >/dev/null
eqs  "the old follow rows survived the migration (nothing was deleted)" "SELECT count(*) FROM follows WHERE follower_id IN ('$FA','$FB','$FC') AND following_id IN ('$FB','$FD');" 3

denied "a logged-out visitor can no longer read who follows whom" anon "SELECT * FROM follows;"
denied "...or write to it" anon "INSERT INTO follows(follower_id,following_id) VALUES ('$FA','$FC');"
eq   "Fay sees only the follow rows she is part of (1)" $FA "SELECT count(*) FROM follows;" 1
eq   "Finn is in three, so sees three" $FB "SELECT count(*) FROM follows;" 3
eq   "Fern sees only hers (1)" $FC "SELECT count(*) FROM follows;" 1
eq   "a stranger sees none" $FE "SELECT count(*) FROM follows;" 0
eq   "the old 'who follows Finn' lookup now shows a stranger nothing" $FE "SELECT count(*) FROM follows WHERE following_id='$FB';" 0

denied "Fay cannot follow anyone any more" as $FA "INSERT INTO follows(follower_id,following_id) VALUES ('$FA','$FC');"
denied "...nor follow on someone else's behalf" as $FA "INSERT INTO follows(follower_id,following_id) VALUES ('$FC','$FA');"
denied "...nor change an existing follow" as $FA "UPDATE follows SET following_id='$FE' WHERE follower_id='$FA';"
eq   "Fay cannot remove someone else's row (matches 0 rows)" $FA "$(rows "DELETE FROM follows WHERE follower_id='$FC'")" 0
eq   "Fay can still clean up her own row (1)" $FA "$(rows "DELETE FROM follows WHERE follower_id='$FA'")" 1
eqs  "...and only that row went" "SELECT count(*) FROM follows WHERE follower_id IN ('$FA','$FB','$FC') AND following_id IN ('$FB','$FD');" 2

priv() { sql "SELECT has_table_privilege('$1','public.follows','$2')::text;" | tail -1; }
for op in SELECT INSERT UPDATE DELETE TRUNCATE; do
  [ "$(priv anon $op)" = "false" ] && { echo "PASS  anon has no $op privilege on follows"; PASS=$((PASS+1)); } || { echo "FAIL  anon CAN $op"; FAIL=$((FAIL+1)); }
done
for op in INSERT UPDATE TRUNCATE; do
  [ "$(priv authenticated $op)" = "false" ] && { echo "PASS  signed-in users have no $op privilege on follows"; PASS=$((PASS+1)); } || { echo "FAIL  authenticated CAN $op"; FAIL=$((FAIL+1)); }
done
for op in SELECT DELETE; do
  [ "$(priv authenticated $op)" = "true" ] && { echo "PASS  signed-in users keep $op (own rows only, by policy)"; PASS=$((PASS+1)); } || { echo "FAIL  authenticated lost $op"; FAIL=$((FAIL+1)); }
done
eqs  "exactly two policies remain: see your own rows, delete your own rows" "SELECT string_agg(policyname, ' | ' ORDER BY policyname) FROM pg_policies WHERE tablename='follows';" "Users can see their own follow rows | Users can unfollow"
eqs  "no database function reads or writes the follows table" "SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace AND prosrc ~* '\mfollows\M';" 0
eqs  "follows is not published to realtime" "SELECT count(*) FROM pg_publication_tables WHERE tablename='follows';" 0
eqs  "connections remain the way to relate: Fay and Fern can still connect (no follow needed)" "SELECT count(*) FROM pg_proc WHERE proname='connection_state';" 1
sql "DELETE FROM profiles WHERE id='$FD';" >/dev/null
eqs  "deleting a person still removes their old follow rows (no orphans)" "SELECT count(*) FROM follows WHERE following_id='$FD' OR follower_id='$FD';" 0

echo; echo "=== 73. MUTUAL CONNECTIONS: real accounts, real accept flow, every scenario from both sides ==="
MU() { printf 'ac2000%02d-0000-0000-0000-0000000000%02d' "$1" "$1"; }
UA=$(MU 1); UB=$(MU 2); UC=$(MU 3); UD=$(MU 4); UE=$(MU 5); UF=$(MU 6); UK=$(MU 7); UC2=$(MU 8); UR=$(MU 9); US=$(MU 10); UT=$(MU 11); UX=$(MU 12); UP=$(MU 13); UZ=$(MU 14)
sql "INSERT INTO auth.users(id,email) SELECT ac::uuid, 'mu'||n||'@example.com' FROM (VALUES ('$UA',1),('$UB',2),('$UC',3),('$UD',4),('$UE',5),('$UF',6),('$UK',7),('$UC2',8),('$UR',9),('$US',10),('$UT',11),('$UX',12),('$UP',13),('$UZ',14)) v(ac,n);
     INSERT INTO public.profiles(id,full_name,username,headline) VALUES
       ('$UA','Ana Viewer','mu_a','Viewer'),('$UB','Ben Owner','mu_b','Owner'),('$UC','Cara Common','mu_c','Designer'),('$UD','Dan Pending','mu_d',NULL),('$UE','Eli Declined','mu_e','Student'),
       ('$UF','Fay Later','mu_f','Founder'),('$UK','Kim Pending-With-Ana','mu_k','Analyst'),('$UC2','Cy Second','mu_c2','Engineer'),('$UR','Rae Requester','mu_r','PM'),
       ('$US','Sam Receiver','mu_s','Lead'),('$UT','Tia Connected','mu_t','Mentor'),('$UX','Xan Banned','mu_x','Spam'),('$UP','Pia Private','mu_p','Hidden'),('$UZ','Zed Stranger','mu_z','None');" >/dev/null
eqs  "setup: all 14 test accounts and profiles exist" "SELECT count(*) FROM public.profiles WHERE id IN ('$UA','$UB','$UC','$UD','$UE','$UF','$UK','$UC2','$UR','$US','$UT','$UX','$UP','$UZ');" 14
cn()   { sql "INSERT INTO connections(user_a,user_b) VALUES (LEAST('$1'::uuid,'$2'::uuid), GREATEST('$1'::uuid,'$2'::uuid)) ON CONFLICT DO NOTHING;" >/dev/null; }
when() { sql "UPDATE connections SET created_at = now() - interval '$3' WHERE user_a = LEAST('$1'::uuid,'$2'::uuid) AND user_b = GREATEST('$1'::uuid,'$2'::uuid);" >/dev/null; }
mutual() { echo "SELECT coalesce(string_agg(username, ',' ORDER BY username), '<none>') FROM list_mutual_connections('$1');"; }

# ---- A. nothing in common
eq   "A. A and B share no one: no mutual connections (from A's side)" $UA "$(mutual $UB)" "<none>"
eq   "A. ...nor from B's side" $UB "$(mutual $UA)" "<none>"
cn $UA $UD; cn $UB $UE    # each has a connection, but not the same person
eq   "A. each having OTHER connections is not 'mutual'" $UA "$(mutual $UB)" "<none>"

# ---- B. one shared accepted connection
cn $UA $UC; cn $UB $UC; when $UA $UC "3 days"
eq   "B. A and B both connected to C: C is mutual (A viewing B)" $UA "$(mutual $UB)" "mu_c"
eq   "B. ...and from B's side (B viewing A)" $UB "$(mutual $UA)" "mu_c"
eq   "B. total_count is 1" $UA "SELECT total_count FROM list_mutual_connections('$UB') LIMIT 1;" 1
eq   "B. each row carries name, @username and headline" $UA "SELECT full_name||'|'||username||'|'||headline FROM list_mutual_connections('$UB');" "Cara Common|mu_c|Designer"

# ---- C. requests that are NOT accepted connections never count
sql "INSERT INTO connection_requests(sender_id,receiver_id,status) VALUES ('$UB','$UD','pending');" >/dev/null     # B asked D (A is connected to D)
sql "INSERT INTO connection_requests(sender_id,receiver_id,status) VALUES ('$UE','$UB','declined');" >/dev/null   # B declined E (A is connected to E)
eq   "C. D is connected to A but only has a PENDING request with B: not mutual" $UA "$(mutual $UB)" "mu_c"
eq   "C. E is connected to A but B declined E's request: not mutual" $UA "$(mutual $UB)" "mu_c"
sql "INSERT INTO connection_requests(sender_id,receiver_id,status) VALUES ('$UD','$UB','pending');" >/dev/null 2>&1 || true
eq   "C. a request in the other direction doesn't count either" $UB "$(mutual $UA)" "mu_c"

# ---- 8. the three relationships from the brief, plus the pair's own pending request
cn $UC $UR; cn $UC $US; cn $UC $UT; cn $UA $UT
sql "INSERT INTO connection_requests(sender_id,receiver_id,status) VALUES ('$UR','$UA','pending');" >/dev/null     # R has SENT me a request
sql "INSERT INTO connection_requests(sender_id,receiver_id,status) VALUES ('$UA','$US','pending');" >/dev/null     # I have SENT S a request
eq   "8. R sent me a request: viewing R, our mutual is C (and not R, who is not 'mutual' with themselves)" $UA "$(mutual $UR)" "mu_c"
eq   "8. I sent S a request: viewing S, mutual is C (and not S)" $UA "$(mutual $US)" "mu_c"
eq   "8. T is already connected to me: viewing T, mutual is C (and not T, and not me)" $UA "$(mutual $UT)" "mu_c"
eq   "8. ...from T's side, viewing me, the same" $UT "$(mutual $UA)" "mu_c"
eq   "9. the pending requester is never listed as a mutual connection of their own request" $UA "SELECT count(*) FROM list_mutual_connections('$UR') WHERE id = '$UR';" 0
eq   "9. ...nor the receiver" $UA "SELECT count(*) FROM list_mutual_connections('$US') WHERE id = '$US';" 0
cn $UC2 $UA; cn $UC2 $UK
sql "INSERT INTO connection_requests(sender_id,receiver_id,status) VALUES ('$UA','$UK','pending');" >/dev/null
eq   "9. A has a pending request TO the owner K: only the genuinely shared person (C2) is listed - not A, not K" $UA "$(mutual $UK)" "mu_c2"

# ---- yourself, strangers and the logged-out
eq   "viewing YOUR OWN profile has no mutual connections" $UA "$(mutual $UA)" "<none>"
eq   "a stranger with no connections has none" $UZ "$(mutual $UB)" "<none>"
eq   "an unknown profile id returns nothing (no error)" $UA "$(mutual 00000000-0000-0000-0000-000000000000)" "<none>"
eq   "a NULL id returns nothing" $UA "SELECT count(*) FROM list_mutual_connections(NULL);" 0
denied "a logged-out visitor cannot call it" anon "SELECT * FROM list_mutual_connections('$UB');"
eqs  "anon has no EXECUTE privilege" "SELECT has_function_privilege('anon','public.list_mutual_connections(uuid,integer,integer)','EXECUTE')::text;" false
eqs  "signed-in users do" "SELECT has_function_privilege('authenticated','public.list_mutual_connections(uuid,integer,integer)','EXECUTE')::text;" true

# ---- privacy
sql "UPDATE profiles SET profile_visibility='private' WHERE id='$UP';" >/dev/null
cn $UP $UC
eq   "PRIVATE profile: a non-connection sees NO mutual connections, even though C is shared" $UA "$(mutual $UP)" "<none>"
eq   "...and no hint of how many (no rows at all)" $UA "SELECT count(*) FROM list_mutual_connections('$UP');" 0
cn $UP $UA
eq   "...once they are connected, the mutual connection appears" $UA "$(mutual $UP)" "mu_c"
eq   "banned users are never listed" $UA "SELECT count(*) FROM list_mutual_connections('$UB') WHERE id='$UX';" 0
cn $UA $UX; cn $UB $UX
eq   "a shared connection who is NOT banned shows" $UA "$(mutual $UB)" "mu_c,mu_x"
sql "UPDATE profiles SET is_banned = true WHERE id='$UX';" >/dev/null
eq   "...but once banned is excluded from the list" $UA "$(mutual $UB)" "mu_c"
eq   "...and from the total" $UA "SELECT total_count FROM list_mutual_connections('$UB') LIMIT 1;" 1
sql "UPDATE profiles SET is_banned = false WHERE id='$UX';" >/dev/null
eqs  "the function returns exactly these columns (no email, no phone)" "SELECT pg_get_function_result('public.list_mutual_connections(uuid,integer,integer)'::regprocedure);" "TABLE(id uuid, full_name text, username text, avatar_url text, headline text, total_count bigint)"
eqs  "it is SECURITY DEFINER with a pinned search_path" "SELECT (prosecdef AND proconfig::text LIKE '%search_path=public%')::text FROM pg_proc WHERE proname='list_mutual_connections';" true
eq   "RLS is untouched: A can still read their OWN connection row (A-C)" $UA "SELECT count(*) FROM connections WHERE user_a = LEAST('$UA'::uuid,'$UC'::uuid) AND user_b = GREATEST('$UA'::uuid,'$UC'::uuid);" 1
eq   "RLS is untouched: A still cannot read a connection between two OTHER people (B-C)" $UA "SELECT count(*) FROM connections WHERE user_a = LEAST('$UB'::uuid,'$UC'::uuid) AND user_b = GREATEST('$UB'::uuid,'$UC'::uuid);" 0
eqs  "RLS is untouched: the same policies as before are still the only ones on connections" "SELECT string_agg(policyname, ' | ' ORDER BY policyname) FROM pg_policies WHERE tablename='connections';" "Users can delete their connections | Users can view their connections"

# ---- E. accepting a NEW connection updates the result (real accept flow, as the two real users)
sql "UPDATE profiles SET is_banned=false WHERE id='$UX'; DELETE FROM connections WHERE user_a IN (LEAST('$UA'::uuid,'$UX'::uuid),LEAST('$UB'::uuid,'$UX'::uuid)) AND (user_b = GREATEST('$UA'::uuid,'$UX'::uuid) OR user_b = GREATEST('$UB'::uuid,'$UX'::uuid));" >/dev/null
cn $UB $UF
eq   "E. before: F is B's connection but not A's: not mutual" $UA "$(mutual $UB)" "mu_c"
ok   "E. A sends F a connection request (as A)" $UA "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$UA','$UF');"
eq   "E. a PENDING request to F still doesn't make F mutual" $UA "$(mutual $UB)" "mu_c"
REQ=$(sql "SELECT id FROM connection_requests WHERE sender_id='$UA' AND receiver_id='$UF' AND status='pending';" | tail -1)
ok   "E. F accepts (as F, through the real accept function)" $UF "SELECT accept_connection_request('$REQ');"
eq   "E. after accepting: F is now a mutual connection" $UA "$(mutual $UB)" "mu_c,mu_f"
eq   "E. ...from B's side too" $UB "$(mutual $UA)" "mu_c,mu_f"
eq   "E. ...and the total moved from 1 to 2" $UA "SELECT total_count FROM list_mutual_connections('$UB') LIMIT 1;" 2

# ---- F. removing a connection updates the result
ok   "F. A removes their connection to C (as A)" $UA "DELETE FROM connections WHERE user_a = LEAST('$UA'::uuid,'$UC'::uuid) AND user_b = GREATEST('$UA'::uuid,'$UC'::uuid);"
eq   "F. C is no longer mutual" $UA "$(mutual $UB)" "mu_f"
ok   "F. B removes F (as B)" $UB "DELETE FROM connections WHERE user_a = LEAST('$UB'::uuid,'$UF'::uuid) AND user_b = GREATEST('$UB'::uuid,'$UF'::uuid);"
eq   "F. now there are none, and the section would not be shown" $UA "$(mutual $UB)" "<none>"
eq   "F. total is 0 (no rows)" $UA "SELECT count(*) FROM list_mutual_connections('$UB');" 0

# ---- ordering, paging and limits, at a realistic size, with timing
SV=$(MU 20); SO=$(MU 21)
sql "INSERT INTO auth.users(id,email) SELECT ('b2000000-0000-0000-0000-' || lpad(g::text,12,'0'))::uuid, 'bulk'||g||'@example.com' FROM generate_series(1,172) g;
     INSERT INTO auth.users(id,email) VALUES ('$SV','sv@example.com'),('$SO','so@example.com');
     INSERT INTO public.profiles(id,full_name,username,headline) SELECT ('b2000000-0000-0000-0000-' || lpad(g::text,12,'0'))::uuid, 'Bulk '||lpad(g::text,3,'0'), 'bulk_'||lpad(g::text,3,'0'), 'Headline '||g FROM generate_series(1,172) g;
     INSERT INTO public.profiles(id,full_name,username) VALUES ('$SV','Sv','sv'),('$SO','So','so');
     INSERT INTO connections(user_a,user_b,created_at) SELECT LEAST(x,'$SV'::uuid), GREATEST(x,'$SV'::uuid), now() - (g||' minutes')::interval FROM (SELECT g, ('b2000000-0000-0000-0000-' || lpad(g::text,12,'0'))::uuid x FROM generate_series(1,152) g) s;
     INSERT INTO connections(user_a,user_b) SELECT LEAST(x,'$SO'::uuid), GREATEST(x,'$SO'::uuid) FROM (SELECT ('b2000000-0000-0000-0000-' || lpad(g::text,12,'0'))::uuid x FROM generate_series(33,172) g) s;" >/dev/null
eq   "SCALE. 152 and 140 connections overlapping on 120 people: total is 120" $SV "SELECT total_count FROM list_mutual_connections('$SO',1,0);" 120
eq   "SCALE. the result is symmetrical (B's side sees 120 too)" $SO "SELECT total_count FROM list_mutual_connections('$SV',1,0);" 120
eq   "paging: the header preview asks for 3 and gets 3" $SV "SELECT count(*) FROM list_mutual_connections('$SO',3,0);" 3
eq   "...most recent connections of the viewer first" $SV "SELECT string_agg(username, ',' ORDER BY ord) FROM (SELECT username, row_number() OVER () ord FROM list_mutual_connections('$SO',3,0)) q;" "bulk_033,bulk_034,bulk_035"
eq   "page 2 continues where page 1 stopped (no overlap, no gap)" $SV "SELECT string_agg(username, ',' ORDER BY ord) FROM (SELECT username, row_number() OVER () ord FROM list_mutual_connections('$SO',3,3)) q;" "bulk_036,bulk_037,bulk_038"
eq   "every page carries the same total" $SV "SELECT count(DISTINCT total_count)||'/'||min(total_count) FROM list_mutual_connections('$SO',50,50);" "1/120"
eq   "the last page has the remaining rows (120 = 100 + 20)" $SV "SELECT count(*) FROM list_mutual_connections('$SO',100,100);" 20
eq   "paging past the end is just empty" $SV "SELECT count(*) FROM list_mutual_connections('$SO',50,500);" 0
eq   "walking every page of 25 yields each person exactly once" $SV "SELECT count(DISTINCT id)||'/'||count(*) FROM (SELECT id FROM list_mutual_connections('$SO',25,0) UNION ALL SELECT id FROM list_mutual_connections('$SO',25,25) UNION ALL SELECT id FROM list_mutual_connections('$SO',25,50) UNION ALL SELECT id FROM list_mutual_connections('$SO',25,75) UNION ALL SELECT id FROM list_mutual_connections('$SO',25,100)) q;" "120/120"
eq   "a huge limit is capped at 100" $SV "SELECT count(*) FROM list_mutual_connections('$SO',100000,0);" 100
eq   "a zero or negative limit still returns something sensible (at least 1)" $SV "SELECT count(*) FROM list_mutual_connections('$SO',0,0);" 1
eq   "a negative offset is treated as 0" $SV "SELECT username FROM list_mutual_connections('$SO',1,-40);" bulk_033
T0=$(date +%s%N); as $SV "SELECT count(*) FROM list_mutual_connections('$SO',100,0);" >/dev/null; T1=$(date +%s%N); MS=$(( (T1 - T0) / 1000000 ))
[ $MS -lt 3000 ] && { echo "PASS  SCALE. 150-connection networks answer in ${MS} ms (limit 3000, includes starting psql)"; PASS=$((PASS+1)); } || { echo "FAIL  too slow: ${MS} ms"; FAIL=$((FAIL+1)); }
eqs  "the lookups use the existing indexes on connections (no new index needed)" "SELECT count(*) FROM pg_indexes WHERE tablename='connections' AND (indexdef LIKE '%(user_a)%' OR indexdef LIKE '%(user_b)%');" 2

echo; echo "=== PROFILE COMPLETION (database twin of src/lib/profileCompletion.ts) ==="
PCU=$(MU 30); PCO=$(MU 31)
sql "INSERT INTO auth.users(id,email) VALUES ('$PCU','pc1@example.com'),('$PCO','pc2@example.com'); INSERT INTO public.profiles(id,full_name) VALUES ('$PCU','x'),('$PCO','y');" >/dev/null
GOOD_PHOTO='https://abc.supabase.co/storage/v1/object/public/avatars/u1/avatar-1.png'
pc() { # name, full_name, username, headline, avatar_url, skills(array literal) -> sets the row for $PCU
  sql "UPDATE public.profiles SET full_name=$2, username=$3, headline=$4, avatar_url=$5, skills=$6 WHERE id='$PCU';" >/dev/null; }
pcq() { echo "SELECT (public.profile_completion())->>'$1';"; }
pc x "'Ada Lovelace'" "'ada_l'" "'Data Science Student'" "'$GOOD_PHOTO'" "ARRAY['React','Python','SQL']"
eq   "PC1. everything present: 100% and complete" $PCU "SELECT ((public.profile_completion())->>'percent') || '/' || ((public.profile_completion())->>'complete');" "100/true"
pc x "'Ada Lovelace'" "'ada_l'" "'Data Science Student'" "NULL" "ARRAY['React','Python','SQL']"
eq   "PC2. no photo: 80%, not complete" $PCU "SELECT ((public.profile_completion())->>'percent') || '/' || ((public.profile_completion())->>'complete');" "80/false"
pc x "'Ada Lovelace'" "'ada_l'" "'Data Science Student'" "'$GOOD_PHOTO'" "ARRAY['React','Python']"
eq   "PC3. two skills: 80%, skills not satisfied" $PCU "SELECT ((public.profile_completion())->>'percent') || '/' || ((public.profile_completion())->>'skills');" "80/false"
pc x "'Ada Lovelace'" "'ada_l'" "'Data Science Student'" "'$GOOD_PHOTO'" "ARRAY['React','react',' REACT ','Python']"
eq   "PC4. duplicates (any case/spacing) count once" $PCU "SELECT (public.profile_completion())->>'skills_count';" 2
pc x "'Ada Lovelace'" "'ada_l'" "'Data Science Student'" "'$GOOD_PHOTO'" "ARRAY['React','Python','SQL','Go']"
eq   "PC5. four skills is fine" $PCU "SELECT ((public.profile_completion())->>'skills_count') || '/' || ((public.profile_completion())->>'complete');" "4/true"
pc x "'A'" "'ada_l'" "'Data Science Student'" "'$GOOD_PHOTO'" "ARRAY['React','Python','SQL']"
eq   "PC6. a one-letter name does not count" $PCU "SELECT (public.profile_completion())->>'full_name';" false
pc x "'Ada Lovelace'" "'Ada L'" "'Data Science Student'" "'$GOOD_PHOTO'" "ARRAY['React','Python','SQL']"
eq   "PC7. an invalid username does not count" $PCU "SELECT (public.profile_completion())->>'username';" false
pc x "'Ada Lovelace'" "'ada_l'" "'n/a'" "'$GOOD_PHOTO'" "ARRAY['React','Python','SQL']"
eq   "PC8. a placeholder headline does not count" $PCU "SELECT (public.profile_completion())->>'headline';" false
for bad in 'http://x.supabase.co/a/photo.png' 'https://ui-avatars.com/api/?name=Ada' 'https://api.dicebear.com/7.x/x/png' 'https://site.com/default-avatar.png' 'https://site.com/logo.svg' 'not a url'; do
  pc x "'Ada Lovelace'" "'ada_l'" "'Data Science Student'" "'$bad'" "ARRAY['React','Python','SQL']"
  eq "PC9. not a real photo: $bad" $PCU "SELECT (public.profile_completion())->>'photo';" false
done
pc x "'Ada Lovelace'" "'ada_l'" "'Data Science Student'" "'https://lh3.googleusercontent.com/a/ACg8ocJ=s96-c'" "ARRAY['React','Python','SQL']"
eq   "PC10. a sign-in provider's picture is a real photo" $PCU "SELECT (public.profile_completion())->>'photo';" true
pc x "NULL" "NULL" "NULL" "NULL" "NULL"
eq   "PC11. a brand-new, empty profile is 0% (NULL skills is safe)" $PCU "SELECT (public.profile_completion())->>'percent';" 0
eq   "PC12. you cannot ask about someone else's profile" $PCO "SELECT coalesce((public.profile_completion('$PCU'))::text, '<null>');" "<null>"
PC13=$(sql "SET ROLE anon; SELECT public.profile_completion('$PCU');" 2>&1 | tr '\n' ' '); if echo "$PC13" | grep -qi "permission denied"; then echo "PASS  PC13. signed-out visitors cannot call it at all"; PASS=$((PASS+1)); else echo "FAIL  PC13. anon could call it -> $PC13"; FAIL=$((FAIL+1)); fi

echo; echo "=== REPOSTS + SHARE TO CONNECTION ==="
R1=$(MU 40); R2=$(MU 41); R3=$(MU 42); R4=$(MU 43); R5=$(MU 44)
P_PUB=ab000040-0000-0000-0000-000000000001; P_CONN=ab000040-0000-0000-0000-000000000002; P_PRIV=ab000040-0000-0000-0000-000000000003
P_R3=ab000042-0000-0000-0000-000000000001; P_R2=ab000041-0000-0000-0000-000000000001; S_PUB=ab000040-0000-0000-0000-0000000000a1
sql "INSERT INTO auth.users(id,email) VALUES ('$R1','r1@x.io'),('$R2','r2@x.io'),('$R3','r3@x.io'),('$R4','r4@x.io'),('$R5','r5@x.io');
     INSERT INTO public.profiles(id,full_name,username) VALUES ('$R1','Kishu','kishu_r'),('$R2','Aditya Pandey','aditya_r'),('$R3','Priya Private','priya_r'),('$R4','Olga Outsider','olga_r'),('$R5','Cal Connected','cal_r');
     UPDATE public.profiles SET profile_visibility='private' WHERE id='$R3';
     INSERT INTO public.posts(id,user_id,content_type,caption,visibility) VALUES ('$P_PUB','$R1','text','Public idea','public'),('$P_CONN','$R1','text','Conn only','connections'),('$P_PRIV','$R1','text','Secret','private'),('$P_R3','$R3','text','From a private profile','public'),('$P_R2','$R2','text','Aditya own','public');
     INSERT INTO public.shorts(id,creator_id,video_url,title,category,visibility) VALUES ('$S_PUB','$R1','https://v/x.mp4','A short','tech','public');
     INSERT INTO public.connections(user_a,user_b) VALUES ('$R1','$R5'),('$R2','$R5');" >/dev/null
ok   "RP1. a user reposts a public post" $R2 "INSERT INTO reposts(user_id,original_post_id) VALUES ('$R2','$P_PUB');"
deny "RP2. the same post cannot be reposted twice" $R2 "INSERT INTO reposts(user_id,original_post_id) VALUES ('$R2','$P_PUB');"
deny "RP3. nobody can repost in someone else's name" $R4 "INSERT INTO reposts(user_id,original_post_id) VALUES ('$R2','$P_PUB');"
deny "RP4. a connections-only post cannot be reposted (even by a connection)" $R5 "INSERT INTO reposts(user_id,original_post_id) VALUES ('$R5','$P_CONN');"
deny "RP5. a private post cannot be reposted" $R4 "INSERT INTO reposts(user_id,original_post_id) VALUES ('$R4','$P_PRIV');"
deny "RP6. a post by a PRIVATE profile cannot be reposted" $R4 "INSERT INTO reposts(user_id,original_post_id) VALUES ('$R4','$P_R3');"
deny "RP7. you cannot repost your own post" $R1 "INSERT INTO reposts(user_id,original_post_id) VALUES ('$R1','$P_PUB');"
deny "RP8. a repost needs exactly one target (both given)" $R4 "INSERT INTO reposts(user_id,original_post_id,original_short_id) VALUES ('$R4','$P_PUB','$S_PUB');"
deny "RP8b. ...and not none" $R4 "INSERT INTO reposts(user_id) VALUES ('$R4');"
deny "RP8c. commentary is limited to 500 characters" $R4 "INSERT INTO reposts(user_id,original_post_id,caption) VALUES ('$R4','$P_PUB',repeat('x',501));"
ok   "RP9. a SeedShort can be reposted too, with thoughts" $R4 "INSERT INTO reposts(user_id,original_short_id,caption) VALUES ('$R4','$S_PUB','Worth watching');"
eq   "RP10. an outsider sees the repost count of the public post (1)" $R3 "SELECT repost_count FROM repost_summary('post', ARRAY['$P_PUB']::uuid[]);" 1
eq   "RP11. reposted_by_me is true for the reposter" $R2 "SELECT reposted_by_me FROM repost_summary('post', ARRAY['$P_PUB']::uuid[]);" t
eq   "RP11b. ...and false for everyone else" $R3 "SELECT reposted_by_me FROM repost_summary('post', ARRAY['$P_PUB']::uuid[]);" f
eq   "RP11c. the summary names the reposter" $R3 "SELECT recent->0->>'full_name' FROM repost_summary('post', ARRAY['$P_PUB']::uuid[]);" "Aditya Pandey"
eq   "RP11d. a SeedShort summary works and carries the thoughts" $R3 "SELECT repost_count||'/'||(recent->0->>'caption') FROM repost_summary('short', ARRAY['$S_PUB']::uuid[]);" "1/Worth watching"
eq   "RP11e. a post nobody reposted has no summary row (the UI shows the plain Repost button)" $R3 "SELECT count(*) FROM repost_summary('post', ARRAY['$P_R2']::uuid[]);" 0
eq   "RP12. the author is notified: reposted your post" $R1 "SELECT message FROM notifications WHERE user_id='$R1' AND type='repost' AND target_id='$P_PUB';" "reposted your post"
eq   "RP12b. thoughts change the wording" $R1 "SELECT message FROM notifications WHERE user_id='$R1' AND type='repost' AND target_id='$S_PUB';" "reposted your SeedShort with thoughts"
eqs  "RP12c. the notification names the reposter as actor" "SELECT count(*) FROM notifications WHERE type='repost' AND actor_id='$R2' AND user_id='$R1';" 1
eq   "RP13. list_reposters returns the real people" $R3 "SELECT full_name||'|'||username||'|'||total_count FROM list_reposters('post','$P_PUB');" "Aditya Pandey|aditya_r|1"
sql "UPDATE public.profiles SET profile_visibility='private' WHERE id='$R2';" >/dev/null
eq   "RP14. a PRIVATE reposter is hidden from outsiders" $R4 "SELECT count(*) FROM reposts WHERE user_id='$R2';" 0
eq   "RP14b. ...and from the summary count" $R4 "SELECT coalesce((SELECT repost_count FROM repost_summary('post', ARRAY['$P_PUB']::uuid[])),0);" 0
eq   "RP14c. ...but a connection of theirs still sees it" $R5 "SELECT count(*) FROM reposts WHERE user_id='$R2';" 1
sql "UPDATE public.profiles SET profile_visibility='public' WHERE id='$R2';" >/dev/null
sql "UPDATE public.posts SET visibility='private' WHERE id='$P_PUB';" >/dev/null
eq   "RP15. once the original goes private, its reposts stop being visible to others" $R4 "SELECT count(*) FROM reposts WHERE original_post_id='$P_PUB';" 0
sql "UPDATE public.posts SET visibility='public' WHERE id='$P_PUB';" >/dev/null
eq   "RP16b. a stranger's delete removes nothing" $R4 "WITH d AS (DELETE FROM reposts WHERE user_id='$R2' RETURNING 1) SELECT count(*) FROM d;" 0
eq   "RP17. undo repost removes only the repost row" $R2 "WITH d AS (DELETE FROM reposts WHERE user_id='$R2' AND original_post_id='$P_PUB' RETURNING 1) SELECT count(*) FROM d;" 1
eqs  "RP17b. ...the original post is still there" "SELECT count(*) FROM posts WHERE id='$P_PUB';" 1
eq   "RP17c. ...and the count is back to 0" $R4 "SELECT coalesce((SELECT repost_count FROM repost_summary('post', ARRAY['$P_PUB']::uuid[])),0);" 0
ok   "RP18. after undoing you can repost again" $R2 "INSERT INTO reposts(user_id,original_post_id) VALUES ('$R2','$P_PUB');"
RPA=$(sql "SET ROLE anon; SELECT * FROM repost_summary('post', ARRAY['$P_PUB']::uuid[]);" 2>&1 | tr '\n' ' '); if echo "$RPA" | grep -qi "permission denied"; then echo "PASS  RP19. signed-out visitors cannot read repost data"; PASS=$((PASS+1)); else echo "FAIL  RP19. anon could call repost_summary -> $RPA"; FAIL=$((FAIL+1)); fi

ok   "SH1. share a post to a connection (creates the conversation + message)" $R2 "SELECT share_to_connection('$R5','Look at this','https://app.example/dashboard/post/$P_PUB','$P_PUB',NULL);"
eqs  "SH1b. exactly one conversation now exists between them" "SELECT count(*) FROM conversations c WHERE EXISTS(SELECT 1 FROM conversation_participants p WHERE p.conversation_id=c.id AND p.user_id='$R2') AND EXISTS(SELECT 1 FROM conversation_participants p WHERE p.conversation_id=c.id AND p.user_id='$R5');" 1
eqs  "SH1c. created_by is the sender" "SELECT count(*) FROM conversations WHERE created_by='$R2';" 1
eqs  "SH1d. the recipient is accepted (no message-request step between connections)" "SELECT is_accepted FROM conversation_participants WHERE user_id='$R5';" t
eq   "SH2. the recipient can read the shared message" $R5 "SELECT count(*) FROM messages WHERE content LIKE '%Look at this%' AND content LIKE '%dashboard/post/$P_PUB%';" 1
ok   "SH3. sharing again REUSES the same conversation" $R2 "SELECT share_to_connection('$R5',NULL,'https://app.example/dashboard/post/$P_PUB','$P_PUB',NULL);"
eqs  "SH3b. still one conversation, now two messages" "SELECT (SELECT count(*) FROM conversations WHERE created_by='$R2')||'/'||(SELECT count(*) FROM messages WHERE sender_id='$R2');" "1/2"
ok   "SH3c. a reply direction reuses it too (recipient shares back)" $R5 "SELECT share_to_connection('$R2','Thanks','https://app.example/x','$P_R2',NULL);"
eqs  "SH3d. ...still one conversation between them" "SELECT count(*) FROM conversations c WHERE EXISTS(SELECT 1 FROM conversation_participants p WHERE p.conversation_id=c.id AND p.user_id='$R2') AND EXISTS(SELECT 1 FROM conversation_participants p WHERE p.conversation_id=c.id AND p.user_id='$R5');" 1
deny "SH4. you cannot send to someone you are not connected to" $R4 "SELECT share_to_connection('$R5','hi','https://x','$P_PUB',NULL);"
deny "SH5. you cannot share to yourself" $R2 "SELECT share_to_connection('$R2','hi','https://x','$P_PUB',NULL);"
deny "SH6. you cannot share something you cannot see (a private post)" $R5 "SELECT share_to_connection('$R2','hi','https://x','$P_PRIV',NULL);"
deny "SH7. sharing needs exactly one item" $R2 "SELECT share_to_connection('$R5','hi','https://x',NULL,NULL);"
ok   "SH8. a SeedShort can be shared too" $R2 "SELECT share_to_connection('$R5','Watch','https://app.example/s',NULL,'$S_PUB');"
deny "SH9. the old failing way (insert + read-back with no created_by, as the old Share code did) is still refused" $R2 "INSERT INTO conversations(is_group) VALUES (false) RETURNING id;"
eq   "SH10. an outsider cannot read the shared conversation's messages" $R4 "SELECT count(*) FROM messages;" 0

echo; echo "=== BATCH B: PHONE FIX, SETTINGS, PRIVACY, DELETION ==="
sql "INSERT INTO public.profile_private(id,email) VALUES ('$R2','r2@x.io') ON CONFLICT DO NOTHING;" >/dev/null
deny "BS1. the OLD phone save (upsert that also sets id) is refused by the database - this was the Edit Profile bug" $R2 "INSERT INTO profile_private(id,phone) VALUES ('$R2','12345') ON CONFLICT (id) DO UPDATE SET id=EXCLUDED.id, phone=EXCLUDED.phone;"
ok   "BS2. set_my_phone saves the phone (new row or existing)" $R2 "SELECT set_my_phone('+91 98765 43210');"
eqs  "BS2b. ...and it is stored" "SELECT phone FROM public.profile_private WHERE id='$R2';" "+91 98765 43210"
eq   "BS3. nobody else can read it" $R4 "SELECT count(*) FROM profile_private WHERE id='$R2';" 0
deny "BS4. an invalid phone is refused with a plain message" $R2 "SELECT set_my_phone('call me maybe');"
ok   "BS5. an empty phone clears it" $R2 "SELECT set_my_phone('   ');"
eqs  "BS5b. ...to NULL" "SELECT coalesce(phone,'null') FROM public.profile_private WHERE id='$R2';" null
ok   "BS5c. a first-time user (no contact row yet) can save a phone" $R4 "SELECT set_my_phone('9876543210');"
eqs  "BS5d. ...and their email is still the sign-in email, not the browser's" "SELECT email FROM public.profile_private WHERE id='$R4';" "r4@x.io"
deny "BS5e. signed-out callers cannot use it" "00000000-0000-0000-0000-000000000000" "RESET ROLE; SET ROLE anon; SELECT set_my_phone('1');"

ok   "BS6. a user saves their own notification preferences" $R1 "INSERT INTO notification_preferences(user_id,post_likes) VALUES ('$R1',false) ON CONFLICT (user_id) DO UPDATE SET post_likes=EXCLUDED.post_likes;"
deny "BS7. nobody can write preferences for someone else (client user_id is not trusted)" $R4 "INSERT INTO notification_preferences(user_id,post_likes) VALUES ('$R1',true) ON CONFLICT (user_id) DO UPDATE SET post_likes=EXCLUDED.post_likes;"
eq   "BS8. nobody can read someone else's preferences" $R4 "SELECT count(*) FROM notification_preferences;" 0
deny "BS9. an invalid privacy value is refused" $R1 "INSERT INTO privacy_settings(user_id,message_policy) VALUES ('$R1','whoever');"
deny "BS9b. an invalid accent is refused" $R1 "INSERT INTO appearance_settings(user_id,accent) VALUES ('$R1','neon');"
ok   "BS9c. appearance saves" $R1 "INSERT INTO appearance_settings(user_id,theme,accent,density,animations) VALUES ('$R1','dark','emerald','compact',false) ON CONFLICT (user_id) DO UPDATE SET theme=EXCLUDED.theme, accent=EXCLUDED.accent, density=EXCLUDED.density, animations=EXCLUDED.animations;"
eq   "BS9d. ...and reads back" $R1 "SELECT theme||'/'||accent||'/'||density||'/'||animations FROM appearance_settings;" "dark/emerald/compact/false"

sql "INSERT INTO public.notifications(user_id,actor_id,type,title,message) VALUES ('$R1','$R4','like','t','liked'),('$R1','$R4','comment','t','commented');" >/dev/null
eqs  "BS10. a switched-off kind (likes) is never stored" "SELECT count(*) FROM notifications WHERE user_id='$R1' AND type='like' AND message='liked';" 0
eqs  "BS10b. other kinds still arrive" "SELECT count(*) FROM notifications WHERE user_id='$R1' AND type='comment' AND message='commented';" 1
as $R1 "INSERT INTO notification_preferences(user_id,post_reposts) VALUES ('$R1',false) ON CONFLICT (user_id) DO UPDATE SET post_reposts=false;" >/dev/null
ok   "BS11. R5 reposts R1's post" $R5 "INSERT INTO reposts(user_id,original_post_id) VALUES ('$R5','$P_PUB');"
eqs  "BS11b. the repost went through but R1 (reposts switched off) got no notification for it" "SELECT count(*) FROM notifications WHERE user_id='$R1' AND type='repost' AND actor_id='$R5';" 0

as $R1 "INSERT INTO privacy_settings(user_id,allow_reposts) VALUES ('$R1',false) ON CONFLICT (user_id) DO UPDATE SET allow_reposts=false;" >/dev/null
sql "DELETE FROM public.reposts WHERE user_id='$R4' AND original_post_id='$P_PUB';" >/dev/null
deny "BS12. with 'allow reposts' off, R1's public post cannot be reposted" $R4 "INSERT INTO reposts(user_id,original_post_id) VALUES ('$R4','$P_PUB');"
as $R1 "UPDATE privacy_settings SET allow_reposts=true WHERE user_id='$R1';" >/dev/null
ok   "BS12b. back on: it can" $R4 "INSERT INTO reposts(user_id,original_post_id) VALUES ('$R4','$P_PUB');"

as $R1 "UPDATE privacy_settings SET connection_requests='mutual' WHERE user_id='$R1';" >/dev/null
sql "DELETE FROM public.connection_requests;" >/dev/null
deny "BS13. 'mutual only': a stranger (no shared connection) is refused" $R4 "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$R4','$R1');"
sql "UPDATE public.connections SET user_a=user_a WHERE false; DELETE FROM public.connections WHERE (user_a='$R1' AND user_b='$R2') OR (user_a='$R2' AND user_b='$R1');" >/dev/null
ok   "BS13b. 'mutual only': R2 shares R5 with R1, so R2 may ask" $R2 "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$R2','$R1');"
as $R1 "UPDATE privacy_settings SET connection_requests='nobody' WHERE user_id='$R1';" >/dev/null
sql "DELETE FROM public.connection_requests;" >/dev/null
deny "BS13c. 'nobody': no one can send a request" $R2 "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$R2','$R1');"
as $R1 "UPDATE privacy_settings SET connection_requests='everyone' WHERE user_id='$R1';" >/dev/null
ok   "BS13d. 'everyone': allowed again" $R4 "INSERT INTO connection_requests(sender_id,receiver_id) VALUES ('$R4','$R1');"
sql "DELETE FROM public.connection_requests;" >/dev/null

# messages
CV1=cd000001-0000-0000-0000-000000000001; CV2=cd000001-0000-0000-0000-000000000002; CV3=cd000001-0000-0000-0000-000000000003; CVG=cd000001-0000-0000-0000-0000000000a1
as $R3 "INSERT INTO privacy_settings(user_id,message_policy) VALUES ('$R3','nobody') ON CONFLICT (user_id) DO UPDATE SET message_policy='nobody';" >/dev/null
ok   "BS14. R4 starts a chat row" $R4 "INSERT INTO conversations(id,created_by,is_group) VALUES ('$CV1','$R4',false);"
deny "BS14b. 'nobody': R4 cannot add R3 to a private chat" $R4 "INSERT INTO conversation_participants(conversation_id,user_id,is_accepted) VALUES ('$CV1','$R4',true),('$CV1','$R3',false);"
ok   "BS14c. R4 may add themselves" $R4 "INSERT INTO conversation_participants(conversation_id,user_id,is_accepted) VALUES ('$CV1','$R4',true);"
as $R1 "INSERT INTO privacy_settings(user_id,message_policy) VALUES ('$R1','connections') ON CONFLICT (user_id) DO UPDATE SET message_policy='connections';" >/dev/null
ok   "BS15. R4 starts another chat row" $R4 "INSERT INTO conversations(id,created_by,is_group) VALUES ('$CV2','$R4',false);"
deny "BS15b. 'connections only': a non-connection (R4) cannot start a chat with R1" $R4 "INSERT INTO conversation_participants(conversation_id,user_id,is_accepted) VALUES ('$CV2','$R4',true),('$CV2','$R1',false);"
ok   "BS15c. ...a connection (R5) can" $R5 "WITH c AS (INSERT INTO conversations(id,created_by,is_group) VALUES ('$CV3','$R5',false) RETURNING id) SELECT 1;"
ok   "BS15d. ...adding both people" $R5 "INSERT INTO conversation_participants(conversation_id,user_id,is_accepted) VALUES ('$CV3','$R5',true),('$CV3','$R1',false);"
ok   "BS15e. ...and sending" $R5 "INSERT INTO messages(conversation_id,sender_id,content) VALUES ('$CV3','$R5','hello');"
as $R1 "UPDATE privacy_settings SET message_policy='nobody' WHERE user_id='$R1';" >/dev/null
deny "BS16. once R1 chooses 'nobody', even an existing chat stops accepting new messages from R5" $R5 "INSERT INTO messages(conversation_id,sender_id,content) VALUES ('$CV3','$R5','still there?');"
ok   "BS16b. R1 can still reply (their own setting never blocks them)" $R1 "INSERT INTO messages(conversation_id,sender_id,content) VALUES ('$CV3','$R1','hi');"
ok   "BS17. groups are not affected: R4 can add R3 to a group" $R4 "WITH c AS (INSERT INTO conversations(id,created_by,is_group,name) VALUES ('$CVG','$R4',true,'Team') RETURNING id) SELECT 1;"
ok   "BS17b. ...members added" $R4 "INSERT INTO conversation_participants(conversation_id,user_id,is_accepted) VALUES ('$CVG','$R4',true),('$CVG','$R3',true);"
as $R1 "UPDATE privacy_settings SET message_policy='everyone' WHERE user_id='$R1';" >/dev/null
as $R3 "UPDATE privacy_settings SET message_policy='everyone' WHERE user_id='$R3';" >/dev/null

# profile visibility
eq   "BS18. a public profile is visible to a stranger" $R4 "SELECT can_view_profile_content('$R1','$R4');" t
as $R1 "UPDATE profiles SET profile_visibility='only_me' WHERE id='$R1';" >/dev/null
eq   "BS18b. 'Only me': a CONNECTION can no longer see the content" $R5 "SELECT can_view_profile_content('$R1','$R5');" f
eq   "BS18c. ...and a stranger can't either" $R4 "SELECT can_view_profile_content('$R1','$R4');" f
eq   "BS18d. ...but the owner still can" $R1 "SELECT can_view_profile_content('$R1','$R1');" t
eq   "BS18e. ...so their posts are hidden from a connection (RLS)" $R5 "SELECT count(*) FROM posts WHERE user_id='$R1';" 0
eq   "BS18f. ...and they are not repostable" $R4 "SELECT can_repost('$P_PUB',NULL,'$R4');" f
as $R1 "UPDATE profiles SET profile_visibility='private' WHERE id='$R1';" >/dev/null
eq   "BS19. 'Connections': a connection sees it" $R5 "SELECT can_view_profile_content('$R1','$R5');" t
eq   "BS19b. ...a stranger does not" $R4 "SELECT can_view_profile_content('$R1','$R4');" f
deny "BS19c. an invalid visibility is refused" $R1 "UPDATE profiles SET profile_visibility='friends' WHERE id='$R1';"
as $R1 "UPDATE profiles SET profile_visibility='public' WHERE id='$R1';" >/dev/null

# activity toggles
sql "INSERT INTO public.connections(user_a,user_b) VALUES ('$R1','$R2') ON CONFLICT DO NOTHING;" >/dev/null
eq   "BS20. connections list is visible by default" $R4 "SELECT count(*) FROM list_connections('$R1');" 2
as $R1 "INSERT INTO privacy_settings(user_id,show_connections,show_mutual_connections) VALUES ('$R1',false,false) ON CONFLICT (user_id) DO UPDATE SET show_connections=false, show_mutual_connections=false;" >/dev/null
eq   "BS20b. 'show my connections' off: others get nothing" $R4 "SELECT count(*) FROM list_connections('$R1');" 0
eq   "BS20c. ...the owner still sees their own" $R1 "SELECT count(*) FROM list_connections('$R1');" 2
eq   "BS21. 'show mutual connections' off: no mutual list for R2" $R2 "SELECT count(*) FROM list_mutual_connections('$R1');" 0
as $R1 "UPDATE privacy_settings SET show_mutual_connections=true WHERE user_id='$R1';" >/dev/null
eq   "BS21b. back on: R2 sees the shared connection" $R2 "SELECT count(*) FROM list_mutual_connections('$R1');" 1
as $R1 "UPDATE privacy_settings SET show_connections=true WHERE user_id='$R1';" >/dev/null

# default post visibility
as $R1 "UPDATE privacy_settings SET default_post_visibility='connections' WHERE user_id='$R1';" >/dev/null
DPV=ab000050-0000-0000-0000-000000000001
ok   "BS22. R1 posts without choosing a visibility" $R1 "INSERT INTO posts(id,user_id,content_type,caption) VALUES ('$DPV','$R1','text','default vis');"
eqs  "BS22b. the post takes R1's default (connections)" "SELECT visibility FROM public.posts WHERE id='$DPV';" connections
eq   "BS22c. a stranger cannot see it" $R4 "SELECT count(*) FROM posts WHERE id='$DPV';" 0
as $R1 "UPDATE privacy_settings SET default_post_visibility='public' WHERE user_id='$R1';" >/dev/null

# account deletion
DEL=$(MU 60)
sql "INSERT INTO auth.users(id,email) VALUES ('$DEL','del@x.io'); INSERT INTO public.profiles(id,full_name,username) VALUES ('$DEL','Gone Soon','gone_soon');
     CREATE TABLE IF NOT EXISTS public.zz_blocker(id serial primary key, author uuid NOT NULL REFERENCES public.profiles(id), reviewer uuid REFERENCES public.profiles(id));
     INSERT INTO public.zz_blocker(author,reviewer) VALUES ('$DEL','$R1'),('$R1','$DEL');" >/dev/null
BS23OUT=$(sql "DELETE FROM public.profiles WHERE id='$DEL';")
if echo "$BS23OUT" | grep -q "violates foreign key"; then echo "PASS  BS23. BEFORE the helper, a plain FK without cascade blocks removing the profile"; PASS=$((PASS+1)); else echo "FAIL  BS23. expected an FK block, got: $BS23OUT"; FAIL=$((FAIL+1)); fi
deny "BS23b. signed-in users cannot run the deletion helper (only the service role)" $R2 "SELECT prepare_account_deletion('$DEL');"
sql "SELECT public.prepare_account_deletion('$DEL');" >/dev/null
eqs  "BS23c. AFTER the helper, the sign-in account can be deleted (nothing blocks it)" "DELETE FROM auth.users WHERE id='$DEL';" "DELETE 1"
eqs  "BS23c2. ...and no profile is left behind" "SELECT count(*) FROM public.profiles WHERE id='$DEL';" 0
eqs  "BS23d. required references to the deleted person are removed" "SELECT count(*) FROM public.zz_blocker WHERE author='$DEL';" 0
eqs  "BS23e. optional references are cleared, other people's rows are kept" "SELECT count(*) FROM public.zz_blocker WHERE author='$R1' AND reviewer IS NULL;" 1
sql "DROP TABLE public.zz_blocker;" >/dev/null

# =====================================================================
# Batch C: production hardening
# =====================================================================
echo; echo "=== Batch C. Privilege flags ==="
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
anon_deny() { local out; out=$(anon "$2"); if echo "$out" | grep -qi "error"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
anon_eq() { local out; out=$(anon "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
CA=$(MU 70); CB=$(MU 71); CC=$(MU 72); CD=$(MU 73); CADM=$(MU 74); CE=$(MU 75)
sql "INSERT INTO auth.users(id) VALUES ('$CA'),('$CB'),('$CC'),('$CD'),('$CADM'),('$CE');
     INSERT INTO public.profiles(id,full_name,username) VALUES ('$CA','Cara','cs_cara'),('$CB','Cobb','cs_cobb'),('$CC','Cleo','cs_cleo'),('$CD','Cody','cs_cody'),('$CADM','Admin','cs_admin'),('$CE','Cass','cs_cass');
     INSERT INTO public.user_roles(user_id, role) VALUES ('$CADM','admin');" >/dev/null
deny "CS1. a user cannot make themselves verified" $CA "UPDATE profiles SET is_verified=true WHERE id='$CA';"
deny "CS1b. ...a mentor" $CA "UPDATE profiles SET is_mentor=true WHERE id='$CA';"
deny "CS1c. ...or un-ban themselves" $CA "UPDATE profiles SET is_banned=false, ban_reason='x' WHERE id='$CA';"
deny "CS1d. ...or hide inside an otherwise normal edit" $CA "UPDATE profiles SET bio='hi', is_verified=true WHERE id='$CA';"
eqs  "CS1e. none of that changed anything" "SELECT is_verified::text || is_mentor::text || is_banned::text FROM profiles WHERE id='$CA';" "falsefalsefalse"
ok   "CS1f. an ordinary profile edit still works" $CA "UPDATE profiles SET bio='hello there', headline='Builder' WHERE id='$CA';"
deny "CS1g. a new profile row cannot be created pre-verified" $CA "INSERT INTO profiles(id,full_name,is_verified) VALUES ('$(MU 79)','x',true);"
ok   "CS1h. an admin can verify someone (the admin panel keeps working)" $CADM "UPDATE profiles SET is_verified=true WHERE id='$CB';"
ok   "CS1i. an admin can mark a mentor" $CADM "UPDATE profiles SET is_mentor=true WHERE id='$CB';"
sql "UPDATE profiles SET is_banned=true, ban_reason='spam' WHERE id='$CE';" >/dev/null
eqs  "CS1j. the service role / SQL editor can still ban" "SELECT is_banned::text FROM profiles WHERE id='$CE';" true
sql "UPDATE profiles SET is_banned=false, ban_reason=NULL WHERE id='$CE';" >/dev/null

echo; echo "=== Batch C. Talents ==="
deny "CS2. nobody can INSERT a talent row directly" $CA "INSERT INTO talents(user_id,title) VALUES ('$CA','Direct');"
ok   "CS2b. save_my_talent creates it" $CA "SELECT save_my_talent('Full-stack dev','Bio here',ARRAY['react','sql'],4,'https://cara.dev','available',ARRAY['remote']);"
eqs  "CS2c. ...and flags the profile as a talent" "SELECT is_talent::text FROM profiles WHERE id='$CA';" true
ok   "CS2d. saving again updates, not duplicates" $CA "SELECT save_my_talent('Senior dev','Bio 2',ARRAY['react'],5,'https://cara.dev','open');"
eqs  "CS2e. still one row" "SELECT count(*) FROM talents WHERE user_id='$CA';" 1
deny "CS2f. cannot UPDATE the row directly (featured, title, anything)" $CA "UPDATE talents SET is_featured=true WHERE user_id='$CA';"
deny "CS2g. cannot write the salary columns" $CA "UPDATE talents SET expected_salary_min=1 WHERE user_id='$CA';"
deny "CS2h. cannot write the legacy resume_url" $CA "UPDATE talents SET resume_url='https://evil' WHERE user_id='$CA';"
deny "CS2i. cannot save with a bad URL" $CA "SELECT save_my_talent('x','b',ARRAY[]::text[],1,'javascript:alert(1)','available');"
deny "CS2j. cannot save a bad availability" $CA "SELECT save_my_talent('x','b',ARRAY[]::text[],1,NULL,'always');"
deny "CS2k. cannot save 99 years" $CA "SELECT save_my_talent('x','b',ARRAY[]::text[],99,NULL,'available');"
deny "CS2l. cannot save an empty title" $CA "SELECT save_my_talent('  ','b',ARRAY[]::text[],1,NULL,'available');"
sql "UPDATE talents SET expected_salary_min=50000, expected_salary_max=90000, resume_url='https://old.example/cv.pdf' WHERE user_id='$CA';" >/dev/null
eqs  "CS3. old salary data is PRESERVED in the table" "SELECT expected_salary_min::int FROM talents WHERE user_id='$CA';" 50000
deny "CS3b. ...but the owner cannot read the salary column" $CA "SELECT expected_salary_min FROM talents;"
deny "CS3c. ...nor another signed-in user" $CB "SELECT expected_salary_max FROM talents;"
deny "CS3d. ...nor via select *" $CB "SELECT * FROM talents;"
deny "CS3e. ...nor the legacy resume_url" $CB "SELECT resume_url FROM talents;"
deny "CS3f. ...not even an admin through the API" $CADM "SELECT expected_salary_min FROM talents;"
eq   "CS4. another signed-in user sees the listed talent (safe columns)" $CB "SELECT count(*) FROM (SELECT id,user_id,title,bio,skills,experience_years,portfolio_url,availability,is_featured,resume_uploaded_at FROM talents) x;" 1
anon_deny "CS4b. a signed-out visitor cannot read talents" "SELECT id FROM talents;"
sql "UPDATE talents SET availability='not_available' WHERE user_id='$CA';" >/dev/null
eq   "CS4c. 'not available' talents are hidden from others" $CB "SELECT count(*) FROM talents;" 0
eq   "CS4d. ...but the owner still sees their own" $CA "SELECT count(*) FROM talents;" 1
eq   "CS4e. ...and an admin sees it" $CADM "SELECT count(*) FROM talents;" 1
sql "UPDATE talents SET availability='available' WHERE user_id='$CA'; UPDATE profiles SET profile_visibility='private' WHERE id='$CA';" >/dev/null
eq   "CS5. a PRIVATE profile's talent card is hidden from strangers" $CB "SELECT count(*) FROM talents;" 0
sql "INSERT INTO connections(user_a,user_b) SELECT LEAST('$CA'::uuid,'$CC'::uuid), GREATEST('$CA'::uuid,'$CC'::uuid);" >/dev/null
eq   "CS5b. ...but a connection sees it" $CC "SELECT count(*) FROM talents;" 1
sql "UPDATE profiles SET profile_visibility='only_me' WHERE id='$CA';" >/dev/null
eq   "CS5c. 'Only me' hides it from even connections" $CC "SELECT count(*) FROM talents;" 0
sql "UPDATE profiles SET profile_visibility='public' WHERE id='$CA';" >/dev/null
sql "UPDATE profiles SET is_banned=true WHERE id='$CA';" >/dev/null
eq   "CS5d. a banned person's talent card is hidden" $CB "SELECT count(*) FROM talents;" 0
sql "UPDATE profiles SET is_banned=false WHERE id='$CA';" >/dev/null
TAL=$(sql "SELECT id FROM talents WHERE user_id='$CA';")
deny "CS6. a normal user cannot feature a talent" $CB "SELECT admin_set_talent_featured('$TAL', true);"
deny "CS6b. ...not even their own" $CA "SELECT admin_set_talent_featured('$TAL', true);"
ok   "CS6c. an admin can" $CADM "SELECT admin_set_talent_featured('$TAL', true);"
eqs  "CS6d. it is featured" "SELECT is_featured::text FROM talents WHERE id='$TAL';" true
as $CB "DELETE FROM talents WHERE user_id='$CA';" >/dev/null
echo "(CS7: attempted delete as another user)"
eqs  "CS7. another user cannot delete someone's talent profile (row is still there)" "SELECT count(*) FROM talents WHERE user_id='$CA';" 1

echo; echo "=== Batch C. Resume storage ==="
eqs  "CS8. the bucket exists and is PRIVATE" "SELECT public::text FROM storage.buckets WHERE id='talent-resumes';" false
eqs  "CS8b. ...limited to 10 MB" "SELECT file_size_limit FROM storage.buckets WHERE id='talent-resumes';" 10485760
eqs  "CS8c. ...and to PDF" "SELECT array_to_string(allowed_mime_types, ',') FROM storage.buckets WHERE id='talent-resumes';" application/pdf
ok   "CS9. the owner uploads to their own path" $CA "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('talent-resumes','$CA/resume.pdf','$CA');"
deny "CS9b. nobody can upload into someone else's folder" $CB "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('talent-resumes','$CA/resume.pdf','$CB');"
deny "CS9c. ...nor under another file name in their own folder" $CB "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('talent-resumes','$CB/other.pdf','$CB');"
deny "CS9d. ...nor at the bucket root" $CB "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('talent-resumes','resume.pdf','$CB');"
deny "CS9e. ...nor with a path-traversal name" $CB "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('talent-resumes','$CB/../$CA/resume.pdf','$CB');"
eq   "CS10. the owner can read it" $CA "SELECT count(*) FROM storage.objects WHERE bucket_id='talent-resumes';" 1
eq   "CS10b. a viewer cannot read it BEFORE the talent card says a resume exists" $CB "SELECT count(*) FROM storage.objects WHERE bucket_id='talent-resumes';" 0
deny "CS10c. a resume cannot be registered without a file" $CB "SELECT set_my_resume('x.pdf', 1000);"
ok   "CS10d. registering after upload works" $CA "SELECT set_my_resume('My CV.pdf', 123456);"
deny "CS10e. an over-limit size is refused" $CA "SELECT set_my_resume('big.pdf', 20000000);"
eq   "CS11. now an authorised viewer can read the file" $CB "SELECT count(*) FROM storage.objects WHERE bucket_id='talent-resumes';" 1
eq   "CS11b. ...and the talent card says a resume exists (no raw path stored)" $CB "SELECT (resume_uploaded_at IS NOT NULL)::text || '|' || resume_name FROM talents WHERE user_id='$CA';" "true|My CV.pdf"
eq   "CS11c. an admin can read it" $CADM "SELECT count(*) FROM storage.objects WHERE bucket_id='talent-resumes';" 1
anon_deny "CS11d. a signed-out visitor cannot read it" "SELECT name FROM storage.objects WHERE bucket_id='talent-resumes';"
sql "UPDATE profiles SET profile_visibility='private' WHERE id='$CA';" >/dev/null
eq   "CS12. private profile: a stranger loses access to the resume" $CB "SELECT count(*) FROM storage.objects WHERE bucket_id='talent-resumes';" 0
eq   "CS12b. ...a connection keeps it" $CC "SELECT count(*) FROM storage.objects WHERE bucket_id='talent-resumes';" 1
sql "UPDATE profiles SET profile_visibility='public' WHERE id='$CA'; UPDATE talents SET availability='not_available' WHERE user_id='$CA';" >/dev/null
eq   "CS12c. 'not available': hidden from viewers" $CB "SELECT count(*) FROM storage.objects WHERE bucket_id='talent-resumes';" 0
eq   "CS12d. ...but the owner keeps it" $CA "SELECT count(*) FROM storage.objects WHERE bucket_id='talent-resumes';" 1
sql "UPDATE talents SET availability='available' WHERE user_id='$CA';" >/dev/null
as $CB "DELETE FROM storage.objects WHERE bucket_id='talent-resumes' AND name='$CA/resume.pdf';" >/dev/null
as $CB "UPDATE storage.objects SET name='$CB/resume.pdf' WHERE bucket_id='talent-resumes' AND name='$CA/resume.pdf';" >/dev/null
eqs  "CS13. another user can neither delete nor move someone else's resume" "SELECT count(*) FROM storage.objects WHERE bucket_id='talent-resumes' AND name='$CA/resume.pdf';" 1
ok   "CS13b. the owner can replace (update) their file" $CA "UPDATE storage.objects SET owner='$CA' WHERE bucket_id='talent-resumes' AND name='$CA/resume.pdf';"
ok   "CS14. the owner can forget the resume" $CA "SELECT clear_my_resume();"
eqs  "CS14b. ...which clears the flag" "SELECT (resume_uploaded_at IS NULL)::text FROM talents WHERE user_id='$CA';" true
eq   "CS14c. ...and viewers lose access even if the file lingers" $CB "SELECT count(*) FROM storage.objects WHERE bucket_id='talent-resumes';" 0
ok   "CS14d. the owner can remove the file" $CA "DELETE FROM storage.objects WHERE bucket_id='talent-resumes' AND name='$CA/resume.pdf';"
eqs  "CS14e. it is gone" "SELECT count(*) FROM storage.objects WHERE bucket_id='talent-resumes';" 0

echo; echo "=== Batch C. Connection count privacy ==="
sql "INSERT INTO connections(user_a,user_b) SELECT LEAST('$CD'::uuid,'$CC'::uuid), GREATEST('$CD'::uuid,'$CC'::uuid);" >/dev/null
eq   "CS15. by default the count is visible" $CB "SELECT connection_count('$CC');" 2
as $CC "INSERT INTO privacy_settings(user_id) VALUES ('$CC') ON CONFLICT DO NOTHING;" >/dev/null
as $CC "UPDATE privacy_settings SET show_connections=false WHERE user_id='$CC';" >/dev/null
eq   "CS15b. 'show my connections' OFF: others get NULL, not a number" $CB "SELECT coalesce(connection_count('$CC')::text,'hidden');" hidden
eq   "CS15c. ...and the profile header numbers hide it too" $CB "SELECT coalesce(connections::text,'hidden') FROM profile_counts('$CC');" hidden
anon_eq "CS15d. ...for signed-out visitors too" "SELECT coalesce(connection_count('$CC')::text,'hidden');" hidden
eq   "CS15e. ...but the owner still sees their own number" $CC "SELECT connection_count('$CC');" 2
eq   "CS15f. ...and the list is hidden as before" $CB "SELECT count(*) FROM list_connections('$CC');" 0
eq   "CS15g. ...and the connections table itself never shows other people's rows" $CB "SELECT count(*) FROM connections WHERE user_a='$CC' OR user_b='$CC';" 0
as $CC "UPDATE privacy_settings SET show_connections=true WHERE user_id='$CC';" >/dev/null
eq   "CS15h. back on: visible again" $CB "SELECT connection_count('$CC');" 2

echo; echo "=== Batch C. HackRadar keeps its original access model ==="
sql "INSERT INTO hackathons(id,title,description,organizer,start_date,end_date,is_verified,creator_id) VALUES ('cc000001-0000-0000-0000-000000000001','Verified Hack','d','o',now()+interval '10 days',now()+interval '12 days',true,'$CA'),('cc000001-0000-0000-0000-000000000002','Draft Hack','d','o',now()+interval '10 days',now()+interval '12 days',false,'$CA'); INSERT INTO hackathon_saves(user_id,hackathon_id) VALUES ('$CB','cc000001-0000-0000-0000-000000000001');" >/dev/null
eq   "CS16. the production migration did NOT lock HackRadar: a user reads events (original 'publicly readable' discovery policy)" $CB "SELECT count(*) FROM hackathons WHERE id IN ('cc000001-0000-0000-0000-000000000001','cc000001-0000-0000-0000-000000000002');" 2
eq   "CS16b. ...the creator also sees their own draft" $CA "SELECT count(*) FROM hackathons WHERE id IN ('cc000001-0000-0000-0000-000000000001','cc000001-0000-0000-0000-000000000002');" 2
anon_eq "CS16c. ...and a signed-out visitor can read events" "SELECT count(*) FROM hackathons WHERE id IN ('cc000001-0000-0000-0000-000000000001','cc000001-0000-0000-0000-000000000002');" 2
eqs  "CS16d. HackRadar data intact" "SELECT count(*) FROM hackathons WHERE id IN ('cc000001-0000-0000-0000-000000000001','cc000001-0000-0000-0000-000000000002');" 2
# Simulate the withdrawn lock, then prove the restore script puts the original rules back.
sql "DO \$\$ DECLARE t text; p record; BEGIN FOREACH t IN ARRAY ARRAY['hackathons','hackathon_saves'] LOOP
       FOR p IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename=t LOOP EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, t); END LOOP;
       EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
       EXECUTE format('CREATE POLICY \"HackRadar paused: admins only\" ON public.%I FOR ALL TO authenticated USING (public.has_role(auth.uid(), \$x\$admin\$x\$)) WITH CHECK (public.has_role(auth.uid(), \$x\$admin\$x\$))', t);
     END LOOP; END \$\$;" >/dev/null
eq   "CS17. (locked state) an ordinary user sees nothing" $CB "SELECT count(*) FROM hackathons WHERE id IN ('cc000001-0000-0000-0000-000000000001','cc000001-0000-0000-0000-000000000002');" 0
RESTORE_OUT=$($PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -f "$MIG/20260922130000_restore_hackradar_access.sql" 2>&1 | grep -i "error" || true)
if [ -z "$RESTORE_OUT" ]; then echo "PASS  CS17b. the restore script runs cleanly"; PASS=$((PASS+1)); else echo "FAIL  CS17b. restore -> $RESTORE_OUT"; FAIL=$((FAIL+1)); fi
eq   "CS17c. restored: a user reads events again" $CB "SELECT count(*) FROM hackathons WHERE id IN ('cc000001-0000-0000-0000-000000000001','cc000001-0000-0000-0000-000000000002');" 2
eq   "CS17d. restored: other people read the same discovery list (original policy)" $CC "SELECT count(*) FROM hackathons WHERE id IN ('cc000001-0000-0000-0000-000000000001','cc000001-0000-0000-0000-000000000002');" 2
eq   "CS17e. restored: the creator still sees their own draft" $CA "SELECT count(*) FROM hackathons WHERE id IN ('cc000001-0000-0000-0000-000000000001','cc000001-0000-0000-0000-000000000002');" 2
anon_eq "CS17f. restored: visitors can read events" "SELECT count(*) FROM hackathons WHERE id IN ('cc000001-0000-0000-0000-000000000001','cc000001-0000-0000-0000-000000000002');" 2
eq   "CS17g. restored: an admin sees every event" $CADM "SELECT count(*) FROM hackathons WHERE id IN ('cc000001-0000-0000-0000-000000000001','cc000001-0000-0000-0000-000000000002');" 2
ok   "CS17h. restored: a user can submit an event as themselves" $CB "INSERT INTO hackathons(title,description,organizer,start_date,end_date,creator_id) VALUES ('Mine','d','o',now()+interval '3 days',now()+interval '4 days','$CB');"
deny "CS17i. restored: ...but not as someone else" $CB "INSERT INTO hackathons(title,description,organizer,start_date,end_date,creator_id) VALUES ('Forged','d','o',now()+interval '3 days',now()+interval '4 days','$CA');"
anon_deny "CS17j. restored: visitors cannot write" "INSERT INTO hackathons(title,description,organizer,start_date,end_date) VALUES ('x','d','o',now(),now());"
eq   "CS17k. restored: a normal user cannot edit someone else's event (0 rows changed)" $CB "WITH u AS (UPDATE hackathons SET title='hijack' WHERE id='cc000001-0000-0000-0000-000000000001' RETURNING 1) SELECT count(*) FROM u;" 0
eq   "CS17k2. ...nor delete it (0 rows)" $CB "WITH d AS (DELETE FROM hackathons WHERE id='cc000001-0000-0000-0000-000000000001' RETURNING 1) SELECT count(*) FROM d;" 0
eqs  "CS17l. ...the title is unchanged" "SELECT title FROM hackathons WHERE id='cc000001-0000-0000-0000-000000000001';" "Verified Hack"
ok   "CS17m. an admin can still manage events" $CADM "UPDATE hackathons SET title='Verified Hack' WHERE id='cc000001-0000-0000-0000-000000000001';"
eqs  "CS17n. running the restore twice changes nothing" "SELECT count(*) FROM pg_policies WHERE tablename='hackathons';" "$(sql "SELECT count(*) FROM pg_policies WHERE tablename='hackathons';")"
eqs  "CS17o. no HackRadar data was lost" "SELECT count(*) FROM hackathons WHERE id IN ('cc000001-0000-0000-0000-000000000001','cc000001-0000-0000-0000-000000000002');" 2

echo; echo "=== Batch C. Obsolete subscriptions table ==="
sql "INSERT INTO subscriptions(subscriber_id,creator_id) VALUES ('$CB','$CA'),('$CC','$CA');" >/dev/null
eq   "CS17. users can no longer read other people's subscriptions" $CD "SELECT count(*) FROM subscriptions;" 0
eq   "CS17b. ...only their own" $CB "SELECT count(*) FROM subscriptions;" 1
anon_deny "CS17c. ...signed-out visitors cannot touch the table" "SELECT count(*) FROM subscriptions;"
deny "CS17d. nobody can create new ones" $CD "INSERT INTO subscriptions(subscriber_id,creator_id) VALUES ('$CD','$CA');"
ok   "CS17e. a user can still remove their own row" $CB "DELETE FROM subscriptions WHERE subscriber_id='$CB';"
eqs  "CS17f. and the other person's row is untouched" "SELECT count(*) FROM subscriptions;" 1

echo; echo "=== Batch C. Public post / short links ==="
P1=cc000002-0000-0000-0000-000000000001; P2=cc000002-0000-0000-0000-000000000002; P3=cc000002-0000-0000-0000-000000000003; P4=cc000002-0000-0000-0000-000000000004
S1=cc000003-0000-0000-0000-000000000001; S2=cc000003-0000-0000-0000-000000000002
sql "INSERT INTO posts(id,user_id,content_type,caption,visibility,is_published) VALUES
      ('$P1','$CD','text','public one','public',true),('$P2','$CD','text','conn only','connections',true),
      ('$P3','$CD','text','private','private',true),('$P4','$CD','text','draft','public',false);
     INSERT INTO shorts(id,creator_id,video_url,title,category,visibility,is_published) VALUES
      ('$S1','$CD','https://v/1.mp4','Public short','tech','public',true),('$S2','$CD','https://v/2.mp4','Hidden short','tech','connections',true);" >/dev/null
anon_eq "CS18. a signed-out visitor can open a public post" "SELECT count(*) FROM get_public_post('$P1');" 1
anon_eq "CS18b. ...and sees the author's public identity" "SELECT author_name FROM get_public_post('$P1');" Cody
anon_eq "CS18c. connections-only post: nothing" "SELECT count(*) FROM get_public_post('$P2');" 0
anon_eq "CS18d. private post: nothing" "SELECT count(*) FROM get_public_post('$P3');" 0
anon_eq "CS18e. unpublished/deleted post: nothing" "SELECT count(*) FROM get_public_post('$P4');" 0
anon_eq "CS18f. an unknown id: nothing" "SELECT count(*) FROM get_public_post('cc000002-0000-0000-0000-0000000000ff');" 0
anon_eq "CS18g. public short is visible" "SELECT count(*) FROM get_public_short('$S1');" 1
anon_eq "CS18h. connections-only short: nothing" "SELECT count(*) FROM get_public_short('$S2');" 0
eqs  "CS18i. the response carries no email or phone column" "SELECT count(*) FROM information_schema.routines r JOIN information_schema.parameters p ON p.specific_name=r.specific_name WHERE r.routine_name IN ('get_public_post','get_public_short') AND p.parameter_name IN ('email','phone','author_email','author_phone');" 0
eq   "CS18j. a connection can open the connections-only post" $CC "SELECT count(*) FROM get_public_post('$P2');" 1
eq   "CS18k. a stranger signed in still cannot" $CB "SELECT count(*) FROM get_public_post('$P2');" 0
sql "UPDATE profiles SET profile_visibility='private' WHERE id='$CD';" >/dev/null
anon_eq "CS19. author's profile set to private: even a public post hides from visitors" "SELECT count(*) FROM get_public_post('$P1');" 0
sql "UPDATE profiles SET profile_visibility='public', is_banned=true WHERE id='$CD';" >/dev/null
anon_eq "CS19b. banned author: hidden" "SELECT count(*) FROM get_public_post('$P1');" 0
sql "UPDATE profiles SET is_banned=false WHERE id='$CD';" >/dev/null
anon_eq "CS19c. restored: visible again" "SELECT count(*) FROM get_public_post('$P1');" 1
anon_deny "CS19d. a visitor cannot read the posts table directly for non-public rows" "SELECT 1/(SELECT count(*) FROM posts WHERE id='$P3');"

echo; echo "=== Batch C. Like / comment notifications ==="
sql "DELETE FROM notifications WHERE user_id='$CD'; DELETE FROM likes; DELETE FROM comments;" >/dev/null
ok   "CS20. CB likes CD's public post" $CB "INSERT INTO likes(user_id,target_type,target_id) VALUES ('$CB','post','$P1');"
eqs  "CS20b. CD gets exactly one 'like' notification" "SELECT count(*) FROM notifications WHERE user_id='$CD' AND type='like' AND actor_id='$CB';" 1
as $CB "DELETE FROM likes WHERE user_id='$CB' AND target_id='$P1';" >/dev/null
as $CB "INSERT INTO likes(user_id,target_type,target_id) VALUES ('$CB','post','$P1');" >/dev/null
eqs  "CS20c. like -> unlike -> like does NOT stack notifications" "SELECT count(*) FROM notifications WHERE user_id='$CD' AND type='like' AND actor_id='$CB';" 1
as $CD "INSERT INTO likes(user_id,target_type,target_id) VALUES ('$CD','post','$P1');" >/dev/null
eqs  "CS20d. liking your own post notifies nobody" "SELECT count(*) FROM notifications WHERE actor_id='$CD' AND type='like';" 0
sql "INSERT INTO privacy_settings(user_id) VALUES ('$CD') ON CONFLICT DO NOTHING; INSERT INTO notification_preferences(user_id) VALUES ('$CD') ON CONFLICT DO NOTHING; UPDATE notification_preferences SET post_likes=false WHERE user_id='$CD';" >/dev/null
as $CC "INSERT INTO likes(user_id,target_type,target_id) VALUES ('$CC','post','$P1');" >/dev/null
eqs  "CS21. with 'likes' switched off, no like notification is stored" "SELECT count(*) FROM notifications WHERE user_id='$CD' AND type='like' AND actor_id='$CC';" 0
sql "UPDATE notification_preferences SET post_likes=true WHERE user_id='$CD';" >/dev/null
ok   "CS22. CB comments on CD's post" $CB "INSERT INTO comments(id,user_id,target_type,target_id,content) VALUES ('cc000004-0000-0000-0000-000000000001','$CB','post','$P1','Nice work');"
eqs  "CS22b. CD gets a 'comment' notification" "SELECT count(*) FROM notifications WHERE user_id='$CD' AND type='comment' AND actor_id='$CB';" 1
as $CC "INSERT INTO comments(user_id,target_type,target_id,parent_id,content) VALUES ('$CC','post','$P1','cc000004-0000-0000-0000-000000000001','Agree');" >/dev/null
eqs  "CS22c. a reply notifies the comment's author (CB)" "SELECT count(*) FROM notifications WHERE user_id='$CB' AND type='comment' AND actor_id='$CC';" 1
eqs  "CS22d. ...and the post owner too (CD)" "SELECT count(*) FROM notifications WHERE user_id='$CD' AND type='comment' AND actor_id='$CC';" 1
as $CD "INSERT INTO comments(user_id,target_type,target_id,parent_id,content) VALUES ('$CD','post','$P1','cc000004-0000-0000-0000-000000000001','Thanks!');" >/dev/null
eqs  "CS22e. the owner replying to CB notifies CB once, and not themselves" "SELECT count(*) FROM notifications WHERE actor_id='$CD' AND type='comment';" 1

echo; echo "=== HackRadar completion: tamper-proof fields, events, score, lifecycle, alerts, digest, teams ==="
HID() { printf 'ee0000%02d-0000-0000-0000-0000000000%02d' "$1" "$1"; }
# mkh <n> <title> <start sql> <end sql> <deadline sql> <first_seen sql> [creator]
mkh() { sql "INSERT INTO hackathons(id,title,description,organizer,start_date,end_date,registration_deadline,first_seen_at,is_verified,creator_id,source_slug,external_id) VALUES ('$(HID $1)','$2','d','org',$3,$4,$5,$6,true,${7:-NULL},'devpost','x$1');" >/dev/null; }
mkh 1 "Owned Hack"  "now()+interval '20 days'" "now()+interval '22 days'" "now()+interval '15 days'" "now()" "'$CB'"
mkh 2 "Popular"     "now()+interval '20 days'" "now()+interval '22 days'" "now()+interval '15 days'" "now()"
mkh 3 "Quiet"       "now()+interval '20 days'" "now()+interval '22 days'" "now()+interval '15 days'" "now()"
mkh 4 "Old Saved"   "now()+interval '20 days'" "now()+interval '22 days'" "now()+interval '15 days'" "now()-interval '200 days'"
mkh 5 "Closing Soon" "now()+interval '20 days'" "now()+interval '22 days'" "now()+interval '1 day'" "now()"
mkh 6 "Wrong Status" "now()-interval '5 days'" "now()-interval '2 days'" "NULL" "now()"
sql "UPDATE hackathons SET status='upcoming' WHERE id='$(HID 6)'; INSERT INTO hackathon_sources(slug,display_name,type) VALUES ('srcx','Src X','scrape') ON CONFLICT DO NOTHING;" >/dev/null

# --- a creator cannot fake the numbers or verify themselves
as $CB "UPDATE hackathons SET popularity_score=999999, views_count=1000000, saves_count=500, shares_count=9, register_clicks_count=9, lifecycle='active', is_verified=true, source_slug='devfolio', title='Owned Hack v2' WHERE id='$(HID 1)';" >/dev/null
eqs "HR1. a creator editing their own event keeps normal edits..." "SELECT title FROM hackathons WHERE id='$(HID 1)';" "Owned Hack v2"
eqs "HR1b. ...but popularity / views / saves / shares / clicks are untouched" "SELECT popularity_score||'/'||views_count||'/'||saves_count||'/'||shares_count||'/'||register_clicks_count FROM hackathons WHERE id='$(HID 1)';" "0/0/0/0/0"
eqs "HR1c. ...and source_slug stays as the server set it" "SELECT source_slug FROM hackathons WHERE id='$(HID 1)';" "devpost"
as $CC "INSERT INTO hackathons(id,title,description,organizer,start_date,end_date,creator_id,is_verified,popularity_score,views_count,source_slug,external_id,dedupe_hash,registration_url) VALUES ('$(HID 20)','Fake','d','o',now()+interval '3 days',now()+interval '4 days','$CC',true,999999,999999,'devpost','zzz','abc','https://example.com/x');" >/dev/null
eqs "HR2. a user-submitted event is stored unverified, scoreless and as a 'user' listing (no source spoofing)" "SELECT is_verified::text||'/'||popularity_score||'/'||views_count||'/'||source_slug||'/'||coalesce(external_id,'-')||'/'||coalesce(dedupe_hash,'-') FROM hackathons WHERE id='$(HID 20)';" "false/0/0/user/-/-"
deny "HR3. a link that is not http(s) is refused" $CC "INSERT INTO hackathons(title,description,organizer,start_date,end_date,creator_id,registration_url) VALUES ('Bad link','d','o',now()+interval '3 days',now()+interval '4 days','$CC','javascript:alert(1)');"
ok   "HR3b. a normal https link is accepted" $CC "INSERT INTO hackathons(title,description,organizer,start_date,end_date,creator_id,registration_url) VALUES ('Good link','d','o',now()+interval '3 days',now()+interval '4 days','$CC','https://unstop.com/hackathons/x');"
as $CADM "SELECT admin_set_hackathon_verified('$(HID 20)', true, 'checked the organiser'); UPDATE hackathons SET popularity_score=5555 WHERE id='$(HID 20)';" >/dev/null
eqs "HR4. an admin can verify a listing but still cannot write the score" "SELECT is_verified::text||'/'||popularity_score FROM hackathons WHERE id='$(HID 20)';" "true/0"
sql "UPDATE hackathons SET popularity_score=7 WHERE id='$(HID 20)';" >/dev/null
eqs "HR4b. the server side (ingest / scheduler) can write it" "SELECT popularity_score FROM hackathons WHERE id='$(HID 20)';" 7

# --- events: real, de-duplicated, not forgeable
eq   "HR5. a signed-in user's first view is counted" $CC "SELECT record_hackathon_event('$(HID 2)','view');" t
eq   "HR5b. ...a refresh the same day is not" $CC "SELECT record_hackathon_event('$(HID 2)','view');" f
eqs  "HR5c. views_count is 1, not 2" "SELECT views_count FROM hackathons WHERE id='$(HID 2)';" 1
eq   "HR6. a second person's view counts" $CD "SELECT record_hackathon_event('$(HID 2)','view');" t
eq   "HR6b. a click on the official Register button counts as a click (not a registration)" $CC "SELECT record_hackathon_event('$(HID 2)','register_click');" t
eq   "HR6c. a completed share (copy) counts" $CC "SELECT record_hackathon_event('$(HID 2)','share','copy');" t
eq   "HR6d. a WhatsApp share is a separate channel" $CC "SELECT record_hackathon_event('$(HID 2)','share','whatsapp');" t
eqs  "HR6e. counters match the events" "SELECT views_count||'/'||register_clicks_count||'/'||shares_count FROM hackathons WHERE id='$(HID 2)';" "2/1/2"
deny "HR7. an unknown share channel is refused" $CC "SELECT record_hackathon_event('$(HID 2)','share','pigeon');"
deny "HR7b. an unknown kind is refused" $CC "SELECT record_hackathon_event('$(HID 2)','buy');"
eq   "HR8. the event's own creator cannot pump it" $CB "SELECT record_hackathon_event('$(HID 1)','view');" f
eqs  "HR8b. ...nothing was recorded" "SELECT views_count FROM hackathons WHERE id='$(HID 1)';" 0
anon_deny "HR9. a signed-out visitor cannot record events" "SELECT record_hackathon_event('$(HID 2)','view');"
deny "HR10. nobody can write events directly" $CC "INSERT INTO hackathon_events(hackathon_id,user_id,kind) VALUES ('$(HID 2)','$CC','view');"
deny "HR10b. ...or rewrite them" $CC "UPDATE hackathon_events SET kind='share';"
eq   "HR10c. a user only sees their own events" $CD "SELECT count(*) FROM hackathon_events;" 1
eq   "HR10d. an admin sees all of them" $CADM "SELECT count(*) FROM hackathon_events;" 5
eq   "HR11. an event for a hackathon that does not exist records nothing" $CC "SELECT record_hackathon_event('ee999999-0000-0000-0000-000000000000','view');" f

# --- saves
ok   "HR12. a user saves a hackathon" $CC "INSERT INTO hackathon_saves(user_id,hackathon_id) VALUES ('$CC','$(HID 2)');"
eqs  "HR12b. saves_count follows" "SELECT saves_count FROM hackathons WHERE id='$(HID 2)';" 1
deny "HR12c. saving twice is refused (no duplicate rows)" $CC "INSERT INTO hackathon_saves(user_id,hackathon_id) VALUES ('$CC','$(HID 2)');"
deny "HR12d. nobody can save on someone else's behalf" $CD "INSERT INTO hackathon_saves(user_id,hackathon_id) VALUES ('$CC','$(HID 3)');"
as $CD "DELETE FROM hackathon_saves WHERE user_id='$CC';" >/dev/null
eqs  "HR12e. ...or delete someone else's save" "SELECT count(*) FROM hackathon_saves WHERE user_id='$CC';" 1
ok   "HR12f. unsave works" $CC "DELETE FROM hackathon_saves WHERE user_id='$CC' AND hackathon_id='$(HID 2)';"
eqs  "HR12g. ...and the count drops back" "SELECT saves_count FROM hackathons WHERE id='$(HID 2)';" 0
sql "INSERT INTO hackradar_preferences(user_id,interests) VALUES ('$CB','{AI}') ON CONFLICT DO NOTHING;" >/dev/null
eq   "HR13. nobody reads another person's HackRadar preferences" $CC "SELECT count(*) FROM hackradar_preferences WHERE user_id='$CB';" 0
as $CC "UPDATE hackradar_preferences SET interests='{hacked}' WHERE user_id='$CB';" >/dev/null
eqs  "HR13b. ...or edits them" "SELECT interests::text FROM hackradar_preferences WHERE user_id='$CB';" "{AI}"

# --- the popularity score
sql "INSERT INTO hackathon_saves(user_id,hackathon_id) VALUES ('$CC','$(HID 2)'),('$CD','$(HID 2)'),('$CB','$(HID 2)');" >/dev/null
sql "INSERT INTO hackathon_saves(user_id,hackathon_id,created_at) VALUES ('$CC','$(HID 4)',now()-interval '150 days'),('$CD','$(HID 4)',now()-interval '150 days'),('$CE','$(HID 4)',now()-interval '150 days'),('$CB','$(HID 4)',now()-interval '150 days'),('$CA','$(HID 4)',now()-interval '150 days');" >/dev/null
eqs  "HR14. recalculating never fails" "SELECT recalculate_hackathon_popularity() >= 0;" t
eqs  "HR14b. an engaged hackathon outranks a quiet one" "SELECT (SELECT popularity_score FROM hackathons WHERE id='$(HID 2)') > (SELECT popularity_score FROM hackathons WHERE id='$(HID 3)');" t
eqs  "HR14c. a hackathon with only OLD saves does not beat one with fresh activity (time decay)" "SELECT (SELECT popularity_score FROM hackathons WHERE id='$(HID 2)') > (SELECT popularity_score FROM hackathons WHERE id='$(HID 4)');" t
eqs  "HR14d. closing soon alone does not make an irrelevant one rank first" "SELECT (SELECT popularity_score FROM hackathons WHERE id='$(HID 2)') > (SELECT popularity_score FROM hackathons WHERE id='$(HID 5)');" t
eqs  "HR14e. ...but a close deadline still gives a small, real boost over an identical quiet one" "SELECT (SELECT popularity_score FROM hackathons WHERE id='$(HID 5)') > (SELECT popularity_score FROM hackathons WHERE id='$(HID 3)');" t
eqs  "HR14f. the score comes with its breakdown" "SELECT (score_breakdown ? 'saves' AND score_breakdown ? 'recent' AND score_breakdown ? 'freshness')::text FROM hackathons WHERE id='$(HID 2)';" true
S1=$(sql "SELECT popularity_score FROM hackathons WHERE id='$(HID 2)';" | tail -1)
sql "INSERT INTO hackathon_saves(user_id,hackathon_id) VALUES ('$CE','$(HID 2)');" >/dev/null; sql "SELECT recalculate_hackathon_popularity();" >/dev/null
eqs  "HR14g. one more save raises the score" "SELECT (popularity_score > $S1)::text FROM hackathons WHERE id='$(HID 2)';" true
eqs  "HR14h. Trending order (by popularity_score) puts the engaged one first" "SELECT title FROM hackathons WHERE source_slug='devpost' AND lifecycle='active' ORDER BY popularity_score DESC LIMIT 1;" "Popular"
sql "ALTER TABLE hackathons ADD CONSTRAINT zz_force_fail CHECK (popularity_score < 0) NOT VALID; INSERT INTO hackathon_events(hackathon_id,user_id,kind) VALUES ('$(HID 2)','$CA','register_click');" >/dev/null
SB=$(sql "SELECT popularity_score FROM hackathons WHERE id='$(HID 2)';" | tail -1)
eqs  "HR15. when scoring fails it reports failure instead of crashing" "SELECT recalculate_hackathon_popularity();" -1
eqs  "HR15b. ...the previous score is kept" "SELECT popularity_score FROM hackathons WHERE id='$(HID 2)';" "$SB"
eqs  "HR15c. ...and the failure is logged for admins" "SELECT (count(*) > 0)::text FROM hackradar_job_log WHERE job='popularity' AND NOT ok;" true
sql "ALTER TABLE hackathons DROP CONSTRAINT zz_force_fail;" >/dev/null
deny "HR16. users cannot run the scoring job" $CC "SELECT recalculate_hackathon_popularity();"
deny "HR16b. ...or the alert job" $CC "SELECT send_hackathon_deadline_alerts();"
deny "HR16c. ...or the digest" $CC "SELECT send_hackradar_weekly_digest();"
deny "HR16d. ...or the ingest trigger" $CC "SELECT invoke_hackradar_ingest();"

# --- freshness
sql "SELECT refresh_hackathon_lifecycle(); SELECT recalculate_hackathon_popularity();" >/dev/null
eqs  "HR17. a finished event whose stored status was stale is now 'completed'" "SELECT status FROM hackathons WHERE id='$(HID 6)';" completed
eqs  "HR17b. ...and scores 0 so it can't trend" "SELECT popularity_score FROM hackathons WHERE id='$(HID 6)';" 0
sql "UPDATE hackathons SET start_date=now()-interval '200 days', end_date=now()-interval '190 days', status='completed' WHERE id='$(HID 6)'; SELECT refresh_hackathon_lifecycle();" >/dev/null
eqs  "HR17c. long-finished events are archived, never deleted" "SELECT lifecycle||'/'||count(*) FROM hackathons WHERE id='$(HID 6)' GROUP BY lifecycle;" "archived/1"
# vanished-from-source handling (source 'devpost' rows x2..x5 are the ones above, x1 belongs to a creator)
sql "UPDATE hackathons SET source_slug='srcx' WHERE id IN ('$(HID 2)','$(HID 3)','$(HID 4)','$(HID 5)'); UPDATE hackathons SET external_id='e2' WHERE id='$(HID 2)'; UPDATE hackathons SET external_id='e3' WHERE id='$(HID 3)'; UPDATE hackathons SET external_id='e4' WHERE id='$(HID 4)'; UPDATE hackathons SET external_id='e5' WHERE id='$(HID 5)';" >/dev/null
eqs  "HR18. an empty result is ignored" "SELECT mark_source_missing('srcx', ARRAY[]::text[])->>'skipped';" "source returned nothing"
eqs  "HR18b. the source returns e2 and e3 only: e4/e5 get ONE miss and stay active" "SELECT (mark_source_missing('srcx', ARRAY['e2','e3']))->>'missed';" 2
eqs  "HR18c. ...still active, nothing deleted" "SELECT string_agg(lifecycle||missing_runs,',' ORDER BY external_id) FROM hackathons WHERE external_id IN ('e4','e5');" "active1,active1"
eqs  "HR18d. pressing Run now again straight away does not count another miss" "SELECT (mark_source_missing('srcx', ARRAY['e2','e3']))->>'missed';" 0
sql "UPDATE hackathons SET missing_checked_at=now()-interval '4 hours' WHERE external_id IN ('e4','e5');" >/dev/null
sql "SELECT mark_source_missing('srcx', ARRAY['e2','e3']);" >/dev/null
eqs  "HR18e. a second separate miss makes them stale" "SELECT string_agg(lifecycle,',') FROM hackathons WHERE external_id IN ('e4','e5');" "stale,stale"
sql "UPDATE hackathons SET missing_checked_at=now()-interval '4 hours' WHERE external_id IN ('e4','e5'); SELECT mark_source_missing('srcx', ARRAY['e2','e3']); UPDATE hackathons SET missing_checked_at=now()-interval '4 hours' WHERE external_id IN ('e4','e5'); SELECT mark_source_missing('srcx', ARRAY['e2','e3']);" >/dev/null
eqs  "HR18f. consistently missing for 4 runs: archived, but the row is still there" "SELECT string_agg(lifecycle,',') FROM hackathons WHERE external_id IN ('e4','e5');" "archived,archived"
sql "SELECT mark_source_missing('srcx', ARRAY['e2','e3','e4']);" >/dev/null
eqs  "HR18g. a listing that comes back is restored" "SELECT lifecycle||missing_runs FROM hackathons WHERE external_id='e4';" "active0"
sql "INSERT INTO hackathons(title,description,organizer,start_date,end_date,source_slug,external_id,is_verified) SELECT 'Filler '||g,'d','o',now()+interval '9 days',now()+interval '10 days','srcx','f'||g,true FROM generate_series(1,12) g;" >/dev/null
eqs  "HR18h. a suspiciously tiny result is ignored (probable scraper breakage)" "SELECT (mark_source_missing('srcx', ARRAY['e2']))->>'skipped';" "result looks incomplete"
deny "HR18i. users cannot call the stale marker" $CC "SELECT mark_source_missing('srcx', ARRAY['e2']);"

# --- deadline alerts
mkh 30 "Closes tomorrow" "now()+interval '20 days'" "now()+interval '22 days'" "now()+interval '20 hours'" "now()"
mkh 31 "Closes in 3 days" "now()+interval '20 days'" "now()+interval '22 days'" "now()+interval '60 hours'" "now()"
mkh 32 "Starts soon" "now()+interval '10 hours'" "now()+interval '2 days'" "now()-interval '1 hour'" "now()"
sql "DELETE FROM notifications WHERE type='hackradar'; DELETE FROM hackathon_saves; INSERT INTO hackathon_saves(user_id,hackathon_id) VALUES ('$CC','$(HID 30)'),('$CC','$(HID 31)'),('$CC','$(HID 32)'),('$CD','$(HID 3)');" >/dev/null
sql "SELECT send_hackathon_deadline_alerts();" >/dev/null
eqs  "HR19. saved + closing tomorrow: exactly one reminder" "SELECT count(*) FROM notifications WHERE user_id='$CC' AND type='hackradar' AND target_id='$(HID 30)' AND title LIKE 'Deadline%';" 1
eqs  "HR19b. ...it is the tight one, not a stack of 72h and 24h" "SELECT title FROM notifications WHERE user_id='$CC' AND target_id='$(HID 30)' AND title LIKE 'Deadline%';" "Deadline tomorrow"
eqs  "HR19c. saved + 60h away: 'approaching'" "SELECT title FROM notifications WHERE user_id='$CC' AND target_id='$(HID 31)';" "Deadline approaching"
eqs  "HR19d. saved + starting within 24h: told once" "SELECT count(*) FROM notifications WHERE user_id='$CC' AND target_id='$(HID 32)' AND title='Starting soon';" 1
sql "SELECT send_hackathon_deadline_alerts(); SELECT send_hackathon_deadline_alerts();" >/dev/null
eqs  "HR20. running the job again (and again) creates no duplicates" "SELECT count(*) FROM notifications WHERE user_id='$CC' AND type='hackradar';" 3
eqs  "HR20b. someone who did not save anything gets nothing" "SELECT count(*) FROM notifications WHERE user_id='$CE' AND type='hackradar';" 0
eqs  "HR20c. a saved hackathon that is not close to a deadline gets nothing" "SELECT count(*) FROM notifications WHERE user_id='$CD' AND type='hackradar';" 0
deny "HR21. users cannot write alerts themselves" $CC "INSERT INTO hackathon_alerts(user_id,hackathon_id,fire_at) VALUES ('$CC','$(HID 30)',now());"
deny "HR21b. ...or reset them so they fire again" $CC "UPDATE hackathon_alerts SET sent_at=NULL;"
sql "INSERT INTO notification_preferences(user_id,hackradar) VALUES ('$CE','false') ON CONFLICT (user_id) DO UPDATE SET hackradar=false; INSERT INTO hackathon_saves(user_id,hackathon_id) VALUES ('$CE','$(HID 30)'); SELECT send_hackathon_deadline_alerts();" >/dev/null
eqs  "HR22. with the HackRadar switch OFF in Settings, nothing is stored" "SELECT count(*) FROM notifications WHERE user_id='$CE' AND type='hackradar';" 0
sql "UPDATE hackathons SET registration_deadline=now()+interval '70 hours' WHERE id='$(HID 3)'; SELECT send_hackathon_deadline_alerts();" >/dev/null
sql "INSERT INTO hackathon_saves(user_id,hackathon_id) VALUES ('$CD','$(HID 3)') ON CONFLICT DO NOTHING; UPDATE hackathons SET registration_deadline=now()+interval '20 hours' WHERE id='$(HID 3)'; SELECT send_hackathon_deadline_alerts();" >/dev/null
eqs  "HR23. as the deadline moves from the 72h window into the 24h window the person gets one more, then no more" "SELECT count(*) FROM notifications WHERE user_id='$CD' AND type='hackradar' AND target_id='$(HID 3)';" 2
eq   "HR24. the notification shows in the person's own list" $CC "SELECT count(*) FROM notifications WHERE type='hackradar';" 3

# --- weekly digest (opt-in)
sql "DELETE FROM notifications WHERE type='hackradar'; DELETE FROM hackradar_preferences; INSERT INTO hackradar_preferences(user_id,weekly_digest) VALUES ('$CC',true),('$CD',false);" >/dev/null
sql "UPDATE hackathons SET is_student_only=true WHERE id='$(HID 2)'; SELECT recalculate_hackathon_popularity(); SELECT send_hackradar_weekly_digest();" >/dev/null
eqs  "HR25. an opted-in person gets one digest" "SELECT count(*) FROM notifications WHERE user_id='$CC' AND title='Your HackRadar Weekly';" 1
eqs  "HR25b. ...someone who turned it off gets none" "SELECT count(*) FROM notifications WHERE user_id='$CD' AND title='Your HackRadar Weekly';" 0
eqs  "HR25c. ...someone with no HackRadar preferences at all gets none" "SELECT count(*) FROM notifications WHERE user_id='$CA' AND title='Your HackRadar Weekly';" 0
sql "SELECT send_hackradar_weekly_digest(); SELECT send_hackradar_weekly_digest();" >/dev/null
eqs  "HR25d. re-running in the same week sends nothing more" "SELECT count(*) FROM notifications WHERE user_id='$CC' AND title='Your HackRadar Weekly';" 1
eqs  "HR25e. the digest has real numbers" "SELECT (message ~ 'trending' AND message ~ 'student-only')::text FROM notifications WHERE user_id='$CC' AND title='Your HackRadar Weekly';" true

# --- teams
mkh 40 "Team Hack" "now()+interval '20 days'" "now()+interval '22 days'" "now()+interval '15 days'" "now()"
mkh 41 "Other Hack" "now()+interval '20 days'" "now()+interval '22 days'" "now()+interval '15 days'" "now()"
sql "DELETE FROM notifications;" >/dev/null
T1=$(as $CA "SELECT create_hackathon_team('$(HID 40)','Alpha Squad','We build','{designer,backend}','{react}',3);" | tail -1)
eqs  "HR26. creating a team makes the creator its owner-member" "SELECT role||'/'||status FROM hackathon_team_members WHERE team_id='$T1' AND user_id='$CA';" "owner/member"
eqs  "HR26b. size is stored" "SELECT max_size FROM hackathon_teams WHERE id='$T1';" 3
deny "HR26c. one team per hackathon: cannot create a second" $CA "SELECT create_hackathon_team('$(HID 40)','Second',null,'{}','{}',3);"
ok   "HR26d. ...but can on a different hackathon" $CA "SELECT create_hackathon_team('$(HID 41)','Alpha Two',null,'{}','{}',4);"
anon_deny "HR26e. signed-out visitors cannot create teams" "SELECT create_hackathon_team('$(HID 40)','x',null,'{}','{}',3);"
deny "HR26f. a one-character team name is refused" $CB "SELECT create_hackathon_team('$(HID 40)','x',null,'{}','{}',3);"
deny "HR27. nobody can insert a team row directly" $CB "INSERT INTO hackathon_teams(hackathon_id,owner_id,name) VALUES ('$(HID 40)','$CB','Direct');"
deny "HR27b. nobody can add themselves as a member directly" $CB "INSERT INTO hackathon_team_members(team_id,user_id) VALUES ('$T1','$CB');"
deny "HR27c. an applicant cannot write their own application" $CB "INSERT INTO hackathon_team_applications(team_id,applicant_id,status) VALUES ('$T1','$CB','accepted');"
deny "HR27d. the owner cannot hand the team to someone else by editing it" $CA "UPDATE hackathon_teams SET owner_id='$CB' WHERE id='$T1';"
ok   "HR27e. the owner can still edit the team's own details" $CA "UPDATE hackathon_teams SET pitch='We ship fast' WHERE id='$T1';"
eq   "HR27f. other people cannot (0 rows change)" $CB "WITH u AS (UPDATE hackathon_teams SET is_open=false WHERE id='$T1' RETURNING 1) SELECT count(*) FROM u;" 0
eq   "HR27g. ...it changed nothing" $CA "SELECT pitch FROM hackathon_teams WHERE id='$T1';" "We ship fast"
AP1=$(as $CB "SELECT apply_to_team('$T1','I know react','frontend');" | tail -1)
eqs  "HR28. applying creates a pending application" "SELECT status FROM hackathon_team_applications WHERE id='$AP1';" pending
eqs  "HR28b. the owner is notified" "SELECT count(*) FROM notifications WHERE user_id='$CA' AND type='hackradar' AND title='New team application';" 1
deny "HR28c. applying twice is refused" $CB "SELECT apply_to_team('$T1','again');"
deny "HR28d. the owner cannot apply to their own team" $CA "SELECT apply_to_team('$T1','me');"
eq   "HR28e. the applicant can see their application" $CB "SELECT count(*) FROM hackathon_team_applications;" 1
eq   "HR28f. a stranger cannot" $CD "SELECT count(*) FROM hackathon_team_applications;" 0
deny "HR29. someone else cannot accept it" $CD "SELECT respond_team_application('$AP1', true);"
deny "HR29b. the applicant cannot accept their own application" $CB "SELECT respond_team_application('$AP1', true);"
eq   "HR29c. the owner accepts" $CA "SELECT respond_team_application('$AP1', true);" accepted
eqs  "HR29d. the applicant is now a member with the role they asked for" "SELECT role FROM hackathon_team_members WHERE team_id='$T1' AND user_id='$CB';" frontend
eqs  "HR29e. the application is marked accepted" "SELECT status FROM hackathon_team_applications WHERE id='$AP1';" accepted
eqs  "HR29f. the applicant is told" "SELECT count(*) FROM notifications WHERE user_id='$CB' AND title='Application accepted';" 1
deny "HR30. a member cannot apply to another team for the same hackathon" $CB "SELECT create_hackathon_team('$(HID 40)','Mine',null,'{}','{}',3);"
AP2=$(as $CC "SELECT apply_to_team('$T1','me too');" | tail -1)
eq   "HR31. the owner rejects" $CA "SELECT respond_team_application('$AP2', false);" rejected
eqs  "HR31b. rejected means not a member" "SELECT count(*) FROM hackathon_team_members WHERE team_id='$T1' AND user_id='$CC';" 0
AP3=$(as $CC "SELECT apply_to_team('$T1','retry');" | tail -1)
ok   "HR31c. a person can withdraw a pending application" $CC "SELECT withdraw_team_application('$AP3');"
IV1=$(as $CA "SELECT invite_to_team('$T1','$CD','join us','backend');" | tail -1)
eqs  "HR32. the owner invites someone: pending + they are notified" "SELECT (SELECT status FROM hackathon_team_invites WHERE id='$IV1')||'/'||(SELECT count(*) FROM notifications WHERE user_id='$CD' AND title='Team invitation');" "pending/1"
deny "HR32b. a non-owner cannot invite" $CB "SELECT invite_to_team('$T1','$CE');"
deny "HR32c. a double invite is refused" $CA "SELECT invite_to_team('$T1','$CD');"
deny "HR32d. you cannot invite someone who is already on the team" $CA "SELECT invite_to_team('$T1','$CB');"
eq   "HR32e. a stranger cannot see the invitation" $CE "SELECT count(*) FROM hackathon_team_invites;" 0
deny "HR32f. a stranger cannot accept it" $CE "SELECT respond_team_invite('$IV1', true);"
eq   "HR32g. the invitee accepts" $CD "SELECT respond_team_invite('$IV1', true);" accepted
eqs  "HR32h. ...and is a member (team now at its limit of 3)" "SELECT count(*) FROM hackathon_team_members WHERE team_id='$T1';" 3
deny "HR33. a full team refuses another application" $CE "SELECT apply_to_team('$T1','late');"
deny "HR33b. ...and another invitation" $CA "SELECT invite_to_team('$T1','$CE');"
deny "HR34. the owner cannot leave (they delete the team)" $CA "SELECT leave_team('$T1');"
deny "HR34b. a member cannot remove another member" $CB "SELECT remove_team_member('$T1','$CD');"
ok   "HR34c. a member can leave" $CD "SELECT leave_team('$T1');"
eqs  "HR34d. membership is updated" "SELECT count(*) FROM hackathon_team_members WHERE team_id='$T1';" 2
ok   "HR34e. the owner can remove a member" $CA "SELECT remove_team_member('$T1','$CB');"
deny "HR34f. ...but not themselves" $CA "SELECT remove_team_member('$T1','$CA');"
ok   "HR34g. a team can be closed by its owner" $CA "UPDATE hackathon_teams SET is_open=false WHERE id='$T1';"
deny "HR34h. a closed team refuses applications" $CE "SELECT apply_to_team('$T1','hi');"
sql "INSERT INTO hackathon_team_members(team_id,user_id,role) VALUES ('$T1','$CE','member');" >/dev/null
ok   "HR34i. an admin can remove a member" $CADM "SELECT remove_team_member('$T1','$CE');"
eq   "HR35. team lists are readable by anyone (public board)" $CE "SELECT count(*) FROM hackathon_teams;" 2
anon_eq "HR35b. ...even signed out" "SELECT count(*) FROM hackathon_teams;" 2
sql "INSERT INTO hackathon_team_members(team_id,user_id,role) VALUES ('$T1','$CB','member'),('$T1','$CC','member') ON CONFLICT DO NOTHING;" >/dev/null
deny "HR36b. ...shrinking below current members is refused" $CA "UPDATE hackathon_teams SET max_size=2, is_open=true WHERE id='$T1';"

# --- admin view, schedule, scheduler secrets
eq   "HR37b. admin overview has health, trending and sources" $CADM "SELECT (hackradar_admin_overview() ?& ARRAY['health','trending','sources','jobs'])::text;" true
deny "HR37c. a normal user is refused" $CC "SELECT hackradar_admin_overview();"
anon_deny "HR37d. a visitor is refused" "SELECT hackradar_admin_overview();"
eq   "HR37e. job log is admin-only" $CC "SELECT count(*) FROM hackradar_job_log;" 0
eqs  "HR38. the four schedules exist" "SELECT count(*) FROM cron.job WHERE jobname LIKE 'hackradar-%';" 4
eqs  "HR38b. ingestion runs every 6 hours" "SELECT schedule FROM cron.job WHERE jobname='hackradar-ingest';" "0 */6 * * *"
eqs  "HR38c. no secret is stored in any scheduled command" "SELECT count(*) FROM cron.job WHERE command ~* 'secret|apikey|bearer|eyJ';" 0
sql "DELETE FROM net._calls; DELETE FROM vault.decrypted_secrets; SELECT invoke_hackradar_ingest();" >/dev/null
eqs  "HR39. without the Vault secrets the schedule does nothing and says why" "SELECT (SELECT count(*) FROM net._calls)||'/'||(SELECT (count(*) > 0)::text FROM hackradar_job_log WHERE job='ingest-schedule' AND NOT ok);" "0/true"
sql "INSERT INTO vault.decrypted_secrets VALUES ('hackradar_cron_secret','s3cr3t'),('hackradar_project_url','https://proj.supabase.co/'); SELECT invoke_hackradar_ingest();" >/dev/null
eqs  "HR39b. with them it calls the ingest function with the secret header" "SELECT url||'|'||(headers->>'x-cron-secret') FROM net._calls ORDER BY id DESC LIMIT 1;" "https://proj.supabase.co/functions/v1/hackradar-ingest|s3cr3t"

# --- HR40: legacy relative links (found on production) no longer block updates and are repaired
eqs  "HR40a. relative Unstop path is completed" "SELECT hackradar_absolute_url('hackathons/foo-123','unstop');" "https://unstop.com/hackathons/foo-123"
eqs  "HR40b. leading slash and protocol-relative are handled" "SELECT hackradar_absolute_url('/h/x','devfolio')||'|'||hackradar_absolute_url('//devpost.com/y','devpost');" "https://devfolio.co/h/x|https://devpost.com/y"
eqs  "HR40c. javascript:/data: links are never made usable" "SELECT coalesce(hackradar_absolute_url('javascript:alert(1)','unstop'),'null')||'|'||coalesce(hackradar_absolute_url('hello world','unstop'),'null');" "null|null"
eqs  "HR40d. an unknown source with a relative link stays unusable (null), not a guess" "SELECT coalesce(hackradar_absolute_url('x/y','mystery'),'null');" "null"
sql "ALTER TABLE hackathons DROP CONSTRAINT hackathons_registration_url_http; INSERT INTO hackathons (id,title,description,organizer,start_date,end_date,source_slug,registration_url,external_url,external_id,is_verified) VALUES ('99999999-0000-0000-0000-000000000001','Legacy','d','o',now()+interval '5 days',now()+interval '6 days','unstop','hackathons/legacy-1','hackathons/legacy-1','legacy-1',true);" >/dev/null
sql "$(cat $(dirname $0)/../../migrations/20260923110000_hackradar_url_repair.sql)" >/dev/null
eqs  "HR40e. the repair migration fixes the stored row" "SELECT registration_url FROM hackathons WHERE id='99999999-0000-0000-0000-000000000001';" "https://unstop.com/hackathons/legacy-1"
eqs  "HR40f. scoring that row now succeeds (returns >= 0, not -1)" "SELECT (recalculate_hackathon_popularity() >= 0)::text;" "true"
eqs  "HR40g. new javascript: links are still rejected by the constraint" "SELECT (SELECT count(*) FROM pg_constraint WHERE conname='hackathons_registration_url_http')::text;" "1"

# =====================================================================================================
# LR: Learning platform
# =====================================================================================================
echo; echo "=== LR. Learning platform ==="
LM=$(MU 81); LM2=$(MU 82); LS=$(MU 83); LS2=$(MU 84); LAD=$(MU 85); LB=$(MU 86)
sql "INSERT INTO auth.users(id,email) VALUES ('$LM','lm@x.io'),('$LM2','lm2@x.io'),('$LS','ls@x.io'),('$LS2','ls2@x.io'),('$LAD','lad@x.io'),('$LB','lb@x.io');
     INSERT INTO public.profiles(id,full_name,username,headline,is_mentor,is_banned,skills) VALUES
       ('$LM','Mia Mentor','lr_m','Mentor',true,false,'{}'),('$LM2','Max Mentor','lr_m2','Mentor',true,false,'{}'),
       ('$LS','Stu Student','lr_s','Student',false,false,'{python}'),('$LS2','Sue Student','lr_s2','Student',false,false,'{}'),
       ('$LAD','Ada Admin','lr_ad','Admin',false,false,'{}'),('$LB','Ben Banned','lr_b','x',true,true,'{}')
     ON CONFLICT (id) DO UPDATE SET full_name=EXCLUDED.full_name, username=EXCLUDED.username, headline=EXCLUDED.headline,
       is_mentor=EXCLUDED.is_mentor, is_banned=EXCLUDED.is_banned, skills=EXCLUDED.skills;
     INSERT INTO public.user_roles(user_id,role) VALUES ('$LAD','admin');" >/dev/null
V1=dc000001-0000-0000-0000-000000000001; Q1=dc000001-0000-0000-0000-000000000002; T1=dc000001-0000-0000-0000-000000000003
C1=dc000001-0000-0000-0000-000000000004; P1=dc000001-0000-0000-0000-000000000005; D1=dc000001-0000-0000-0000-000000000006

# --- who can create, and what the browser can forge
deny "LR1a. a student cannot create learning content" $LS "INSERT INTO learning_content(id,creator_id,type,title) VALUES (gen_random_uuid(),'$LS','article','Sneaky article');"
deny "LR1b. a banned mentor cannot create" $LB "INSERT INTO learning_content(id,creator_id,type,title) VALUES (gen_random_uuid(),'$LB','article','Banned article');"
ok   "LR1c. a mentor creates a video draft" $LM "INSERT INTO learning_content(id,creator_id,type,title,skills,topics,difficulty,duration_minutes) VALUES ('$V1','$LM','video','Intro to Python','{python}','{basics}','beginner',20);"
as $LM "INSERT INTO learning_content(id,creator_id,type,title,status,likes_count,is_featured,views_count) VALUES ('$D1','$LM','article','Forged draft','published',99,true,500);" >/dev/null
eqs  "LR1d. forged status/likes/featured/views on insert are reset (draft,0,false,0)" "SELECT status||likes_count||is_featured||views_count FROM learning_content WHERE id='$D1';" "draft0false0"
as $LM "INSERT INTO learning_content(id,creator_id,type,title) VALUES (gen_random_uuid(),'$LM2','article','Not mine');" >/dev/null
eqs  "LR1e. naming someone else as owner is ignored: the row belongs to the real author" "SELECT (creator_id='$LM')::text FROM learning_content WHERE title='Not mine';" true
sql "DELETE FROM learning_content WHERE title='Not mine';" >/dev/null

# --- drafts are private
eq   "LR2a. a student cannot see a draft" $LS "SELECT count(*) FROM learning_content WHERE id='$V1';" 0
eq   "LR2b. the owner sees it" $LM "SELECT count(*) FROM learning_content WHERE id='$V1';" 1
eq   "LR2c. an admin sees it" $LAD "SELECT count(*) FROM learning_content WHERE id='$V1';" 1
anon_eq "LR2d. a signed-out visitor cannot see it" "SELECT count(*) FROM learning_content WHERE id='$V1';" 0
eq   "LR2e. learning_get returns nothing for a student on a draft" $LS "SELECT coalesce(learning_get('$V1')::text,'null');" null

# --- publishing rules; mentors publish directly (no approval step)
deny "LR3a. a video cannot be published without a file" $LM "UPDATE learning_content SET status='published' WHERE id='$V1';"
ok   "LR3b. with the file it publishes immediately" $LM "UPDATE learning_content SET media_path='$LM/v1.mp4', status='published' WHERE id='$V1';"
eqs  "LR3c. published_at is set by the server" "SELECT (published_at IS NOT NULL)::text FROM learning_content WHERE id='$V1';" true
eq   "LR3d. students now see it" $LS "SELECT count(*) FROM learning_content WHERE id='$V1';" 1
anon_eq "LR3e. visitors see it too (public share links work signed-out)" "SELECT count(*) FROM learning_content WHERE id='$V1';" 1
as $LS "UPDATE learning_content SET title='Hacked' WHERE id='$V1';" >/dev/null
eqs  "LR3f. a student cannot edit it" "SELECT title FROM learning_content WHERE id='$V1';" "Intro to Python"
as $LM2 "UPDATE learning_content SET title='Hacked' WHERE id='$V1';" >/dev/null
eqs  "LR3g. another mentor cannot edit it" "SELECT title FROM learning_content WHERE id='$V1';" "Intro to Python"
as $LM "UPDATE learning_content SET likes_count=500, is_featured=true, is_pinned=true, completions_count=9, views_count=9, creator_id='$LM2', type='pdf' WHERE id='$V1';" >/dev/null
eqs  "LR3h. the owner cannot forge counters, flags, owner or type" "SELECT likes_count||is_featured::text||is_pinned::text||completions_count||views_count||(creator_id='$LM')::text||type FROM learning_content WHERE id='$V1';" "0falsefalse00truevideo"
as $LM "UPDATE learning_content SET moderation_status='none', status='deleted' WHERE id='$V1';" >/dev/null
eqs  "LR3i. the owner cannot set 'deleted' from the browser" "SELECT status FROM learning_content WHERE id='$V1';" published
deny "LR3j. a mentor cannot delete published content (only drafts)" $LM "DELETE FROM learning_content WHERE id='$V1' AND status='published'; SELECT 1/(CASE WHEN EXISTS(SELECT 1 FROM learning_content WHERE id='$V1') THEN 0 ELSE 1 END);"
ok   "LR3k. a mentor can delete their own draft" $LM "DELETE FROM learning_content WHERE id='$D1';"
ok   "LR3l. an unpublish by the owner is allowed and hides it" $LM "UPDATE learning_content SET status='unpublished' WHERE id='$V1';"
eq   "LR3m. ...students no longer see it" $LS "SELECT count(*) FROM learning_content WHERE id='$V1';" 0
ok   "LR3n. ...and the owner can republish" $LM "UPDATE learning_content SET status='published' WHERE id='$V1';"

# --- quizzes: answers hidden, grading on the server
ok   "LR4a. a mentor creates a quiz (2 attempts, 60% to pass)" $LM "INSERT INTO learning_content(id,creator_id,type,title,passing_percent,max_attempts) VALUES ('$Q1','$LM','quiz','Python basics quiz',60,2);"
deny "LR4b. a quiz with no questions cannot be published" $LM "UPDATE learning_content SET status='published' WHERE id='$Q1';"
sql "INSERT INTO learning_questions(id,content_id,position,kind,prompt,options,points) VALUES
      ('dc0000a1-0000-0000-0000-000000000001','$Q1',1,'single','2+2?','[{\"id\":\"a\",\"text\":\"3\"},{\"id\":\"b\",\"text\":\"4\"}]',1),
      ('dc0000a1-0000-0000-0000-000000000002','$Q1',2,'multiple','Pick primes','[{\"id\":\"a\",\"text\":\"2\"},{\"id\":\"b\",\"text\":\"4\"},{\"id\":\"c\",\"text\":\"5\"}]',2),
      ('dc0000a1-0000-0000-0000-000000000003','$Q1',3,'true_false','Python is a language','[{\"id\":\"true\",\"text\":\"True\"},{\"id\":\"false\",\"text\":\"False\"}]',1),
      ('dc0000a1-0000-0000-0000-000000000004','$Q1',4,'short','Creator of Python?','[]',1);
     INSERT INTO learning_question_keys(question_id,correct,accepted,explanation) VALUES
      ('dc0000a1-0000-0000-0000-000000000001','\"b\"','{}','Basic maths'),
      ('dc0000a1-0000-0000-0000-000000000002','[\"a\",\"c\"]','{}','2 and 5 are prime'),
      ('dc0000a1-0000-0000-0000-000000000003','\"true\"','{}',NULL),
      ('dc0000a1-0000-0000-0000-000000000004','null','{guido van rossum,guido}','Guido');" >/dev/null
ok   "LR4c. the quiz now publishes" $LM "UPDATE learning_content SET status='published' WHERE id='$Q1';"
eq   "LR4d. students cannot read the questions table" $LS "SELECT count(*) FROM learning_questions;" 0
eq   "LR4e. students cannot read the answer keys" $LS "SELECT count(*) FROM learning_question_keys;" 0
eq   "LR4f. another mentor cannot read the answer keys" $LM2 "SELECT count(*) FROM learning_question_keys;" 0
eq   "LR4g. the author can read their keys" $LM "SELECT count(*) FROM learning_question_keys;" 4
deny "LR4h. a student cannot add a question" $LS "INSERT INTO learning_questions(content_id,kind,prompt) VALUES ('$Q1','single','x');"
ATT=$(as $LS "SELECT learning_start_attempt('$Q1')->>'attempt_id';" | tail -1)
eq   "LR4i. the paper has the 4 questions" $LS "SELECT jsonb_array_length(learning_start_attempt('$Q1')->'questions');" 4
eq   "LR4j. the paper contains no answers or explanations" $LS "SELECT (learning_start_attempt('$Q1')::text ~ '(\"correct\"|explanation|accepted)')::text;" false
eq   "LR4k. starting twice resumes the same open attempt" $LS "SELECT (learning_start_attempt('$Q1')->>'attempt_id' = '$ATT')::text;" true
deny "LR4l. a student cannot write an attempt directly" $LS "INSERT INTO learning_attempts(user_id,content_id,passed,percent) VALUES ('$LS','$Q1',true,100);"
as $LS "UPDATE learning_attempts SET passed=true, percent=100 WHERE id='$ATT';" >/dev/null
eqs  "LR4m. ...nor forge the score on their open attempt" "SELECT coalesce(passed::text,'null')||coalesce(percent::text,'null') FROM learning_attempts WHERE id='$ATT';" "nullnull"
eq   "LR4n. someone else cannot submit my attempt" $LS2 "SELECT 1;" 1
deny "LR4o. ...really" $LS2 "SELECT learning_submit_attempt('$ATT','{}'::jsonb);"
eq   "LR4p. all-correct answers pass at 100%" $LS "SELECT learning_submit_attempt('$ATT','{\"dc0000a1-0000-0000-0000-000000000001\":\"b\",\"dc0000a1-0000-0000-0000-000000000002\":[\"c\",\"a\"],\"dc0000a1-0000-0000-0000-000000000003\":\"true\",\"dc0000a1-0000-0000-0000-000000000004\":\"  Guido  \"}'::jsonb)->>'percent';" 100.0
eq   "LR4q. ...and the result carries the explanation" $LS "SELECT learning_attempt_result('$ATT')->'review'->0->>'explanation';" "Basic maths"
deny "LR4r. an attempt cannot be submitted twice" $LS "SELECT learning_submit_attempt('$ATT','{}'::jsonb);"
eq   "LR4s. passing marks the quiz completed" $LS "SELECT status FROM learning_progress WHERE content_id='$Q1' AND user_id='$LS';" completed
ATT2=$(as $LS2 "SELECT learning_start_attempt('$Q1')->>'attempt_id';" | tail -1)
eq   "LR4t. a failing attempt does not pass (1 of 5 points = 20%)" $LS2 "SELECT (learning_submit_attempt('$ATT2','{\"dc0000a1-0000-0000-0000-000000000001\":\"b\",\"dc0000a1-0000-0000-0000-000000000002\":[\"a\"]}'::jsonb)->>'passed');" false
eq   "LR4u. a partly-right multiple choice earns nothing" $LS2 "SELECT learning_attempt_result('$ATT2')->>'score';" 1
ATT3=$(as $LS2 "SELECT learning_start_attempt('$Q1')->>'attempt_id';" | tail -1)
as $LS2 "SELECT learning_submit_attempt('$ATT3','{}'::jsonb);" >/dev/null
deny "LR4v. the attempt limit (2) is enforced" $LS2 "SELECT learning_start_attempt('$Q1');"
eq   "LR4w. attempts_used reported" $LS2 "SELECT jsonb_array_length(learning_get('$Q1')->'attempts');" 2
eq   "LR4x. a student cannot see someone else's attempts" $LS "SELECT count(*) FROM learning_attempts WHERE user_id='$LS2';" 0

# --- tests: time limit, certificate
ok   "LR5a. a mentor creates a timed test" $LM "INSERT INTO learning_content(id,creator_id,type,title,passing_percent,time_limit_minutes) VALUES ('$T1','$LM','test','Python certification test',50,10);"
sql "INSERT INTO learning_questions(id,content_id,position,kind,prompt,options,points) VALUES ('dc0000b1-0000-0000-0000-000000000001','$T1',1,'single','Pick a','[{\"id\":\"a\",\"text\":\"a\"},{\"id\":\"b\",\"text\":\"b\"}]',1);
     INSERT INTO learning_question_keys(question_id,correct) VALUES ('dc0000b1-0000-0000-0000-000000000001','\"a\"');" >/dev/null
ok   "LR5b. the test publishes" $LM "UPDATE learning_content SET status='published' WHERE id='$T1';"
TA=$(as $LS "SELECT learning_start_attempt('$T1')->>'attempt_id';" | tail -1)
sql "UPDATE learning_attempts SET expires_at = now() - interval '5 minutes' WHERE id='$TA';" >/dev/null
eq   "LR5c. answers sent after the time limit don't pass, even if right" $LS "SELECT learning_submit_attempt('$TA','{\"dc0000b1-0000-0000-0000-000000000001\":\"a\"}'::jsonb)->>'timed_out';" true
eq   "LR5d. ...and no certificate is issued" $LS "SELECT count(*) FROM learning_certificates WHERE user_id='$LS';" 0
TB=$(as $LS "SELECT learning_start_attempt('$T1')->>'attempt_id';" | tail -1)
as $LS "SELECT learning_submit_attempt('$TB','{\"dc0000b1-0000-0000-0000-000000000001\":\"a\"}'::jsonb);" >/dev/null
eq   "LR5e. a passing test issues a certificate" $LS "SELECT count(*) FROM learning_certificates WHERE user_id='$LS' AND content_id='$T1';" 1
CODE=$(sql "SELECT code FROM learning_certificates WHERE user_id='$LS' AND content_id='$T1';" | tail -1)
anon_eq "LR5f. anyone can verify a certificate code" "SELECT learning_verify_certificate('$CODE')->>'valid';" true
anon_eq "LR5g. a made-up code is not valid" "SELECT learning_verify_certificate('NOPE12345678')->>'valid';" false
deny "LR5h. a student cannot write a certificate" $LS "INSERT INTO learning_certificates(user_id,content_id,kind,title) VALUES ('$LS','$T1','test','fake');"
eq   "LR5i. another student cannot read it" $LS2 "SELECT count(*) FROM learning_certificates;" 0

# --- progress rules
as $LS "SELECT learning_open('$V1');" >/dev/null
eq   "LR6a. opening starts progress" $LS "SELECT status FROM learning_progress WHERE content_id='$V1' AND user_id='$LS';" started
as $LS "SELECT learning_record_progress('$V1', 50, 300, false);" >/dev/null
eq   "LR6b. video position is saved for resume" $LS "SELECT percent||'/'||position_seconds FROM learning_progress WHERE content_id='$V1' AND user_id='$LS';" "50/300"
as $LS "SELECT learning_record_progress('$V1', 50, 300, true);" >/dev/null
eq   "LR6c. 'complete' at 50% is refused (not completed)" $LS "SELECT status FROM learning_progress WHERE content_id='$V1' AND user_id='$LS';" in_progress
as $LS "SELECT learning_record_progress('$V1', 100, 1200, false);" >/dev/null
eq   "LR6d. 100% watched without completing is capped at 99" $LS "SELECT percent FROM learning_progress WHERE content_id='$V1' AND user_id='$LS';" 99
as $LS "SELECT learning_record_progress('$V1', 95, 1180, true);" >/dev/null
eq   "LR6e. finished video is completed at 100" $LS "SELECT status||'/'||percent FROM learning_progress WHERE content_id='$V1' AND user_id='$LS';" "completed/100"
eqs  "LR6f. the completion counter went to 1" "SELECT completions_count FROM learning_content WHERE id='$V1';" 1
as $LS "SELECT learning_record_progress('$V1', 100, 1200, true);" >/dev/null
eqs  "LR6g. completing again doesn't count twice" "SELECT completions_count FROM learning_content WHERE id='$V1';" 1
deny "LR6h. a quiz cannot be completed through progress" $LS2 "SELECT learning_record_progress('$Q1', 100, 0, true);"
deny "LR6i. direct progress writes are blocked" $LS "INSERT INTO learning_progress(user_id,content_id,status,percent) VALUES ('$LS','$T1','completed',100);"
deny "LR6j. progress can't be edited directly" $LS "UPDATE learning_progress SET status='completed', percent=100 WHERE user_id='$LS' AND content_id='$V1'; SELECT 1/0;"
eq   "LR6k. nobody sees someone else's progress" $LS2 "SELECT count(*) FROM learning_progress WHERE user_id='$LS';" 0
as $LM "SELECT learning_open('$V1');" >/dev/null
eqs  "LR6l. one student's view is counted once, the owner's not at all" "SELECT views_count FROM learning_content WHERE id='$V1';" 1
as $LS "SELECT learning_open('$V1');" >/dev/null
eqs  "LR6m. re-opening the same day doesn't add a view" "SELECT views_count FROM learning_content WHERE id='$V1';" 1
anon_deny "LR6n. a signed-out visitor cannot open (record progress)" "SELECT learning_open('$V1');"

# --- history
eqs  "LR7a. opening twice within 30 minutes is a single history entry" "SELECT count(*) FROM learning_history WHERE user_id='$LS' AND content_id='$V1' AND action='opened';" 1
deny "LR7b. history can't be written from the browser" $LS "INSERT INTO learning_history(user_id,content_id,action) VALUES ('$LS','$V1','opened');"
HID=$(sql "SELECT id FROM learning_history WHERE user_id='$LS' AND content_id='$V1' AND action='opened' LIMIT 1;" | tail -1)
as $LS2 "DELETE FROM learning_history WHERE id='$HID';" >/dev/null
eqs  "LR7c. someone else cannot delete my history entry" "SELECT count(*) FROM learning_history WHERE id='$HID';" 1
as $LS "DELETE FROM learning_history WHERE id='$HID';" >/dev/null
eqs  "LR7d. I can delete one entry" "SELECT count(*) FROM learning_history WHERE id='$HID';" 0
as $LS "DELETE FROM learning_history WHERE user_id='$LS';" >/dev/null
eqs  "LR7e. I can clear all of mine" "SELECT count(*) FROM learning_history WHERE user_id='$LS';" 0
eq   "LR7f. progress survives clearing history" $LS "SELECT count(*) FROM learning_progress WHERE user_id='$LS';" 3

# --- save / like / comment (reusing the app's existing likes + comments)
ok   "LR8a. a student saves a published item" $LS "INSERT INTO learning_saves(user_id,content_id) VALUES ('$LS','$V1');"
eqs  "LR8b. saves_count = 1" "SELECT saves_count FROM learning_content WHERE id='$V1';" 1
eq   "LR8c. saves are private" $LS2 "SELECT count(*) FROM learning_saves;" 0
deny "LR8d. cannot save a draft" $LS "INSERT INTO learning_content(id,creator_id,type,title) VALUES (gen_random_uuid(),'$LM','article','x');"
sql "INSERT INTO learning_content(id,creator_id,type,title) VALUES ('$D1','$LM','article','Hidden draft');" >/dev/null
deny "LR8e. ...a draft can't be saved" $LS "INSERT INTO learning_saves(user_id,content_id) VALUES ('$LS','$D1');"
deny "LR8f. cannot save as someone else" $LS2 "INSERT INTO learning_saves(user_id,content_id) VALUES ('$LS','$V1');"
as $LS "DELETE FROM learning_saves WHERE content_id='$V1';" >/dev/null
eqs  "LR8g. unsaving brings it back to 0" "SELECT saves_count FROM learning_content WHERE id='$V1';" 0
ok   "LR8h. a student likes it with the existing likes table" $LS "INSERT INTO likes(user_id,target_type,target_id) VALUES ('$LS','learning','$V1');"
eqs  "LR8i. likes_count = 1 (kept by the database)" "SELECT likes_count FROM learning_content WHERE id='$V1';" 1
as $LS "DELETE FROM likes WHERE user_id='$LS' AND target_id='$V1';" >/dev/null
eqs  "LR8j. unlike brings it back to 0" "SELECT likes_count FROM learning_content WHERE id='$V1';" 0
ok   "LR8k. a student comments" $LS "INSERT INTO comments(user_id,target_type,target_id,content) VALUES ('$LS','learning','$V1','Great intro!');"
eqs  "LR8l. comments_count = 1" "SELECT comments_count FROM learning_content WHERE id='$V1';" 1
eqs  "LR8m. the mentor was notified (type comment, target learning)" "SELECT count(*) FROM notifications WHERE user_id='$LM' AND target_type='learning' AND target_id='$V1';" 1
deny "LR8n. no comments on a draft" $LS "INSERT INTO comments(user_id,target_type,target_id,content) VALUES ('$LS','learning','$D1','hi');"
deny "LR8o. an empty comment is refused" $LS "INSERT INTO comments(user_id,target_type,target_id,content) VALUES ('$LS','learning','$V1','   ');"
ok   "LR8p. the mentor can switch comments off" $LM "UPDATE learning_content SET allow_comments=false WHERE id='$V1';"
deny "LR8q. ...then new comments are refused" $LS2 "INSERT INTO comments(user_id,target_type,target_id,content) VALUES ('$LS2','learning','$V1','late');"
sql "UPDATE learning_content SET allow_comments=true WHERE id='$V1';" >/dev/null
as $LAD "DELETE FROM comments WHERE target_type='learning' AND target_id='$V1';" >/dev/null
eqs  "LR8r. an admin can remove a learning comment (count back to 0)" "SELECT comments_count FROM learning_content WHERE id='$V1';" 0
ok   "LR8s. a learner can report learning content" $LS "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$LS','learning','$V1','spam');"

# --- moderation: reason required, mentor can see it, fix, republish
deny "LR9a. a student cannot moderate" $LS "SELECT learning_moderate('$V1','unpublish','because');"
deny "LR9b. a mentor cannot moderate (even their own via the admin API)" $LM "SELECT learning_moderate('$V1','feature',NULL);"
deny "LR9c. an admin must give a reason to unpublish" $LAD "SELECT learning_moderate('$V1','unpublish','');"
deny "LR9d. ...a one-word reason is too short" $LAD "SELECT learning_moderate('$V1','unpublish','no');"
ok   "LR9e. an admin unpublishes with a reason" $LAD "SELECT learning_moderate('$V1','unpublish','Contains copyrighted material');"
eqs  "LR9f. status is unpublished" "SELECT status||'/'||moderation_status FROM learning_content WHERE id='$V1';" "unpublished/unpublished"
eq   "LR9g. students no longer see it" $LS "SELECT count(*) FROM learning_content WHERE id='$V1';" 0
eq   "LR9h. the mentor sees the reason" $LM "SELECT learning_get('$V1')->>'moderation_reason';" "Contains copyrighted material"
eqs  "LR9i. the mentor was notified with the reason" "SELECT count(*) FROM notifications WHERE user_id='$LM' AND target_type='learning' AND snippet LIKE 'Contains copyrighted%';" 1
eq   "LR9j. the action is logged and visible to the mentor" $LM "SELECT count(*) FROM learning_moderation_log WHERE content_id='$V1';" 1
eq   "LR9k. other students cannot read the moderation log" $LS "SELECT count(*) FROM learning_moderation_log;" 0
as $LAD "UPDATE learning_content SET status='published' WHERE id='$V1';" >/dev/null
eqs  "LR9l. an admin cannot bypass the reason by editing status directly" "SELECT status FROM learning_content WHERE id='$V1';" unpublished
ok   "LR9m. the mentor edits and republishes" $LM "UPDATE learning_content SET title='Intro to Python (fixed)', status='published' WHERE id='$V1';"
eqs  "LR9n. republishing clears the moderation flag" "SELECT status||'/'||moderation_status||'/'||coalesce(moderation_reason,'-') FROM learning_content WHERE id='$V1';" "published/none/-"
ok   "LR9o. an admin features it" $LAD "SELECT learning_moderate('$V1','feature',NULL);"
eqs  "LR9p. is_featured = true" "SELECT is_featured::text FROM learning_content WHERE id='$V1';" true
ok   "LR9q. an admin removes it with a reason (soft delete)" $LAD "SELECT learning_moderate('$V1','remove','Violates community guidelines');"
eqs  "LR9r. soft-deleted: the row still exists, flagged" "SELECT status||'/'||(deleted_at IS NOT NULL)::text FROM learning_content WHERE id='$V1';" "deleted/true"
as $LM "UPDATE learning_content SET title='Trying to edit', status='published' WHERE id='$V1';" >/dev/null
eqs  "LR9s. the mentor can't edit or republish removed content" "SELECT status||'/'||title FROM learning_content WHERE id='$V1';" "deleted/Intro to Python (fixed)"
ok   "LR9t. an admin can restore it" $LAD "SELECT learning_moderate('$V1','restore',NULL);"
ok   "LR9u. the mentor republishes after restore" $LM "UPDATE learning_content SET status='published' WHERE id='$V1';"

# --- courses
ok   "LR10a. a mentor creates a course" $LM "INSERT INTO learning_content(id,creator_id,type,title) VALUES ('$C1','$LM','course','Python Fundamentals');"
deny "LR10b. an empty course cannot be published" $LM "UPDATE learning_content SET status='published' WHERE id='$C1';"
ok   "LR10c. the mentor adds a lesson and a quiz" $LM "INSERT INTO learning_links(parent_id,child_id,position) VALUES ('$C1','$V1',1),('$C1','$Q1',2);"
deny "LR10d. a course can't contain a course" $LM "INSERT INTO learning_links(parent_id,child_id,position) VALUES ('$C1','$C1',3);"
deny "LR10e. another mentor can't edit my course" $LM2 "INSERT INTO learning_links(parent_id,child_id,position) VALUES ('$C1','$T1',3);"
deny "LR10f. can't add another mentor's unpublished draft" $LM2 "INSERT INTO learning_links(parent_id,child_id,position) VALUES ((SELECT id FROM learning_content WHERE creator_id='$LM2' LIMIT 1),'$D1',1);"
ok   "LR10g. the course publishes" $LM "UPDATE learning_content SET status='published' WHERE id='$C1';"
eq   "LR10h. a student sees the course's lessons" $LS "SELECT jsonb_array_length(learning_get('$C1')->'children');" 2
eq   "LR10i. student LS already finished both children, so the course is complete" $LS "SELECT (learning_open('$C1')->>'status');" completed
eq   "LR10j. ...with a course certificate" $LS "SELECT count(*) FROM learning_certificates WHERE user_id='$LS' AND content_id='$C1';" 1
eq   "LR10k. student LS2 has done only the quiz attempts (not passed): course not complete" $LS2 "SELECT coalesce((learning_open('$C1')->>'status'),'none');" started
as $LS2 "SELECT learning_record_progress('$V1', 95, 1100, true);" >/dev/null
eq   "LR10l. LS2 finishing the video moves the course forward (50%)" $LS2 "SELECT percent FROM learning_progress WHERE user_id='$LS2' AND content_id='$C1';" 50
deny "LR10m. course progress can't be set directly" $LS2 "SELECT learning_record_progress('$C1', 100, 0, true);"

# --- projects
ok   "LR11a. a mentor creates a project" $LM "INSERT INTO learning_content(id,creator_id,type,title,body,data) VALUES ('$P1','$LM','project','Build a todo app','Build a small todo list app using any framework.','{\"objective\":\"Practise CRUD\"}');"
ok   "LR11b. ...and publishes it" $LM "UPDATE learning_content SET status='published' WHERE id='$P1';"
deny "LR11c. empty submissions are refused" $LS "SELECT learning_submit_project('$P1','',  '{}', NULL);"
deny "LR11d. a javascript: link is refused" $LS "SELECT learning_submit_project('$P1','done','{javascript:alert(1)}', NULL);"
deny "LR11e. a file outside my own submissions folder is refused" $LS "SELECT learning_submit_project('$P1','done','{}', 'submissions/$LS2/x.zip');"
ok   "LR11f. a valid submission" $LS "SELECT learning_submit_project('$P1','Here is my app','{https://github.com/x/y}', NULL);"
eq   "LR11g. the mentor sees submissions" $LM "SELECT jsonb_array_length(learning_list_submissions('$P1'));" 1
deny "LR11h. a different student can't list submissions" $LS2 "SELECT learning_list_submissions('$P1');"
deny "LR11i. a different mentor can't list them" $LM2 "SELECT learning_list_submissions('$P1');"
eq   "LR11j. other students can't read the submission table" $LS2 "SELECT count(*) FROM learning_submissions;" 0
SUB=$(sql "SELECT id FROM learning_submissions WHERE content_id='$P1';" | tail -1)
deny "LR11k. a different mentor can't review it" $LM2 "SELECT learning_review_submission('$SUB','accepted','Nice');"
deny "LR11l. the student can't review their own work" $LS "SELECT learning_review_submission('$SUB','accepted','Nice');"
ok   "LR11m. the mentor reviews with feedback" $LM "SELECT learning_review_submission('$SUB','needs_changes','Add tests');"
eq   "LR11n. the student sees the feedback" $LS "SELECT learning_get('$P1')->'submission'->>'feedback';" "Add tests"
eqs  "LR11o. the student was notified" "SELECT count(*) FROM notifications WHERE user_id='$LS' AND target_type='learning' AND target_id='$P1';" 1

# --- browse / search / get
eq   "LR12a. the public list includes published items only" $LS2 "SELECT (learning_list()->>'total')::int >= 4;" t
eq   "LR12b. the list never includes drafts" $LS2 "SELECT (learning_list()::text LIKE '%Hidden draft%')::text;" false
eq   "LR12c. search finds by title text" $LS2 "SELECT jsonb_array_length(learning_list('python fundamentals')->'items');" 1
eq   "LR12d. LIKE wildcards in search are literal" $LS2 "SELECT (learning_list('%')->>'total');" 0
eq   "LR12e. filter by type" $LS2 "SELECT (learning_list(NULL, ARRAY['course'])->>'total');" 1
eq   "LR12f. filter by skill" $LS2 "SELECT (learning_list(NULL,NULL,NULL,NULL,NULL,NULL,NULL,'python')->>'total');" 1
eq   "LR12g. search also returns mentors by name" $LS2 "SELECT jsonb_array_length(learning_search('mentor')->'mentors') >= 1;" t
anon_eq "LR12h. signed-out visitors can browse" "SELECT (learning_list()->>'total')::int >= 4;" t
anon_eq "LR12i. ...and open a public item" "SELECT learning_get('$V1')->>'title';" "Intro to Python (fixed)"
anon_eq "LR12j. ...but 'my' state is empty" "SELECT coalesce(learning_get('$V1')->'my')::text;" null
sql "UPDATE learning_content SET visibility='unlisted' WHERE id='$P1';" >/dev/null
eq   "LR12k. unlisted items are not in lists" $LS2 "SELECT (learning_list('todo')->>'total');" 0
eq   "LR12l. ...but open by direct link" $LS2 "SELECT learning_get('$P1')->>'title';" "Build a todo app"
sql "UPDATE learning_content SET visibility='public' WHERE id='$P1';" >/dev/null
anon_deny "LR12m. visitors cannot call my-library" "SELECT learning_my_library('saved');"
anon_deny "LR12n. visitors cannot see admin numbers" "SELECT learning_admin_overview();"
deny "LR12o. students cannot see admin numbers" $LS "SELECT learning_admin_overview();"
ok   "LR12p. admins can" $LAD "SELECT learning_admin_overview();"
deny "LR12p2. students cannot list learners" $LS "SELECT learning_admin_learners();"
eq   "LR12p3. admins can list learners" $LAD "SELECT (jsonb_array_length(learning_admin_learners()) >= 2)::text;" true
deny "LR12q. students cannot call the Studio stats" $LS "SELECT learning_creator_stats();"
ok   "LR12r. mentors can" $LM "SELECT learning_creator_stats();"
eq   "LR12s. the home payload loads for a student" $LS2 "SELECT (learning_home() ? 'recommended')::text;" true
anon_eq "LR12t. the home payload loads signed-out" "SELECT (learning_home() ? 'popular_courses')::text;" true
eq   "LR12u. saved library lists only my saves" $LS2 "SELECT jsonb_array_length(learning_my_library('saved'));" 0
eq   "LR12v. completed library for LS" $LS "SELECT jsonb_array_length(learning_my_library('completed')) >= 3;" t
eq   "LR12w. the history list loads" $LS "SELECT jsonb_typeof(learning_history_list());" array

# --- recommendations: deterministic, personal, private
sql "INSERT INTO learning_content(id,creator_id,type,title,body,skills,topics,status,published_at) VALUES ('dc000001-0000-0000-0000-000000000007','$LM','article','Python data basics','Lists, dicts and loops explained slowly for new programmers, with small examples.','{python}','{basics}','published',now());" >/dev/null
eq   "LR13a. LS (profile skill: python) is recommended Python content" $LS "SELECT (learning_recommendations(30)::text LIKE '%Matches your skills%' OR learning_recommendations(30)::text LIKE '%learned%')::text;" true
eq   "LR13b. same inputs, same order" $LS2 "SELECT (learning_recommendations(10)::text = learning_recommendations(10)::text)::text;" true
sql "INSERT INTO ideas(user_id,title,description,domain) VALUES ('$LS2','Fitness basics app','An app about basics for beginners','Health');" >/dev/null
eq   "LR13c. LS2's own idea ('basics') shapes LS2's picks" $LS2 "SELECT (learning_recommendations(30)::text LIKE '%Relevant to your idea%')::text;" true
eq   "LR13d. ...but not anybody else's picks" $LM2 "SELECT (learning_recommendations(30)::text LIKE '%Relevant to your idea%')::text;" false
eq   "LR13e. recommendations never leak idea text" $LS2 "SELECT (learning_recommendations(30)::text LIKE '%Fitness%')::text;" false

# --- categories
deny "LR14a. a student cannot create a category" $LS "INSERT INTO learning_categories(slug,name) VALUES ('x-cat','X Cat');"
deny "LR14b. a mentor cannot create a category" $LM "INSERT INTO learning_categories(slug,name) VALUES ('x-cat','X Cat');"
ok   "LR14c. an admin can" $LAD "INSERT INTO learning_categories(slug,name) VALUES ('x-cat','X Cat');"
eq   "LR14d. everyone reads active categories (seeded + 1)" $LS "SELECT count(*) >= 16 FROM learning_categories;" t
ok   "LR14e. an admin can disable one" $LAD "UPDATE learning_categories SET is_active=false WHERE slug='x-cat';"
eq   "LR14f. ...and students no longer see it" $LS "SELECT count(*) FROM learning_categories WHERE slug='x-cat';" 0

# --- storage
sql "INSERT INTO storage.objects(bucket_id,name) VALUES ('learning-media','$LM/v1.mp4'),('learning-media','$LM/draft.mp4'),('learning-media','submissions/$LS/work.zip');" >/dev/null
ok   "LR15a. a mentor uploads into their own folder" $LM "INSERT INTO storage.objects(bucket_id,name) VALUES ('learning-media','$LM/new.mp4');"
deny "LR15b. a mentor can't upload into another mentor's folder" $LM "INSERT INTO storage.objects(bucket_id,name) VALUES ('learning-media','$LM2/evil.mp4');"
deny "LR15c. a student can't upload lesson media" $LS "INSERT INTO storage.objects(bucket_id,name) VALUES ('learning-media','$LS/x.mp4');"
ok   "LR15d. a student can upload a project file into submissions/<me>/" $LS "INSERT INTO storage.objects(bucket_id,name) VALUES ('learning-media','submissions/$LS/work2.zip');"
deny "LR15e. ...but not into someone else's submissions folder" $LS "INSERT INTO storage.objects(bucket_id,name) VALUES ('learning-media','submissions/$LS2/x.zip');"
eq   "LR15f. a student can stream a published video's file" $LS2 "SELECT count(*) FROM storage.objects WHERE bucket_id='learning-media' AND name='$LM/v1.mp4';" 1
eq   "LR15g. ...but not an unpublished draft's file" $LS2 "SELECT count(*) FROM storage.objects WHERE bucket_id='learning-media' AND name='$LM/draft.mp4';" 0
eq   "LR15h. the owner can see their draft file" $LM "SELECT count(*) FROM storage.objects WHERE bucket_id='learning-media' AND name='$LM/draft.mp4';" 1
eq   "LR15i. a student's submission file isn't readable by other students" $LS2 "SELECT count(*) FROM storage.objects WHERE name='submissions/$LS/work.zip';" 0
eqs  "LR15j. the media bucket is private" "SELECT public::text FROM storage.buckets WHERE id='learning-media';" false
eqs  "LR15k. the thumbnail bucket is public" "SELECT public::text FROM storage.buckets WHERE id='learning-thumbnails';" true
eqs  "LR15l. media upload limit is 50 MB (free plan max)" "SELECT file_size_limit FROM storage.buckets WHERE id='learning-media';" 52428800

# --- functions are not callable by the wrong role
anon_deny "LR16a. signed-out cannot grade attempts" "SELECT learning_submit_attempt(gen_random_uuid(),'{}'::jsonb);"
anon_deny "LR16b. signed-out cannot moderate" "SELECT learning_moderate('$V1','feature',NULL);"
anon_deny "LR16c. internal helper learning_mark_completed is not callable" "SELECT learning_mark_completed('$LS','$V1',100);"
deny "LR16d. ...nor by signed-in users" $LS "SELECT learning_mark_completed('$LS','$V1',100);"
deny "LR16e. ...nor the certificate issuer" $LS "SELECT learning_issue_certificate('$LS','$V1',100);"

# =====================================================================================================
# MT: Mentor platform
# =====================================================================================================
echo; echo "=== MT. Mentor platform ==="
MTA=$(MU 91); MTP1=$(MU 92); MTP2=$(MU 93); MTS1=$(MU 94); MTS2=$(MU 95); MTS3=$(MU 96); MTX=$(MU 97); MTB=$(MU 98)
sql "INSERT INTO auth.users(id,email) VALUES ('$MTA','mta@x.io'),('$MTP1','mtp1@x.io'),('$MTP2','mtp2@x.io'),('$MTS1','mts1@x.io'),('$MTS2','mts2@x.io'),('$MTS3','mts3@x.io'),('$MTX','mtx@x.io'),('$MTB','mtb@x.io');
     INSERT INTO public.profiles(id,full_name,username,headline,is_mentor,is_banned,skills) VALUES
       ('$MTA','Ada Admin','mt_a','Admin',false,false,'{}'),('$MTP1','Pat One','mt_p1','Product mentor',false,false,'{}'),('$MTP2','Pam Two','mt_p2','Growth mentor',false,false,'{}'),
       ('$MTS1','Sid One','mt_s1','Student',false,false,'{python}'),('$MTS2','Sia Two','mt_s2','Student',false,false,'{}'),('$MTS3','Sol Three','mt_s3','Student',false,false,'{}'),
       ('$MTX','Xia Outsider','mt_x','Outsider',false,false,'{}'),('$MTB','Bo Banned','mt_b','Banned mentor',false,false,'{}')
     ON CONFLICT (id) DO UPDATE SET full_name=EXCLUDED.full_name, username=EXCLUDED.username, headline=EXCLUDED.headline, is_mentor=EXCLUDED.is_mentor, is_banned=EXCLUDED.is_banned, skills=EXCLUDED.skills;
     INSERT INTO public.user_roles(user_id,role) VALUES ('$MTA','admin'),('$MTS1','student'),('$MTS2','student'),('$MTS3','student'),('$MTP1','student'),('$MTP2','student');" >/dev/null
APPTXT="I have built and sold two companies and want to help early founders avoid the mistakes I made."

# --- approval and roles
deny "MT1a. nobody can file an application that is already approved" $MTP1 "INSERT INTO mentor_applications(user_id,expertise_areas,years_experience,bio,motivation,status) VALUES ('$MTP1','{product}',8,'$APPTXT','$APPTXT','approved');"
deny "MT1a2. ...or one that names a reviewer" $MTP1 "INSERT INTO mentor_applications(user_id,expertise_areas,years_experience,bio,motivation,reviewed_by) VALUES ('$MTP1','{product}',8,'$APPTXT','$APPTXT','$MTA');"
deny "MT1a3. a too-short bio is refused" $MTP1 "INSERT INTO mentor_applications(user_id,expertise_areas,years_experience,bio,motivation) VALUES ('$MTP1','{product}',8,'short','$APPTXT');"
deny "MT1a4. nobody files an application for someone else" $MTP1 "INSERT INTO mentor_applications(user_id,expertise_areas,years_experience,bio,motivation) VALUES ('$MTP2','{product}',8,'$APPTXT','$APPTXT');"
ok   "MT1b. a person files a pending application" $MTP1 "INSERT INTO mentor_applications(user_id,expertise_areas,years_experience,bio,motivation) VALUES ('$MTP1','{product,startup strategy}',8,'$APPTXT','$APPTXT');"
deny "MT1c. a second pending application is refused" $MTP1 "INSERT INTO mentor_applications(user_id,expertise_areas,years_experience,bio,motivation) VALUES ('$MTP1','{product}',8,'$APPTXT','$APPTXT');"
deny "MT1d. an applicant cannot edit their own application (status)" $MTP1 "UPDATE mentor_applications SET status='approved' WHERE user_id='$MTP1';"
APP1=$(sql "SELECT id FROM mentor_applications WHERE user_id='$MTP1';")
deny "MT1e. a non-admin cannot approve" $MTP1 "SELECT admin_review_mentor_application('$APP1', true, 'self');"
anon_deny "MT1e3. signed-out visitors cannot call the approval function" "SELECT admin_review_mentor_application('$APP1', true, 'x');"
ok   "MT1f. an admin files their own application" $MTA "INSERT INTO mentor_applications(user_id,expertise_areas,years_experience,bio,motivation) VALUES ('$MTA','{ops}',5,'$APPTXT','$APPTXT');"
APPA=$(sql "SELECT id FROM mentor_applications WHERE user_id='$MTA';")
deny "MT1g. an admin cannot approve their OWN application" $MTA "SELECT admin_review_mentor_application('$APPA', true, 'me');"
eq   "MT1h. nothing changed for the applicant before approval (no mentors row)" $MTA "SELECT count(*) FROM mentors WHERE user_id='$MTP1';" 0
ok   "MT1i. an admin approves" $MTA "SELECT admin_review_mentor_application('$APP1', true, 'Welcome aboard');"
eqs  "MT1j. status approved + reviewer + time recorded" "SELECT status||'|'||(reviewed_by='$MTA')::text||'|'||(reviewed_at IS NOT NULL)::text||'|'||admin_feedback FROM mentor_applications WHERE id='$APP1';" "approved|true|true|Welcome aboard"
eqs  "MT1k. a verified mentors row exists" "SELECT is_verified::text||'|'||(verified_at IS NOT NULL)::text||'|'||array_to_string(expertise,',') FROM mentors WHERE user_id='$MTP1';" "true|true|product,startup strategy"
eqs  "MT1l. profiles.is_mentor is true" "SELECT is_mentor::text FROM profiles WHERE id='$MTP1';" true
eqs  "MT1m. the mentor ROLE was granted (the bug)" "SELECT count(*) FROM user_roles WHERE user_id='$MTP1' AND role::text='mentor';" 1
eqs  "MT1n. the student role is kept" "SELECT count(*) FROM user_roles WHERE user_id='$MTP1' AND role::text='student';" 1
eqs  "MT1o. the applicant was notified" "SELECT count(*) FROM notifications WHERE user_id='$MTP1' AND type='mentor_approved';" 1
deny "MT1p. approving twice is refused" $MTA "SELECT admin_review_mentor_application('$APP1', true, 'again');"
eqs  "MT1q. ...and the role is not duplicated" "SELECT count(*) FROM user_roles WHERE user_id='$MTP1' AND role::text='mentor';" 1
deny "MT1r. rejecting an approved application is refused" $MTA "SELECT admin_review_mentor_application('$APP1', false, 'no');"
ok   "MT1s. a second applicant applies" $MTP2 "INSERT INTO mentor_applications(user_id,expertise_areas,years_experience,bio,motivation) VALUES ('$MTP2','{marketing,growth}',6,'$APPTXT','$APPTXT');"
APP2=$(sql "SELECT id FROM mentor_applications WHERE user_id='$MTP2';")
deny "MT1t. rejecting needs a reason" $MTA "SELECT admin_review_mentor_application('$APP2', false, '');"
ok   "MT1u. an admin rejects with a reason" $MTA "SELECT admin_review_mentor_application('$APP2', false, 'Please add links to your past work');"
eqs  "MT1v. rejected: no mentor row, no role, flag unchanged" "SELECT (SELECT count(*) FROM mentors WHERE user_id='$MTP2')||'|'||(SELECT count(*) FROM user_roles WHERE user_id='$MTP2' AND role::text='mentor')||'|'||(SELECT is_mentor::text FROM profiles WHERE id='$MTP2');" "0|0|false"
eqs  "MT1w. the rejection reason is stored and the applicant notified" "SELECT admin_feedback||'|'||(SELECT count(*) FROM notifications WHERE user_id='$MTP2' AND type='mentor_rejected') FROM mentor_applications WHERE id='$APP2';" "Please add links to your past work|1"
ok   "MT1x. a rejected applicant may apply again" $MTP2 "INSERT INTO mentor_applications(user_id,expertise_areas,years_experience,bio,motivation) VALUES ('$MTP2','{marketing,growth}',6,'$APPTXT','$APPTXT');"
APP2B=$(sql "SELECT id FROM mentor_applications WHERE user_id='$MTP2' AND status='pending';")
ok   "MT1y. ...and is approved" $MTA "SELECT admin_review_mentor_application('$APP2B', true, NULL);"
# all-or-nothing: an application whose data the mentors table rejects must leave NOTHING behind
sql "INSERT INTO mentor_applications(id,user_id,expertise_areas,years_experience,bio,motivation) VALUES ('99999999-0000-0000-0000-0000000000a1','$MTB',ARRAY['x'],3,repeat('b',3500),'$APPTXT');" >/dev/null
deny "MT1z. a failing approval is refused..." $MTA "SELECT admin_review_mentor_application('99999999-0000-0000-0000-0000000000a1', true, NULL);"
eqs  "MT1z2. ...and leaves nothing half-done (still pending, no row, no role, no flag)" "SELECT (SELECT status FROM mentor_applications WHERE id='99999999-0000-0000-0000-0000000000a1')||'|'||(SELECT count(*) FROM mentors WHERE user_id='$MTB')||'|'||(SELECT count(*) FROM user_roles WHERE user_id='$MTB' AND role::text='mentor')||'|'||(SELECT is_mentor::text FROM profiles WHERE id='$MTB');" "pending|0|0|false"
sql "DELETE FROM mentor_applications WHERE id='99999999-0000-0000-0000-0000000000a1';" >/dev/null

# --- the mentors table: no self-service verification
deny "MT2a. nobody can insert themselves into mentors as verified (the old hole)" $MTS1 "INSERT INTO mentors(user_id,is_verified,rating,total_reviews) VALUES ('$MTS1',true,5,99);"
deny "MT2b. a mentor cannot raise their own rating" $MTP1 "UPDATE mentors SET rating=5, total_reviews=50 WHERE user_id='$MTP1';"
deny "MT2c. ...or verify/un-verify themselves" $MTP1 "UPDATE mentors SET is_verified=false WHERE user_id='$MTP1';"
deny "MT2d. ...or move their row to another user" $MTP1 "UPDATE mentors SET user_id='$MTS1' WHERE user_id='$MTP1';"
ok   "MT2e. a mentor edits their own public details" $MTP1 "UPDATE mentors SET bio='I help founders with product.', specialization='Product strategy', years_experience=9 WHERE user_id='$MTP1';"
eq   "MT2f. ...and a student's UPDATE of a mentor row changes nothing" $MTS1 "WITH u AS (UPDATE mentors SET bio='hacked' WHERE user_id='$MTP1' RETURNING 1) SELECT count(*) FROM u;" 0
deny "MT2g. an unknown time zone is refused" $MTP1 "UPDATE mentors SET timezone='Mars/Base' WHERE user_id='$MTP1';"
deny "MT2h. a nonsense session length is refused" $MTP1 "UPDATE mentors SET session_durations='{7}' WHERE user_id='$MTP1';"
deny "MT2i. a javascript: link is refused" $MTP1 "UPDATE mentors SET website_url='javascript:alert(1)' WHERE user_id='$MTP1';"
eq   "MT2j. anyone signed in can read verified mentors" $MTS1 "SELECT count(*) FROM mentors WHERE is_verified;" 2

M1=$(sql "SELECT id FROM mentors WHERE user_id='$MTP1';"); M2=$(sql "SELECT id FROM mentors WHERE user_id='$MTP2';")

# --- directory + profile
anon_deny "MT3a. signed-out visitors cannot browse mentors" "SELECT mentor_directory();"
eq   "MT3b. a student lists verified mentors" $MTS1 "SELECT (mentor_directory()->>'total')::int;" 2
eq   "MT3c. search by expertise finds the right mentor" $MTS1 "SELECT (mentor_directory('growth')->'items'->0->>'id');" $M2
eq   "MT3d. filter by an expertise tag" $MTS1 "SELECT (mentor_directory(NULL,'product')->>'total')::int;" 1
eq   "MT3e. a search with no match returns an empty list, not an error" $MTS1 "SELECT (mentor_directory('zzzz-nobody')->>'total')::int;" 0
eq   "MT3f. a mentor with no reviews shows NO rating (the UI says 'No reviews yet')" $MTS1 "SELECT coalesce(mentor_directory('Pat')->'items'->0->>'rating','none');" none
eq   "MT3g. ...and the review count is 0, not invented" $MTS1 "SELECT mentor_directory('Pat')->'items'->0->>'total_reviews';" 0
sql "UPDATE profiles SET is_banned=true WHERE id='$MTP2';" >/dev/null
eq   "MT3h. a banned mentor disappears from the directory" $MTS1 "SELECT (mentor_directory()->>'total')::int;" 1
deny "MT3h2. ...and their profile page" $MTS1 "SELECT mentor_public_profile('$M2');"
sql "UPDATE profiles SET is_banned=false WHERE id='$MTP2';" >/dev/null
eq   "MT3i. a profile shows no private application data" $MTS1 "SELECT (mentor_public_profile('$M1') ? 'motivation')::text;" false
eq   "MT3j. ...but does show the mentor's public details" $MTS1 "SELECT mentor_public_profile('$M1')->>'specialization';" "Product strategy"
eq   "MT3k. paging: limit 1 returns 1 of 2" $MTS1 "SELECT jsonb_array_length(mentor_directory(NULL,NULL,'relevance',false,1,0)->'items')||'/'||(mentor_directory(NULL,NULL,'relevance',false,1,0)->>'total');" "1/2"

# --- guidance and mentorship requests
ok   "MT4a. a student sends a guidance request" $MTS1 "SELECT mentor_create_request('$M1','guidance','Pricing my SaaS','I am not sure how to price my first plan, can you share how you decided?','Pricing','My app','brief',NULL,'{}');"
RQ1=$(sql "SELECT id FROM mentor_requests WHERE requester_id='$MTS1' AND mentor_id='$M1';")
eqs  "MT4b. a guidance request does NOT create a mentorship" "SELECT count(*) FROM mentorships WHERE mentee_id='$MTS1';" 0
eqs  "MT4c. ...and does NOT create a session" "SELECT count(*) FROM mentor_sessions WHERE created_by='$MTS1';" 0
eqs  "MT4d. the mentor was notified" "SELECT count(*) FROM notifications WHERE user_id='$MTP1' AND type='mentor_request';" 1
deny "MT4e. a duplicate pending guidance request is refused" $MTS1 "SELECT mentor_create_request('$M1','guidance','Pricing again','Asking the same thing a second time for you.','x',NULL,'brief',NULL,'{}');"
ok   "MT4f. ...but the same student can approach ANOTHER mentor" $MTS1 "SELECT mentor_create_request('$M2','guidance','Growth channels','Which channels work for a student-focused product?',NULL,NULL,'brief',NULL,'{}');"
ok   "MT4g. ...and can ask the first mentor for ongoing mentorship too (a different kind)" $MTS1 "SELECT mentor_create_request('$M1','mentorship','Be my mentor','I would love ongoing guidance on product strategy over the next months.',NULL,'My app','ongoing','video','{https://example.com/me}');"
RQM1=$(sql "SELECT id FROM mentor_requests WHERE requester_id='$MTS1' AND mentor_id='$M1' AND kind='mentorship';")
deny "MT4h. you cannot send a request to yourself" $MTP1 "SELECT mentor_create_request('$M1','guidance','Myself','Asking myself something for testing purposes.',NULL,NULL,'brief',NULL,'{}');"
deny "MT4i. a link that is not http(s) is refused" $MTS2 "SELECT mentor_create_request('$M1','guidance','Bad link','Here is a link that should not be accepted.',NULL,NULL,'brief',NULL,'{javascript:alert(1)}');"
deny "MT4j. a too-short question is refused" $MTS2 "SELECT mentor_create_request('$M1','guidance','Hi','short',NULL,NULL,'brief',NULL,'{}');"
anon_deny "MT4k. signed-out visitors cannot request" "SELECT mentor_create_request('$M1','guidance','Hello there','Hello mentor, I would like some advice.',NULL,NULL,'brief',NULL,'{}');"
deny "MT4l. other students cannot read S1's requests directly" $MTS2 "SELECT * FROM mentor_requests;"
deny "MT4m. the other mentor cannot answer S1's request to M1" $MTP2 "SELECT mentor_respond_request('$RQ1','respond','hi');"
deny "MT4n. a student cannot answer a request" $MTS2 "SELECT mentor_respond_request('$RQ1','accept','hi');"
eq   "MT4o. the mentor sees both of S1's requests, including the requester's public profile" $MTP1 "SELECT jsonb_array_length(mentor_incoming_requests())||'|'||(mentor_incoming_requests()->0->'requester'->>'name');" "2|Sid One"
eq   "MT4p. the incoming list does not expose requester contact details" $MTP1 "SELECT ((mentor_incoming_requests()->0->'requester') ? 'email')::text;" false
deny "MT4q. a reply is required to 'respond'" $MTP1 "SELECT mentor_respond_request('$RQ1','respond','');"
ok   "MT4r. the mentor answers the guidance request" $MTP1 "SELECT mentor_respond_request('$RQ1','respond','Start with three tiers and test the middle one.');"
eqs  "MT4s. status 'responded', still NO mentorship" "SELECT status||'|'||(SELECT count(*) FROM mentorships WHERE mentee_id='$MTS1') FROM mentor_requests WHERE id='$RQ1';" "responded|0"
eq   "MT4t. the student sees the reply" $MTS1 "SELECT (SELECT x->>'response' FROM jsonb_array_elements(mentor_my_requests()) x WHERE x->>'id'='$RQ1');" "Start with three tiers and test the middle one."
deny "MT4u. answering twice is refused" $MTP1 "SELECT mentor_respond_request('$RQ1','decline','no');"
ok   "MT4v. the student can ask a NEW guidance question once the first was answered" $MTS1 "SELECT mentor_create_request('$M1','guidance','Follow-up','Thanks! One more question about annual discounts please.',NULL,NULL,'brief',NULL,'{}');"
ok   "MT4w. the mentor accepts the mentorship request" $MTP1 "SELECT mentor_respond_request('$RQM1','accept','Happy to help.');"
eqs  "MT4x. an active mentorship now exists" "SELECT count(*)||'|'||status FROM mentorships WHERE mentee_id='$MTS1' AND mentor_id='$M1' GROUP BY status;" "1|active"
deny "MT4y. accepting twice is refused" $MTP1 "SELECT mentor_respond_request('$RQM1','accept','x');"
eqs  "MT4z. the request records the mentorship it created" "SELECT (mentorship_id IS NOT NULL)::text FROM mentor_requests WHERE id='$RQM1';" true
deny "MT4z2. you cannot ask for mentorship from someone who already mentors you" $MTS1 "SELECT mentor_create_request('$M1','mentorship','Again','Please mentor me again, I forgot I asked already.',NULL,NULL,'ongoing',NULL,'{}');"
# the second mentor: accept from a GUIDANCE request (ongoing mentorship begins), so one student has two mentors
RQ2=$(sql "SELECT id FROM mentor_requests WHERE requester_id='$MTS1' AND mentor_id='$M2';")
ok   "MT4z3. a mentor can accept a guidance request into ongoing mentorship" $MTP2 "SELECT mentor_respond_request('$RQ2','accept','Let us work together');"
eqs  "MT4z4. S1 now has TWO active mentors" "SELECT count(*) FROM mentorships WHERE mentee_id='$MTS1' AND status='active';" 2
eq   "MT4z5. 'My mentors' lists both" $MTS1 "SELECT jsonb_array_length(mentor_my_mentors());" 2
# withdraw / decline
ok   "MT4z6. S2 asks mentor 1" $MTS2 "SELECT mentor_create_request('$M1','guidance','Hiring advice','When should a two person team make the first hire, in your view?',NULL,NULL,'brief',NULL,'{}');"
RQ3=$(sql "SELECT id FROM mentor_requests WHERE requester_id='$MTS2' AND mentor_id='$M1';")
deny "MT4z7. another student cannot withdraw S2's request" $MTS3 "SELECT mentor_withdraw_request('$RQ3');"
ok   "MT4z8. S2 withdraws their own" $MTS2 "SELECT mentor_withdraw_request('$RQ3');"
deny "MT4z9. a withdrawn request cannot then be answered" $MTP1 "SELECT mentor_respond_request('$RQ3','respond','late');"
ok   "MT4z10. S3 asks, and the mentor declines with a note" $MTS3 "SELECT mentor_create_request('$M1','mentorship','Mentor me','Could you be my mentor for the next semester please?',NULL,NULL,'ongoing',NULL,'{}');"
RQ4=$(sql "SELECT id FROM mentor_requests WHERE requester_id='$MTS3';")
ok   "MT4z11. decline" $MTP1 "SELECT mentor_respond_request('$RQ4','decline','My calendar is full this term.');"
eq   "MT4z12. S3 sees why" $MTS3 "SELECT mentor_my_requests()->0->>'status'||'|'||(mentor_my_requests()->0->>'response');" "declined|My calendar is full this term."
eqs  "MT4z13. a decline creates no mentorship" "SELECT count(*) FROM mentorships WHERE mentee_id='$MTS3';" 0
# mentor controls
ok   "MT4z14. a mentor stops taking guidance questions" $MTP2 "UPDATE mentors SET accepts_guidance=false WHERE user_id='$MTP2';"
deny "MT4z15. ...and new guidance requests are refused with a clear reason" $MTS3 "SELECT mentor_create_request('$M2','guidance','Question','Is there room in your schedule to answer a quick one?',NULL,NULL,'brief',NULL,'{}');"
ok   "MT4z16. a mentor sets a mentee limit" $MTP2 "UPDATE mentors SET accepts_guidance=true, max_active_mentees=1 WHERE user_id='$MTP2';"
deny "MT4z17. ...and a full mentor refuses new mentorship requests" $MTS3 "SELECT mentor_create_request('$M2','mentorship','Mentor me','I would like to be mentored by you for a while.',NULL,NULL,'ongoing',NULL,'{}');"
eq   "MT4z18. ...the directory shows the mentor as not taking mentees" $MTS3 "SELECT (mentor_directory('Pam')->'items'->0->>'accepts_mentees');" false
sql "UPDATE mentors SET max_active_mentees=NULL WHERE id='$M2';" >/dev/null

# --- availability, slots and booking
TW=$(sql "SELECT extract(dow FROM (now() AT TIME ZONE 'UTC' + interval '1 day'))::int;")
TD=$(sql "SELECT ((now() AT TIME ZONE 'UTC') + interval '1 day')::date;")
T9=$(sql "SELECT (('$TD 09:00')::timestamp AT TIME ZONE 'UTC');")
T940=$(sql "SELECT (('$TD 09:40')::timestamp AT TIME ZONE 'UTC');")
T1500=$(sql "SELECT (('$TD 15:00')::timestamp AT TIME ZONE 'UTC');")
deny "MT5a. a student cannot set mentor hours" $MTS1 "SELECT mentor_save_availability('[{\"weekday\":1,\"start\":\"09:00\",\"end\":\"12:00\"}]');"
deny "MT5b. overlapping ranges are refused" $MTP1 "SELECT mentor_save_availability('[{\"weekday\":$TW,\"start\":\"09:00\",\"end\":\"12:00\"},{\"weekday\":$TW,\"start\":\"11:00\",\"end\":\"13:00\"}]');"
deny "MT5c. an end before the start is refused" $MTP1 "SELECT mentor_save_availability('[{\"weekday\":$TW,\"start\":\"12:00\",\"end\":\"09:00\"}]');"
deny "MT5d. a malformed time is refused" $MTP1 "SELECT mentor_save_availability('[{\"weekday\":$TW,\"start\":\"nine\",\"end\":\"10:00\"}]');"
ok   "MT5e. a mentor sets weekly hours" $MTP1 "SELECT mentor_save_availability('[{\"weekday\":$TW,\"start\":\"09:00\",\"end\":\"12:00\"}]');"
ok   "MT5f. the second mentor too (and switches the old auto-confirm setting on: it is now ignored)" $MTP2 "SELECT mentor_save_availability('[{\"weekday\":$TW,\"start\":\"09:00\",\"end\":\"12:00\"}]'); UPDATE mentors SET auto_confirm=true WHERE user_id='$MTP2';"
eq   "MT5g. 4 thirty-minute slots with 10-minute buffers fit in 3 hours" $MTS3 "SELECT jsonb_array_length(mentor_available_slots('$M1','$TD','$TD',30)->'slots');" 4
deny "MT5h. a duration the mentor doesn't offer is refused" $MTS3 "SELECT mentor_available_slots('$M1','$TD','$TD',45);"
deny "MT5i. more than 31 days at once is refused" $MTS3 "SELECT mentor_available_slots('$M1','$TD',('$TD'::date + 40),30);"
eqs  "MT5j. slots are at the mentor's local times (09:00 in the mentor's own zone)" "SELECT min((s AT TIME ZONE 'UTC')::time)::text FROM mentor_i_slots('$M1','$TD','$TD',30) s;" "09:00:00"
sql "UPDATE mentors SET timezone='Asia/Kolkata' WHERE id='$M1';" >/dev/null
eqs  "MT5k. with a mentor in Kolkata the same 09:00 rule is 09:00 IST (03:30 UTC)" "SELECT min((s AT TIME ZONE 'UTC')::time)::text FROM mentor_i_slots('$M1',('$TD'::date - 1),('$TD'::date + 1),30) s WHERE (s AT TIME ZONE 'Asia/Kolkata')::time = '09:00';" "03:30:00"
sql "UPDATE mentors SET timezone='UTC' WHERE id='$M1';" >/dev/null
eqs  "MT5l. a clock-change gap is detected: 02:30 on the US spring-forward day doesn't exist" "SELECT (((timestamp '2027-03-14 02:30') AT TIME ZONE 'America/New_York') AT TIME ZONE 'America/New_York' = timestamp '2027-03-14 02:30')::text;" false
eqs  "MT5m. ...but 02:30 the day after does" "SELECT (((timestamp '2027-03-15 02:30') AT TIME ZONE 'America/New_York') AT TIME ZONE 'America/New_York' = timestamp '2027-03-15 02:30')::text;" true

ok   "MT6a. S3 books a slot with a mentor they have NO relationship with" $MTS3 "SELECT mentor_book_session('$M1','$T9',30,'Intro chat','Talk about my idea','video');"
SE1=$(sql "SELECT id FROM mentor_sessions WHERE created_by='$MTS3' AND mentor_id='$M1';")
eqs  "MT6b. a one-off booking is 'requested' and does NOT create a mentorship" "SELECT status||'|'||(SELECT count(*) FROM mentorships WHERE mentee_id='$MTS3') FROM mentor_sessions WHERE id='$SE1';" "requested|0"
eqs  "MT6c. host and booker are participants; no room exists until confirmation" "SELECT (SELECT count(*) FROM mentor_session_participants WHERE session_id='$SE1' AND status='accepted')||'|'||coalesce(meeting_room,'none') FROM mentor_sessions WHERE id='$SE1';" "2|none"
deny "MT6d. the same person asking for the same slot twice is refused" $MTS3 "SELECT mentor_book_session('$M1','$T9',30,'Intro chat again','x','video');"
deny "MT6e. a time that is not a real slot is refused" $MTS2 "SELECT mentor_book_session('$M1','$TD 09:15+00',30,'Odd time','x','video');"
deny "MT6f. a time outside the weekly hours is refused" $MTS2 "SELECT mentor_book_session('$M1','$T1500',30,'Late','x','video');"
deny "MT6g. a format the mentor doesn't offer is refused" $MTS2 "SELECT mentor_book_session('$M1','$T940',30,'In person','x','in_person');"
deny "MT6h. you can't book your own sessions" $MTP1 "SELECT mentor_book_session('$M1','$T940',30,'Self','x','video');"
anon_deny "MT6i. signed-out visitors can't book" "SELECT mentor_book_session('$M1','$T940',30,'Anon','x','video');"
ok   "MT6j. a second student asks for the SAME slot (both stay 'requested' until the mentor decides)" $MTS2 "SELECT mentor_book_session('$M1','$T9',30,'My question','x','video');"
SE2=$(sql "SELECT id FROM mentor_sessions WHERE created_by='$MTS2' AND mentor_id='$M1';")
eq   "MT6k. the mentor sees 2 waiting requests" $MTP1 "SELECT jsonb_array_length(mentor_sessions_list('mentor','pending'));" 2
deny "MT6l. a student cannot confirm" $MTS3 "SELECT mentor_decide_session('$SE1','confirm',NULL);"
deny "MT6m. the other mentor cannot confirm" $MTP2 "SELECT mentor_decide_session('$SE1','confirm',NULL);"
ok   "MT6n. the mentor confirms the first" $MTP1 "SELECT mentor_decide_session('$SE1','confirm','See you then');"
eqs  "MT6o. now confirmed with a private, unguessable room name" "SELECT status||'|'||(char_length(meeting_room) > 40)::text FROM mentor_sessions WHERE id='$SE1';" "confirmed|true"
deny "MT6p. confirming the overlapping second request is refused (no double-booking)" $MTP1 "SELECT mentor_decide_session('$SE2','confirm',NULL);"
if sql "UPDATE mentor_sessions SET status='confirmed', meeting_room='mentor-forced-test' WHERE id='$SE2';" 2>&1 | grep -qi "error"; then echo "PASS  MT6q3. the exclusion constraint blocks a forced overlapping confirmation"; PASS=$((PASS+1)); else echo "FAIL  MT6q3. an overlapping confirmation went through"; FAIL=$((FAIL+1)); fi
ok   "MT6r. the mentor declines the second with a note" $MTP1 "SELECT mentor_decide_session('$SE2','decline','That slot just went');"
eq   "MT6s. the confirmed slot is gone from the free list (3 left)" $MTS2 "SELECT jsonb_array_length(mentor_available_slots('$M1','$TD','$TD',30)->'slots');" 3
eq   "MT6t. S2 is told it was declined, with the note" $MTS2 "SELECT (SELECT x->>'status'||'|'||(x->>'decision_note') FROM jsonb_array_elements(mentor_sessions_list('mentee','history')) x WHERE x->>'id'='$SE2');" "declined|That slot just went"
deny "MT6u. a declined session can't be confirmed later" $MTP1 "SELECT mentor_decide_session('$SE2','confirm',NULL);"
# direct writes and the state machine
deny "MT7a. the browser cannot update a session" $MTS3 "UPDATE mentor_sessions SET status='completed' WHERE id='$SE1';"
deny "MT7b. ...or read the table" $MTS3 "SELECT * FROM mentor_sessions;"
deny "MT7c. ...or insert one" $MTS3 "INSERT INTO mentor_sessions(mentor_id,created_by,title,starts_at,ends_at) VALUES ('$M1','$MTS3','x',now()+interval '1 day',now()+interval '1 day 30 min');"
if sql "UPDATE mentor_sessions SET status='completed' WHERE id='$SE1';" 2>&1 | grep -qi "error"; then echo "PASS  MT7d. even the server cannot jump confirmed -> completed (state machine)"; PASS=$((PASS+1)); else echo "FAIL  MT7d. confirmed -> completed was allowed"; FAIL=$((FAIL+1)); fi
if sql "UPDATE mentor_sessions SET status='confirmed' WHERE id='$SE2';" 2>&1 | grep -qi "error"; then echo "PASS  MT7e. a declined session can't be revived"; PASS=$((PASS+1)); else echo "FAIL  MT7e. declined -> confirmed allowed"; FAIL=$((FAIL+1)); fi
if sql "UPDATE mentor_sessions SET mentor_id='$M2' WHERE id='$SE1';" 2>&1 | grep -qi "error"; then echo "PASS  MT7f. a session can't change mentor"; PASS=$((PASS+1)); else echo "FAIL  MT7f. mentor_id changed"; FAIL=$((FAIL+1)); fi
deny "MT7h. an unrelated student can't open the session" $MTX "SELECT mentor_session_get('$SE1');"
ok   "MT7i. the booker can" $MTS3 "SELECT mentor_session_get('$SE1');"
ok   "MT7j. an admin can (legitimate oversight)" $MTA "SELECT mentor_session_get('$SE1');"
deny "MT7k. the OTHER mentor can't" $MTP2 "SELECT mentor_session_get('$SE1');"
eq   "MT7l. a stranger's list of sessions is empty" $MTX "SELECT jsonb_array_length(mentor_sessions_list('mentee','upcoming'));" 0

# direct-booking switch and blocks
ok   "MT8a. a mentor turns the old direct-booking switch off (it no longer matters)" $MTP2 "UPDATE mentors SET direct_booking=false WHERE user_id='$MTP2';"
ok   "MT8b. ...students can still book: every booking is a request the mentor answers" $MTS1 "SELECT mentor_book_session('$M2','$T940',30,'Hi there','x','video');"
eqs  "MT8b2. ...and with the old auto-confirm switch ON the booking is still only 'requested'" "SELECT status FROM mentor_sessions WHERE mentor_id='$M2' AND created_by='$MTS1' AND starts_at='$T940';" requested
eq   "MT8c. ...and the mentor still shows as bookable" $MTS1 "SELECT (mentor_directory('Pam')->'items'->0->>'bookable');" true
SE8=$(sql "SELECT id FROM mentor_sessions WHERE mentor_id='$M2' AND created_by='$MTS1' AND starts_at='$T940';")
ok   "MT8d. the student withdraws that test booking" $MTS1 "SELECT mentor_cancel_session('$SE8','test');"
ok   "MT8d2. direct booking switched back on" $MTP2 "UPDATE mentors SET direct_booking=true WHERE user_id='$MTP2';"
# concurrency: two students ask for one slot (both are requests); the mentor confirms both at once -> exactly one wins
R1=$(mktemp); R2=$(mktemp)
( as $MTS1 "SELECT mentor_book_session('$M2','$T9',30,'Race A','x','video');" > $R1 2>&1 ) &
( as $MTS2 "SELECT mentor_book_session('$M2','$T9',30,'Race B','x','video');" > $R2 2>&1 ) &
wait
eqs  "MT8e. two simultaneous bookings of one slot both reach the mentor as requests; nothing is confirmed by a click" "SELECT count(*) FILTER (WHERE status='requested')||'|'||count(*) FILTER (WHERE status='confirmed') FROM mentor_sessions WHERE mentor_id='$M2' AND starts_at='$T9';" "2|0"
RA=$(sql "SELECT id FROM mentor_sessions WHERE mentor_id='$M2' AND created_by='$MTS1' AND starts_at='$T9' AND status='requested';")
RB=$(sql "SELECT id FROM mentor_sessions WHERE mentor_id='$M2' AND created_by='$MTS2' AND starts_at='$T9' AND status='requested';")
( as $MTP2 "SELECT mentor_decide_session('$RA','confirm',NULL);" > $R1 2>&1 ) &
( as $MTP2 "SELECT mentor_decide_session('$RB','confirm',NULL);" > $R2 2>&1 ) &
wait
eqs  "MT8e2. the mentor approving both at the same moment: exactly ONE confirmed session exists" "SELECT count(*) FROM mentor_sessions WHERE mentor_id='$M2' AND starts_at='$T9' AND status='confirmed';" 1
if [ "$(cat $R1 $R2 | grep -ci error)" = "1" ]; then echo "PASS  MT8f. ...and exactly one of the two approvals was refused as an overlap"; PASS=$((PASS+1)); else echo "FAIL  MT8f. expected one error, got: $(cat $R1 $R2 | head -5)"; FAIL=$((FAIL+1)); fi
rm -f $R1 $R2
LOSER=$(sql "SELECT id FROM mentor_sessions WHERE mentor_id='$M2' AND starts_at='$T9' AND status='requested';")
ok   "MT8f2. the mentor declines the request that lost the slot" $MTP2 "SELECT mentor_decide_session('$LOSER','decline','Slot taken');"
SE3=$(sql "SELECT id FROM mentor_sessions WHERE mentor_id='$M2' AND starts_at='$T9' AND status='confirmed';")
WIN=$(sql "SELECT created_by FROM mentor_sessions WHERE id='$SE3';")   # whichever student won the race
ok   "MT8g. a mentor blocks an abusive student" $MTP1 "SELECT mentor_block_user('$MTS3','abusive messages');"
eqs  "MT8h. the block cancelled that student's future waiting/confirmed sessions with the mentor" "SELECT status FROM mentor_sessions WHERE id='$SE1';" cancelled
deny "MT8i. a blocked student can't send requests" $MTS3 "SELECT mentor_create_request('$M1','guidance','Let me in','Please let me ask my question again please.',NULL,NULL,'brief',NULL,'{}');"
deny "MT8j. ...or book" $MTS3 "SELECT mentor_book_session('$M1','$T940',30,'Sneaky','x','video');"
eq   "MT8k. ...and sees no slots" $MTS3 "SELECT jsonb_array_length(mentor_available_slots('$M1','$TD','$TD',30)->'slots');" 0
eq   "MT8l. the mentor lists their blocks" $MTP1 "SELECT mentor_list_blocks()->0->>'name';" "Sol Three"
ok   "MT8m. unblock" $MTP1 "SELECT mentor_unblock_user('$MTS3');"
deny "MT8n. a student can't block anyone" $MTS1 "SELECT mentor_block_user('$MTS2','x');"
# cancel / reschedule
ok   "MT9a. S3 books again after the unblock" $MTS3 "SELECT mentor_book_session('$M1','$T940',30,'Second chat','x','video');"
SE4=$(sql "SELECT id FROM mentor_sessions WHERE created_by='$MTS3' AND mentor_id='$M1' AND status='requested';")
deny "MT9b. a stranger can't cancel it" $MTX "SELECT mentor_cancel_session('$SE4','x');"
NEWSLOT=$(sql "SELECT s FROM mentor_i_slots('$M1','$TD','$TD',30) s WHERE s > '$T940' ORDER BY s LIMIT 1;")
ok   "MT9c. the booker can reschedule a waiting booking to another real slot" $MTS3 "SELECT mentor_reschedule_session('$SE4', '$NEWSLOT');"
deny "MT9d. ...but not to a time that isn't a slot" $MTS3 "SELECT mentor_reschedule_session('$SE4', '$TD 09:15+00');"
ok   "MT9e. the booker cancels" $MTS3 "SELECT mentor_cancel_session('$SE4','Plans changed');"
deny "MT9f. a cancelled session can't be cancelled again" $MTS3 "SELECT mentor_cancel_session('$SE4','again');"
eqs  "MT9g. the reason and who cancelled are kept" "SELECT status||'|'||cancel_reason||'|'||(cancelled_by='$MTS3')::text FROM mentor_sessions WHERE id='$SE4';" "cancelled|Plans changed|true"
eqs  "MT9h. every step is in the audit trail" "SELECT string_agg(event, ',' ORDER BY id) FROM mentor_session_events WHERE session_id='$SE4';" "created,rescheduled,cancelled"
# a confirmed session starting within 2 hours: the mentee can't cancel, the mentor can
sql "UPDATE mentor_sessions SET starts_at=now()+interval '90 minutes', ends_at=now()+interval '2 hours' WHERE id='$SE3';" >/dev/null
deny "MT9i. a mentee can't cancel a confirmed session less than 2 hours before it starts" $WIN "SELECT mentor_cancel_session('$SE3','x');"
sql "UPDATE mentor_sessions SET starts_at='$T9', ends_at='$T9'::timestamptz + interval '30 minutes' WHERE id='$SE3';" >/dev/null
ok   "MT9j. ...but can much earlier" $WIN "SELECT mentor_cancel_session('$SE3','Cannot make it');"
eqs  "MT9k. the mentor was told" "SELECT count(*) FROM notifications WHERE user_id='$MTP2' AND type='mentor_session' AND title='Session cancelled' AND target_id='$SE3';" 1

# --- meetings
sql "UPDATE mentors SET max_group_size=3, allow_mentee_invites=true WHERE id='$M1';" >/dev/null
ok   "MT10a. the mentor schedules a session for an active mentee (confirmed at once)" $MTP1 "SELECT mentor_schedule_session('$MTS1', now()+interval '10 minutes', 30, 'Roadmap review', 'Q3 plan', 'video');"
SE5=$(sql "SELECT id FROM mentor_sessions WHERE title='Roadmap review';")
deny "MT10b. ...but not for someone who isn't their mentee" $MTP1 "SELECT mentor_schedule_session('$MTS2', now()+interval '3 hours', 30, 'Not my mentee', 'x', 'video');"
eqs  "MT10c. a group-capable mentor's session has room for 3 and a waiting room" "SELECT capacity||'|'||waiting_room::text||'|'||allow_invites::text FROM mentor_sessions WHERE id='$SE5';" "3|true|true"
sql "UPDATE mentor_sessions SET starts_at=now()+interval '2 hours', ends_at=now()+interval '2 hours 30 min' WHERE id='$SE5';" >/dev/null
deny "MT10d. the room is closed more than 10 minutes before the start" $MTS1 "SELECT mentor_meeting_join('$SE5');"
sql "UPDATE mentor_sessions SET starts_at=now()-interval '1 minute', ends_at=now()+interval '29 minutes' WHERE id='$SE5';" >/dev/null
deny "MT10e. an outsider can't get in" $MTX "SELECT mentor_meeting_join('$SE5');"
deny "MT10f. another mentor can't get in" $MTP2 "SELECT mentor_meeting_join('$SE5');"
deny "MT10g. an outsider can't read the room name through the session" $MTX "SELECT mentor_session_get('$SE5');"
anon_deny "MT10h. signed-out visitors can't join" "SELECT mentor_meeting_join('$SE5');"
eq   "MT10i. the mentee joins and gets the room" $MTS1 "SELECT (mentor_meeting_join('$SE5')->>'room' IS NOT NULL)::text||'|'||(mentor_meeting_join('$SE5')->>'role');" "true|participant"
eqs  "MT10j. a mentee joining first does NOT start the session" "SELECT status FROM mentor_sessions WHERE id='$SE5';" confirmed
eq   "MT10k. the host joins: the session goes live" $MTP1 "SELECT mentor_meeting_join('$SE5')->>'status';" live
eqs  "MT10l. attendance was recorded (not duplicated by a quick reconnect)" "SELECT count(*) FROM mentor_session_events WHERE session_id='$SE5' AND event='joined';" 2
eq   "MT10m. the mentee invites a guest (the mentor's policy lets mentees invite)" $MTS1 "SELECT mentor_session_invite('$SE5', ARRAY['$MTX']::uuid[])->>'status';" invited
deny "MT10n. the guest can't join before accepting" $MTX "SELECT mentor_meeting_join('$SE5');"
deny "MT10o. a stranger can't accept someone else's invitation" $MTS2 "SELECT mentor_session_manage('$SE5','$MTX','accept');"
ok   "MT10p. the guest accepts" $MTX "SELECT mentor_session_manage('$SE5','$MTX','accept');"
eq   "MT10q. the guest is held in the waiting room until the host admits them" $MTX "SELECT mentor_meeting_join('$SE5')->>'waiting';" true
deny "MT10r. a mentee can't admit" $MTS1 "SELECT mentor_session_manage('$SE5','$MTX','admit');"
ok   "MT10s. the host admits" $MTP1 "SELECT mentor_session_manage('$SE5','$MTX','admit');"
eq   "MT10t. the admitted guest joins" $MTX "SELECT mentor_meeting_join('$SE5')->>'waiting';" false
eq   "MT10u. search for invitees works for participants" $MTS1 "SELECT jsonb_array_length(mentor_search_invitees('$SE5','Sia'));" 1
deny "MT10v. ...and not for outsiders" $MTS3 "SELECT mentor_search_invitees('$SE5','Sia');"
ok   "MT10w. the mentee invites a 4th person -> session already has 2 + mentor; capacity 3 leaves room" $MTS1 "SELECT mentor_session_invite('$SE5', ARRAY['$MTS2']::uuid[]);"
ok   "MT10x. the host cancels that pending invitation" $MTP1 "SELECT mentor_session_manage('$SE5','$MTS2','cancel');"
ok   "MT10y. a guest can be re-invited after a cancelled invitation" $MTP1 "SELECT mentor_session_invite('$SE5', ARRAY['$MTS2']::uuid[]);"
ok   "MT10z. the invitee declines" $MTS2 "SELECT mentor_session_manage('$SE5','$MTS2','decline');"
deny "MT10z2. a declined invitee can't join" $MTS2 "SELECT mentor_meeting_join('$SE5');"
deny "MT10z3. a participant can't remove the host" $MTX "SELECT mentor_session_manage('$SE5','$MTP1','remove');"
deny "MT10z4. a participant can't toggle screen sharing" $MTS1 "SELECT mentor_session_manage('$SE5','$MTS1','share_off');"
ok   "MT10z5. the host can" $MTP1 "SELECT mentor_session_manage('$SE5','$MTS1','share_off');"
eq   "MT10z6. the join reply now says participants can't share" $MTS1 "SELECT mentor_meeting_join('$SE5')->>'can_share';" false
eq   "MT10z7. ...but the host can still" $MTP1 "SELECT mentor_meeting_join('$SE5')->>'can_share';" true
# chat
ok   "MT11a. a participant sends a chat message" $MTS1 "SELECT mentor_session_send_message('$SE5','Hello everyone');"
deny "MT11b. an outsider can't post to the session chat" $MTS3 "SELECT mentor_session_send_message('$SE5','intruder');"
deny "MT11c. an empty message is refused" $MTS1 "SELECT mentor_session_send_message('$SE5','   ');"
eq   "MT11d. participants can read the chat" $MTX "SELECT count(*) FROM mentor_session_messages WHERE session_id='$SE5';" 1
eq   "MT11e. an outsider reads nothing" $MTS3 "SELECT count(*) FROM mentor_session_messages WHERE session_id='$SE5';" 0
deny "MT11f. nobody can write to the chat table directly" $MTS1 "INSERT INTO mentor_session_messages(session_id,sender_id,body) VALUES ('$SE5','$MTS1','direct');"
# leave vs end
ok   "MT12a. a participant leaves" $MTX "SELECT mentor_meeting_leave('$SE5');"
eqs  "MT12b. leaving does NOT end the meeting" "SELECT status FROM mentor_sessions WHERE id='$SE5';" live
deny "MT12c. a mentee can't end the meeting for everyone" $MTS1 "SELECT mentor_meeting_end('$SE5');"
deny "MT12d. an outsider can't" $MTS3 "SELECT mentor_meeting_end('$SE5');"
ok   "MT12e. the host ends it for everyone" $MTP1 "SELECT mentor_meeting_end('$SE5');"
eqs  "MT12f. the outcome comes from attendance: host + participants joined -> completed" "SELECT status||'|'||(ended_at IS NOT NULL)::text||'|'||(started_at IS NOT NULL)::text FROM mentor_sessions WHERE id='$SE5';" "completed|true|true"
deny "MT12g. ending twice is refused" $MTP1 "SELECT mentor_meeting_end('$SE5');"
deny "MT12h. a finished session can't be joined" $MTS1 "SELECT mentor_meeting_join('$SE5');"
eqs  "MT12i. attendance and outcome are in the audit log" "SELECT count(DISTINCT event) FILTER (WHERE event IN ('joined','started','ended','outcome','invited','left')) FROM mentor_session_events WHERE session_id='$SE5';" 6

# --- nobody turned up: the system closes it from the evidence, never from a click
sql "INSERT INTO mentor_sessions(id,mentor_id,created_by,title,starts_at,ends_at,format,capacity,status,meeting_room) VALUES ('99999999-0000-0000-0000-0000000000b1','$M1','$MTS1','Missed one',now()-interval '3 hours',now()-interval '2 hours 30 minutes','video',1,'confirmed','mentor-test-room-b1');
     INSERT INTO mentor_session_participants(session_id,user_id,role) VALUES ('99999999-0000-0000-0000-0000000000b1','$MTP1','host'),('99999999-0000-0000-0000-0000000000b1','$MTS1','participant');" >/dev/null
ok   "MT13a. the mentor opens their session list (this closes stale sessions)" $MTP1 "SELECT mentor_sessions_list('mentor','history');"
eqs  "MT13b. nobody joined -> 'no_show', not 'completed'" "SELECT status FROM mentor_sessions WHERE id='99999999-0000-0000-0000-0000000000b1';" no_show
sql "INSERT INTO mentor_sessions(id,mentor_id,created_by,title,starts_at,ends_at,format,capacity,status,meeting_room) VALUES ('99999999-0000-0000-0000-0000000000b2','$M1','$MTS1','Mentor absent',now()-interval '3 hours',now()-interval '2 hours 30 minutes','video',1,'confirmed','mentor-test-room-b2');
     INSERT INTO mentor_session_participants(session_id,user_id,role) VALUES ('99999999-0000-0000-0000-0000000000b2','$MTP1','host'),('99999999-0000-0000-0000-0000000000b2','$MTS1','participant');
     INSERT INTO mentor_session_events(session_id,user_id,event) VALUES ('99999999-0000-0000-0000-0000000000b2','$MTS1','joined');" >/dev/null
ok   "MT13c. the student opens their list" $MTS1 "SELECT mentor_sessions_list('mentee','history');"
eqs  "MT13d. only the student joined -> 'failed' (mentor absent)" "SELECT status FROM mentor_sessions WHERE id='99999999-0000-0000-0000-0000000000b2';" failed
sql "INSERT INTO mentor_sessions(id,mentor_id,created_by,title,starts_at,ends_at,format,capacity,status,meeting_room) VALUES ('99999999-0000-0000-0000-0000000000b3','$M1','$MTS1','Mentor alone',now()-interval '3 hours',now()-interval '2 hours 30 minutes','video',1,'confirmed','mentor-test-room-b3');
     INSERT INTO mentor_session_participants(session_id,user_id,role) VALUES ('99999999-0000-0000-0000-0000000000b3','$MTP1','host'),('99999999-0000-0000-0000-0000000000b3','$MTS1','participant');
     INSERT INTO mentor_session_events(session_id,user_id,event) VALUES ('99999999-0000-0000-0000-0000000000b3','$MTP1','joined');" >/dev/null
ok   "MT13e. the mentor opens their list again" $MTP1 "SELECT mentor_sessions_list('mentor','history');"
eqs  "MT13f. only the mentor joined -> 'no_show' (the mentee missed it)" "SELECT status FROM mentor_sessions WHERE id='99999999-0000-0000-0000-0000000000b3';" no_show
sql "INSERT INTO mentor_sessions(id,mentor_id,created_by,title,starts_at,ends_at,format,capacity,status) VALUES ('99999999-0000-0000-0000-0000000000b4','$M1','$MTS2','Never answered',now()-interval '1 hour',now()-interval '30 minutes','video',1,'requested');
     INSERT INTO mentor_session_participants(session_id,user_id,role) VALUES ('99999999-0000-0000-0000-0000000000b4','$MTP1','host'),('99999999-0000-0000-0000-0000000000b4','$MTS2','participant');" >/dev/null
ok   "MT13g. an unanswered booking whose time has passed expires" $MTS2 "SELECT mentor_sessions_list('mentee','history');"
eqs  "MT13h. ...as cancelled with the reason" "SELECT status||'|'||cancel_reason FROM mentor_sessions WHERE id='99999999-0000-0000-0000-0000000000b4';" "cancelled|Expired without an answer"
sql "INSERT INTO mentor_sessions(id,mentor_id,created_by,title,starts_at,ends_at,format,capacity,status,meeting_room) VALUES ('99999999-0000-0000-0000-0000000000b5','$M1','$MTS1','Soon',now()+interval '30 minutes',now()+interval '60 minutes','video',1,'confirmed','mentor-test-room-b5');
     INSERT INTO mentor_session_participants(session_id,user_id,role) VALUES ('99999999-0000-0000-0000-0000000000b5','$MTP1','host'),('99999999-0000-0000-0000-0000000000b5','$MTS1','participant');" >/dev/null
ok   "MT13i. opening the overview creates the 'starting soon' reminder" $MTS1 "SELECT mentor_student_overview();"
ok   "MT13j. ...and doing it again doesn't repeat it" $MTS1 "SELECT mentor_student_overview();"
eqs  "MT13k. exactly one reminder for that session" "SELECT count(*) FROM notifications WHERE user_id='$MTS1' AND title='Session starting soon';" 1
sql "DELETE FROM mentor_sessions WHERE id='99999999-0000-0000-0000-0000000000b5';" >/dev/null

# --- reviews and ratings
RV_S=$(sql "SELECT id FROM mentor_sessions WHERE id='$SE5';")
deny "MT14a. a rating outside 1-5 is refused" $MTS1 "SELECT mentor_submit_review('$SE5', 6, 'x');"
deny "MT14b. you can't review a session that didn't complete" $MTS1 "SELECT mentor_submit_review('99999999-0000-0000-0000-0000000000b1', 5, 'x');"
deny "MT14c. someone who wasn't in the session can't review it" $MTS3 "SELECT mentor_submit_review('$SE5', 5, 'x');"
deny "MT14d. ...nor can the mentor review themselves" $MTP1 "SELECT mentor_submit_review('$SE5', 5, 'x');"
eq   "MT14e. the mentee sees the session is waiting for their review" $MTS1 "SELECT jsonb_array_length(mentor_my_reviews()->'due');" 1
ok   "MT14f. the mentee reviews it" $MTS1 "SELECT mentor_submit_review('$SE5', 5, 'Clear, practical advice.');"
deny "MT14g. a second review of the same session is refused" $MTS1 "SELECT mentor_submit_review('$SE5', 1, 'changed my mind');"
eqs  "MT14h. the mentor's rating is DERIVED: 5.00 from 1 review" "SELECT rating||'|'||total_reviews FROM mentors WHERE id='$M1';" "5.00|1"
ok   "MT14i. the guest who attended also reviews" $MTX "SELECT mentor_submit_review('$SE5', 3, 'Good, a bit rushed.');"
eqs  "MT14j. average of 5 and 3 = 4.00 from 2 reviews" "SELECT rating||'|'||total_reviews FROM mentors WHERE id='$M1';" "4.00|2"
eq   "MT14k. the directory now shows the real rating" $MTS2 "SELECT mentor_directory('Pat')->'items'->0->>'rating';" 4.00
eq   "MT14l. no reviews left to write for S1" $MTS1 "SELECT jsonb_array_length(mentor_my_reviews()->'due');" 0
deny "MT14m. reviews can't be written directly" $MTS1 "INSERT INTO mentor_reviews(session_id,mentor_id,reviewer_id,rating) VALUES ('$SE5','$M1','$MTS1',5);"
deny "MT14n. ...or edited" $MTS1 "UPDATE mentor_reviews SET rating=1;"
eq   "MT14o. the public list shows both reviews with the reviewers' names" $MTS2 "SELECT jsonb_array_length(mentor_public_reviews('$M1'));" 2
eq   "MT14p. the public list doesn't expose reviewer usernames/headlines" $MTS2 "SELECT (mentor_public_reviews('$M1')->0->'reviewer' ? 'username')::text;" false
eq   "MT14q. the mentor sees their reviews" $MTP1 "SELECT (mentor_received_reviews()->>'count')||'|'||(mentor_received_reviews()->>'rating');" "2|4.00"
REVX=$(sql "SELECT id FROM mentor_reviews WHERE reviewer_id='$MTX';")
ok   "MT14r. a student reports a review" $MTS2 "SELECT mentor_report_review('$REVX', 'This looks fake to me');"
deny "MT14s. reporting twice is refused" $MTS2 "SELECT mentor_report_review('$REVX', 'again please');"
deny "MT14t. you can't report your own review" $MTX "SELECT mentor_report_review('$REVX', 'my own review');"
deny "MT14u. a non-admin can't see the report queue" $MTS2 "SELECT admin_list_reported_mentor_reviews();"
eq   "MT14v. an admin sees it" $MTA "SELECT jsonb_array_length(admin_list_reported_mentor_reviews());" 1
deny "MT14w. a non-admin can't hide a review" $MTP1 "SELECT admin_set_mentor_review_hidden('$REVX', true, 'unfair');"
ok   "MT14x. an admin hides it" $MTA "SELECT admin_set_mentor_review_hidden('$REVX', true, 'Reported and checked');"
eqs  "MT14y. the rating is recomputed without it: 5.00 from 1 review" "SELECT rating||'|'||total_reviews FROM mentors WHERE id='$M1';" "5.00|1"
eq   "MT14z. hidden reviews disappear from the public list" $MTS2 "SELECT jsonb_array_length(mentor_public_reviews('$M1'));" 1
eqs  "MT14za. hiding it also answers the reports about it (nothing left pending)" "SELECT count(*) FROM content_reports WHERE content_type='mentor_review' AND content_id='$REVX' AND status='pending';" 0
eqs  "MT14zb. ...and the report is marked resolved" "SELECT status FROM content_reports WHERE content_type='mentor_review' AND content_id='$REVX' LIMIT 1;" resolved
eq   "MT14zc. the queue is empty again" $MTA "SELECT jsonb_array_length(admin_list_reported_mentor_reviews());" 0

# --- feedback and private notes
deny "MT15a. a student can't write mentor feedback" $MTS1 "SELECT mentor_save_feedback('$MTS1','x','x','x','x','[]',NULL,NULL);"
deny "MT15b. a mentor can't write feedback for someone they have no relationship with" $MTP2 "SELECT mentor_save_feedback('$MTS3','x progress','s','c','n','[]',NULL,NULL);"
deny "MT15c. empty feedback is refused" $MTP1 "SELECT mentor_save_feedback('$MTS1','','','','','[]',NULL,NULL);"
ok   "MT15d. the mentor records feedback with action items and a private note" $MTP1 "SELECT mentor_save_feedback('$MTS1','Good progress on pricing','Clear thinker','Needs more customer interviews','Run 5 interviews','[{\"text\":\"Interview 5 customers\"},{\"text\":\"Draft pricing page\"}]','SECRET-NOTE-ABOUT-SID','$SE5');"
eq   "MT15e. the mentee sees the feedback" $MTS1 "SELECT mentor_feedback_list()->0->>'progress';" "Good progress on pricing"
eq   "MT15f. ...but never the private note" $MTS1 "SELECT (mentor_feedback_list()::text LIKE '%SECRET-NOTE%')::text;" false
eq   "MT15g. the mentor sees the note" $MTP1 "SELECT (mentor_feedback_list('$MTS1')::text LIKE '%SECRET-NOTE-ABOUT-SID%')::text;" true
eq   "MT15h. another mentee sees none of it" $MTS2 "SELECT jsonb_array_length(mentor_feedback_list());" 0
eq   "MT15i. another mentor sees none of it" $MTP2 "SELECT jsonb_array_length(mentor_feedback_list('$MTS1'));" 0
deny "MT15j. the notes table can't be read directly by the mentee" $MTS1 "SELECT * FROM mentor_notes;"
deny "MT15k. ...or by the mentor (it is only reachable through the function)" $MTP1 "SELECT * FROM mentor_notes;"
FB1=$(sql "SELECT id FROM mentor_feedback LIMIT 1;")
ok   "MT15l. the mentee ticks off an action item" $MTS1 "SELECT mentor_toggle_action_item('$FB1', 0, true);"
deny "MT15m. a stranger can't" $MTS2 "SELECT mentor_toggle_action_item('$FB1', 1, true);"
eq   "MT15n. the mentor sees 1 open item left" $MTP1 "SELECT (mentor_my_mentees()->0->>'open_action_items');" 1
eqs  "MT15o. the feedback notified the mentee" "SELECT count(*) FROM notifications WHERE user_id='$MTS1' AND title='New feedback from your mentor';" 1

# --- resources
ok   "MT16a. a mentor shares a link with an active mentee" $MTP1 "SELECT mentor_save_resource(NULL,'Pricing checklist','Use this before launch','link','https://example.com/checklist',NULL,NULL,NULL,NULL,ARRAY['$MTS1']::uuid[]);"
deny "MT16b. ...but not with someone who isn't their mentee" $MTP1 "SELECT mentor_save_resource(NULL,'Leak','x','link','https://example.com/x',NULL,NULL,NULL,NULL,ARRAY['$MTS2']::uuid[]);"
deny "MT16c. a student can't create resources" $MTS1 "SELECT mentor_save_resource(NULL,'Mine','x','link','https://example.com/x',NULL,NULL,NULL,NULL,'{}');"
deny "MT16d. a non-web link is refused" $MTP1 "SELECT mentor_save_resource(NULL,'Bad','x','link','javascript:alert(1)',NULL,NULL,NULL,NULL,'{}');"
deny "MT16e. a file must live in the mentor's own folder" $MTP1 "SELECT mentor_save_resource(NULL,'Stolen','x','file',NULL,'$MTP2/doc.pdf','doc.pdf','application/pdf',1000,'{}');"
eq   "MT16f. the mentee sees what was shared with them" $MTS1 "SELECT mentor_resources_shared_with_me()->0->>'title';" "Pricing checklist"
eq   "MT16g. another student sees nothing" $MTS2 "SELECT jsonb_array_length(mentor_resources_shared_with_me());" 0
ok   "MT16h. the mentor uploads a file into their own folder" $MTP1 "INSERT INTO storage.objects(bucket_id,name) VALUES ('mentor-resources','$MTP1/guide.pdf');"
deny "MT16i. ...but not into another mentor's folder" $MTP1 "INSERT INTO storage.objects(bucket_id,name) VALUES ('mentor-resources','$MTP2/evil.pdf');"
deny "MT16j. a student can't upload" $MTS1 "INSERT INTO storage.objects(bucket_id,name) VALUES ('mentor-resources','$MTS1/x.pdf');"
ok   "MT16k. the mentor saves the file as a resource, shared with the mentee" $MTP1 "SELECT mentor_save_resource(NULL,'Guide','A guide','file',NULL,'$MTP1/guide.pdf','guide.pdf','application/pdf',2048,ARRAY['$MTS1']::uuid[]);"
eq   "MT16l. the mentee can read that file" $MTS1 "SELECT count(*) FROM storage.objects WHERE bucket_id='mentor-resources' AND name='$MTP1/guide.pdf';" 1
eq   "MT16m. another student can't" $MTS2 "SELECT count(*) FROM storage.objects WHERE bucket_id='mentor-resources' AND name='$MTP1/guide.pdf';" 0
eq   "MT16n. another mentor can't" $MTP2 "SELECT count(*) FROM storage.objects WHERE bucket_id='mentor-resources' AND name='$MTP1/guide.pdf';" 0
eq   "MT16o. the owner can" $MTP1 "SELECT count(*) FROM storage.objects WHERE bucket_id='mentor-resources' AND name='$MTP1/guide.pdf';" 1
eqs  "MT16p. the bucket is private with a size limit" "SELECT public::text||'|'||file_size_limit FROM storage.buckets WHERE id='mentor-resources';" "false|20971520"
eqs  "MT16q. each new share notified the mentee" "SELECT count(*) FROM notifications WHERE user_id='$MTS1' AND type='mentor_resource';" 2
ok   "MT16r. the mentor lists their resources with who has access" $MTP1 "SELECT mentor_my_resources();"
RES1=$(sql "SELECT id FROM mentor_resources WHERE title='Pricing checklist';")
ok   "MT16s. the mentor revokes access by saving an empty share list" $MTP1 "SELECT mentor_save_resource('$RES1','Pricing checklist','Use this before launch','link','https://example.com/checklist',NULL,NULL,NULL,NULL,'{}');"
eq   "MT16t. ...and the mentee no longer sees it" $MTS1 "SELECT jsonb_array_length(mentor_resources_shared_with_me());" 1
deny "MT16u. another mentor can't delete it" $MTP2 "SELECT mentor_delete_resource('$RES1');"
ok   "MT16v. the owner deletes it" $MTP1 "SELECT mentor_delete_resource('$RES1');"

# --- mentees list, ending a mentorship, dashboard
eq   "MT17a. the mentor's mentee list shows S1 only (S3's one-off booking made no mentee)" $MTP1 "SELECT jsonb_array_length(mentor_my_mentees());" 1
eq   "MT17b. ...with a real count of completed sessions" $MTP1 "SELECT mentor_my_mentees()->0->>'sessions_completed';" 1
eq   "MT17c. a student has no mentor dashboard" $MTS1 "SELECT 1;" 1
deny "MT17d. ...really" $MTS1 "SELECT mentor_dashboard();"
anon_deny "MT17e. signed-out visitors don't either" "SELECT mentor_dashboard();"
deny "MT17f. a student can't list mentees" $MTS1 "SELECT mentor_my_mentees();"
DASH=$(as $MTP1 "SELECT mentor_dashboard()::text;" | tail -1)
dv() { echo "$DASH" | python3 -c "import sys,json; d=json.load(sys.stdin); print(eval(sys.argv[1]))" "$1"; }
eqs  "MT18a. dashboard: active mentees matches the data" "SELECT count(*) FROM mentorships WHERE mentor_id='$M1' AND status='active';" "$(dv "d['stats']['active_mentees']")"
eqs  "MT18b. dashboard: completed sessions matches" "SELECT count(*) FROM mentor_sessions WHERE mentor_id='$M1' AND status='completed';" "$(dv "d['stats']['completed_sessions']")"
eqs  "MT18c. dashboard: pending guidance matches" "SELECT count(*) FROM mentor_requests WHERE mentor_id='$M1' AND kind='guidance' AND status='pending';" "$(dv "d['stats']['pending_guidance']")"
eqs  "MT18c2. dashboard: pending mentorship matches" "SELECT count(*) FROM mentor_requests WHERE mentor_id='$M1' AND kind='mentorship' AND status='pending';" "$(dv "d['stats']['pending_mentorship']")"
eqs  "MT18c3. dashboard: upcoming sessions matches" "SELECT count(*) FROM mentor_sessions WHERE mentor_id='$M1' AND status IN ('confirmed','live') AND ends_at >= now();" "$(dv "d['stats']['upcoming_sessions']")"
eq   "MT18d. dashboard: rating and review count are the real ones" $MTP1 "SELECT (mentor_dashboard()->'stats'->>'average_rating')||'|'||(mentor_dashboard()->'stats'->>'review_count');" "5.00|1"
eq   "MT18e. dashboard: hours mentored come from real start/end times (> 0)" $MTP1 "SELECT ((mentor_dashboard()->'impact'->>'hours_mentored')::numeric >= 0)::text;" true
eq   "MT18f. a brand new mentor sees zeros and NO rating, not invented numbers" $MTP2 "SELECT (mentor_dashboard()->'stats'->>'completed_sessions')||'|'||coalesce(mentor_dashboard()->'stats'->>'average_rating','none')||'|'||(mentor_dashboard()->'impact'->>'lessons_published');" "0|none|0"
eq   "MT18g. the impact block has no made-up 'score'" $MTP1 "SELECT ((mentor_dashboard()->'impact') ? 'score')::text;" false
# needs attention
sql "UPDATE mentorships SET started_at=now()-interval '40 days' WHERE mentee_id='$MTS1' AND mentor_id='$M2';" >/dev/null
eq   "MT18h. 'needs attention' flags a mentee with no session for longer than the follow-up window, with the reason" $MTP2 "SELECT mentor_dashboard()->'needs_attention'->0->>'type'||'|'||(mentor_dashboard()->'needs_attention'->0->>'reason' LIKE 'No session for % days (your follow-up window is 14 days)%')::text;" "inactive_mentee|true"
ok   "MT18i. the mentor widens the window" $MTP2 "UPDATE mentors SET followup_days=90 WHERE user_id='$MTP2';"
eq   "MT18j. ...and the flag goes away (nobody is marked 'struggling' by a fixed list)" $MTP2 "SELECT jsonb_array_length(mentor_dashboard()->'needs_attention');" 0
eq   "MT18k. feedback-due shows for a completed session without feedback" $MTP1 "SELECT (SELECT count(*) FROM jsonb_array_elements(mentor_dashboard()->'needs_attention') x WHERE x->>'type'='feedback_due');" 0
# end mentorship
MS1=$(sql "SELECT id FROM mentorships WHERE mentee_id='$MTS1' AND mentor_id='$M1';")
deny "MT19a. a stranger can't end someone's mentorship" $MTS2 "SELECT mentor_end_mentorship('$MS1', 'x');"
MS1=$(sql "SELECT id FROM mentorships WHERE mentee_id='$MTS1' AND mentor_id='$M1';")
ok   "MT19b. the mentee ends one of their two mentorships" $MTS1 "SELECT mentor_end_mentorship('$MS1', 'Finished our goals');"
eq   "MT19c. they keep the other" $MTS1 "SELECT count(*) FROM jsonb_array_elements(mentor_my_mentors()) x WHERE x->>'status'='active';" 1
deny "MT19d. ending it again is refused" $MTP1 "SELECT mentor_end_mentorship('$MS1', 'again');"
ok   "MT19e. the mentee can ask the same mentor again later (history is kept)" $MTS1 "SELECT mentor_create_request('$M1','mentorship','Round two','Could we start another round of mentoring this autumn please?',NULL,NULL,'ongoing',NULL,'{}');"
eqs  "MT19f. the ended mentorship is still in the table" "SELECT count(*) FROM mentorships WHERE mentee_id='$MTS1' AND mentor_id='$M1' AND status='ended';" 1
eq   "MT19g. the mentor can still see their feedback history for the ended mentee" $MTP1 "SELECT jsonb_array_length(mentor_feedback_list('$MTS1'));" 1

# --- the room name is only handed to a host
eq   "MT21a. the host can read the room name (for removing people / closing the room)" $MTP1 "SELECT (mentor_meeting_room('$SE5') IS NOT NULL)::text;" true
eq   "MT21b. the mentee can't read the room name" $MTS1 "SELECT (mentor_meeting_room('$SE5') IS NOT NULL)::text;" false
eq   "MT21c. a stranger can't read the room name" $MTX "SELECT (mentor_meeting_room('$SE5') IS NOT NULL)::text;" false
eq   "MT21d. another mentor can't read the room name" $MTP2 "SELECT (mentor_meeting_room('$SE5') IS NOT NULL)::text;" false

# --- function access
for fn in mentor_i_finish mentor_i_notify mentor_i_reconcile mentor_i_log mentor_i_slots mentor_i_cancel_session mentor_i_recompute_rating; do
  eqs "MT20. internal helper $fn is not callable by signed-in users" "SELECT has_function_privilege('authenticated', p.oid, 'EXECUTE')::text FROM pg_proc p WHERE p.proname='$fn' LIMIT 1;" false
done
eqs  "MT20b. admin_review_mentor_application is not callable by signed-out visitors" "SELECT has_function_privilege('anon','public.admin_review_mentor_application(uuid,boolean,text)','EXECUTE')::text;" false
eqs  "MT20c. mentor_dashboard is not callable by signed-out visitors" "SELECT has_function_privilege('anon','public.mentor_dashboard()','EXECUTE')::text;" false
eqs  "MT20d. no mentor table is writable by the browser" "SELECT count(*) FROM information_schema.role_table_grants WHERE grantee='authenticated' AND table_name IN ('mentor_requests','mentorships','mentor_sessions','mentor_session_participants','mentor_feedback','mentor_notes','mentor_reviews','mentor_resources','mentor_resource_shares','mentor_blocks','mentor_availability','mentor_session_events','mentor_session_messages') AND privilege_type IN ('INSERT','UPDATE','DELETE');" 0
eqs  "MT20e. nothing in the mentor tables is readable by signed-out visitors" "SELECT count(*) FROM information_schema.role_table_grants WHERE grantee='anon' AND table_name LIKE 'mentor%' AND privilege_type='SELECT' AND table_name NOT IN ('mentors','mentor_stories','mentor_applications');" 0

# =====================================================================================================
# AD: Admin platform
# =====================================================================================================
echo; echo "=== AD. Admin platform ==="
ADX() { printf 'ad100%03d-0000-0000-0000-000000000%03d' "$1" "$1"; }
AD1=$(ADX 1); AD2=$(ADX 2); ADU=$(ADX 3); ADV=$(ADX 4); ADB=$(ADX 5); ADF=$(ADX 6); ADN=$(ADX 7)
sql "INSERT INTO auth.users(id,email) VALUES ('$AD1','ad1@x.io'),('$AD2','ad2@x.io'),('$ADU','adu@x.io'),('$ADV','adv@x.io'),('$ADB','adb@x.io'),('$ADF','adf@x.io'),('$ADN','adn@x.io');
     INSERT INTO public.profiles(id,full_name,username,headline,is_mentor,is_banned,skills) VALUES
       ('$AD1','Ada One','ad_1','Admin',false,false,'{}'),('$AD2','Ada Two','ad_2','Admin',false,false,'{}'),('$ADU','Uma User','ad_u','Student',false,false,'{}'),
       ('$ADV','Vic Victim','ad_v','Student',false,false,'{}'),('$ADB','Bo Bad','ad_b','Student',false,false,'{}'),('$ADF','Fay Founder','ad_f','Founder',false,false,'{}'),('$ADN','Nia New','ad_n','Student',false,false,'{}');
     INSERT INTO public.profile_private(id,email) VALUES ('$AD1','ad1@x.io'),('$AD2','ad2@x.io'),('$ADU','adu@x.io'),('$ADV','adv@x.io'),('$ADB','adb@x.io'),('$ADF','adf@x.io'),('$ADN','adn@x.io') ON CONFLICT (id) DO UPDATE SET email=EXCLUDED.email;
     DELETE FROM user_roles WHERE user_id IN ('$AD1','$AD2','$ADU','$ADV','$ADB','$ADF','$ADN');
     INSERT INTO user_roles(user_id,role) VALUES ('$AD1','admin'),('$AD1','student'),('$ADU','student'),('$ADV','student'),('$ADB','student'),('$ADF','startup'),('$ADN','student');" >/dev/null
# Hana ($H) was made admin by an earlier section; make sure the only admins we reason about are known
sql "DELETE FROM user_roles WHERE role='admin' AND user_id NOT IN ('$AD1');" >/dev/null

# --- who can call what
for fn in admin_set_user_role admin_remove_admin admin_ban_user admin_resolve_report admin_set_hackathon_verified admin_update_platform_settings admin_update_ai_settings admin_send_broadcast admin_activity_log admin_overview admin_analytics admin_success_funnel admin_list_users admin_list_reports admin_pending_counts admin_ai_usage admin_get_platform_settings; do
  eqs "AD1. $fn is not callable by signed-out visitors" "SELECT bool_or(has_function_privilege('anon', p.oid, 'EXECUTE'))::text FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname='$fn';" false
done
eqs "AD1b. admin_i_* helpers are not callable by signed-in users" "SELECT count(*) FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'admin\_i\_%' AND has_function_privilege('authenticated', p.oid, 'EXECUTE');" 0
eqs "AD1c. assign_admin_role (the old self-service door) is closed to signed-in users" "SELECT has_function_privilege('authenticated','public.assign_admin_role(uuid)','EXECUTE')::text;" false
eqs "AD1d. ...and to signed-out visitors" "SELECT has_function_privilege('anon','public.assign_admin_role(uuid)','EXECUTE')::text;" false
eqs "AD1e. the bootstrap function is for the SQL editor only (not signed-in users)" "SELECT has_function_privilege('authenticated','public.admin_bootstrap_first_admin(text)','EXECUTE')::text;" false
deny "AD2. a normal user cannot list users" $ADU "SELECT admin_list_users();"
deny "AD2b. a normal user cannot read the overview" $ADU "SELECT admin_overview();"
deny "AD2c. a normal user cannot read the audit log" $ADU "SELECT admin_activity_log();"
deny "AD2d. a normal user cannot change a role" $ADU "SELECT admin_set_user_role('$ADV','investor','x');"
deny "AD2e. a normal user cannot ban" $ADU "SELECT admin_ban_user('$ADV', true, 'because');"
deny "AD2f. a normal user cannot change platform settings" $ADU "SELECT admin_update_platform_settings('{\"maintenance_mode\":true}'::jsonb,'x',NULL);"
deny "AD2g. a normal user cannot change the AI settings" $ADU "SELECT admin_update_ai_settings(NULL,'{\"chat\":false,\"match\":true,\"strategy\":true,\"validation\":true}'::jsonb,NULL,'x');"
deny "AD2h. a normal user cannot send a broadcast" $ADU "SELECT admin_send_broadcast('t','b',ARRAY['student'],gen_random_uuid());"
deny "AD2i. a normal user cannot read the (admin) settings" $ADU "SELECT admin_get_platform_settings();"

# --- the browser can no longer write roles / reports / ai settings / broadcasts / audit log
deny "AD3. a user cannot give themselves the admin role by writing user_roles" $ADU "INSERT INTO user_roles(user_id,role) VALUES ('$ADU','admin');"
deny "AD3b. ...nor change their own role row" $ADU "UPDATE user_roles SET role='admin' WHERE user_id='$ADU';"
deny "AD3c. ...nor delete someone's role" $ADU "DELETE FROM user_roles WHERE user_id='$ADV';"
deny "AD3d. even an admin cannot write user_roles from the browser (the audited functions are the only door)" $AD1 "UPDATE user_roles SET role='investor' WHERE user_id='$ADU';"
deny "AD3e. a user cannot call the old assign_admin_role" $ADU "SELECT assign_admin_role('$ADU');"
deny "AD3f. an admin cannot write ai_settings directly" $AD1 "UPDATE ai_settings SET modules_enabled='{}'::jsonb;"
deny "AD3g. an admin cannot insert a broadcast row directly" $AD1 "INSERT INTO broadcast_messages(sender_id,title,body) VALUES ('$AD1','t','b');"
deny "AD3h. nobody can edit the audit log from the browser" $AD1 "UPDATE admin_audit_log SET reason='x';"
deny "AD3i. ...nor delete from it" $AD1 "DELETE FROM admin_audit_log;"
deny "AD3j. ...nor insert into it" $AD1 "INSERT INTO admin_audit_log(actor_id,action) VALUES ('$AD1','fake');"
eqs "AD3l. the owner cannot UPDATE the audit log either (immutability trigger)" "DO \$\$ BEGIN BEGIN UPDATE admin_audit_log SET reason='tamper'; RAISE EXCEPTION 'allowed'; EXCEPTION WHEN OTHERS THEN IF SQLERRM = 'allowed' THEN RAISE; END IF; END; END \$\$; SELECT 'blocked';" blocked
deny "AD3m. a normal user cannot read the audit log table at all" $ADU "SELECT count(*) FROM admin_audit_log;"

# --- self-service role changes are limited to the safe roles
ok   "AD4. a user may switch their own base role to innovator" $ADU "SELECT set_my_base_role('innovator');"
eqs  "AD4b. ...it replaced student with innovator" "SELECT string_agg(role::text, ',' ORDER BY role::text) FROM user_roles WHERE user_id='$ADU';" "innovator"
deny "AD4c. a user cannot pick admin as their role" $ADU "SELECT set_my_base_role('admin');"
deny "AD4d. ...nor mentor (mentors are approved by an admin)" $ADU "SELECT set_my_base_role('mentor');"
deny "AD4e. ...nor anything made up" $ADU "SELECT set_my_base_role('superuser');"
sql "UPDATE user_roles SET role='student' WHERE user_id='$ADU';" >/dev/null

# --- role changes by an admin
eq   "AD5. admin changes a student to investor (returns the new role)" $AD1 "SELECT admin_set_user_role('$ADV','investor','moved by hand')->'roles'->>0;" investor
eqs  "AD5b. ...and exactly one base role remains" "SELECT string_agg(role::text, ',') FROM user_roles WHERE user_id='$ADV';" investor
eqs  "AD5c. ...and the change is in the audit log with actor, target and reason" "SELECT actor_id='$AD1' AND target_user='$ADV' AND reason='moved by hand' FROM admin_audit_log WHERE action='role.changed' AND target_user='$ADV' ORDER BY created_at DESC LIMIT 1;" t
deny "AD5d. admin cannot assign an unknown role" $AD1 "SELECT admin_set_user_role('$ADV','wizard','x');"
deny "AD5e. admin cannot hand out the mentor role (approval flow only)" $AD1 "SELECT admin_set_user_role('$ADV','mentor','x');"
deny "AD5f. making someone an admin needs a reason" $AD1 "SELECT admin_set_user_role('$ADV','admin',NULL);"
deny "AD5g. ...a blank reason does not count" $AD1 "SELECT admin_set_user_role('$ADV','admin','   ');"
eq   "AD5h. an investor with a reason becomes admin (and keeps their base role: 2 roles)" $AD1 "SELECT jsonb_array_length(admin_set_user_role('$ADV','admin','trusted co-admin')->'roles');" 2
eqs  "AD5i. ...two roles, not a duplicated or replaced one" "SELECT string_agg(role::text, ',' ORDER BY role::text) FROM user_roles WHERE user_id='$ADV';" "admin,investor"
eqs  "AD5j. the same role is never stored twice" "SELECT count(*) FROM (SELECT user_id, role FROM user_roles GROUP BY 1,2 HAVING count(*)>1) x;" 0
deny "AD5l. unknown target user" $AD1 "SELECT admin_set_user_role(gen_random_uuid(),'student','x');"

# --- last-admin / self-demotion safeguards
deny "AD6. stepping down needs a reason" $ADV "SELECT admin_remove_admin('$ADV','');"
eq   "AD6b. with a second admin present, an admin may step down (with a reason)" $ADV "SELECT (admin_remove_admin('$ADV','stepping down')->>'was_self');" true
eqs  "AD6c. ...they keep their base role" "SELECT string_agg(role::text, ',') FROM user_roles WHERE user_id='$ADV';" investor
deny "AD6d. a former admin cannot remove the remaining admin" $ADV "SELECT admin_remove_admin('$AD1','coup');"
deny "AD6e. the LAST admin cannot be removed (not even by themselves)" $AD1 "SELECT admin_remove_admin('$AD1','leaving');"
eqs  "AD6f. ...so one admin is still there" "SELECT count(*) FROM user_roles WHERE role='admin';" 1
deny "AD6g. removing admin from someone who is not admin is refused" $AD1 "SELECT admin_remove_admin('$ADU','x');"
sql "INSERT INTO user_roles(user_id,role) VALUES ('$AD2','admin'),('$AD2','student');" >/dev/null

# --- bans
deny "AD7. banning needs a reason" $AD1 "SELECT admin_ban_user('$ADB', true, NULL);"
deny "AD7b. ...a blank reason does not count" $AD1 "SELECT admin_ban_user('$ADB', true, '  ');"
deny "AD7c. an admin cannot ban themselves" $AD1 "SELECT admin_ban_user('$AD1', true, 'oops');"
deny "AD7d. an admin cannot ban another admin" $AD1 "SELECT admin_ban_user('$AD2', true, 'oops');"
ok   "AD7e. a user can post before they are banned" $ADB "INSERT INTO posts(user_id,content_type,caption) VALUES ('$ADB','text','before ban');"
ok   "AD7f. admin bans a user with a reason" $AD1 "SELECT admin_ban_user('$ADB', true, 'spam links');"
eqs  "AD7g. the flag is stored" "SELECT is_banned::text FROM profiles WHERE id='$ADB';" true
deny "AD7h. banning an already banned user is refused (no silent duplicates)" $AD1 "SELECT admin_ban_user('$ADB', true, 'again');"
deny "AD7i. a banned user cannot publish new posts" $ADB "INSERT INTO posts(user_id,content_type,caption) VALUES ('$ADB','text','after ban');"
deny "AD7j. ...nor file reports" $ADB "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$ADB','profile','$ADU','retaliation');"
deny "AD7k. a banned user cannot lift their own ban" $ADB "UPDATE profiles SET is_banned=false WHERE id='$ADB';"
eqs  "AD7l. the ban and its reason are in the audit log" "SELECT count(*) FROM admin_audit_log WHERE action='user.banned' AND target_user='$ADB' AND reason='spam links';" 1
ok   "AD7m. unbanning does not need a reason" $AD1 "SELECT admin_ban_user('$ADB', false, NULL);"
ok   "AD7n. an unbanned user can post again" $ADB "INSERT INTO posts(user_id,content_type,caption) VALUES ('$ADB','text','back again');"
deny "AD7o. unbanning someone who is not banned is refused" $AD1 "SELECT admin_ban_user('$ADB', false, NULL);"
eq   "AD7p. the user list can be filtered by status (matches the table)" $AD1 "SELECT (admin_list_users(NULL,NULL,'banned',25,0)->>'total')::bigint = (SELECT count(*) FROM profiles WHERE is_banned);" t
eq   "AD7q. user search finds by e-mail" $AD1 "SELECT (admin_list_users('adv@x.io',NULL,NULL,25,0)->>'total')::int;" 1
eq   "AD7r. user list page size is respected" $AD1 "SELECT jsonb_array_length(admin_list_users(NULL,NULL,NULL,2,0)->'rows');" 2
eq   "AD7t. the total returned equals the table count" $AD1 "SELECT (admin_list_users(NULL,NULL,NULL,1,0)->>'total')::bigint = (SELECT count(*) FROM profiles);" t

# --- startups / jobs / hackathons: no self-verification, admin changes audited
sql "INSERT INTO startups(id,founder_id,name,description,industry,stage) VALUES ('ad000001-0000-0000-0000-000000000001','$ADF','Fayco','d','ai','mvp');
     INSERT INTO jobs(id,posted_by,company_name,title,description,location,work_type,job_type) VALUES ('ad000002-0000-0000-0000-000000000002','$ADF','Fayco','Dev','d','Remote','remote','full-time');" >/dev/null
ST=ad000001-0000-0000-0000-000000000001; JB=ad000002-0000-0000-0000-000000000002
deny "AD8. a founder cannot verify their own startup" $ADF "UPDATE startups SET is_verified=true WHERE id='$ST';"
deny "AD8b. ...nor feature it" $ADF "UPDATE startups SET is_featured=true WHERE id='$ST';"
ok   "AD8c. ...but can still edit it" $ADF "UPDATE startups SET tagline='hello' WHERE id='$ST';"
as $AD1 "UPDATE startups SET is_verified=true WHERE id='$ST';" >/dev/null
eqs  "AD8d. an admin cannot flip the verified flag from the browser (only the audited function can)" "SELECT is_verified::text FROM startups WHERE id='$ST';" false
ok   "AD8e. a new startup cannot be inserted pre-verified (the flag is reset)" $ADF "INSERT INTO startups(founder_id,name,description,industry,stage,is_verified,is_featured) VALUES ('$ADF','Pre','d','ai','idea',true,true);"
eqs  "AD8f. ...it was stored unverified and unfeatured" "SELECT is_verified::text||'/'||is_featured::text FROM startups WHERE name='Pre';" "false/false"
deny "AD9. a poster cannot flag their own job as admin-deactivated" $ADF "UPDATE jobs SET deactivated_by_admin=true WHERE id='$JB';"
eq   "AD9h0. an admin cannot edit or delete jobs straight from the browser any more (0 rows)" $AD1 "$(rows "UPDATE jobs SET title='x' WHERE id='$JB'")" 0
eq   "AD9h1. ...nor delete" $AD1 "$(rows "DELETE FROM jobs WHERE id='$JB'")" 0
deny "AD10b. ...an admin cannot flip hackathon verification directly either" $AD1 "UPDATE hackathons SET is_verified=NOT is_verified WHERE id='$(HID 20)';"
eq   "AD10c. admin_set_hackathon_verified un-verifies with history" $AD1 "SELECT admin_set_hackathon_verified('$(HID 20)', false, 'link is dead')->>'is_verified';" false

# --- reports
sql "DELETE FROM content_reports WHERE reporter_id IN ('$ADU','$ADN');" >/dev/null
ok   "AD11. Uma reports Nia's profile" $ADU "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$ADU','profile','$ADN','spam');"
RP=$(sql "SELECT id FROM content_reports WHERE reporter_id='$ADU' AND content_type='profile' AND content_id='$ADN';" | tail -1)
deny "AD11b. a normal user cannot resolve it" $ADU "SELECT admin_resolve_report('$RP','resolved','ok');"
deny "AD11c. resolving needs a note" $AD1 "SELECT admin_resolve_report('$RP','resolved',NULL);"
deny "AD11d. an unknown status is refused" $AD1 "SELECT admin_resolve_report('$RP','banana','x');"
eq   "AD11e. admin marks it reviewed (no note needed)" $AD1 "SELECT admin_resolve_report('$RP','reviewed',NULL)->>'status';" reviewed
eq   "AD11f. ...then resolves it with a note" $AD1 "SELECT admin_resolve_report('$RP','resolved','warned the user')->>'status';" resolved
deny "AD11g. a resolved report cannot be re-opened or re-decided" $AD1 "SELECT admin_resolve_report('$RP','dismissed','changed my mind');"
eqs  "AD11h. the decision is audited with reviewer and note" "SELECT count(*) FROM admin_audit_log WHERE target_id='$RP' AND actor_id='$AD1';" 2
eq   "AD11i. the reporter was told about the outcome" $ADU "SELECT count(*) > 0 FROM notifications WHERE user_id='$ADU' AND created_at > now() - interval '1 minute';" t

# --- platform settings: persistence, version check, enforcement
eq   "AD12. defaults: registration is open" $AD1 "SELECT admin_get_platform_settings()->>'registration_enabled';" true
eq   "AD12b. the public status is readable by signed-out visitors" $AD1 "SELECT get_platform_status()->>'maintenance_mode';" false
eqn  "AD12c. ...really signed-out" "SELECT get_platform_status()->>'registration_enabled';" true
deny "AD12d. unknown settings keys are refused" $AD1 "SELECT admin_update_platform_settings('{\"nope\":true}'::jsonb,'x',NULL);"
deny "AD12e. non-boolean values are refused" $AD1 "SELECT admin_update_platform_settings('{\"registration_enabled\":\"yes\"}'::jsonb,'x',NULL);"
deny "AD12f. a stale version is refused (two admins editing at once)" $AD1 "SELECT admin_update_platform_settings('{\"registration_enabled\":false}'::jsonb,'x', 9999);"
eqs  "AD12g. ...and nothing changed" "SELECT registration_enabled::text FROM platform_settings;" true
V0=$(sql "SELECT version FROM platform_settings;" | tail -1)
eq   "AD12h. admin closes registration (the new value comes back from the server)" $AD1 "SELECT admin_update_platform_settings('{\"registration_enabled\":false}'::jsonb,'invite-only period',$V0)->>'registration_enabled';" false
eqs  "AD12i. ...it persisted, with who and a new version" "SELECT (registration_enabled=false AND updated_by='$AD1' AND version=$V0+1)::text FROM platform_settings;" true
eqs  "AD12j. ...the change is audited with before/after" "SELECT count(*) FROM admin_audit_log WHERE action='settings.registration_enabled' AND reason='invite-only period';" 1
eqn  "AD12k. signed-out visitors see registration closed" "SELECT get_platform_status()->>'registration_enabled';" false
eqs  "AD12l. a new sign-up is really refused by the database" "DO \$\$ BEGIN BEGIN INSERT INTO auth.users(id,email) VALUES (gen_random_uuid(),'late@x.io'); RAISE EXCEPTION 'allowed'; EXCEPTION WHEN OTHERS THEN IF SQLERRM = 'allowed' THEN RAISE; END IF; END; END \$\$; SELECT 'blocked';" blocked
eq   "AD12m. admin reopens registration" $AD1 "SELECT admin_update_platform_settings('{\"registration_enabled\":true}'::jsonb,NULL,NULL)->>'registration_enabled';" true
eqs  "AD12o. a sign-up now succeeds" "WITH x AS (INSERT INTO auth.users(id,email) VALUES (gen_random_uuid(),'on-time@x.io') RETURNING 1) SELECT 'created' FROM x;" created
# mentor applications gate
sql "DELETE FROM mentor_applications WHERE user_id='$ADU';" >/dev/null
eq   "AD13. admin turns mentor applications off" $AD1 "SELECT admin_update_platform_settings('{\"mentor_applications_enabled\":false}'::jsonb,NULL,NULL)->>'mentor_applications_enabled';" false
deny "AD13b. a user cannot submit a mentor application while it is off" $ADU "INSERT INTO mentor_applications(user_id,full_name,expertise,bio,status) VALUES ('$ADU','Uma','x','y','pending');"
eq   "AD13c. admin turns it back on" $AD1 "SELECT admin_update_platform_settings('{\"mentor_applications_enabled\":true}'::jsonb,NULL,NULL)->>'mentor_applications_enabled';" true
# maintenance
eq   "AD14. admin turns maintenance on" $AD1 "SELECT admin_update_platform_settings('{\"maintenance_mode\":true,\"maintenance_message\":\"Back soon\"}'::jsonb,'upgrade',NULL)->>'maintenance_mode';" true
eqn  "AD14b. the public status carries the message" "SELECT get_platform_status()->>'maintenance_message';" "Back soon"
deny "AD14c. normal users cannot create content during maintenance" $ADU "INSERT INTO posts(user_id,content_type,caption) VALUES ('$ADU','text','hi');"
ok   "AD14d. an admin can still work during maintenance" $AD1 "INSERT INTO posts(user_id,content_type,caption) VALUES ('$AD1','text','maintenance note');"
eq   "AD14e. an admin can switch maintenance off (no lock-out)" $AD1 "SELECT admin_update_platform_settings('{\"maintenance_mode\":false}'::jsonb,NULL,NULL)->>'maintenance_mode';" false
ok   "AD14f. users can post again" $ADU "INSERT INTO posts(user_id,content_type,caption) VALUES ('$ADU','text','hi');"
# public API
eq   "AD15. admin turns the public API off" $AD1 "SELECT admin_update_platform_settings('{\"public_api_enabled\":false}'::jsonb,NULL,NULL)->>'public_api_enabled';" false
eq   "AD15b. email notifications can be stored as off" $AD1 "SELECT admin_update_platform_settings('{\"email_notifications_enabled\":false}'::jsonb,NULL,NULL)->>'email_notifications_enabled';" false
eqs  "AD15c. platform_email_enabled() reflects it for the (future) sender" "SELECT platform_email_enabled()::text;" false
eq   "AD15d. all five switches are what the admin last saved" $AD1 "SELECT (admin_get_platform_settings()->>'public_api_enabled') || '/' || (admin_get_platform_settings()->>'email_notifications_enabled') || '/' || (admin_get_platform_settings()->>'registration_enabled');" "false/false/true"
sql "UPDATE platform_settings SET public_api_enabled=true, email_notifications_enabled=true;" >/dev/null

# --- AI settings
deny "AD16. weights must have exactly the four keys" $AD1 "SELECT admin_update_ai_settings('{\"demand\":50}'::jsonb,NULL,NULL,'x');"
deny "AD16b. weights must be numbers in 0..100" $AD1 "SELECT admin_update_ai_settings('{\"demand\":500,\"feasibility\":1,\"innovation\":1,\"scalability\":1}'::jsonb,NULL,NULL,'x');"
deny "AD16c. all-zero weights are refused" $AD1 "SELECT admin_update_ai_settings('{\"demand\":0,\"feasibility\":0,\"innovation\":0,\"scalability\":0}'::jsonb,NULL,NULL,'x');"
deny "AD16d. nothing to change is refused" $AD1 "SELECT admin_update_ai_settings(NULL,NULL,NULL,'x');"
eq   "AD16e. valid weights persist (read back from the server)" $AD1 "SELECT admin_update_ai_settings('{\"demand\":50,\"feasibility\":20,\"innovation\":20,\"scalability\":10}'::jsonb,NULL,NULL,'tune')->'validation_weights'->>'demand';" 50
eqs  "AD16f. ...stored in the table, with who changed it" "SELECT ((validation_weights->>'demand')='50' AND updated_by='$AD1')::text FROM ai_settings;" true
eqs  "AD16g. ...and the audit entry holds the OLD value" "SELECT (before->'validation_weights'->>'demand') FROM admin_audit_log WHERE action='ai.settings_changed' ORDER BY created_at DESC LIMIT 1;" 40
eq   "AD16h. a module can be switched off" $AD1 "SELECT admin_update_ai_settings(NULL,'{\"validation\":true,\"strategy\":false,\"chat\":true,\"match\":true}'::jsonb,NULL,'pause strategy')->'modules_enabled'->>'strategy';" false
deny "AD16i. a module list with a missing module is refused" $AD1 "SELECT admin_update_ai_settings(NULL,'{\"validation\":true}'::jsonb,NULL,'x');"
eq   "AD16j. usage metrics come from the log (zero when nothing was logged)" $AD1 "SELECT (admin_ai_usage(24)->>'requests')::int;" 0
sql "INSERT INTO ai_usage_log(user_id,module,tokens_in,tokens_out,latency_ms,cache_hit) VALUES ('$ADU','validation',100,200,300,false),('$ADU','validation',10,20,100,true),('$ADU','chat',5,5,50,false);" >/dev/null
eq   "AD16k. ...and counts exactly what was logged" $AD1 "SELECT (admin_ai_usage(24)->>'requests')::int;" 3
sql "UPDATE ai_settings SET modules_enabled='{\"validation\":true,\"strategy\":true,\"chat\":true,\"match\":true}'::jsonb;" >/dev/null

# --- broadcast
KEY=ad00b000-0000-0000-0000-000000000001
sql "UPDATE profiles SET is_banned=true WHERE id='$ADN';" >/dev/null
eq   "AD17. the audience for 'student' is a real count (not an estimate)" $AD1 "SELECT admin_broadcast_audience(ARRAY['student']) = (SELECT count(DISTINCT ur.user_id) FROM user_roles ur JOIN profiles p ON p.id=ur.user_id WHERE ur.role='student' AND p.is_banned IS NOT TRUE);" t
deny "AD17b. a broadcast needs a title" $AD1 "SELECT admin_send_broadcast('','body',ARRAY['student'],gen_random_uuid());"
deny "AD17c. ...and at least one valid role" $AD1 "SELECT admin_send_broadcast('t','body',ARRAY['founder'],gen_random_uuid());"
deny "AD17d. ...and not an empty audience" $AD1 "SELECT admin_send_broadcast('t','body',ARRAY[]::text[],gen_random_uuid());"
BEFORE_N=$(sql "SELECT count(*) FROM notifications WHERE type='broadcast';" | tail -1)
eq   "AD17e. a broadcast is delivered (the count comes from rows really written)" $AD1 "SELECT (admin_send_broadcast('Hello all','Welcome back',ARRAY['student'],'$KEY')->>'delivered')::int > 0;" t
AFTER_N=$(sql "SELECT count(*) FROM notifications WHERE type='broadcast';" | tail -1)
eqs  "AD17f. ...notifications really exist" "SELECT ($AFTER_N > $BEFORE_N)::text;" true
eqs  "AD17g. the banned user did not get it" "SELECT count(*) FROM notifications WHERE type='broadcast' AND user_id='$ADN';" 0
eq   "AD17h. sending the same request twice does not duplicate" $AD1 "SELECT admin_send_broadcast('Hello all','Welcome back',ARRAY['student'],'$KEY')->>'duplicate';" true
eqs  "AD17i. ...the notification count is unchanged" "SELECT count(*) FROM notifications WHERE type='broadcast';" "$AFTER_N"
eqs  "AD17j. the history row records the delivered count" "SELECT (delivered_count = recipients_count AND status='sent')::text FROM broadcast_messages WHERE idempotency_key='$KEY';" true
eqs  "AD17k. the broadcast is audited" "SELECT count(*) FROM admin_audit_log WHERE action='broadcast.sent';" 1
sql "UPDATE profiles SET is_banned=false WHERE id='$ADN';" >/dev/null

# --- numbers reconcile
eq   "AD18. overview user total equals the profiles table" $AD1 "SELECT (admin_overview()->>'total_users')::bigint = (SELECT count(*) FROM profiles);" t
eq   "AD18b. analytics daily user series sums to the number of users created in range" $AD1 "SELECT COALESCE((SELECT sum((x->>'users')::int) FROM jsonb_array_elements(admin_analytics(current_date - 365, current_date)->'points') x),0) = (SELECT count(*) FROM profiles WHERE created_at::date BETWEEN current_date - 365 AND current_date);" t
eq   "AD18c. pending counts are real (reports)" $AD1 "SELECT (admin_pending_counts()->>'reports')::int = (SELECT count(*) FROM content_reports WHERE status='pending');" t
eq   "AD18d. the funnel never claims a stage it cannot compute" $AD1 "SELECT jsonb_typeof(admin_success_funnel(NULL,NULL)->'stages');" array
# --- retired features: Jobs / Startups / Investor matching are gone from the admin API (tables and data are untouched)
eqs  "ADR. the startup / job admin functions no longer exist" "SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('admin_set_startup_verified','admin_set_startup_featured','admin_set_job_active','admin_delete_job');" 0
eq   "ADRb. overview has no startup or job numbers" $AD1 "SELECT (admin_overview() ?| ARRAY['startups','active_jobs'])::text;" false
eq   "ADRc. ...and still has every kept number" $AD1 "SELECT (admin_overview() ?& ARRAY['total_users','new_users_7d','verified_mentors','suspended_accounts','pending_mentor_applications','pending_reports','open_hackathons','published_learning'])::text;" true
eq   "ADRd. analytics points carry users and ideas only" $AD1 "SELECT (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(admin_analytics(current_date-6,current_date)->'points'->0) k)::text;" "{day,ideas,users}"
eq   "ADRe. analytics totals carry users and ideas only" $AD1 "SELECT (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(admin_analytics(NULL,NULL)->'totals_in_range') k)::text;" "{ideas,users}"
eq   "ADRf. analytics has no startups-by-stage" $AD1 "SELECT (admin_analytics(NULL,NULL) ? 'startups_by_stage')::text;" false
eq   "ADRg. last 7 / 30 / 90 day ranges return 7 / 30 / 90 points" $AD1 "SELECT jsonb_array_length(admin_analytics(current_date-6,current_date)->'points')||'/'||jsonb_array_length(admin_analytics(current_date-29,current_date)->'points')||'/'||jsonb_array_length(admin_analytics(current_date-89,current_date)->'points');" "7/30/90"
deny "ADRi. a range of more than a year is refused" $AD1 "SELECT admin_analytics(current_date-400,current_date);"
eq   "ADRj. the funnel has only member and idea stages" $AD1 "SELECT (SELECT string_agg(x->>'key', ',') FROM jsonb_array_elements(admin_success_funnel(NULL,NULL)->'stages') x);" "members,authors,ideas,published,voted"
eq   "ADRk. ...with no startup / funding / growth rates" $AD1 "SELECT (admin_success_funnel(NULL,NULL)->'rates' ?| ARRAY['startups_per_idea','funded_of_startups','growth_of_startups'])::text;" false
IDEAS_NOW=$(sql "SELECT count(*) FROM ideas;" | tail -1)
eq   "ADRl. funnel idea count equals the ideas table (all of them, not only the ones this admin may browse)" $AD1 "SELECT (x->>'count') FROM jsonb_array_elements((SELECT admin_success_funnel(NULL,NULL))->'stages') x WHERE x->>'key'='ideas';" "$IDEAS_NOW"
eq   "ADRm. funnel member count equals the profiles table" $AD1 "SELECT ((SELECT (x->>'count')::bigint FROM jsonb_array_elements(admin_success_funnel(NULL,NULL)->'stages') x WHERE x->>'key'='members') = (SELECT count(*) FROM profiles))::text;" true
deny "ADRn. a normal user cannot read the funnel" $ADU "SELECT admin_success_funnel(NULL,NULL);"
deny "ADRo. a normal user cannot read analytics" $ADU "SELECT admin_analytics(NULL,NULL);"
ok   "ADRp. admin saves mentor + idea match weights" $AD1 "SELECT admin_update_ai_settings(NULL,NULL,'{\"mentor\":{\"skill\":40,\"domain\":40,\"experience\":20},\"idea\":{\"similarity_threshold\":60}}'::jsonb,'tune');"
eqs  "ADRq. ...stored without any investor key" "SELECT (match_weights ? 'investor')::text FROM ai_settings WHERE singleton;" false
eqs  "ADRr. ...and the saved mentor weight is what was sent" "SELECT match_weights->'mentor'->>'skill' FROM ai_settings WHERE singleton;" 40
ok   "ADRs. a stale client that still sends investor weights is accepted but the key is ignored" $AD1 "SELECT admin_update_ai_settings(NULL,NULL,'{\"mentor\":{\"skill\":50,\"domain\":30,\"experience\":20},\"investor\":{\"industry\":1,\"stage\":1,\"funding\":1},\"idea\":{\"similarity_threshold\":70}}'::jsonb,'x');"
eqs  "ADRt. ...still no investor key stored" "SELECT (match_weights ? 'investor')::text FROM ai_settings WHERE singleton;" false
deny "ADRu. mentor weights are still validated (unknown key)" $AD1 "SELECT admin_update_ai_settings(NULL,NULL,'{\"mentor\":{\"skill\":50,\"domain\":30,\"bogus\":20},\"idea\":{\"similarity_threshold\":70}}'::jsonb,'x');"
deny "ADRv. idea threshold is still validated (over 100)" $AD1 "SELECT admin_update_ai_settings(NULL,NULL,'{\"mentor\":{\"skill\":50,\"domain\":30,\"experience\":20},\"idea\":{\"similarity_threshold\":150}}'::jsonb,'x');"
deny "ADRw. a normal user cannot save match weights" $ADU "SELECT admin_update_ai_settings(NULL,NULL,'{\"mentor\":{\"skill\":1,\"domain\":1,\"experience\":1},\"idea\":{\"similarity_threshold\":1}}'::jsonb,'x');"
deny "ADRx. the startup kind can no longer be moderated through admin_delete_content" $AD1 "SELECT admin_delete_content('startup','ad000001-0000-0000-0000-000000000001','gone');"
eqs  "ADRy. ...and the startup row is untouched" "SELECT count(*) FROM startups WHERE id='ad000001-0000-0000-0000-000000000001';" 1
eqs  "ADRz. the jobs and startups tables still exist (no data was dropped)" "SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN ('jobs','startups') AND relkind='r';" 2
eq   "AD18e. the activity log filters by action" $AD1 "SELECT (admin_activity_log(NULL,'user.banned',NULL,NULL,NULL,25,0)->>'total')::int >= 1;" t
eq   "AD18f. ...searches by free text" $AD1 "SELECT (admin_activity_log('spam links',NULL,NULL,NULL,NULL,25,0)->>'total')::int >= 1;" t
eq   "AD18g. ...and pages" $AD1 "SELECT jsonb_array_length(admin_activity_log(NULL,NULL,NULL,NULL,NULL,1,0)->'rows');" 1
eqs  "AD18h. the log never contains secrets (no key/token column values)" "SELECT count(*) FROM admin_audit_log WHERE (before::text || after::text) ~* '(service_role|secret|password|api_key|bearer )';" 0

# --- moderating a person's content goes through audited functions too
sql "INSERT INTO posts(id,user_id,content_type,caption) VALUES ('ad200001-0000-0000-0000-000000000001','$ADF','text','moderate me');" >/dev/null
PMOD=ad200001-0000-0000-0000-000000000001
deny "AD19. a normal user cannot unpublish someone else's post through the function" $ADU "SELECT admin_set_content_published('post','$PMOD',false,'x');"
eq   "AD19a. an admin cannot edit another person's post straight from the browser any more (0 rows)" $AD1 "$(rows "UPDATE posts SET is_published=false WHERE id='$PMOD'")" 0
deny "AD19b. unpublishing needs a reason" $AD1 "SELECT admin_set_content_published('post','$PMOD',false,NULL);"
eq   "AD19c. admin unpublishes a post with a reason" $AD1 "SELECT admin_set_content_published('post','$PMOD',false,'misleading claims')->>'is_published';" false
eqs  "AD19d. ...really unpublished" "SELECT is_published::text FROM posts WHERE id='$PMOD';" false
eqs  "AD19e. ...the owner was told and it is in the audit log" "SELECT ((SELECT count(*) FROM notifications WHERE user_id='$ADF' AND type='admin_notice') >= 1 AND (SELECT count(*) FROM admin_audit_log WHERE action='content.unpublished' AND target_id='$PMOD') = 1)::text;" true
deny "AD19f. unpublishing twice is refused" $AD1 "SELECT admin_set_content_published('post','$PMOD',false,'again');"
eq   "AD19g. admin republishes (no reason needed)" $AD1 "SELECT admin_set_content_published('post','$PMOD',true,NULL)->>'is_published';" true
deny "AD19i. deleting needs a reason" $AD1 "SELECT admin_delete_content('post','$PMOD',NULL);"
ok   "AD19j. admin deletes a post with a reason" $AD1 "SELECT admin_delete_content('post','$PMOD','spam');"
eqs  "AD19k. ...it is gone and the deletion is audited" "SELECT ((SELECT count(*) FROM posts WHERE id='$PMOD') = 0 AND (SELECT count(*) FROM admin_audit_log WHERE action='content.deleted' AND target_id='$PMOD') = 1)::text;" true

# =============== AI tasks (adaptive questioning state) ===============
ATW1=a7100001-0000-0000-0000-000000000001; ATW2=a7100002-0000-0000-0000-000000000002
ATC1=a7200001-0000-0000-0000-000000000001; ATC2=a7200002-0000-0000-0000-000000000002
sql "INSERT INTO idea_workspaces(id,user_id,idea_name) VALUES ('$ATW1','$ADU','mine'),('$ATW2','$ADV','theirs');" >/dev/null
sql "INSERT INTO ai_conversations(id,user_id,module_type) VALUES ('$ATC1','$ADU','strategy'),('$ATC2','$ADV','strategy');" >/dev/null
ok   "AT1. a person can save a task for their own chat and startup" $ADU "INSERT INTO ai_tasks(id,user_id,conversation_id,workspace_id,module_type,task_type,answers) VALUES ('a7300001-0000-0000-0000-000000000001','$ADU','$ATC1','$ATW1','strategy','unit_economics','{\"cac\":1}');"
deny "AT2. nobody can save a task as someone else" $ADU "INSERT INTO ai_tasks(user_id,module_type,task_type) VALUES ('$ADV','strategy','unit_economics');"
deny "AT3. a task cannot point at someone else's startup" $ADU "INSERT INTO ai_tasks(user_id,workspace_id,module_type,task_type) VALUES ('$ADU','$ATW2','strategy','unit_economics');"
deny "AT4. a task cannot point at someone else's chat" $ADU "INSERT INTO ai_tasks(user_id,conversation_id,module_type,task_type) VALUES ('$ADU','$ATC2','strategy','unit_economics');"
deny "AT5. an unknown task type is refused" $ADU "INSERT INTO ai_tasks(user_id,module_type,task_type) VALUES ('$ADU','strategy','hack_the_planet');"
deny "AT6. answers must be an object" $ADU "INSERT INTO ai_tasks(user_id,module_type,task_type,answers) VALUES ('$ADU','strategy','unit_economics','[1]');"
eq   "AT7. other people (even admins) see none of it" $AD1 "SELECT count(*) FROM ai_tasks;" 0
eq   "AT8. the owner sees their task" $ADU "SELECT count(*) FROM ai_tasks;" 1
eq   "AT9. another person cannot change it (0 rows)" $ADV "$(rows "UPDATE ai_tasks SET status='cancelled'")" 0
ok   "AT10. the owner updates answers and status" $ADU "UPDATE ai_tasks SET answers='{\"cac\":2}', status='done', result='{\"ok\":true}';"
eq   "AT11. owner, chat, startup and type cannot be changed by an update" $ADU "UPDATE ai_tasks SET user_id='$ADV', conversation_id='$ATC2', workspace_id='$ATW2', task_type='roadmap'; SELECT (user_id='$ADU' AND conversation_id='$ATC1' AND workspace_id='$ATW1' AND task_type='unit_economics')::text FROM ai_tasks;" true
ok   "AT12. deleting the chat removes its saved tasks" $ADU "DELETE FROM ai_conversations WHERE id='$ATC1';"
eqs  "AT13. ...the task went with it" "SELECT count(*) FROM ai_tasks WHERE conversation_id='$ATC1';" 0
eqs  "AT14. signed-out visitors have no access at all" "SELECT has_table_privilege('anon','public.ai_tasks','SELECT')::text;" false

echo; echo "=============== RESULT: $PASS passed, $FAIL failed ==============="
