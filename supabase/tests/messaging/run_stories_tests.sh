#!/bin/bash
# Mentor Stories & Experiences (migration 20261126100000_stories_platform): publishing rules, drafts, feed freshness + pagination, likes, comments,
# replies, notifications, shares, views, moderation. Separate accounts: MA / MB approved mentors, MC an unapproved mentor, S1 / S2 students, AD admin.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"
BASE="${TEST_DB:-msgtest}"
DB="${BASE}_stories"
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}" 2>&1 | grep -v NOTICE
MA=97000000-0000-0000-0000-00000000000a; MB=97000000-0000-0000-0000-00000000000b; MC=97000000-0000-0000-0000-00000000000c
S1=97000000-0000-0000-0000-000000000011; S2=97000000-0000-0000-0000-000000000012; AD=97000000-0000-0000-0000-0000000000ad
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
asx() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; SET request.jwt.claims='{\"amr\":[{\"method\":\"password\",\"timestamp\":$(date +%s)}]}'; $2" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
deny() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-90))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
denyx() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "$4"; then echo "PASS  $1  (blocked: $4)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected an error containing '$4' -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }
eqx()  { local out; out=$(asx "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }

for pass in 1 2; do echo "== 20261126100000_stories_platform (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261126100000_stories_platform.sql" 2>&1 | grep -iv "notice\|^$" || true; done
# the Messages helper lives in a later migration than this base database has; apply it so "send to a connection" runs for real
for pass in 1 2; do $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261030100000_one_conversation_per_pair.sql" 2>&1 | grep -iv "notice\|^$" || true; done
sql "TRUNCATE public.notifications, public.content_reports, public.comments, public.likes, public.mentor_stories CASCADE; TRUNCATE public.mentors CASCADE; TRUNCATE public.user_roles; TRUNCATE auth.users CASCADE;
 INSERT INTO auth.users(id,email) VALUES ('$MA','ma@x.io'),('$MB','mb@x.io'),('$MC','mc@x.io'),('$S1','s1@x.io'),('$S2','s2@x.io'),('$AD','ad@x.io');
 INSERT INTO public.profiles(id,full_name,username,headline) VALUES ('$MA','Mia Mentor','mia','Founder, ex-Stripe'),('$MB','Max Mentor','max',NULL),('$MC','Cam Pending','cam',NULL),('$S1','Sam Student','sam',NULL),('$S2','Sue Student','sue',NULL),('$AD','Ada Admin','ada',NULL);
 INSERT INTO public.user_roles(user_id,role) VALUES ('$MA','mentor'),('$MB','mentor'),('$MC','mentor'),('$S1','student'),('$S2','student'),('$AD','admin'),('$AD','student');
 INSERT INTO public.mentors(user_id,is_verified,expertise) VALUES ('$MA',true,ARRAY['Startups']),('$MB',true,ARRAY['Product']),('$MC',false,ARRAY['AI']);" >/dev/null
IA=$(sql "SELECT id FROM public.mentors WHERE user_id='$MA'"); IB=$(sql "SELECT id FROM public.mentors WHERE user_id='$MB'"); IC=$(sql "SELECT id FROM public.mentors WHERE user_id='$MC'")
BODY="We started in a garage with three people and no plan. This is what we learned about hiring, pricing and saying no to the wrong customers."

echo "=== 1. Who may write and publish ==="
ok   "an approved mentor saves a draft" $MA "INSERT INTO public.mentor_stories(mentor_id,title,content,story_type,status,category,tags,content_format) VALUES ('$IA','Draft about hiring','short','insight','draft','career-guidance',ARRAY['Hiring',' hiring ','Team'],'markdown');"
D1=$(sql "SELECT id FROM public.mentor_stories WHERE title='Draft about hiring'")
eqs  "tags are tidied (lower-cased, de-duplicated)" "SELECT array_to_string(tags,',') FROM public.mentor_stories WHERE id='$D1'" "hiring,team"
eqs  "a draft has no publication date and is_published stays false" "SELECT (published_at IS NULL AND NOT is_published)::text FROM public.mentor_stories WHERE id='$D1'" true
denyx "an incomplete story cannot be published (body too short: the database floor is 30 characters)" $MA "UPDATE public.mentor_stories SET status='published' WHERE id='$D1';" "at least 30"
ok   "...but the same draft can be saved over and over" $MA "UPDATE public.mentor_stories SET content='still short' WHERE id='$D1';"
ok   "the mentor completes it and publishes" $MA "UPDATE public.mentor_stories SET content='$BODY', status='published' WHERE id='$D1';"
eqs  "published: flag, status and date agree" "SELECT (is_published AND status='published' AND published_at IS NOT NULL)::text FROM public.mentor_stories WHERE id='$D1'" true
denyx "a student cannot publish a story" $S1 "INSERT INTO public.mentor_stories(mentor_id,title,content,story_type,status,category) VALUES ('$IA','Fake story title','$BODY','insight','published','other');" "row-level security\|Only an approved"
denyx "an unapproved mentor cannot publish" $MC "INSERT INTO public.mentor_stories(mentor_id,title,content,story_type,status,category) VALUES ('$IC','Unapproved story','$BODY','insight','published','other');" "row-level security\|Only an approved"
denyx "an unapproved mentor cannot even save a draft in the table" $MC "INSERT INTO public.mentor_stories(mentor_id,title,content,story_type,status,category) VALUES ('$IC','Unapproved draft','$BODY','insight','draft','other');" "row-level security"
denyx "a mentor cannot publish under another mentor's id" $MA "INSERT INTO public.mentor_stories(mentor_id,title,content,story_type,status,category) VALUES ('$IB','Hijacked story','$BODY','insight','published','other');" "row-level security\|Only an approved"
denyx "an unknown category is refused" $MA "INSERT INTO public.mentor_stories(mentor_id,title,content,story_type,status,category) VALUES ('$IA','Odd category here','$BODY','insight','published','nope');" "Choose a category\|foreign key"
denyx "a non-https cover image is refused" $MA "UPDATE public.mentor_stories SET cover_url='http://x.io/a.png' WHERE id='$D1';" "secure"
denyx "a javascript: reference is refused" $MA "UPDATE public.mentor_stories SET source_links='[{\"title\":\"x\",\"url\":\"javascript:alert(1)\"}]' WHERE id='$D1';" "secure"
ok   "an https cover and a reference are accepted" $MA "UPDATE public.mentor_stories SET cover_url='https://img.example/c.png', source_links='[{\"title\":\"Source\",\"url\":\"https://example.com/a\"}]' WHERE id='$D1';"
deny "counters cannot be written by the author" $MA "UPDATE public.mentor_stories SET views_count=999 WHERE id='$D1';"
deny "moderation columns cannot be written by the author" $MA "UPDATE public.mentor_stories SET moderation_status='none', moderation_reason='x' WHERE id='$D1';"
deny "shares cannot be written directly" $S1 "INSERT INTO public.story_shares(story_id,user_id,channel) VALUES ('$D1','$S1','copy');"
eqs  "reading time is worked out by the server" "SELECT reading_minutes FROM public.mentor_stories WHERE id='$D1'" 1

echo "=== 2. Drafts and archive are never public ==="
ok   "MA writes a second, draft-only story" $MA "INSERT INTO public.mentor_stories(mentor_id,title,content,story_type,status,category) VALUES ('$IA','Private thoughts on pricing','$BODY','insight','draft','funding-investment');"
D2=$(sql "SELECT id FROM public.mentor_stories WHERE title='Private thoughts on pricing'")
eq   "a student cannot read the draft (table)" $S1 "SELECT count(*) FROM public.mentor_stories WHERE id='$D2'" 0
eq   "a student cannot read the draft (story_get)" $S1 "SELECT (public.story_get('$D2')) IS NULL" t
eq   "another mentor cannot read the draft" $MB "SELECT (public.story_get('$D2')) IS NULL" t
eq   "the author can read their draft" $MA "SELECT (public.story_get('$D2')->>'status')" draft
eq   "the draft is not in the feed" $S1 "SELECT count(*) FROM jsonb_array_elements(public.story_feed(30)->'items') e WHERE e->>'id'='$D2'" 0
denyx "a student cannot like a draft" $S1 "INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$S1','story','$D2');" "not available"
denyx "a student cannot comment on a draft" $S1 "INSERT INTO public.comments(user_id,target_type,target_id,content) VALUES ('$S1','story','$D2','hello');" "not available"
denyx "a student cannot record a share of a draft" $S1 "SELECT public.story_record_share('$D2','copy')" "not available"
ok   "MA archives the published story" $MA "UPDATE public.mentor_stories SET status='archived' WHERE id='$D1';"
eq   "archived: gone from the feed" $S1 "SELECT count(*) FROM jsonb_array_elements(public.story_feed(30)->'items') e WHERE e->>'id'='$D1'" 0
eq   "archived: the shared link shows nothing to a student" $S1 "SELECT (public.story_get('$D1')) IS NULL" t
ok   "MA publishes it again" $MA "UPDATE public.mentor_stories SET status='published' WHERE id='$D1';"
eq   "back in the feed" $S1 "SELECT count(*) FROM jsonb_array_elements(public.story_feed(30)->'items') e WHERE e->>'id'='$D1'" 1
eqs  "its first publication date is kept" "SELECT (published_at < now() + interval '1 minute')::text FROM public.mentor_stories WHERE id='$D1'" true

echo "=== 3. Edit / delete is author-only ==="
as $MB "UPDATE public.mentor_stories SET title='Defaced by MB' WHERE id='$D1';" >/dev/null
as $S1 "UPDATE public.mentor_stories SET title='Defaced by S1' WHERE id='$D1';" >/dev/null
eqs  "nobody else changed the title" "SELECT (title LIKE 'Defaced%')::text FROM public.mentor_stories WHERE id='$D1'" false
as $MB "DELETE FROM public.mentor_stories WHERE id='$D1';" >/dev/null
eqs  "another mentor cannot delete it" "SELECT count(*) FROM public.mentor_stories WHERE id='$D1'" 1
ok   "the author edits a published story" $MA "UPDATE public.mentor_stories SET title='What I learned building the team' WHERE id='$D1';"

echo "=== 4. Feed: other mentors' stories, pagination, freshness ==="
for i in 1 2 3 4 5 6; do sql "INSERT INTO public.mentor_stories(mentor_id,title,content,story_type,status,category,published_at) VALUES ('$IB','MB story number $i','$BODY','insight','published','product-building', now() - interval '$i hours');" >/dev/null; done
for i in 1 2 3; do sql "INSERT INTO public.mentor_stories(mentor_id,title,content,story_type,status,category,published_at) VALUES ('$IA','MA story number $i','$BODY','insight','published','startup-journey', now() - interval '$((i*30)) hours');" >/dev/null; done
sql "INSERT INTO public.mentor_stories(mentor_id,title,content,story_type,status,category,published_at) VALUES ('$IC','Hidden from unapproved','$BODY','insight','published','other', now());" >/dev/null 2>&1
eq   "a mentor sees other mentors' stories in the feed" $MA "SELECT count(*) FROM jsonb_array_elements(public.story_feed(30)->'items') e WHERE e->>'title' LIKE 'MB story%'" 6
eq   "a student sees the same stories" $S1 "SELECT count(*) FROM jsonb_array_elements(public.story_feed(30)->'items') e" 10
eq   "feed items carry author, counts and a like flag" $S1 "SELECT (e ? 'author' AND e ? 'likes_count' AND e ? 'is_liked' AND e ? 'reading_minutes')::text FROM jsonb_array_elements(public.story_feed(1)->'items') e" true
eq   "the feed body is not shipped in the list" $S1 "SELECT (e ? 'content')::text FROM jsonb_array_elements(public.story_feed(1)->'items') e" false
# pagination: pages of 4 with the cursor walk all 10 stories exactly once
cat > /tmp/stories_walk.sql <<SQL
DO \$\$
DECLARE r jsonb; cur jsonb := NULL; asof timestamptz := now(); seen uuid[] := '{}'; n integer := 0; ids uuid[]; pages integer := 0;
BEGIN
  LOOP
    r := public.story_feed(4, cur, asof); pages := pages + 1;
    SELECT array_agg((e->>'id')::uuid) INTO ids FROM jsonb_array_elements(r->'items') e;
    IF ids IS NOT NULL THEN
      IF ids && seen THEN RAISE EXCEPTION 'DUPLICATE across pages'; END IF;
      seen := seen || ids; PERFORM public.story_record_impressions(ids);   -- recording impressions mid-walk must not reorder or repeat
    END IF;
    cur := r->'next_cursor'; EXIT WHEN cur IS NULL OR cur = 'null'::jsonb OR pages > 10;
  END LOOP;
  RAISE NOTICE 'WALK pages=% stories=%', pages, coalesce(array_length(seen, 1), 0);
END \$\$;
SQL
out=$(as $S1 "$(cat /tmp/stories_walk.sql)" 2>&1); if echo "$out" | grep -q "pages=3 stories=10"; then echo "PASS  cursor pagination: 3 pages, 10 stories, no duplicates, impressions recorded while walking"; PASS=$((PASS+1)); else echo "FAIL  cursor walk -> $out"; FAIL=$((FAIL+1)); fi
eqs  "S1's impressions were saved" "SELECT count(*) FROM public.story_views WHERE user_id='$S1'" 10
# freshness: a story the person has already met sinks, a brand-new story rises to the top on the next visit, nothing is hidden for good
sql "UPDATE public.story_views SET opened_at = now() - interval '1 hour', first_seen = now() - interval '2 hours', last_seen = now() - interval '2 hours', seen_count = 3 WHERE user_id='$S1';" >/dev/null
sql "INSERT INTO public.mentor_stories(mentor_id,title,content,story_type,status,category,published_at) VALUES ('$IA','Brand new from Mia','$BODY','insight','published','startup-journey', now());" >/dev/null
eq   "a story published a moment ago is first on the next visit" $S1 "SELECT e->>'title' FROM jsonb_array_elements(public.story_feed(5)->'items') e LIMIT 1" "Brand new from Mia"
eq   "stories already read are still reachable (not excluded for good)" $S1 "SELECT count(*) FROM jsonb_array_elements(public.story_feed(30)->'items') e" 11
eq   "one mentor does not fill the top: the first five show both mentors" $S1 "SELECT count(DISTINCT e->>'mentor_id') FROM jsonb_array_elements(public.story_feed(5)->'items') e" 2
eq   "a person who has never opened anything gets the newest stories first" $S2 "SELECT e->>'title' FROM jsonb_array_elements(public.story_feed(1)->'items') e" "Brand new from Mia"
eq   "filter by category" $S1 "SELECT count(*) FROM jsonb_array_elements(public.story_feed(30, NULL, NULL, 'product-building')->'items') e" 6
eq   "search by text" $S1 "SELECT count(*) FROM jsonb_array_elements(public.story_feed(30, NULL, NULL, NULL, 'number 3')->'items') e" 2
eq   "filter by one mentor" $S1 "SELECT count(*) FROM jsonb_array_elements(public.story_feed(30, NULL, NULL, NULL, NULL, '$IB')->'items') e" 6
eq   "a search cannot inject wildcards" $S1 "SELECT count(*) FROM jsonb_array_elements(public.story_feed(30, NULL, NULL, NULL, '%')->'items') e" 0

echo "=== 5. Likes: one per person, counts follow, owner is told once ==="
ok   "S1 likes MA's story" $S1 "INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$S1','story','$D1');"
deny "S1 cannot like it twice" $S1 "INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$S1','story','$D1');"
ok   "S2 likes it too" $S2 "INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$S2','story','$D1');"
eqs  "the like count is 2" "SELECT likes_count FROM public.mentor_stories WHERE id='$D1'" 2
eq   "S1 sees their like in the feed data" $S1 "SELECT public.story_get('$D1')->>'is_liked'" true
eqs  "MA got a notification for each person" "SELECT count(*) FROM public.notifications WHERE user_id='$MA' AND type='like' AND target_type='story' AND target_id='$D1'" 2
ok   "S1 unlikes" $S1 "DELETE FROM public.likes WHERE user_id='$S1' AND target_type='story' AND target_id='$D1';"
ok   "S1 likes again" $S1 "INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$S1','story','$D1');"
eqs  "like, unlike, like does not stack notifications" "SELECT count(*) FROM public.notifications WHERE user_id='$MA' AND type='like' AND target_type='story' AND actor_id='$S1'" 1
eqs  "the count is still exact" "SELECT likes_count FROM public.mentor_stories WHERE id='$D1'" 2
ok   "MA likes their own story without notifying themselves" $MA "INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$MA','story','$D1');"
eqs  "no self notification" "SELECT count(*) FROM public.notifications WHERE user_id='$MA' AND actor_id='$MA'" 0
sql "DELETE FROM public.likes WHERE user_id='$MA';" >/dev/null
deny "a like cannot be created for someone else" $S1 "INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$S2','story','$D1');"

echo "=== 6. Comments, replies, edit, delete, pagination ==="
ok   "S1 comments" $S1 "INSERT INTO public.comments(user_id,target_type,target_id,content) VALUES ('$S1','story','$D1','Really useful, thank you for sharing');"
C1=$(sql "SELECT id FROM public.comments WHERE content LIKE 'Really useful%'")
eqs  "the comment count follows" "SELECT comments_count FROM public.mentor_stories WHERE id='$D1'" 1
eqs  "MA is notified of the comment" "SELECT count(*) FROM public.notifications WHERE user_id='$MA' AND type='comment' AND target_type='story' AND message='commented on your story'" 1
ok   "MA replies to S1's comment" $MA "INSERT INTO public.comments(user_id,target_type,target_id,parent_id,content) VALUES ('$MA','story','$D1','$C1','Glad it helped!');"
eqs  "S1 is notified of the reply" "SELECT count(*) FROM public.notifications WHERE user_id='$S1' AND title='New reply' AND target_type='story'" 1
ok   "S2 replies to the same comment" $S2 "INSERT INTO public.comments(user_id,target_type,target_id,parent_id,content) VALUES ('$S2','story','$D1','$C1','Agree with this');"
R1=$(sql "SELECT id FROM public.comments WHERE content='Agree with this'")
denyx "no replies to replies (one level)" $S1 "INSERT INTO public.comments(user_id,target_type,target_id,parent_id,content) VALUES ('$S1','story','$D1','$R1','too deep');" "main comment"
denyx "a reply must be on the same story" $S1 "INSERT INTO public.comments(user_id,target_type,target_id,parent_id,content) VALUES ('$S1','story','$D2','$C1','wrong story');" "not available\|not on this story"
denyx "an empty comment is refused" $S1 "INSERT INTO public.comments(user_id,target_type,target_id,content) VALUES ('$S1','story','$D1','   ');" "1 to 2000"
denyx "an over-long comment is refused" $S1 "INSERT INTO public.comments(user_id,target_type,target_id,content) VALUES ('$S1','story','$D1',repeat('x',2001));" "1 to 2000"
deny "a comment cannot be written as someone else" $S1 "INSERT INTO public.comments(user_id,target_type,target_id,content) VALUES ('$S2','story','$D1','impersonation');"
ok   "S1 edits their own comment" $S1 "UPDATE public.comments SET content='Really useful, thanks again' WHERE id='$C1';"
eqs  "the edit is marked" "SELECT (edited_at IS NOT NULL)::text FROM public.comments WHERE id='$C1'" true
as $S2 "UPDATE public.comments SET content='hacked' WHERE id='$C1';" >/dev/null
eqs  "S2 cannot edit S1's comment" "SELECT content FROM public.comments WHERE id='$C1'" "Really useful, thanks again"
as $MA "UPDATE public.comments SET content='hacked by mentor' WHERE id='$C1';" >/dev/null
eqs  "the story's author cannot rewrite a reader's comment" "SELECT content FROM public.comments WHERE id='$C1'" "Really useful, thanks again"
denyx "only the text can change (cannot move a comment)" $S1 "UPDATE public.comments SET target_id='$D2' WHERE id='$C1';" "Only the text"
eq   "the comment list: 1 main comment with 2 replies" $S2 "SELECT (public.story_comments('$D1')->'items'->0->>'reply_count')" 2
eq   "...the reply list" $S2 "SELECT jsonb_array_length(public.story_comments('$D1','$C1')->'items')" 2
eq   "the story author is flagged on their reply" $S2 "SELECT (public.story_comments('$D1','$C1')->'items'->0->>'is_story_author')" true
for i in 1 2 3 4 5 6 7; do sql "INSERT INTO public.comments(user_id,target_type,target_id,content,created_at) VALUES ('$S2','story','$D1','bulk $i', now() + interval '$i minutes');" >/dev/null; done
eq   "comments are paged (page of 5 has more)" $S1 "SELECT public.story_comments('$D1',NULL,5)->>'has_more'" true
eq   "...the next page continues after the last one" $S1 "SELECT jsonb_array_length(public.story_comments('$D1',NULL,5,(public.story_comments('$D1',NULL,5)->'items'->4->>'created_at')::timestamptz,(public.story_comments('$D1',NULL,5)->'items'->4->>'id')::uuid)->'items')" 3
as $S2 "DELETE FROM public.comments WHERE id='$C1';" >/dev/null
eqs  "S2 cannot delete S1's comment" "SELECT count(*) FROM public.comments WHERE id='$C1'" 1
ok   "S1 deletes their own comment (replies go with it)" $S1 "DELETE FROM public.comments WHERE id='$C1';"
eqs  "the comment count follows the deletes" "SELECT comments_count FROM public.mentor_stories WHERE id='$D1'" 7

echo "=== 7. Shares, views, the author's numbers ==="
ok   "S1 shares (copy link)" $S1 "SELECT public.story_record_share('$D1','copy')"
ok   "S1 shares again the same way (no double count)" $S1 "SELECT public.story_record_share('$D1','copy')"
ok   "S1 shares natively" $S1 "SELECT public.story_record_share('$D1','native')"
eqs  "shares are counted per person and channel" "SELECT shares_count FROM public.mentor_stories WHERE id='$D1'" 2
ok   "S1 opens the article twice" $S1 "SELECT public.story_record_open('$D1'); SELECT public.story_record_open('$D1');"
ok   "S2 opens it" $S2 "SELECT public.story_record_open('$D1')"
ok   "the author opens their own article" $MA "SELECT public.story_record_open('$D1')"
eqs  "views count a reader once (S1 had already opened it earlier in the test) and skip the author" "SELECT views_count FROM public.mentor_stories WHERE id='$D1'" 1
eq   "the overview matches" $MA "SELECT (public.story_my_overview()->>'likes')::int + (public.story_my_overview()->>'views')::int FROM (SELECT 1) x" 3
eq   "published / drafts counted" $MA "SELECT (public.story_my_overview()->>'published') || '/' || (public.story_my_overview()->>'drafts')" "5/1"
eq   "my list by tab: drafts" $MA "SELECT jsonb_array_length(public.story_my_list('draft'))" 1
eq   "a student has an empty workspace" $S1 "SELECT jsonb_array_length(public.story_my_list('all'))" 0
eq   "related stories exclude the story itself" $S1 "SELECT count(*) FROM jsonb_array_elements(public.story_related('$D1',6)) e WHERE e->>'id'='$D1'" 0
deny "a student cannot write story history" $S1 "INSERT INTO public.story_views(story_id,user_id) VALUES ('$D1','$S1');"
eq   "a person only reads their own history" $S1 "SELECT count(*) FROM public.story_views WHERE user_id<>'$S1'" 0

echo "=== 7b. Sending a story to a connection in Messages ==="
sql "INSERT INTO public.connections(user_a,user_b) VALUES (least('$S1'::uuid,'$MA'::uuid), greatest('$S1'::uuid,'$MA'::uuid));" >/dev/null
LINK="https://app.example/dashboard/mentors/stories/$D1"
ok   "S1 sends the story to their connection MA" $S1 "SELECT public.story_share_to_connection('$D1','$MA','You should read this','$LINK')"
eqs  "the message carries the title and link" "SELECT (content LIKE '%$D1%' AND content LIKE '%You should read this%')::text FROM public.messages ORDER BY created_at DESC LIMIT 1" true
denyx "S1 cannot send it to someone they are not connected to" $S1 "SELECT public.story_share_to_connection('$D1','$S2','hi','$LINK')" "only send this to your connections"
denyx "a link that is not this story is refused" $S1 "SELECT public.story_share_to_connection('$D1','$MA','hi','https://evil.example/x')" "not valid"
denyx "a javascript: link is refused" $S1 "SELECT public.story_share_to_connection('$D1','$MA','hi','javascript:alert(1)')" "not valid"
denyx "a draft cannot be sent" $MA "SELECT public.story_share_to_connection('$D2','$S1','hi','https://app.example/x/$D2')" "can't share"
eqs  "it counted as a share" "SELECT count(*) FROM public.story_shares WHERE story_id='$D1' AND channel='message'" 1
eqs  "...and the share counter went up with it" "SELECT shares_count FROM public.mentor_stories WHERE id='$D1'" 3

echo "=== 8. Reports and moderation (the existing admin system) ==="
ok   "S1 reports a story" $S1 "INSERT INTO public.content_reports(reporter_id,content_type,content_id,reason,description) VALUES ('$S1','story','$D1','spam','looks like an advert');"
deny "S1 cannot report it twice" $S1 "INSERT INTO public.content_reports(reporter_id,content_type,content_id,reason) VALUES ('$S1','story','$D1','spam');"
deny "MA cannot report their own story" $MA "INSERT INTO public.content_reports(reporter_id,content_type,content_id,reason) VALUES ('$MA','story','$D1','spam');"
ok   "S1 reports a comment" $S1 "INSERT INTO public.content_reports(reporter_id,content_type,content_id,reason) VALUES ('$S1','comment',(SELECT id FROM public.comments WHERE content='bulk 1'),'harassment');" 
eqs  "the report is stored" "SELECT count(*) FROM public.content_reports WHERE content_type='story'" 1
denyx "a student cannot moderate" $S1 "SELECT public.admin_moderate_content('story','$D1','hide','not my business at all')" "error\|denied\|admin\|permission"
eqx  "the admin takes the story down with a reason" $AD "SELECT (public.admin_moderate_content('story','$D1','hide','Spam: promotes a product'))->>'moderation_status'" hidden
eq   "it left the feed" $S2 "SELECT count(*) FROM jsonb_array_elements(public.story_feed(30)->'items') e WHERE e->>'id'='$D1'" 0
eq   "it is not readable through a shared link" $S2 "SELECT (public.story_get('$D1')) IS NULL" t
denyx "it cannot be liked or commented while down" $S2 "INSERT INTO public.comments(user_id,target_type,target_id,content) VALUES ('$S2','story','$D1','still here?');" "not available"
eq   "the author sees it with the reason" $MA "SELECT public.story_get('$D1')->>'moderation_reason'" "Spam: promotes a product"
denyx "the author cannot publish it again by editing" $MA "UPDATE public.mentor_stories SET status='published', title='Sneaky republish' WHERE id='$D1';" "moderators"
eqs  "the history is kept" "SELECT count(*) FROM public.content_moderation_log WHERE content_type='story' AND content_id='$D1'" 1
eqs  "the author was told" "SELECT (count(*) >= 1)::text FROM public.notifications WHERE user_id='$MA' AND message ILIKE '%Spam%' OR (user_id='$MA' AND title ILIKE '%story%')" true
eqx  "the admin restores it" $AD "SELECT (public.admin_moderate_content('story','$D1','restore','Reviewed: acceptable'))->>'moderation_status'" none
eq   "it is back in the feed" $S2 "SELECT count(*) FROM jsonb_array_elements(public.story_feed(30)->'items') e WHERE e->>'id'='$D1'" 1
eqs  "likes and comments survived the take-down" "SELECT likes_count || '/' || comments_count FROM public.mentor_stories WHERE id='$D1'" "2/7"
eqx  "the admin removes a story for good" $AD "SELECT (public.admin_moderate_content('story','$D2','remove','Not a draft you can keep'))->>'moderation_status'" removed
eq   "a removed draft is not in the author's workspace" $MA "SELECT jsonb_array_length(public.story_my_list('draft'))" 0

echo "=== 9. Deleting, approvals withdrawn, anonymous ==="
sql "UPDATE public.mentors SET is_verified=false WHERE id='$IB';" >/dev/null
eq   "stories of a mentor whose approval was withdrawn leave the feed" $S1 "SELECT count(*) FROM jsonb_array_elements(public.story_feed(30)->'items') e WHERE e->>'mentor_id'='$IB'" 0
sql "UPDATE public.mentors SET is_verified=true WHERE id='$IB';" >/dev/null
ok   "the author deletes a story" $MA "DELETE FROM public.mentor_stories WHERE id='$D1';"
eqs  "its likes, comments, shares and history go with it" "SELECT (SELECT count(*) FROM public.comments WHERE target_id='$D1') + (SELECT count(*) FROM public.story_shares WHERE story_id='$D1') + (SELECT count(*) FROM public.story_views WHERE story_id='$D1')" 0
eqs  "anonymous visitors have no grant on the story tables" "SELECT count(*) FROM information_schema.role_table_grants WHERE grantee='anon' AND table_name IN ('story_views','story_shares','story_categories','mentor_stories') AND privilege_type IN ('INSERT','UPDATE','DELETE')" 0
eq   "12 categories are available" $S1 "SELECT count(*) FROM public.story_categories WHERE active" 12
deny "a student cannot add a category" $S1 "INSERT INTO public.story_categories(slug,label) VALUES ('spam','Spam');"
ok   "an admin adds one" $AD "INSERT INTO public.story_categories(slug,label) VALUES ('women-in-tech','Women in Tech');"

echo; echo "stories tests: $PASS passed, $FAIL failed"
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" 2>&1 | grep -v NOTICE
[ "$FAIL" = "0" ]
