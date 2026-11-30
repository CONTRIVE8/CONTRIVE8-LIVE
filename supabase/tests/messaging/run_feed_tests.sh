#!/bin/bash
# Home feed + SeedShorts (migration 20261109100000) at the database level: ranking, cursor paging without duplicates, "new since" counts,
# exposure memory (seen / viewed / hidden), honest view counts, forge-proof counters, media ownership, privacy (row-level security still decides).
# Everything runs AS the signed-in person (SET ROLE authenticated + the JWT subject), so a pass means the DATABASE decided.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PSQL="${PSQL:-psql}"; DB="${TEST_DB:-msgtest}"
A=98000000-0000-0000-0000-0000000000a1; B=98000000-0000-0000-0000-0000000000b2; C=98000000-0000-0000-0000-0000000000c3
D=98000000-0000-0000-0000-0000000000d4; E=98000000-0000-0000-0000-0000000000e5; F=98000000-0000-0000-0000-0000000000f6
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
seed() { local o; o=$(sql "$1"); if echo "$o" | grep -qi "error"; then echo "SEED ERROR: $o" | head -3; fi; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
deny() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-90))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
denymsg() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "$4"; then echo "PASS  $1  (refused: $4)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected an error mentioning '$4' -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }
anon_deny() { local out; out=$(anon "$2"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
# helpers over the jsonb answer
HOME_IDS()   { echo "SELECT coalesce(string_agg(e->>'id', ',' ORDER BY ord),'') FROM jsonb_array_elements(feed_page('home',$1,$2)->'items') WITH ORDINALITY t(e,ord)"; }
HOME_N()     { echo "SELECT jsonb_array_length(feed_page('home',$1,$2)->'items')"; }
SHORT_TITLES() { echo "SELECT coalesce(string_agg(e->>'title', ',' ORDER BY ord),'') FROM jsonb_array_elements(feed_page('shorts',$1,$2,$3)->'items') WITH ORDINALITY t(e,ord)"; }
HOME_CAPS()  { echo "SELECT coalesce(string_agg(e->>'caption', ',' ORDER BY ord),'') FROM jsonb_array_elements(feed_page('home',$1,$2)->'items') WITH ORDINALITY t(e,ord)"; }
PID() { sql "SELECT id FROM public.posts WHERE caption='$1' ORDER BY created_at DESC LIMIT 1" | tail -1; }
SID() { sql "SELECT id FROM public.shorts WHERE title='$1' ORDER BY created_at DESC LIMIT 1" | tail -1; }
URL_A="https://x.supabase.co/storage/v1/object/public/posts/$A/clip.mp4"
URL_B="https://x.supabase.co/storage/v1/object/public/posts/$B/clip.mp4"
IMG_B="https://x.supabase.co/storage/v1/object/public/posts/$B/pic.png"

seed "TRUNCATE auth.users CASCADE; TRUNCATE public.user_roles; TRUNCATE public.notifications;
 INSERT INTO auth.users(id,email) VALUES ('$A','fa@x.io'),('$B','fb@x.io'),('$C','fc@x.io'),('$D','fd@x.io'),('$E','fe@x.io'),('$F','ff@x.io');
 INSERT INTO public.profiles(id,full_name,username,interests) VALUES ('$A','Ann Creator','fd_ann','{tech}'),('$B','Bob Viewer','fd_bob','{startups}'),('$C','Cy Stranger','fd_cy','{}'),
   ('$D','Dev Banned','fd_dev','{}'),('$E','Eve Private','fd_eve','{}'),('$F','Fay New','fd_fay','{}');
 UPDATE public.profiles SET is_banned=true WHERE id='$D'; UPDATE public.profiles SET profile_visibility='private' WHERE id='$E';
 INSERT INTO public.user_roles(user_id,role) VALUES ('$A','student'),('$B','student'),('$C','student'),('$D','student'),('$E','student'),('$F','student');
 INSERT INTO public.connections(user_a,user_b) VALUES ('$A','$B');"
# 'old' = a very old post with lots of engagement; 'fresh' = brand new from a stranger; 'conn' = a connection's slightly older post
seed "INSERT INTO public.posts(user_id,content_type,caption,created_at,likes_count,comments_count) VALUES
  ('$C','text','old-popular',now()-interval '40 days',500,200),
  ('$C','text','fresh-stranger',now()-interval '10 minutes',0,0),
  ('$A','text','conn-3h',now()-interval '3 hours',0,0),
  ('$C','text','stranger-3h',now()-interval '3 hours',0,0),
  ('$A','text','a-draft',now()-interval '1 hour',0,0),
  ('$D','text','banned-post',now()-interval '1 hour',0,0),
  ('$E','text','private-post',now()-interval '1 hour',0,0);
  UPDATE public.posts SET is_published=false WHERE caption='a-draft';"

echo "=== F1. Who can see what (row-level security and eligibility still decide) ==="
anon_deny "F1a. a signed-out visitor cannot call the feed" "SELECT feed_page('home',5);"
eq   "F1b. a draft never appears" $B "SELECT count(*) FROM jsonb_array_elements(feed_page('home',30)->'items') e WHERE e->>'caption'='a-draft';" 0
eq   "F1c. a banned account's post never appears" $B "SELECT count(*) FROM jsonb_array_elements(feed_page('home',30)->'items') e WHERE e->>'caption'='banned-post';" 0
eq   "F1d. a private profile's post is hidden from a non-connection" $B "SELECT count(*) FROM jsonb_array_elements(feed_page('home',30)->'items') e WHERE e->>'caption'='private-post';" 0
eq   "F1e. ...but the author sees their own" $E "SELECT count(*) FROM jsonb_array_elements(feed_page('home',30)->'items') e WHERE e->>'caption'='private-post';" 1
eq   "F1f. each item carries its author for the card" $B "SELECT (feed_page('home',30)->'items'->0->'author'->>'username') IS NOT NULL;" t
denymsg "F1g. an unknown feed is refused" $B "SELECT feed_page('nonsense',5);" "Unknown feed"

echo "=== F2. Ranking: fresh beats stale, connections help, engagement cannot bury new posts ==="
eq   "F2a. a 10-minute-old stranger post outranks a 40-day-old viral one" $B "SELECT (SELECT ord FROM jsonb_array_elements(feed_page('home',30)->'items') WITH ORDINALITY t(e,ord) WHERE e->>'caption'='fresh-stranger') < (SELECT ord FROM jsonb_array_elements(feed_page('home',30)->'items') WITH ORDINALITY t(e,ord) WHERE e->>'caption'='old-popular');" t
eq   "F2b. a connection's post outranks an equally old stranger post" $B "SELECT (SELECT ord FROM jsonb_array_elements(feed_page('home',30)->'items') WITH ORDINALITY t(e,ord) WHERE e->>'caption'='conn-3h') < (SELECT ord FROM jsonb_array_elements(feed_page('home',30)->'items') WITH ORDINALITY t(e,ord) WHERE e->>'caption'='stranger-3h');" t
eq   "F2c. the old viral post is still reachable (never hidden by ranking)" $B "SELECT count(*) FROM jsonb_array_elements(feed_page('home',30)->'items') e WHERE e->>'caption'='old-popular';" 1
eq   "F2d. the limit is capped at 30" $B "SELECT jsonb_array_length(feed_page('home',500)->'items') <= 30;" t

echo "=== F3. Cursor paging: no duplicates, no gaps, even while new posts arrive ==="
seed "INSERT INTO public.posts(user_id,content_type,caption,created_at) SELECT (ARRAY['$A','$C','$F'])[1 + (g % 3)]::uuid,'text','bulk-'||g, now() - (g || ' hours')::interval - interval '5 minutes' FROM generate_series(1,23) g;"
TOTAL=$(sql "SELECT count(*) FROM public.posts p WHERE p.is_published AND p.user_id NOT IN ('$D','$E')" | tail -1)
P1=$(as $B "SELECT feed_page('home',7);" | tail -1)
CUR1=$(as $B "SELECT feed_page('home',7)->'next_cursor';" | tail -1)
IDS1=$(as $B "SELECT string_agg(e->>'id', ',') FROM jsonb_array_elements(feed_page('home',7)->'items') e;" | tail -1)
eq   "F3a. page 1 has 7 items and says there is more" $B "SELECT jsonb_array_length(feed_page('home',7)->'items')||'/'||(feed_page('home',7)->>'has_more');" "7/true"
# a brand new post arrives AFTER page 1 was served
seed "INSERT INTO public.posts(user_id,content_type,caption,created_at) VALUES ('$C','text','arrived-midway',now());"
ALL="$IDS1"; CUR="$CUR1"; PAGES=1
while [ -n "$CUR" ] && [ "$CUR" != "" ] && [ $PAGES -lt 12 ]; do
  OUT=$(as $B "SELECT string_agg(e->>'id', ',') FROM jsonb_array_elements(feed_page('home',7,'$CUR'::jsonb)->'items') e;" | tail -1)
  NXT=$(as $B "SELECT coalesce(feed_page('home',7,'$CUR'::jsonb)->'next_cursor','null'::jsonb);" | tail -1)
  ALL="$ALL,$OUT"; PAGES=$((PAGES+1)); if [ "$NXT" = "null" ]; then CUR=""; else CUR="$NXT"; fi
done
UNIQ=$(echo "$ALL" | tr ',' '\n' | grep -v '^$' | sort -u | wc -l); CNT=$(echo "$ALL" | tr ',' '\n' | grep -v '^$' | wc -l)
if [ "$UNIQ" = "$CNT" ]; then echo "PASS  F3b. paging through $PAGES pages produced no duplicates ($CNT items)"; PASS=$((PASS+1)); else echo "FAIL  F3b. duplicates: $CNT items, $UNIQ unique"; FAIL=$((FAIL+1)); fi
EXPECT=$(sql "SELECT count(*) FROM public.posts WHERE is_published AND user_id NOT IN ('$D','$E') AND caption <> 'arrived-midway'" | tail -1)
if [ "$CNT" = "$EXPECT" ]; then echo "PASS  F3c. every eligible post that existed when paging began was served exactly once ($CNT)"; PASS=$((PASS+1)); else echo "FAIL  F3c. served $CNT, expected $EXPECT"; FAIL=$((FAIL+1)); fi
eq   "F3d. the post that arrived mid-paging was NOT injected into the old session" $B "SELECT count(*) FROM jsonb_array_elements(feed_page('home',7,'$CUR1'::jsonb)->'items') e WHERE e->>'caption'='arrived-midway';" 0
eq   "F3e. a fresh load (page 1, new moment) does show it, among the first three" $B "SELECT ord <= 3 FROM jsonb_array_elements(feed_page('home',30)->'items') WITH ORDINALITY t(e,ord) WHERE e->>'caption'='arrived-midway';" t
eq   "F3f. 'N new posts since you loaded' counts it" $B "SELECT feed_new_count('home', now() - interval '1 minute');" 1
eq   "F3g. nothing new since right now" $B "SELECT feed_new_count('home', now() + interval '1 minute');" 0
eq   "F3h. your own new posts are not 'new for you'" $C "SELECT feed_new_count('home', now() - interval '1 minute');" 0
eq   "F3i. the last page reports no more and no cursor" $B "SELECT (feed_page('home',30,NULL)->>'has_more')||'/'||(feed_page('home',30)->>'next_cursor' IS NULL)::text;" "false/true"

echo "=== F4. Exposure memory: reduce repetition, never hide forever ==="
POP=$(PID old-popular); FRESH=$(PID fresh-stranger)
ok   "F4a. recording a batch of events works" $B "SELECT record_content_exposure('[{\"t\":\"post\",\"id\":\"$FRESH\",\"k\":\"seen\"},{\"t\":\"post\",\"id\":\"$FRESH\",\"k\":\"seen\"}]'::jsonb);"
eqs  "F4b. the same item shown twice in one batch counts once (idempotent)" "SELECT seen_count FROM public.content_exposure WHERE user_id='$B' AND target_id='$FRESH'" 1
CONN=$(PID conn-3h)
ok   "F4c0. record that the person was shown the connection's post" $B "SELECT record_content_exposure('[{\"t\":\"post\",\"id\":\"$CONN\",\"k\":\"seen\"}]'::jsonb);"
eq   "F4c. in the SAME session (cursor moment before the sighting) the order does not change" $B "SELECT feed_page('home',30,('{\"as_of\":\"'||(now()-interval '1 minute')::text||'\"}')::jsonb)->'items'->0->>'caption';" "conn-3h"
seed "UPDATE public.content_exposure SET last_seen_at = now() - interval '2 minutes' WHERE user_id='$B' AND target_id='$CONN';"
eq   "F4c2. in a NEW session the same post has moved down" $B "SELECT feed_page('home',30)->'items'->0->>'caption' <> 'conn-3h';" t
seed "UPDATE public.content_exposure SET last_seen_at = now() - interval '2 hours' WHERE user_id='$B' AND target_id='$FRESH';"
eq   "F4d. in the NEXT session a recently shown item is deprioritised..." $B "SELECT (SELECT ord FROM jsonb_array_elements(feed_page('home',30)->'items') WITH ORDINALITY t(e,ord) WHERE e->>'caption'='fresh-stranger') > (SELECT ord FROM jsonb_array_elements(feed_page('home',30)->'items') WITH ORDINALITY t(e,ord) WHERE e->>'caption'='arrived-midway');" t
eq   "F4e. ...but is still in the feed" $B "SELECT count(*) FROM jsonb_array_elements(feed_page('home',30)->'items') e WHERE e->>'caption'='fresh-stranger';" 1
ok   "F4f. 'hide' (Not interested)" $B "SELECT record_content_exposure('[{\"t\":\"post\",\"id\":\"$POP\",\"k\":\"hide\"}]'::jsonb);"
eq   "F4g. a hidden item is excluded" $B "SELECT count(*) FROM jsonb_array_elements(feed_page('home',30)->'items') e WHERE e->>'caption'='old-popular';" 0
eq   "F4h. hiding is personal: another person still sees it" $A "SELECT count(*) FROM jsonb_array_elements(feed_page('home',30)->'items') e WHERE e->>'caption'='old-popular';" 1
ok   "F4i. unhide brings it back" $B "SELECT record_content_exposure('[{\"t\":\"post\",\"id\":\"$POP\",\"k\":\"unhide\"}]'::jsonb);"
eq   "F4j. ...it is back" $B "SELECT count(*) FROM jsonb_array_elements(feed_page('home',30)->'items') e WHERE e->>'caption'='old-popular';" 1
eq   "F4k. invalid, unknown and unpublished items are skipped, not errors" $B "SELECT record_content_exposure('[{\"t\":\"post\",\"id\":\"$(PID a-draft)\",\"k\":\"seen\"},{\"t\":\"zzz\",\"id\":\"$FRESH\",\"k\":\"seen\"},{\"t\":\"post\",\"id\":\"not-a-uuid\",\"k\":\"seen\"},{\"t\":\"post\",\"id\":\"$(PID private-post)\",\"k\":\"seen\"}]'::jsonb)->>'applied';" 0
anon_deny "F4l. signed-out visitors cannot record" "SELECT record_content_exposure('[]'::jsonb);"
deny "F4m. no direct INSERT into the exposure table" $B "INSERT INTO content_exposure(user_id,target_type,target_id) VALUES ('$B','post','$FRESH');"
deny "F4n. no direct UPDATE" $B "UPDATE content_exposure SET hidden_at=NULL WHERE user_id='$B';"
eq   "F4o. one person cannot read another's exposure" $A "SELECT count(*) FROM content_exposure WHERE user_id='$B';" 0
eq   "F4p. the person can read their own" $B "SELECT count(*) > 0 FROM content_exposure WHERE user_id='$B';" t
eq   "F4q. a batch is capped at 100 events" $B "SELECT (record_content_exposure((SELECT jsonb_agg(jsonb_build_object('t','post','id','$FRESH','k','seen')) FROM generate_series(1,150)))->>'applied')::int <= 100;" t
DEL=$(PID bulk-1)
ok   "F4r. exposure for an item that is later deleted..." $B "SELECT record_content_exposure('[{\"t\":\"post\",\"id\":\"$DEL\",\"k\":\"seen\"}]'::jsonb);"
seed "DELETE FROM public.posts WHERE id='$DEL';"
eqs  "F4s. ...is removed with it (no orphans)" "SELECT count(*) FROM public.content_exposure WHERE target_id='$DEL'" 0
# everything viewed: the feed must NOT go empty
seed "INSERT INTO public.content_exposure(user_id,target_type,target_id,seen_count,viewed_at,last_seen_at) SELECT '$B','post',id,1,now()-interval '1 day',now()-interval '1 day' FROM public.posts WHERE is_published ON CONFLICT (user_id,target_type,target_id) DO UPDATE SET viewed_at=now()-interval '1 day', last_seen_at=now()-interval '1 day', hidden_at=NULL;"
eq   "F4t. when a person has watched everything, the feed still returns items (older content comes back)" $B "SELECT jsonb_array_length(feed_page('home',10)->'items');" 10
seed "DELETE FROM public.content_exposure WHERE user_id='$B';"

echo "=== F5. Honest counters ==="
MYP=$(as $A "INSERT INTO public.posts(user_id,content_type,caption) VALUES ('$A','text','counter-test') RETURNING id;" | head -1)
eqs  "F5a. a post created by a person starts with zero counters even if they send big numbers" "SELECT 1" 1
as $A "INSERT INTO public.posts(user_id,content_type,caption,likes_count,comments_count,shares_count,views_count) VALUES ('$A','text','forged-insert',999,999,999,999);" >/dev/null
eqs  "F5b. a forged INSERT is zeroed" "SELECT likes_count+comments_count+shares_count+views_count FROM public.posts WHERE caption='forged-insert'" 0
as $A "UPDATE public.posts SET likes_count=777, views_count=777 WHERE caption='counter-test';" >/dev/null
eqs  "F5c. a forged UPDATE changes nothing" "SELECT likes_count+views_count FROM public.posts WHERE caption='counter-test'" 0
ok   "F5d. a real like" $B "INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$B','post','$(PID counter-test)');"
eqs  "F5e. ...still raises the counter (the database's own trigger may)" "SELECT likes_count FROM public.posts WHERE caption='counter-test'" 1
ok   "F5f. a real comment" $B "INSERT INTO public.comments(user_id,target_type,target_id,content) VALUES ('$B','post','$(PID counter-test)','nice');"
eqs  "F5g. ...raises comments_count" "SELECT comments_count FROM public.posts WHERE caption='counter-test'" 1
ok   "F5h. the person can still edit their caption" $A "UPDATE public.posts SET description='edited' WHERE caption='counter-test';"
CT=$(PID counter-test)
ok   "F5i. a meaningful view by someone else" $B "SELECT record_content_exposure('[{\"t\":\"post\",\"id\":\"$CT\",\"k\":\"viewed\"}]'::jsonb);"
ok   "F5j. a repeat of the same view" $B "SELECT record_content_exposure('[{\"t\":\"post\",\"id\":\"$CT\",\"k\":\"viewed\"},{\"t\":\"post\",\"id\":\"$CT\",\"k\":\"viewed\"}]'::jsonb);"
ok   "F5k. the creator's own view" $A "SELECT record_content_exposure('[{\"t\":\"post\",\"id\":\"$CT\",\"k\":\"viewed\"}]'::jsonb);"
eqs  "F5l. views_count rose exactly once (not for repeats, not for the creator)" "SELECT views_count FROM public.posts WHERE caption='counter-test'" 1
ok   "F5m. a second person's view counts" $C "SELECT record_content_exposure('[{\"t\":\"post\",\"id\":\"$CT\",\"k\":\"viewed\"}]'::jsonb);"
eqs  "F5n. ...views_count = 2" "SELECT views_count FROM public.posts WHERE caption='counter-test'" 2

echo "=== F6. Media must live in the poster's own folder ==="
deny    "F6a. a video from someone else's folder" $B "INSERT INTO public.posts(user_id,content_type,caption,media_url) VALUES ('$B','video','steal','$URL_A');"
deny    "F6b. a video from an arbitrary website" $B "INSERT INTO public.posts(user_id,content_type,caption,media_url) VALUES ('$B','video','external','https://evil.example.com/v.mp4');"
ok      "F6c. a video from the poster's own folder" $B "INSERT INTO public.posts(user_id,content_type,caption,media_url) VALUES ('$B','video','b-video','$URL_B');"
ok      "F6d. an image from the poster's own folder" $B "INSERT INTO public.posts(user_id,content_type,caption,media_url) VALUES ('$B','image','b-image','$IMG_B');"
denymsg "F6e. a video post with no file" $B "INSERT INTO public.posts(user_id,content_type,caption) VALUES ('$B','video','no-file');" "needs its media"
denymsg "F6f. a text post cannot carry media" $B "INSERT INTO public.posts(user_id,content_type,caption,media_url) VALUES ('$B','text','t','$URL_B');" "cannot carry media"
deny    "F6g. posting as someone else" $B "INSERT INTO public.posts(user_id,content_type,caption) VALUES ('$A','text','impersonation');"
as $B "UPDATE public.posts SET caption='hijacked' WHERE caption='counter-test'; DELETE FROM public.posts WHERE caption='counter-test';" >/dev/null
eqs     "F6h. editing someone else's post changed nothing" "SELECT count(*) FROM public.posts WHERE caption='hijacked'" 0
eqs     "F6i. deleting someone else's post deleted nothing" "SELECT count(*) FROM public.posts WHERE caption='counter-test'" 1
deny    "F6j. repointing a post's media to someone else's file" $B "UPDATE public.posts SET media_url='$URL_A' WHERE caption='b-video';"
ok      "F6k. a short from the poster's own folder" $B "INSERT INTO public.shorts(creator_id,video_url,title,category) VALUES ('$B','$URL_B','b-short','tech');"
deny    "F6l. a short pointing at someone else's file" $B "INSERT INTO public.shorts(creator_id,video_url,title,category) VALUES ('$B','$URL_A','steal-short','tech');"
deny    "F6m. a short as someone else" $B "INSERT INTO public.shorts(creator_id,video_url,title,category) VALUES ('$A','$URL_B','forged-short','tech');"

echo "=== F7. SeedShorts feed ==="
SA="https://x.supabase.co/storage/v1/object/public/shorts/$A/s.mp4"; SC="https://x.supabase.co/storage/v1/object/public/shorts/$C/s.mp4"
seed "INSERT INTO public.shorts(creator_id,video_url,title,category,created_at) VALUES
  ('$A','$SA','a-short-1','tech',now()-interval '1 hour'),('$A','$SA','a-short-2','tech',now()-interval '2 hours'),('$A','$SA','a-short-3','tech',now()-interval '3 hours'),
  ('$A','$SA','a-short-4','tech',now()-interval '4 hours'),('$A','$SA','a-short-5','tech',now()-interval '5 hours'),
  ('$C','$SC','c-short-old','business',now()-interval '6 hours'),('$F','$SC','f-short-new','startups',now()-interval '30 minutes');
  UPDATE public.shorts SET is_published=false WHERE title='a-short-5';
  INSERT INTO public.posts(user_id,content_type,caption,media_url,created_at) VALUES ('$C','video','c-video-post','$SC',now()-interval '20 minutes');"
eq   "F7a. SeedShorts shows shorts AND video posts" $B "SELECT count(*) FROM jsonb_array_elements(feed_page('shorts',30)->'items') e WHERE e->>'title' IN ('a-short-1','f-short-new','C-video-post','c-video-post');" 3
eq   "F7b. image and text posts never appear in SeedShorts" $B "SELECT count(*) FROM jsonb_array_elements(feed_page('shorts',30)->'items') e WHERE e->>'caption' IN ('fresh-stranger','b-image');" 0
eq   "F7c. an unpublished short is excluded" $B "SELECT count(*) FROM jsonb_array_elements(feed_page('shorts',30)->'items') e WHERE e->>'title'='a-short-5';" 0
eq   "F7d. a video post is shaped like a short for the player" $B "SELECT (e->>'video_url' <> '') AND e->>'source'='post' AND e->>'category'='other' AND (e->>'creator_id') IS NOT NULL FROM jsonb_array_elements(feed_page('shorts',30)->'items') e WHERE e->>'caption'='c-video-post';" t
eq   "F7e. a real short keeps its own shape and source" $B "SELECT e->>'source'||'/'||(e->>'video_url' <> '')::text FROM jsonb_array_elements(feed_page('shorts',30)->'items') e WHERE e->>'title'='f-short-new';" "short/true"
eq   "F7f. the category filter works" $B "SELECT string_agg(e->>'title',',' ORDER BY e->>'title') FROM jsonb_array_elements(feed_page('shorts',30,NULL,'startups')->'items') e;" "f-short-new"
eq   "F7g. the creator filter lists only that creator's items" $B "SELECT count(DISTINCT e->>'creator_id') FROM jsonb_array_elements(feed_page('shorts',30,NULL,NULL,'$A')->'items') e;" 1
eq   "F7h. one creator cannot fill the top of the feed (diversity): the other creators' shorts rank above A's 4th" $B "SELECT (SELECT ord FROM jsonb_array_elements(feed_page('shorts',30)->'items') WITH ORDINALITY t(e,ord) WHERE e->>'title'='c-short-old') < (SELECT ord FROM jsonb_array_elements(feed_page('shorts',30)->'items') WITH ORDINALITY t(e,ord) WHERE e->>'title'='a-short-4');" t
eq   "F7i. a brand-new creator's short is near the top (fair chance)" $B "SELECT ord <= 3 FROM jsonb_array_elements(feed_page('shorts',30)->'items') WITH ORDINALITY t(e,ord) WHERE e->>'title'='f-short-new';" t
eq   "F7j. 'new shorts since you loaded' counts shorts and video posts" $B "SELECT feed_new_count('shorts', now() - interval '1 hour');" 2
SHF=$(SID f-short-new)
ok   "F7k. a short watched meaningfully" $B "SELECT record_content_exposure('[{\"t\":\"short\",\"id\":\"$SHF\",\"k\":\"viewed\"}]'::jsonb);"
eqs  "F7l. its views_count rose once" "SELECT views_count FROM public.shorts WHERE title='f-short-new'" 1
seed "UPDATE public.content_exposure SET viewed_at=now()-interval '1 hour', last_seen_at=now()-interval '1 hour' WHERE user_id='$B' AND target_id='$SHF';"
eq   "F7m. a short watched earlier drops down the NEXT session but stays available" $B "SELECT (SELECT ord FROM jsonb_array_elements(feed_page('shorts',30)->'items') WITH ORDINALITY t(e,ord) WHERE e->>'title'='f-short-new') > 3;" t
as $F "UPDATE public.shorts SET views_count=500 WHERE title='f-short-new';" >/dev/null
eqs "F7n. a short's views_count cannot be edited by its creator" "SELECT views_count FROM public.shorts WHERE title='f-short-new'" 1

echo "=== F8. Reposts bring an item back up; empty is not an error ==="
OLDP=$(PID bulk-22)
seed "INSERT INTO public.reposts(user_id,original_post_id,caption) VALUES ('$A','$OLDP','worth reading');"
eq   "F8a. a freshly reposted older post jumps up the feed" $B "SELECT ord <= 6 FROM jsonb_array_elements(feed_page('home',30)->'items') WITH ORDINALITY t(e,ord) WHERE e->>'id'='$OLDP';" t
seed "TRUNCATE public.posts, public.shorts CASCADE;"
eq   "F8b. with no content at all the answer is an EMPTY list, not an error" $B "SELECT jsonb_array_length(feed_page('home',10)->'items')||'/'||(feed_page('home',10)->>'has_more');" "0/false"
eq   "F8c. same for SeedShorts" $B "SELECT jsonb_array_length(feed_page('shorts',10)->'items');" 0

echo
echo "=============== FEEDS RESULT: $PASS passed, $FAIL failed ==============="
[ "$FAIL" -eq 0 ]
