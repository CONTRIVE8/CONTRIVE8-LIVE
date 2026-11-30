#!/bin/bash
# Auth recovery (ensure_my_account), Idea Explorer history (idea_explorations) and the hackathon date repair, at the database level.
# Runs after run_all.sh has built the database.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"
DB="${TEST_DB:-msgtest}"
C=81000000-0000-0000-0000-000000000005; A=81000000-0000-0000-0000-000000000001; B=81000000-0000-0000-0000-000000000002; N=81000000-0000-0000-0000-000000000003; M=81000000-0000-0000-0000-000000000004
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
deny() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-90))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }

for f in 20261023100000_ensure_my_account 20261024100000_idea_explorations 20261025100000_shared_reels_in_messages; do for pass in 1 2; do echo "== $f (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/$f.sql" 2>&1 | grep -iv "notice\|^$" || true; done; done
$PSQL -d "$DB" -q -c "GRANT SELECT, INSERT, DELETE ON public.idea_explorations TO authenticated" >/dev/null 2>&1 # harness-wide grant parity; the migration's own grant is what production uses
sql "TRUNCATE public.user_roles; DELETE FROM public.idea_explorations; DELETE FROM public.idea_workspaces; TRUNCATE auth.users CASCADE;
 INSERT INTO auth.users(id,email) VALUES ('$A','a@x.io'),('$B','b@x.io'),('$N','n@x.io'),('$M','m@x.io'),('$C','c@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$A','Ann','ann'),('$B','Bob','bob'),('$C','Cy','cy');
 INSERT INTO public.user_roles(user_id,role) VALUES ('$A','student'),('$B','student'),('$M','mentor'),('$C','student');" >/dev/null

echo "=== T1. ensure_my_account: a signed-in user with no profile / role is completed, nothing else is touched ==="
eqs "N starts with no profile" "SELECT count(*)::text FROM public.profiles WHERE id='$N';" 0
ok   "N completes their own account" $N "SELECT public.ensure_my_account();"
eqs "profile row created" "SELECT count(*)::text FROM public.profiles WHERE id='$N';" 1
eqs "private contact row created" "SELECT count(*)::text FROM public.profile_private WHERE id='$N';" 1
eqs "default role is the everyday student role only" "SELECT string_agg(role::text,',') FROM public.user_roles WHERE user_id='$N';" student
ok   "calling it again is harmless" $N "SELECT public.ensure_my_account();"
eqs "...and creates no duplicates" "SELECT (SELECT count(*) FROM public.profiles WHERE id='$N')||'/'||(SELECT count(*) FROM public.user_roles WHERE user_id='$N');" "1/1"
sql "UPDATE public.profiles SET full_name='Ann Changed' WHERE id='$A';" >/dev/null
ok   "an existing user calling it keeps their profile" $A "SELECT public.ensure_my_account();"
eqs "...unchanged" "SELECT full_name FROM public.profiles WHERE id='$A';" "Ann Changed"
ok   "a mentor with a profile-less account row is repaired" $M "SELECT public.ensure_my_account();"
eqs "...and keeps the mentor role, with no student role added" "SELECT string_agg(role::text,',' ORDER BY role::text) FROM public.user_roles WHERE user_id='$M';" mentor
eqs "another user's data is not touched" "SELECT count(*)::text FROM public.profile_private WHERE id='$B';" 0
r=$(anon "SELECT public.ensure_my_account();"); if echo "$r" | grep -qi "error"; then echo "PASS  signed-out caller is blocked"; PASS=$((PASS+1)); else echo "FAIL  signed-out caller allowed -> $r"; FAIL=$((FAIL+1)); fi
deny "a client cannot pass someone else's id" $A "SELECT public.ensure_my_account('$B');"

echo "=== T2. Idea Explorer history: own rows only, owner comes from auth ==="
X1=82000000-0000-0000-0000-000000000001
ok   "A saves an exploration (user_id not supplied)" $A "INSERT INTO idea_explorations(id,original_input,title,analysis,exploration_type) VALUES ('$X1','Housing app','Housing app','{\"problem_space\":[\"x\"]}','Why unsolved?');"
eqs "the owner defaulted to A" "SELECT user_id::text FROM public.idea_explorations WHERE id='$X1';" "$A"
deny "A cannot insert a row owned by B" $A "INSERT INTO idea_explorations(user_id,original_input,title,analysis) VALUES ('$B','x','x','{}');"
eq   "A reads own history" $A "SELECT count(*) FROM idea_explorations;" 1
eq   "B cannot read A's history" $B "SELECT count(*) FROM idea_explorations;" 0
eq   "B's delete of A's row removes nothing" $B "WITH d AS (DELETE FROM idea_explorations WHERE id='$X1' RETURNING 1) SELECT count(*) FROM d;" 0
eqs  "A's row is still there" "SELECT count(*)::text FROM public.idea_explorations;" 1
eq   "B cannot rewrite A's stored result" $B "WITH u AS (UPDATE idea_explorations SET title='hacked' WHERE id='$X1' RETURNING 1) SELECT count(*) FROM u;" 0
eq   "even A cannot edit a stored result (no UPDATE policy)" $A "WITH u AS (UPDATE idea_explorations SET analysis='{\"a\":1}' WHERE id='$X1' RETURNING 1) SELECT count(*) FROM u;" 0
deny "analysis must be an object" $A "INSERT INTO idea_explorations(original_input,title,analysis) VALUES ('x','x','[1]');"
deny "an empty input is rejected" $A "INSERT INTO idea_explorations(original_input,title,analysis) VALUES ('','x','{}');"
deny "an oversized input is rejected" $A "INSERT INTO idea_explorations(original_input,title,analysis) VALUES (repeat('x',5001),'x','{}');"
r=$(anon "SELECT count(*) FROM idea_explorations;"); if echo "$r" | grep -qi "error\|permission"; then echo "PASS  signed-out caller cannot read history"; PASS=$((PASS+1)); else echo "FAIL  signed-out read -> $r"; FAIL=$((FAIL+1)); fi
sql "INSERT INTO public.idea_workspaces(user_id,idea_name) VALUES ('$A','My real idea');" >/dev/null
ok   "A deletes a history entry" $A "DELETE FROM idea_explorations WHERE id='$X1';"
eqs  "history is empty" "SELECT count(*)::text FROM public.idea_explorations;" 0
eqs  "...and My Ideas is untouched" "SELECT count(*)::text FROM public.idea_workspaces WHERE user_id='$A';" 1
ok   "A saves two more, then clears only their own history" $A "INSERT INTO idea_explorations(original_input,title,analysis) VALUES ('1','1','{}'),('2','2','{}');"
ok   "B saves one" $B "INSERT INTO idea_explorations(original_input,title,analysis) VALUES ('b','b','{}');"
ok   "A clears history" $A "DELETE FROM idea_explorations WHERE user_id='$A';"
eqs  "B's entry survives A's clear" "SELECT count(*)::text FROM public.idea_explorations WHERE user_id='$B';" 1

echo "=== T3. hackathon date repair: only HackerEarth rows with invented dates are archived ==="
sql "ALTER TABLE public.hackathons ALTER COLUMN creator_id DROP NOT NULL;" >/dev/null
sql "DELETE FROM public.hackathons;
 INSERT INTO public.hackathons(id,creator_id,title,description,organizer,start_date,end_date,first_seen_at,source_slug,external_id,is_verified,status)
 VALUES ('83000000-0000-0000-0000-000000000001',NULL,'Invented dates','d','HE', now(), now()+interval '30 days', now(),'hackerearth','he1',true,'upcoming'),
        ('83000000-0000-0000-0000-000000000002',NULL,'Real dates','d','HE', now()+interval '40 days', now()+interval '42 days', now(),'hackerearth','he2',true,'upcoming'),
        ('83000000-0000-0000-0000-000000000003',NULL,'Devfolio event','d','DF', now(), now()+interval '30 days', now(),'devfolio','df1',true,'upcoming'),
        ('83000000-0000-0000-0000-000000000004','$A','Member event','d','me', now(), now()+interval '30 days', now(),'user',NULL,false,'upcoming');" >/dev/null
for pass in 1 2; do sql "$(cat "$MIG/20261023110000_archive_fabricated_hackathon_dates.sql")" >/dev/null; done
eqs "the HackerEarth row with invented dates is archived" "SELECT lifecycle FROM public.hackathons WHERE id='83000000-0000-0000-0000-000000000001';" archived
eqs "a HackerEarth row with real dates is kept" "SELECT lifecycle FROM public.hackathons WHERE id='83000000-0000-0000-0000-000000000002';" active
eqs "other sources are untouched" "SELECT lifecycle FROM public.hackathons WHERE id='83000000-0000-0000-0000-000000000003';" active
eqs "a member-created event is untouched" "SELECT lifecycle FROM public.hackathons WHERE id='83000000-0000-0000-0000-000000000004';" active
eqs "nothing was deleted" "SELECT count(*)::text FROM public.hackathons;" 4

echo "=== T4. SeedShorts shared as structured messages ==="
SP=84000000-0000-0000-0000-000000000001; SV=84000000-0000-0000-0000-000000000002; VP=84000000-0000-0000-0000-000000000003; TP=84000000-0000-0000-0000-000000000004
sql "DELETE FROM public.messages; DELETE FROM public.conversation_participants; DELETE FROM public.conversations; DELETE FROM public.connections;
 INSERT INTO public.connections(user_a,user_b) VALUES (LEAST('$A'::uuid,'$B'::uuid), GREATEST('$A'::uuid,'$B'::uuid));
 INSERT INTO public.shorts(id,creator_id,title,video_url,thumbnail_url,category,is_published,visibility) VALUES
   ('$SP','$A','Pitch in 60s','https://x/secret-video.mp4','https://x/t.jpg','tech',true,'public'),
   ('$SV','$A','Private reel','https://x/p.mp4',NULL,'tech',true,'private');
 INSERT INTO public.posts(id,user_id,content_type,caption,media_url,is_published,visibility) VALUES
   ('$VP','$A','video','A video post','https://x/v.mp4',true,'public'), ('$TP','$A','text','A text post',NULL,true,'public');" >/dev/null
ok   "A shares a public SeedShort with B" $A "SELECT share_to_connection('$B','Watch this','https://app/short/$SP',NULL,'$SP');"
eqs  "the message is structured: kind + original id" "SELECT shared_kind||'/'||shared_short_id FROM public.messages WHERE shared_kind IS NOT NULL;" "short/$SP"
eqs  "the text is the sender's note, not a bare URL" "SELECT content FROM public.messages WHERE shared_kind='short';" "Watch this"
ok   "a share with no note stores a plain label" $A "SELECT share_to_connection('$B',NULL,'https://app/short/$SP',NULL,'$SP');"
eqs  "...and no URL" "SELECT count(*)::text FROM public.messages WHERE content LIKE '%http%' AND shared_kind='short';" 0
eq   "B (recipient) can read the shared message" $B "SELECT count(*) FROM messages WHERE shared_kind='short';" 2
eq   "C (not in the chat) cannot read it" $C "SELECT count(*) FROM messages WHERE shared_kind='short';" 0
eq   "B resolves the reel card from the original" $B "SELECT title||'|'||creator_username FROM resolve_shared_reels(ARRAY['$SP']::uuid[], NULL);" "Pitch in 60s|ann"
eqs  "the resolver exposes no video address" "SELECT count(*)::text FROM information_schema.columns WHERE table_name='resolve_shared_reels' AND column_name='video_url';" 0
eq   "a private reel resolves to nothing for B" $B "SELECT count(*) FROM resolve_shared_reels(ARRAY['$SV']::uuid[], NULL);" 0
deny "B cannot share A's private reel (cannot see it)" $B "SELECT share_to_connection('$A',NULL,'x',NULL,'$SV');"
deny "a forged direct insert pointing at a reel the sender cannot see is rejected" $B "INSERT INTO messages(conversation_id,sender_id,content,shared_kind,shared_short_id) SELECT conversation_id,'$B','x','short','$SV' FROM messages WHERE shared_kind='short' LIMIT 1;"
deny "a message cannot reference both kinds" $A "INSERT INTO messages(conversation_id,sender_id,content,shared_kind,shared_short_id,shared_post_id) SELECT conversation_id,'$A','x','short','$SP','$VP' FROM messages WHERE shared_kind='short' LIMIT 1;"
deny "an unknown kind is rejected" $A "INSERT INTO messages(conversation_id,sender_id,content,shared_kind) SELECT conversation_id,'$A','x','evil' FROM messages WHERE shared_kind='short' LIMIT 1;"
ok   "a video post is shared as a reel too" $A "SELECT share_to_connection('$B',NULL,'https://app/post/$VP','$VP',NULL);"
eqs  "...as kind post" "SELECT shared_kind FROM public.messages WHERE shared_post_id='$VP';" post
ok   "a text post keeps the old text-with-link message" $A "SELECT share_to_connection('$B',NULL,'https://app/post/$TP','$TP',NULL);"
eqs  "...unstructured" "SELECT coalesce(shared_kind,'none')||'|'||content FROM public.messages WHERE content LIKE '%post/$TP%';" "none|📎 Shared: https://app/post/$TP"
eq   "B resolves the video-post card" $B "SELECT kind||'|'||title FROM resolve_shared_reels(NULL, ARRAY['$VP']::uuid[]);" "post|A video post"
eq   "a text post never resolves as a reel" $B "SELECT count(*) FROM resolve_shared_reels(NULL, ARRAY['$TP']::uuid[]);" 0
sql "UPDATE public.shorts SET visibility='private' WHERE id='$SP';" >/dev/null
eq   "once the original goes private, B's card has nothing to show" $B "SELECT count(*) FROM resolve_shared_reels(ARRAY['$SP']::uuid[], NULL);" 0
sql "UPDATE public.shorts SET visibility='public' WHERE id='$SP'; DELETE FROM public.shorts WHERE id='$SP';" >/dev/null
eqs  "deleting the original keeps the message (kind stays, id cleared)" "SELECT count(*)::text FROM public.messages WHERE shared_kind='short' AND shared_short_id IS NULL;" 2
eq   "...and it resolves to nothing: the chat shows 'unavailable'" $B "SELECT count(*) FROM resolve_shared_reels(ARRAY['$SP']::uuid[], NULL);" 0
r=$(anon "SELECT count(*) FROM resolve_shared_reels(ARRAY['$SP']::uuid[], NULL);"); if echo "$r" | grep -qi "error\|permission"; then echo "PASS  signed-out caller cannot resolve reels"; PASS=$((PASS+1)); else echo "FAIL  anon resolved -> $r"; FAIL=$((FAIL+1)); fi
eq   "the earlier plain-text messages are untouched" $B "SELECT count(*) FROM messages WHERE shared_kind IS NULL;" 1

echo "=== T-U. Unified likes / saves / comments (Home + SeedShorts) and Saved collections ==="
BASEMIG="$MIG/20260122034624_de94418b-c03f-428a-b74b-e9dec1d9068e.sql"
# the production counter triggers (the harness stubs do not carry them): taken from the real migration, not re-typed
awk '/CREATE OR REPLACE FUNCTION public.update_likes_count/{p=1} p{print} /EXECUTE FUNCTION public.update_comments_count\(\);/{if(p) exit}' "$BASEMIG" \
  | sed 's/^CREATE TRIGGER trigger_update_likes_count/DROP TRIGGER IF EXISTS trigger_update_likes_count ON public.likes; CREATE TRIGGER trigger_update_likes_count/; s/^CREATE TRIGGER trigger_update_comments_count/DROP TRIGGER IF EXISTS trigger_update_comments_count ON public.comments; CREATE TRIGGER trigger_update_comments_count/' > /tmp/counters.sql
$PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f /tmp/counters.sql 2>&1 | grep -iv "notice\|^$" || true
f=20261026100000_unified_content_activity
echo "== $f (pass 1)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/$f.sql" 2>&1 | grep -iv "notice\|^$" || true
S1=83000000-0000-0000-0000-000000000001; VP=83000000-0000-0000-0000-000000000002; IP=83000000-0000-0000-0000-000000000003
sql "DELETE FROM public.saved_collections; DELETE FROM public.saved_posts; DELETE FROM public.likes; DELETE FROM public.comments; DELETE FROM public.shorts; DELETE FROM public.posts;
 INSERT INTO public.shorts(id,creator_id,video_url,title,category) VALUES ('$S1','$A','v','A real short','tech');
 INSERT INTO public.posts(id,user_id,content_type,media_url,caption) VALUES ('$VP','$A','video','v','A video post'),('$IP','$A','image','i','An image post');" >/dev/null
# seed the OLD broken state: video-post interactions filed under 'short' (triggers off so the new safety net does not fix them on the way in)
sql "ALTER TABLE public.likes DISABLE TRIGGER trg_normalize_target; ALTER TABLE public.saved_posts DISABLE TRIGGER trg_normalize_target; ALTER TABLE public.comments DISABLE TRIGGER trg_normalize_target;
 INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$B','short','$VP'),('$A','short','$VP'),('$A','post','$VP');
 INSERT INTO public.saved_posts(user_id,target_type,target_id) VALUES ('$B','short','$VP'),('$A','short','$VP'),('$A','post','$VP');
 INSERT INTO public.comments(user_id,target_type,target_id,content) VALUES ('$B','short','$VP','nice');
 UPDATE public.posts SET likes_count=0, comments_count=0 WHERE id='$VP';
 ALTER TABLE public.likes ENABLE TRIGGER trg_normalize_target; ALTER TABLE public.saved_posts ENABLE TRIGGER trg_normalize_target; ALTER TABLE public.comments ENABLE TRIGGER trg_normalize_target;" >/dev/null
for pass in 2 3; do echo "== $f (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/$f.sql" 2>&1 | grep -iv "notice\|^$" || true; done
eqs "no like of a video post is left filed as 'short'" "SELECT count(*)::text FROM public.likes WHERE target_type='short' AND target_id='$VP';" 0
eqs "B's like moved to the post (Home now sees it)" "SELECT count(*)::text FROM public.likes WHERE user_id='$B' AND target_type='post' AND target_id='$VP';" 1
eqs "A's duplicate like was dropped, A still has exactly one" "SELECT count(*)::text FROM public.likes WHERE user_id='$A' AND target_id='$VP';" 1
eqs "the post's like counter matches the likes (2)" "SELECT likes_count::text FROM public.posts WHERE id='$VP';" 2
eqs "B's save moved to the post (Saved + Home see it)" "SELECT count(*)::text FROM public.saved_posts WHERE user_id='$B' AND target_type='post' AND target_id='$VP';" 1
eqs "A's duplicate save was dropped, A still has one" "SELECT count(*)::text FROM public.saved_posts WHERE user_id='$A' AND target_id='$VP';" 1
eqs "the comment moved to the post and its counter is right" "SELECT (SELECT count(*) FROM public.comments WHERE target_type='post' AND target_id='$VP')||'/'||(SELECT comments_count FROM public.posts WHERE id='$VP');" "1/1"

echo "--- new interactions are filed under the real type, whatever the client sends ---"
ok   "B likes the IMAGE post but the client says 'short'" $B "INSERT INTO likes(user_id,target_type,target_id) VALUES ('$B','short','$IP');"
eqs "...stored as 'post'" "SELECT target_type FROM public.likes WHERE user_id='$B' AND target_id='$IP';" post
eqs "...and the post's counter went up (Home and SeedShorts show the same number)" "SELECT likes_count::text FROM public.posts WHERE id='$IP';" 1
ok   "B likes the real short" $B "INSERT INTO likes(user_id,target_type,target_id) VALUES ('$B','short','$S1');"
eqs "a real short stays a 'short' and counts on the short" "SELECT (SELECT target_type FROM public.likes WHERE user_id='$B' AND target_id='$S1')||'/'||(SELECT likes_count FROM public.shorts WHERE id='$S1');" "short/1"
ok   "B saves the video post from SeedShorts (client says 'short')" $B "INSERT INTO saved_posts(user_id,target_type,target_id) VALUES ('$B','short','$IP');"
eqs "...it is filed as the post, the same record Home reads" "SELECT target_type FROM public.saved_posts WHERE user_id='$B' AND target_id='$IP';" post
deny "a second like of the same thing (even via the wrong type) is refused" $B "INSERT INTO likes(user_id,target_type,target_id) VALUES ('$B','short','$IP');"
deny "a second save of the same thing is refused" $B "INSERT INTO saved_posts(user_id,target_type,target_id) VALUES ('$B','post','$IP');"
ok   "B unlikes it" $B "DELETE FROM likes WHERE user_id='$B' AND target_type='post' AND target_id='$IP';"
eqs "...the counter went back down" "SELECT likes_count::text FROM public.posts WHERE id='$IP';" 0

echo "--- privacy: your saves are yours ---"
eq   "A sees only A's one save" $A "SELECT count(*) FROM saved_posts;" 1
eq   "B sees only B's saves (VP, IP)" $B "SELECT count(*) FROM saved_posts;" 2
eq   "A cannot delete B's save" $A "WITH d AS (DELETE FROM saved_posts WHERE user_id='$B' RETURNING 1) SELECT count(*) FROM d;" 0
deny "A cannot save on behalf of B" $A "INSERT INTO saved_posts(user_id,target_type,target_id) VALUES ('$B','post','$S1');"
deny "A cannot like on behalf of B" $A "INSERT INTO likes(user_id,target_type,target_id) VALUES ('$B','post','$S1');"
r=$(anon "SELECT count(*) FROM saved_posts;"); if echo "$r" | grep -qi "error\|permission\|^0$"; then echo "PASS  signed-out sees no saved items ($r)"; PASS=$((PASS+1)); else echo "FAIL  anon read saves -> $r"; FAIL=$((FAIL+1)); fi

echo "--- collections ---"
C1=84000000-0000-0000-0000-000000000001
ok   "B creates a collection (owner comes from auth)" $B "INSERT INTO saved_collections(id,name) VALUES ('$C1','Hacks');"
eqs "...owned by B" "SELECT user_id::text FROM public.saved_collections WHERE id='$C1';" "$B"
deny "the same name again (any case) is refused" $B "INSERT INTO saved_collections(name) VALUES (' hacks ');"
deny "B cannot create a collection owned by A" $B "INSERT INTO saved_collections(user_id,name) VALUES ('$A','Sneaky');"
eq   "A cannot see B's collection" $A "SELECT count(*) FROM saved_collections;" 0
SB=$(sql "SELECT id FROM public.saved_posts WHERE user_id='$B' AND target_id='$VP';" | tail -1)
SA=$(sql "SELECT id FROM public.saved_posts WHERE user_id='$A' AND target_id='$VP';" | tail -1)
ok   "B adds their own saved item to the collection" $B "INSERT INTO saved_collection_items(collection_id,saved_id) VALUES ('$C1','$SB');"
deny "adding it twice is refused (no duplicates)" $B "INSERT INTO saved_collection_items(collection_id,saved_id) VALUES ('$C1','$SB');"
deny "B cannot put A's saved item in B's collection" $B "INSERT INTO saved_collection_items(collection_id,saved_id) VALUES ('$C1','$SA');"
deny "A cannot add to B's collection" $A "INSERT INTO saved_collection_items(collection_id,saved_id) VALUES ('$C1','$SA');"
eq   "A sees none of B's collection items" $A "SELECT count(*) FROM saved_collection_items;" 0
eq   "B sees their one item" $B "SELECT count(*) FROM saved_collection_items;" 1
ok   "B unsaves the item (as the Saved screen does)" $B "DELETE FROM saved_posts WHERE id='$SB';"
eqs "...it also leaves the collection" "SELECT count(*)::text FROM public.saved_collection_items WHERE collection_id='$C1';" 0
ok   "B re-saves and files it again, then deletes the collection" $B "INSERT INTO saved_posts(id,user_id,target_type,target_id) VALUES ('$SB','$B','post','$VP'); INSERT INTO saved_collection_items(collection_id,saved_id) VALUES ('$C1','$SB'); DELETE FROM saved_collections WHERE id='$C1';"
eqs "deleting a collection keeps the saved item" "SELECT count(*)::text FROM public.saved_posts WHERE id='$SB';" 1
sql "INSERT INTO public.saved_collections(user_id,name) SELECT '$B', 'c'||g FROM generate_series(1,50) g;" >/dev/null
deny "the 51st collection is refused" $B "INSERT INTO saved_collections(name) VALUES ('one too many');"
r=$(anon "SELECT count(*) FROM saved_collections;"); if echo "$r" | grep -qi "error\|permission"; then echo "PASS  signed-out cannot read collections"; PASS=$((PASS+1)); else echo "FAIL  anon read collections -> $r"; FAIL=$((FAIL+1)); fi

echo "=== T-O. Organizer portal: signup -> submission -> admin review -> publication -> registration -> review -> notifications ==="
f=20261027100000_organizer_portal
for pass in 1 2; do echo "== $f (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/$f.sql" 2>&1 | grep -iv "notice\|^$" || true; done
f=20261027110000_organizer_required_fields
for pass in 1 2; do echo "== $f (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/$f.sql" 2>&1 | grep -iv "notice\|^$" || true; done
OA=85000000-0000-0000-0000-000000000001; MG=85000000-0000-0000-0000-000000000002; P1=85000000-0000-0000-0000-000000000003; P2=85000000-0000-0000-0000-000000000004
P3=85000000-0000-0000-0000-000000000005; AD=85000000-0000-0000-0000-000000000006; XO=85000000-0000-0000-0000-000000000007; P4=85000000-0000-0000-0000-000000000008; P5=85000000-0000-0000-0000-000000000009
S=86000000-0000-0000-0000-000000000001
sql "DELETE FROM public.hackathon_applications; DELETE FROM public.hackathon_submissions; DELETE FROM public.hackathon_teams WHERE name LIKE 'OT-%'; DELETE FROM public.organizer_profiles; DELETE FROM public.hackathons WHERE hosted_on_platform; DELETE FROM public.notifications WHERE type='hackradar';
 INSERT INTO auth.users(id,email) VALUES ('$OA','oa@x.io'),('$MG','mg@x.io'),('$P1','p1@x.io'),('$P2','p2@x.io'),('$P3','p3@x.io'),('$AD','ad@x.io'),('$XO','xo@x.io'),('$P4','p4@x.io'),('$P5','p5@x.io') ON CONFLICT DO NOTHING;
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$OA','Olive Organizer','olive'),('$MG','Max Manager','maxm'),('$P1','Pia One','pia1'),('$P2','Pat Two','pat2'),('$P3','Pam Three','pam3'),('$AD','Ada Admin','adaadmin'),('$XO','Xan Outsider','xan'),('$P4','Pol Four','pol4'),('$P5','Pru Five','pru5') ON CONFLICT DO NOTHING;
 INSERT INTO public.user_roles(user_id,role) VALUES ('$OA','student'),('$MG','student'),('$P1','student'),('$P2','student'),('$P3','student'),('$XO','student'),('$P4','student'),('$P5','student'),('$AD','admin') ON CONFLICT DO NOTHING;" >/dev/null
Q='[{"id":"college","label":"College name","type":"text","required":true},{"id":"track","label":"Preferred track","type":"choice","required":true,"options":["AI","Web"]},{"id":"repo","label":"Past project link","type":"url","required":false}]'
GOOD="'$S','Smart Campus Hack 2026','A weekend hackathon where students build tools that make campus life easier, with mentors, workshops and prizes for the best projects.',now()+interval '30 days',now()+interval '32 days',now()+interval '20 days',ARRAY['AI','Web Development']"
echo "--- organizer onboarding ---"
deny "no organizer profile yet: a submission is refused" $P1 "INSERT INTO hackathon_submissions(id,title) VALUES ('86000000-0000-0000-0000-0000000000ff','x');"
PROF="'Tech Club SRMCEM','club','We run student tech events across Lucknow every semester','https://techclub.example','club@example.com','+91 98765 43210','Lucknow'"
for miss in "description='short'" "website=NULL" "contact_email=NULL" "contact_phone='abc'" "city=''"; do
  col=${miss%%=*}
  deny "an incomplete organizer profile is refused ($col)" $OA "INSERT INTO organizer_profiles(org_name,org_type,description,website,contact_email,contact_phone,city) SELECT 'Tech Club','club','We run student tech events across Lucknow every semester','https://techclub.example','club@example.com','+91 98765 43210','Lucknow' FROM (SELECT 1) x WHERE false; INSERT INTO organizer_profiles(org_name,org_type,description,website,contact_email,contact_phone,city) VALUES ('Tech Club','club',$( [ "$col" = description ] && echo "'short'" || echo "'We run student tech events across Lucknow every semester'"),$( [ "$col" = website ] && echo NULL || echo "'https://techclub.example'"),$( [ "$col" = contact_email ] && echo NULL || echo "'club@example.com'"),$( [ "$col" = contact_phone ] && echo "'abc'" || echo "'+91 98765 43210'"),$( [ "$col" = city ] && echo "''" || echo "'Lucknow'"));"
done
ok   "OA creates a complete organizer profile" $OA "INSERT INTO organizer_profiles(org_name,org_type,description,website,contact_email,contact_phone,city) VALUES ($PROF);"
eqs  "every admin was told about the new organizer" "SELECT count(*)::text FROM public.notifications WHERE user_id='$AD' AND target_type='organizer_profile' AND target_id='$OA';" 1
ok   "admin lists organizers waiting for verification" $AD "SELECT admin_list_organizers('unverified');"
eq   "...and sees this one" $AD "SELECT jsonb_array_length(admin_list_organizers('unverified')->'rows');" 1
deny "a member cannot list organizers" $P1 "SELECT admin_list_organizers('all');"
deny "OA cannot blank a field when editing" $OA "UPDATE organizer_profiles SET city='' WHERE user_id='$OA';"
deny "a profile cannot be created for someone else" $P1 "INSERT INTO organizer_profiles(user_id,org_name) VALUES ('$OA','Fake');"
deny "a member cannot make themselves a verified organizer (insert)" $P1 "INSERT INTO organizer_profiles(org_name,org_type,description,website,contact_email,contact_phone,city,is_verified) VALUES ('Self verified','club','We run student tech events across Lucknow every semester','https://x.example','x@example.com','+91 98765 43210','Lucknow',true);"
deny "...nor by editing" $OA "UPDATE organizer_profiles SET is_verified=true WHERE user_id='$OA';"
eqs  "the organizer is not verified" "SELECT is_verified::text FROM public.organizer_profiles WHERE user_id='$OA';" false
eq   "nobody else can read the profile" $P1 "SELECT count(*) FROM organizer_profiles;" 0
deny "a logo outside the person's own folder is refused" $OA "UPDATE organizer_profiles SET logo_path='$P1/logo.png' WHERE user_id='$OA';"

echo "--- drafting ---"
ok   "OA saves a draft (mostly empty)" $OA "INSERT INTO hackathon_submissions(id,title) VALUES ('$S','Smart Campus Hack 2026');"
eqs  "it starts as a draft owned by OA" "SELECT status||'/'||owner_id::text FROM public.hackathon_submissions WHERE id='$S';" "draft/$OA"
deny "OA cannot choose the status" $OA "INSERT INTO hackathon_submissions(id,title,status) VALUES ('86000000-0000-0000-0000-0000000000fe','x','approved');"
deny "OA cannot set their own status afterwards" $OA "UPDATE hackathon_submissions SET status='approved' WHERE id='$S';"
deny "OA cannot attach someone else's file" $OA "UPDATE hackathon_submissions SET banner_path='$P1/b.png' WHERE id='$S';"
eq   "another member cannot see the draft" $P1 "SELECT count(*) FROM hackathon_submissions;" 0
deny "an incomplete event cannot be submitted" $OA "SELECT submit_hackathon_submission('$S');"
ok   "OA completes the event" $OA "UPDATE hackathon_submissions SET description='A weekend hackathon where students build tools that make campus life easier, with mentors, workshops and prizes for the best projects.', start_date=now()+interval '30 days', end_date=now()+interval '32 days', registration_deadline=now()+interval '20 days', themes=ARRAY['AI','Web Development'], team_size_min=1, team_size_max=4, allows_solo=true, max_participants=50, prizes='[{\"title\":\"Winner\",\"amount\":\"Rs 50,000\"}]', faqs='[{\"q\":\"Who can join?\",\"a\":\"Students\"}]', custom_questions='$Q', banner_path='$OA/banner.png', document_path='$OA/$S/rules.pdf', document_name='rules.pdf', contact_email='club@example.com', tagline='Build for campus life', eligibility=ARRAY['Students'], rules='All code must be written during the event. Teams of up to four.' WHERE id='$S';"
for pair in "banner_path=NULL" "tagline=''" "eligibility='{}'" "rules=''" "contact_email=NULL" "prizes='[]'"; do
  deny "a missing required field is refused at submit (${pair%%=*})" $OA "UPDATE hackathon_submissions SET $pair WHERE id='$S'; SELECT submit_hackathon_submission('$S');"
done
deny "an end date before the start is refused at submit" $OA "UPDATE hackathon_submissions SET end_date=start_date - interval '1 day' WHERE id='$S'; SELECT submit_hackathon_submission('$S');"
ok   "...fixed again" $OA "UPDATE hackathon_submissions SET end_date=start_date + interval '2 days' WHERE id='$S';"
deny "a custom question without a label is refused" $OA "UPDATE hackathon_submissions SET custom_questions='[{\"id\":\"x\",\"label\":\"\",\"type\":\"text\"}]' WHERE id='$S'; SELECT submit_hackathon_submission('$S');"
ok   "...restored" $OA "UPDATE hackathon_submissions SET custom_questions='$Q' WHERE id='$S';"
deny "a non-owner cannot submit it" $P1 "SELECT submit_hackathon_submission('$S');"

echo "--- submit: pending review, nothing public ---"
ok   "OA submits for review" $OA "SELECT submit_hackathon_submission('$S');"
eqs  "status is pending_review" "SELECT status FROM public.hackathon_submissions WHERE id='$S';" pending_review
eqs  "every admin was notified" "SELECT count(*)::text FROM public.notifications WHERE user_id='$AD' AND target_type='organizer_review' AND target_id='$S';" 1
deny "content is locked while in review" $OA "UPDATE hackathon_submissions SET title='Sneaky edit' WHERE id='$S';"
eqs  "NOT public: no listing exists" "SELECT count(*)::text FROM public.hackathons WHERE title='Smart Campus Hack 2026';" 0
eq   "NOT public: members see no listing" $P1 "SELECT count(*) FROM hackathons WHERE title='Smart Campus Hack 2026';" 0
eqs  "NOT public: no public details" "SELECT count(*)::text FROM public.hackathon_details;" 0
deny "a member cannot approve" $OA "SELECT admin_review_hackathon_submission('$S','approve');"
deny "another member cannot approve" $P1 "SELECT admin_review_hackathon_submission('$S','approve');"
deny "a member cannot insert a listing directly" $P1 "INSERT INTO hackathons(creator_id,title,description,organizer,start_date,end_date,mode,themes) VALUES ('$P1','Direct','d','o',now(),now()+interval '1 day','online',ARRAY['AI']);"
ok   "OA withdraws it from review" $OA "SELECT withdraw_hackathon_submission('$S');"
eqs  "...back to draft" "SELECT status FROM public.hackathon_submissions WHERE id='$S';" draft
ok   "OA edits and re-submits" $OA "UPDATE hackathon_submissions SET tagline='Build for campus' WHERE id='$S'; SELECT submit_hackathon_submission('$S');"

echo "--- admin review ---"
deny "request changes needs a reason" $AD "SELECT admin_review_hackathon_submission('$S','request_changes');"
ok   "admin requests changes with a reason" $AD "SELECT admin_review_hackathon_submission('$S','request_changes','Please add the venue details and a clearer prize breakdown');"
eqs  "status is changes_requested and the reason is stored" "SELECT status||'|'||review_note FROM public.hackathon_submissions WHERE id='$S';" "changes_requested|Please add the venue details and a clearer prize breakdown"
eqs  "the organizer was notified" "SELECT count(*)::text FROM public.notifications WHERE user_id='$OA' AND title='Changes requested on your hackathon' AND target_id='$S';" 1
deny "a decision needs a pending event" $AD "SELECT admin_review_hackathon_submission('$S','approve');"
ok   "OA corrects and re-submits" $OA "UPDATE hackathon_submissions SET venue='Main Auditorium' WHERE id='$S'; SELECT submit_hackathon_submission('$S');"
deny "reject needs a reason" $AD "SELECT admin_review_hackathon_submission('$S','reject','');"
ok   "admin rejects with a reason" $AD "SELECT admin_review_hackathon_submission('$S','reject','Dates clash with exams');"
eqs  "rejected + organizer notified" "SELECT (SELECT status FROM public.hackathon_submissions WHERE id='$S')||'/'||(SELECT count(*) FROM public.notifications WHERE user_id='$OA' AND title='Your hackathon was not approved');" "rejected/1"
eqs  "still not public after rejection" "SELECT count(*)::text FROM public.hackathons WHERE title='Smart Campus Hack 2026';" 0
ok   "OA fixes and re-submits again" $OA "UPDATE hackathon_submissions SET start_date=now()+interval '40 days', end_date=now()+interval '42 days', registration_deadline=now()+interval '30 days' WHERE id='$S'; SELECT submit_hackathon_submission('$S');"
BASE='https://abc.supabase.co/storage/v1/object/public/hackathon-banners/'
ok   "admin approves" $AD "SELECT admin_review_hackathon_submission('$S','approve','Looks good','$BASE');"
H=$(sql "SELECT published_hackathon_id FROM public.hackathon_submissions WHERE id='$S';" | tail -1)
eqs  "approved + linked to a live listing" "SELECT (SELECT status FROM public.hackathon_submissions WHERE id='$S')||'/'||(SELECT (is_verified AND hosted_on_platform)::text FROM public.hackathons WHERE id='$H');" "approved/true"
eqs  "the banner address was built from the validated base" "SELECT image_url FROM public.hackathons WHERE id='$H';" "${BASE}$OA/banner.png"
eqs  "the organizer name and team size reached the listing" "SELECT organizer||'/'||team_size_min||'-'||team_size_max FROM public.hackathons WHERE id='$H';" "Tech Club SRMCEM/1-4"
eqs  "public details carry rules / questions" "SELECT jsonb_array_length(custom_questions)||'/'||registration_mode FROM public.hackathon_details WHERE hackathon_id='$H';" "3/platform"
eq   "members can now see the listing" $P1 "SELECT count(*) FROM hackathons WHERE id='$H';" 1
r=$(anon "SELECT count(*) FROM hackathon_details WHERE hackathon_id='$H';" | tail -1); if [ "$r" = 1 ]; then echo "PASS  signed-out visitors can read the public details"; PASS=$((PASS+1)); else echo "FAIL  anon details -> $r"; FAIL=$((FAIL+1)); fi
eqs  "the organizer was told it is live" "SELECT count(*)::text FROM public.notifications WHERE user_id='$OA' AND title='Your hackathon is live';" 1
eqs  "every decision is in the admin audit log" "SELECT count(*)::text FROM public.admin_audit_log WHERE target_type='hackathon_submission' AND target_id='$S';" 3
deny "the organizer cannot edit the live listing directly" $OA "UPDATE hackathons SET title='Hijacked' WHERE id='$H';"
deny "the organizer cannot delete the live listing" $OA "DELETE FROM hackathons WHERE id='$H';"
eq   "...nothing was removed" $P1 "SELECT count(*) FROM hackathons WHERE id='$H';" 1
deny "the organizer cannot delete a published submission" $OA "SELECT 1/(SELECT count(*) FROM (DELETE FROM hackathon_submissions WHERE id='$S' RETURNING 1) d);"
ok   "OA edits the approved event: it becomes a draft, the live listing is untouched" $OA "UPDATE hackathon_submissions SET title='Smart Campus Hack 2026 - renamed' WHERE id='$S';"
eqs  "draft of the edit; live title unchanged" "SELECT (SELECT status FROM public.hackathon_submissions WHERE id='$S')||'|'||(SELECT title FROM public.hackathons WHERE id='$H');" "draft|Smart Campus Hack 2026"
ok   "OA reverts the title and keeps the listing" $OA "UPDATE hackathon_submissions SET title='Smart Campus Hack 2026' WHERE id='$S'; SELECT submit_hackathon_submission('$S');"
ok   "admin re-approves" $AD "SELECT admin_review_hackathon_submission('$S','approve',NULL,'$BASE');"
eqs  "re-approval updates the same listing (no duplicate)" "SELECT count(*)::text FROM public.hackathons WHERE hosted_on_platform AND creator_id='$OA';" 1
deny "only an admin can verify an organizer" $OA "SELECT admin_set_organizer_verified('$OA', true);"
ok   "admin verifies the organizer" $AD "SELECT admin_set_organizer_verified('$OA', true, 'Known club');"
eqs  "the badge reaches the public details" "SELECT organizer_verified::text FROM public.hackathon_details WHERE hackathon_id='$H';" true

echo "--- registration ---"
deny "signed-out visitors cannot register" $XO "SELECT register_for_hackathon('$H', NULL, '{}');"
deny "a required answer is missing" $P1 "SELECT register_for_hackathon('$H', NULL, '{\"college\":\"SRMCEM\"}');"
deny "a choice outside the list is refused" $P1 "SELECT register_for_hackathon('$H', NULL, '{\"college\":\"SRMCEM\",\"track\":\"Hardware\"}');"
deny "a bad link is refused" $P1 "SELECT register_for_hackathon('$H', NULL, '{\"college\":\"SRMCEM\",\"track\":\"AI\",\"repo\":\"javascript:alert(1)\"}');"
deny "the organizer cannot register for their own event" $OA "SELECT register_for_hackathon('$H', NULL, '{\"college\":\"x\",\"track\":\"AI\"}');"
ok   "P1 registers solo" $P1 "SELECT register_for_hackathon('$H', NULL, '{\"college\":\"SRMCEM\",\"track\":\"AI\",\"ignored\":\"not a question\"}', 'whatsapp 99999');"
eqs  "stored once, with only real answers" "SELECT count(*)||'|'||(answers ? 'ignored')::text||'|'||(answers->>'track') FROM public.hackathon_applications WHERE user_id='$P1' AND hackathon_id='$H' GROUP BY answers;" "1|false|AI"
deny "registering twice is refused" $P1 "SELECT register_for_hackathon('$H', NULL, '{\"college\":\"SRMCEM\",\"track\":\"AI\"}');"
eqs  "...and the database itself refuses a duplicate row" "SELECT count(*)::text FROM public.hackathon_applications WHERE user_id='$P1' AND hackathon_id='$H' AND status<>'withdrawn';" 1
eqs  "P1 got a confirmation notification" "SELECT count(*)::text FROM public.notifications WHERE user_id='$P1' AND title='Registration received' AND target_id='$H';" 1
eqs  "the organizer was told about the registration" "SELECT count(*)::text FROM public.notifications WHERE user_id='$OA' AND title='New registration' AND target_id='$S';" 1
eq   "P1 sees their own application" $P1 "SELECT count(*) FROM hackathon_applications;" 1
eq   "P2 cannot see P1's application" $P2 "SELECT count(*) FROM hackathon_applications;" 0
deny "no one can write an application directly" $P2 "INSERT INTO hackathon_applications(hackathon_id,user_id) VALUES ('$H','$P2');"
deny "no one can approve their own application directly" $P1 "UPDATE hackathon_applications SET status='accepted' WHERE user_id='$P1';"
eq   "the organizer sees the applications" $OA "SELECT jsonb_array_length(organizer_list_applications('$H'));" 1
eq   "...with names but never the private contact fields" $OA "SELECT (organizer_list_applications('$H')->0->'applicant') ? 'email';" f
deny "a participant cannot list applications" $P1 "SELECT organizer_list_applications('$H');"
deny "an outsider organizer cannot list them" $XO "SELECT organizer_list_applications('$H');"
deny "an outsider cannot read event stats" $XO "SELECT organizer_event_stats('$H');"
ok   "OA reads event stats" $OA "SELECT organizer_event_stats('$H');"

echo "--- capacity and deadlines ---"
deny "capacity cannot go below who already registered" $OA "SELECT organizer_update_registration('$H', (SELECT registration_deadline FROM hackathons WHERE id='$H'), true, 0);"
ok   "OA sets capacity to 2" $OA "SELECT organizer_update_registration('$H', (SELECT registration_deadline FROM hackathons WHERE id='$H'), true, 2);"
ok   "P2 takes the last place" $P2 "SELECT register_for_hackathon('$H', NULL, '{\"college\":\"X\",\"track\":\"Web\"}');"
deny "the event is full for P3" $P3 "SELECT register_for_hackathon('$H', NULL, '{\"college\":\"X\",\"track\":\"Web\"}');"
A2=$(sql "SELECT id FROM public.hackathon_applications WHERE user_id='$P2';" | tail -1)
ok   "OA rejects P2: their place is freed" $OA "SELECT organizer_review_applications(ARRAY['$A2']::uuid[], 'rejected', 'Incomplete');"
eqs  "P2 was told" "SELECT count(*)::text FROM public.notifications WHERE user_id='$P2' AND title='Update on your registration';" 1
ok   "P3 can now register" $P3 "SELECT register_for_hackathon('$H', NULL, '{\"college\":\"X\",\"track\":\"Web\"}');"
deny "deadline cannot be after the event ends" $OA "SELECT organizer_update_registration('$H', now()+interval '90 days', true, 5);"
ok   "OA moves the deadline into the past" $OA "SELECT organizer_update_registration('$H', now()-interval '1 hour', true, 5);"
deny "registration after the deadline is refused" $P4 "SELECT register_for_hackathon('$H', NULL, '{\"college\":\"X\",\"track\":\"Web\"}');"
ok   "OA extends the deadline and closes registration" $OA "SELECT organizer_update_registration('$H', now()+interval '10 days', false, 5);"
deny "closed registration is refused" $P4 "SELECT register_for_hackathon('$H', NULL, '{\"college\":\"X\",\"track\":\"Web\"}');"
ok   "OA re-opens registration" $OA "SELECT organizer_update_registration('$H', now()+interval '10 days', true, 5);"

echo "--- teams ---"
ok   "P4 creates a team" $P4 "SELECT create_hackathon_team('$H', 'OT-Rockets');"
TM=$(sql "SELECT id FROM public.hackathon_teams WHERE name='OT-Rockets';" | tail -1)
ok   "P5 applies to join" $P5 "SELECT apply_to_team('$TM', 'let me in');"
TA=$(sql "SELECT id FROM public.hackathon_team_applications WHERE team_id='$TM' AND applicant_id='$P5';" | tail -1)
ok   "P4 accepts P5" $P4 "SELECT respond_team_application('$TA', true);"
deny "a team member cannot register the team" $P5 "SELECT register_for_hackathon('$H', '$TM', '{\"college\":\"X\",\"track\":\"AI\"}');"
ok   "the owner registers the team" $P4 "SELECT register_for_hackathon('$H', '$TM', '{\"college\":\"X\",\"track\":\"AI\"}');"
eqs  "the team entry counts both members" "SELECT participants::text FROM public.hackathon_applications WHERE team_id='$TM';" 2
eqs  "every member got a confirmation" "SELECT count(*)::text FROM public.notifications WHERE user_id IN ('$P4','$P5') AND title='Registration received';" 2
deny "a member cannot also register alone" $P5 "SELECT register_for_hackathon('$H', NULL, '{\"college\":\"X\",\"track\":\"AI\"}');"
deny "the same team cannot register twice" $P4 "SELECT register_for_hackathon('$H', '$TM', '{\"college\":\"X\",\"track\":\"AI\"}');"
eq   "a team member sees the team's application" $P5 "SELECT count(*) FROM hackathon_applications;" 1
eq   "the organizer sees the team and its members" $OA "SELECT jsonb_array_length(organizer_list_teams('$H')->0->'members');" 2

echo "--- application review ---"
A1=$(sql "SELECT id FROM public.hackathon_applications WHERE user_id='$P1';" | tail -1)
A4=$(sql "SELECT id FROM public.hackathon_applications WHERE user_id='$P4';" | tail -1)
deny "a participant cannot review applications" $P1 "SELECT organizer_review_applications(ARRAY['$A1']::uuid[], 'accepted');"
deny "an outsider cannot review applications" $XO "SELECT organizer_review_applications(ARRAY['$A1']::uuid[], 'accepted');"
ok   "OA shortlists P1 and the team in one go" $OA "SELECT organizer_review_applications(ARRAY['$A1','$A4']::uuid[], 'shortlisted', 'Good fit');"
eqs  "both are shortlisted" "SELECT count(*)::text FROM public.hackathon_applications WHERE status='shortlisted';" 2
eqs  "P1 and BOTH team members were notified" "SELECT count(*)::text FROM public.notifications WHERE user_id IN ('$P1','$P4','$P5') AND title='You are shortlisted';" 3
deny "an unknown decision is refused" $OA "SELECT organizer_review_applications(ARRAY['$A1']::uuid[], 'banana');"

echo "--- co-organizers (explicit authorisation only) ---"
deny "a manager who was never added cannot act" $MG "SELECT organizer_review_applications(ARRAY['$A1']::uuid[], 'accepted');"
deny "only the owner can add organizers" $MG "SELECT add_event_manager('$S', 'maxm');"
deny "an unknown username is refused" $OA "SELECT add_event_manager('$S', 'nobody_here');"
ok   "OA adds Max as an organizer" $OA "SELECT add_event_manager('$S', '@maxm');"
ok   "Max can now review" $MG "SELECT organizer_review_applications(ARRAY['$A1']::uuid[], 'accepted');"
eqs  "...and the decision stuck" "SELECT status FROM public.hackathon_applications WHERE id='$A1';" accepted
eq   "Max sees the event on his dashboard as a manager" $MG "SELECT (organizer_dashboard()->0->>'role');" manager
deny "Max cannot register for an event he helps run" $MG "SELECT register_for_hackathon('$H', NULL, '{\"college\":\"x\",\"track\":\"AI\"}');"
as "$MG" "UPDATE hackathon_submissions SET title='Max edit' WHERE id='$S';" >/dev/null 2>&1
eqs  "Max cannot edit the event content (the row is not even visible to an update)" "SELECT (title='Max edit')::text FROM public.hackathon_submissions WHERE id='$S';" false
eq   "Max cannot delete it either" $MG "WITH d AS (DELETE FROM hackathon_submissions WHERE id='$S' RETURNING 1) SELECT count(*) FROM d;" 0
ok   "OA removes Max" $OA "SELECT remove_event_manager('$S', '$MG');"
deny "...and Max can no longer review" $MG "SELECT organizer_review_applications(ARRAY['$A1']::uuid[], 'rejected');"
eq   "a participant's dashboard is empty" $P1 "SELECT jsonb_array_length(organizer_dashboard());" 0
eq   "the owner's dashboard shows the event with real counts" $OA "SELECT (organizer_dashboard()->0->>'applications')||'/'||(organizer_dashboard()->0->>'live');" "4/true"

echo "--- withdrawing ---"
deny "P2 cannot withdraw P1's registration" $P2 "SELECT withdraw_hackathon_application('$A1');"
ok   "P1 withdraws their own" $P1 "SELECT withdraw_hackathon_application('$A1');"
eqs  "...and the organizer was told" "SELECT count(*)::text FROM public.notifications WHERE user_id='$OA' AND title='A registration was withdrawn';" 1
ok   "P1 can register again afterwards" $P1 "SELECT register_for_hackathon('$H', NULL, '{\"college\":\"SRMCEM\",\"track\":\"AI\"}');"

echo "--- announcements and results ---"
deny "a participant cannot post an announcement" $P1 "SELECT post_hackathon_announcement('$H', 'Hello', 'Fake news');"
ok   "OA posts an announcement" $OA "SELECT post_hackathon_announcement('$H', 'Venue update', 'The opening ceremony moves to Hall B at 9am.');"
eqs  "participants (and team members) were notified" "SELECT count(*)::text FROM public.notifications WHERE title LIKE 'New announcement:%' AND user_id IN ('$P1','$P3','$P4','$P5');" 4
r=$(anon "SELECT count(*) FROM hackathon_announcements WHERE hackathon_id='$H';" | tail -1); if [ "$r" = 1 ]; then echo "PASS  announcements are public"; PASS=$((PASS+1)); else echo "FAIL  anon announcements -> $r"; FAIL=$((FAIL+1)); fi
deny "a participant cannot publish results" $P1 "SELECT set_hackathon_results('$H', '[{\"title\":\"Winner\",\"winner\":\"Me\"}]', true);"
ok   "OA saves draft results (not published)" $OA "SELECT set_hackathon_results('$H', '[{\"rank\":1,\"title\":\"Winner\",\"winner\":\"Pol Four\",\"team_name\":\"OT-Rockets\",\"prize\":\"Rs 50,000\"},{\"rank\":2,\"title\":\"Runner-up\",\"winner\":\"Pam Three\"}]', false);"
r=$(anon "SELECT count(*) FROM hackathon_results WHERE hackathon_id='$H';" | tail -1); if [ "$r" = 0 ]; then echo "PASS  unpublished results are hidden from the public"; PASS=$((PASS+1)); else echo "FAIL  anon saw draft results -> $r"; FAIL=$((FAIL+1)); fi
eq   "...but visible to the organizer" $OA "SELECT count(*) FROM hackathon_results;" 2
ok   "OA publishes the results" $OA "SELECT set_hackathon_results('$H', '[{\"rank\":1,\"title\":\"Winner\",\"winner\":\"Pol Four\"},{\"rank\":2,\"title\":\"Runner-up\",\"winner\":\"Pam Three\"}]', true);"
r=$(anon "SELECT count(*) FROM hackathon_results WHERE hackathon_id='$H';" | tail -1); if [ "$r" = 2 ]; then echo "PASS  published results are public"; PASS=$((PASS+1)); else echo "FAIL  anon results -> $r"; FAIL=$((FAIL+1)); fi
eqs  "participants were told the results are out" "SELECT count(*)::text FROM public.notifications WHERE title='Results are out';" 5

echo "--- storage ---"
ok   "OA uploads a banner into their own folder" $OA "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('hackathon-banners','$OA/new.png','$OA');"
deny "...but not into someone else's" $OA "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('hackathon-banners','$P1/evil.png','$OA');"
ok   "OA uploads the rules document" $OA "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('hackathon-documents','$OA/$S/rules.pdf','$OA');"
eq   "a member can read the document of an approved event" $P1 "SELECT count(*) FROM storage.objects WHERE bucket_id='hackathon-documents' AND name='$OA/$S/rules.pdf';" 1
sql "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('hackathon-documents','$OA/draft-only.pdf','$OA');" >/dev/null
eq   "...but not a document that is not attached to a published event" $P1 "SELECT count(*) FROM storage.objects WHERE bucket_id='hackathon-documents' AND name='$OA/draft-only.pdf';" 0
eq   "the owner can read their own private document" $OA "SELECT count(*) FROM storage.objects WHERE bucket_id='hackathon-documents' AND name='$OA/draft-only.pdf';" 1
eqs  "the buckets have the right limits" "SELECT string_agg(id||':'||public::text||':'||file_size_limit, ',' ORDER BY id) FROM storage.buckets WHERE id LIKE 'hackathon-%';" "hackathon-banners:true:5242880,hackathon-documents:false:10485760"

echo "--- unpublish ---"
deny "unpublish needs a reason" $AD "SELECT admin_review_hackathon_submission('$S','unpublish');"
deny "a member cannot unpublish" $OA "SELECT admin_review_hackathon_submission('$S','unpublish','x');"
ok   "admin unpublishes with a reason" $AD "SELECT admin_review_hackathon_submission('$S','unpublish','Organizer asked for removal after a venue problem');"
eqs  "status unpublished; listing hidden and closed" "SELECT (SELECT status FROM public.hackathon_submissions WHERE id='$S')||'|'||(SELECT lifecycle||'/'||is_verified::text FROM public.hackathons WHERE id='$H')||'|'||(SELECT registration_open::text FROM public.hackathon_details WHERE hackathon_id='$H');" "unpublished|archived/false|false"
deny "no one can register once unpublished" $P2 "SELECT register_for_hackathon('$H', NULL, '{\"college\":\"X\",\"track\":\"Web\"}');"
eqs  "the organizer was told" "SELECT count(*)::text FROM public.notifications WHERE user_id='$OA' AND title='Your hackathon was unpublished';" 1
eqs  "existing registrations are kept" "SELECT count(*)::text FROM public.hackathon_applications WHERE status <> 'withdrawn';" 4
ok   "a draft that was never published can be deleted by its owner" $OA "INSERT INTO hackathon_submissions(id,title) VALUES ('86000000-0000-0000-0000-0000000000aa','Throwaway');"
eq   "...and it is deleted" $OA "WITH d AS (DELETE FROM hackathon_submissions WHERE id='86000000-0000-0000-0000-0000000000aa' RETURNING 1) SELECT count(*) FROM d;" 1
echo "--- existing HackRadar data is untouched ---"
eqs  "legacy (non-hosted) listings are not flagged as hosted" "SELECT count(*)::text FROM public.hackathons WHERE hosted_on_platform AND creator_id <> '$OA';" 0

echo; echo "RESULT: $PASS passed, $FAIL failed"; [ "$FAIL" = 0 ]
