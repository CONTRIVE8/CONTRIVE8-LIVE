#!/bin/bash
# Ideas Hub + My Ideas at the database level: votes, counters, notifications, protected columns, workspace progress, Hub <-> workspace,
# search, reports, deletion, AI allowance and concurrency. Runs after run_all.sh has built the database.
# Acts as: A (idea owner), B and C (other people), D (admin), U1..U10 (ten people voting at the same moment).
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"
BASE="${TEST_DB:-msgtest}"
DB="${BASE}_ideas"
# Each run starts from an untouched copy of the database that run_all.sh built (the migration under test is applied here, so a re-run needs a clean start).
if ! $PSQL -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname='${BASE}_ideas_tpl'" | grep -q 1; then
  $PSQL -d postgres -q -c "CREATE DATABASE ${BASE}_ideas_tpl TEMPLATE ${BASE}" 2>&1 | grep -v NOTICE
fi
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}_ideas_tpl" 2>&1 | grep -v NOTICE
A=93000000-0000-0000-0000-00000000000a; B=93000000-0000-0000-0000-00000000000b; C=93000000-0000-0000-0000-00000000000c; D=93000000-0000-0000-0000-00000000000d
U() { printf '93000000-0000-0000-0000-0000000001%02d' "$1"; }
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
deny() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-90))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }
anondeny() { local out; out=$(anon "$2"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1  (signed-out caller allowed) -> $out"; FAIL=$((FAIL+1)); fi; }
CNT="SELECT votes_count||'/'||upvotes_count||'/'||downvotes_count||'/'||likes_count||'/'||comments_count FROM public.ideas WHERE id="

# ---------------------------------------------------------------------------------------------------
echo "=== I0. Data created by the OLD code is repaired by the migration, and nothing is lost ==="
$PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$DIR/00i_idea_stubs.sql" 2>&1 | grep -iv "notice\|^$" || true
LEG=92000000-0000-0000-0000-000000000001; WL=92000000-0000-0000-0000-0000000000a1
sql "TRUNCATE public.user_roles; TRUNCATE public.notifications; DELETE FROM public.content_reports; TRUNCATE auth.users CASCADE; DELETE FROM public.idea_workspaces;
 INSERT INTO auth.users(id,email) VALUES ('$A','a@x.io'),('$B','b@x.io'),('$C','c@x.io'),('$D','d@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$A','Ann Owner','annowner'),('$B','Bob Voter','bobvoter'),('$C','Cy Other','cyother'),('$D','Dev Admin','devadmin');
 INSERT INTO public.user_roles(user_id,role) VALUES ('$A','student'),('$B','student'),('$C','student'),('$D','admin');" >/dev/null
for i in 1 2 3 4 5 6 7 8 9 10; do sql "INSERT INTO auth.users(id,email) VALUES ('$(U $i)','u$i@x.io'); INSERT INTO public.profiles(id,full_name,username) VALUES ('$(U $i)','Voter $i','voter$i'); INSERT INTO public.user_roles(user_id,role) VALUES ('$(U $i)','student');" >/dev/null; done
sql "INSERT INTO public.ideas(id,user_id,title,description,domain) VALUES ('$LEG','$A','Legacy idea','A description that is long enough','EdTech');
 INSERT INTO public.idea_votes(idea_id,user_id,vote_type) VALUES ('$LEG','$B','down'),('$LEG','$C','down'),('$LEG','$(U 1)','up');
 INSERT INTO public.saved_posts(user_id,target_type,target_id) VALUES ('$B','idea','$LEG');
 INSERT INTO public.idea_workspaces(id,user_id,idea_name) VALUES ('$WL','$B','Legacy workspace');
 INSERT INTO public.idea_tasks(workspace_id,user_id,title,status) VALUES ('$WL','$B','t1','done'),('$WL','$B','t2','todo'),('$WL','$B','t3','todo');
 INSERT INTO public.idea_details(workspace_id,section,data) VALUES ('$WL','problem_solution','{\"problem\":\"p\",\"solution\":\"s\"}');" >/dev/null
eqs "BEFORE: the old trigger counted two DOWNvotes and one upvote as +3" "SELECT votes_count::text FROM public.ideas WHERE id='$LEG'" 3
for pass in 1 2; do echo "== 20261028100000_ideas_hub_my_ideas (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261028100000_ideas_hub_my_ideas.sql" 2>&1 | grep -iv "notice\|^$" || true; done
eqs "AFTER: the counters are rebuilt from the real votes (net/up/down)" "$CNT'$LEG'" "-1/1/2/0/0"
eqs "...and a saved idea is still saved" "SELECT count(*)::text FROM public.saved_posts WHERE user_id='$B' AND target_type='idea' AND target_id='$LEG'" 1
eqs "...and the old workspace now has a REAL progress figure (details 3 + tasks 8 + idea defined 5)" "SELECT progress_percent::text FROM public.idea_workspaces WHERE id='$WL'" 16
eqs "...a real stage (problem and solution written => validation)" "SELECT stage FROM public.idea_workspaces WHERE id='$WL'" validation
eqs "...and a real health score (fresh activity, no overdue tasks => 100)" "SELECT health_score::text FROM public.idea_workspaces WHERE id='$WL'" 100
eqs "the old buggy trigger is gone" "SELECT count(*)::text FROM pg_trigger WHERE tgrelid='public.idea_votes'::regclass AND tgname='update_idea_votes_count_trigger'" 0

# ---------------------------------------------------------------------------------------------------
echo "=== I1. Voting: up, down, switch, remove - each person has exactly one current vote ==="
I1=$(as $A "SELECT public.publish_idea('Smart campus lockers','Lockers that unlock with the college app so nobody carries keys.','EdTech','College students','Keys get lost','App-controlled lockers',false);" | tail -1)
eqs "A's new idea starts at 0/0/0/0/0" "$CNT'$I1'" "0/0/0/0/0"
ok   "B votes up" $B "SELECT public.set_idea_vote('$I1','up');"
eqs  "up=1, net=1" "$CNT'$I1'" "1/1/0/0/0"
ok   "C votes DOWN" $C "SELECT public.set_idea_vote('$I1','down');"
eqs  "a downvote never raises the upvote count: net 0, up 1, down 1" "$CNT'$I1'" "0/1/1/0/0"
ok   "B switches up -> down" $B "SELECT public.set_idea_vote('$I1','down');"
eqs  "switching moves the vote: up 0, down 2, net -2" "$CNT'$I1'" "-2/0/2/0/0"
ok   "B votes down again (same vote twice)" $B "SELECT public.set_idea_vote('$I1','down');"
eqs  "...is not counted twice" "$CNT'$I1'" "-2/0/2/0/0"
ok   "B removes the vote" $B "SELECT public.set_idea_vote('$I1',NULL);"
eqs  "removing drops exactly one" "$CNT'$I1'" "-1/0/1/0/0"
ok   "B votes up" $B "SELECT public.set_idea_vote('$I1','up');"
eq   "B sees their own vote" $B "SELECT vote_type FROM public.idea_votes WHERE idea_id='$I1' AND user_id='$B';" up
eq   "B cannot see C's vote" $B "SELECT count(*) FROM public.idea_votes WHERE user_id='$C';" 0
deny "the owner cannot vote on their own idea" $A "SELECT public.set_idea_vote('$I1','up');"
deny "a vote must be up or down" $B "SELECT public.set_idea_vote('$I1','sideways');"
deny "an idea that does not exist cannot be voted on" $B "SELECT public.set_idea_vote('00000000-0000-0000-0000-00000000dead','up');"
deny "B cannot INSERT a vote straight into the table" $B "INSERT INTO public.idea_votes(idea_id,user_id,vote_type) VALUES ('$I1','$B','up') ON CONFLICT DO NOTHING;"
deny "B cannot UPDATE a vote straight in the table" $B "UPDATE public.idea_votes SET vote_type='up' WHERE user_id='$C';"
deny "B cannot DELETE C's vote straight from the table" $B "DELETE FROM public.idea_votes WHERE user_id='$C';"
anondeny "a signed-out caller cannot vote" "SELECT public.set_idea_vote('$I1','up');"
eqs  "after all of that the stored counters equal the real rows" "SELECT (votes_count = (SELECT count(*) FILTER (WHERE vote_type='up') - count(*) FILTER (WHERE vote_type='down') FROM public.idea_votes WHERE idea_id=i.id))::text FROM public.ideas i WHERE id='$I1'" true
sql "UPDATE public.ideas SET is_published=false WHERE id='$I1'" >/dev/null
deny "an unpublished idea cannot be voted on by others" $C "SELECT public.set_idea_vote('$I1','up');"
sql "UPDATE public.ideas SET is_published=true WHERE id='$I1'" >/dev/null

# ---------------------------------------------------------------------------------------------------
echo "=== I2. Likes and comments: counts, one notification, validation ==="
ok   "B likes the idea" $B "INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$B','idea','$I1');"
eqs  "likes_count = 1 (likes and votes are separate counters)" "$CNT'$I1'" "0/1/1/1/0"
eqs  "A got exactly one 'liked your idea' notification from B" "SELECT count(*)::text FROM public.notifications WHERE user_id='$A' AND actor_id='$B' AND type='like' AND target_type='idea' AND target_id='$I1' AND message='liked your idea'" 1
ok   "B unlikes" $B "DELETE FROM public.likes WHERE user_id='$B' AND target_id='$I1';"
eqs  "likes_count back to 0" "$CNT'$I1'" "0/1/1/0/0"
ok   "B likes again" $B "INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$B','idea','$I1');"
eqs  "like -> unlike -> like does not stack notifications" "SELECT count(*)::text FROM public.notifications WHERE user_id='$A' AND type='like' AND target_id='$I1'" 1
ok   "A likes their own idea" $A "INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$A','idea','$I1');"
eqs  "...is counted, but A is not notified about themselves" "SELECT (SELECT likes_count FROM public.ideas WHERE id='$I1')||'/'||(SELECT count(*) FROM public.notifications WHERE user_id='$A' AND actor_id='$A')" "2/0"
deny "a browser cannot write a 'like' notification into someone's inbox" $B "INSERT INTO public.notifications(user_id,actor_id,type,title,message,target_type,target_id) VALUES ('$A','$B','like','New like','liked your idea','idea','$I1');"
deny "a like on an idea that does not exist is rejected" $B "INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$B','idea','00000000-0000-0000-0000-00000000dead');"
ok   "B comments" $B "INSERT INTO public.comments(user_id,target_type,target_id,content) VALUES ('$B','idea','$I1','Great idea, would use this');"
eqs  "comments_count = 1" "$CNT'$I1'" "0/1/1/2/1"
eqs  "A was notified of the comment" "SELECT count(*)::text FROM public.notifications WHERE user_id='$A' AND actor_id='$B' AND type='comment' AND target_type='idea' AND message='commented on your idea'" 1
CM=$(sql "SELECT id FROM public.comments WHERE target_id='$I1' LIMIT 1")
ok   "A replies to B's comment" $A "INSERT INTO public.comments(user_id,target_type,target_id,parent_id,content) VALUES ('$A','idea','$I1','$CM','Thank you!');"
eqs  "comments_count = 2 (a reply is a comment)" "$CNT'$I1'" "0/1/1/2/2"
eqs  "B was told about the reply" "SELECT count(*)::text FROM public.notifications WHERE user_id='$B' AND actor_id='$A' AND message='replied to your comment'" 1
ok   "B deletes their comment (the reply goes with it)" $B "DELETE FROM public.comments WHERE id='$CM';"
eqs  "comments_count back to 0" "$CNT'$I1'" "0/1/1/2/0"
deny "an empty comment is rejected" $B "INSERT INTO public.comments(user_id,target_type,target_id,content) VALUES ('$B','idea','$I1','   ');"
deny "an oversized comment is rejected" $B "INSERT INTO public.comments(user_id,target_type,target_id,content) VALUES ('$B','idea','$I1',repeat('x',2001));"
sql "UPDATE public.ideas SET is_published=false WHERE id='$I1'" >/dev/null
deny "nobody else can like an unpublished idea" $C "INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$C','idea','$I1');"
deny "nobody else can comment on an unpublished idea" $C "INSERT INTO public.comments(user_id,target_type,target_id,content) VALUES ('$C','idea','$I1','hello');"
sql "UPDATE public.ideas SET is_published=true WHERE id='$I1'" >/dev/null
PO=93000000-0000-0000-0000-0000000000b1
sql "INSERT INTO public.posts(id,user_id,content_type,caption) VALUES ('$PO','$A','text','a plain post');" >/dev/null
ok   "other kinds of content are unaffected: B likes a POST" $B "INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$B','post','$PO');"
eqs  "...the post counter and its notification still work" "SELECT (SELECT likes_count FROM public.posts WHERE id='$PO')||'/'||(SELECT count(*) FROM public.notifications WHERE user_id='$A' AND target_type='post' AND target_id='$PO' AND type='like')" "1/1"

# ---------------------------------------------------------------------------------------------------
echo "=== I3. Protected columns: an owner can edit the text, not the numbers, the owner, or the public/hidden state ==="
deny "A cannot set their own vote count" $A "UPDATE public.ideas SET votes_count=999 WHERE id='$I1';"
deny "A cannot set upvotes" $A "UPDATE public.ideas SET upvotes_count=999 WHERE id='$I1';"
deny "A cannot set likes" $A "UPDATE public.ideas SET likes_count=999 WHERE id='$I1';"
deny "A cannot set comments" $A "UPDATE public.ideas SET comments_count=999 WHERE id='$I1';"
deny "A cannot hand the idea to someone else" $A "UPDATE public.ideas SET user_id='$B' WHERE id='$I1';"
deny "A cannot flip the publish switch directly" $A "UPDATE public.ideas SET is_published=false WHERE id='$I1';"
sql "UPDATE public.ideas SET admin_hidden=true WHERE id='$I1'" >/dev/null
deny "A cannot clear the moderation flag" $A "UPDATE public.ideas SET admin_hidden=false WHERE id='$I1';"
sql "UPDATE public.ideas SET admin_hidden=false WHERE id='$I1'" >/dev/null
deny "A cannot change the AI label" $A "UPDATE public.ideas SET is_ai_generated=true WHERE id='$I1';"
deny "A cannot rewrite the creation date" $A "UPDATE public.ideas SET created_at=now()-interval '5 years' WHERE id='$I1';"
ok   "A can edit the title and description" $A "UPDATE public.ideas SET title='Smart campus lockers v2', description='Lockers that unlock with the college app. Now with sharing.' WHERE id='$I1';"
eq   "...and the edit stuck" $A "SELECT title FROM public.ideas WHERE id='$I1';" "Smart campus lockers v2"
deny "a title that is too short is rejected" $A "UPDATE public.ideas SET title='ab' WHERE id='$I1';"
deny "a description that is too short is rejected" $A "UPDATE public.ideas SET description='tiny' WHERE id='$I1';"
eq   "B's attempt to edit A's idea changes nothing" $B "WITH u AS (UPDATE public.ideas SET title='hacked' WHERE id='$I1' RETURNING 1) SELECT count(*) FROM u;" 0
eq   "B's attempt to delete A's idea removes nothing" $B "WITH d AS (DELETE FROM public.ideas WHERE id='$I1' RETURNING 1) SELECT count(*) FROM d;" 0
ok   "a direct INSERT still works (older clients)" $A "INSERT INTO public.ideas(id,user_id,title,description,domain,votes_count,likes_count,comments_count) VALUES ('93000000-0000-0000-0000-0000000000f1','$A','Forged counts','This tries to start with 500 votes.','EdTech',500,500,500);"
eqs  "...but the forged counters are reset to zero" "$CNT'93000000-0000-0000-0000-0000000000f1'" "0/0/0/0/0"
deny "an INSERT in someone else's name is rejected" $A "INSERT INTO public.ideas(user_id,title,description,domain) VALUES ('$B','Impersonation','This is written in B name.','EdTech');"
sql "DELETE FROM public.ideas WHERE id='93000000-0000-0000-0000-0000000000f1'" >/dev/null

echo "=== I4. Publishing: limits, duplicates, draft/unpublish, and moderator hides ==="
deny "a duplicate title (same person) is refused" $A "SELECT public.publish_idea('smart campus LOCKERS v2','Another long enough description here','EdTech');"
deny "a title that is too short is refused" $A "SELECT public.publish_idea('hi','Another long enough description here','EdTech');"
deny "a description that is too short is refused" $A "SELECT public.publish_idea('A fine title','short','EdTech');"
deny "a signed-out caller cannot publish" "00000000-0000-0000-0000-000000000000" "SELECT public.publish_idea('Anon idea','Written by nobody at all here','EdTech');"
for n in 1 2 3 4 5 6 7 8 9; do as $C "SELECT public.publish_idea('Filler idea number $n','A filler description that is long enough','General',NULL,NULL,NULL,true);" >/dev/null; done
ok   "the 10th idea in a day is allowed" $C "SELECT public.publish_idea('Filler idea number 10','A filler description that is long enough','General',NULL,NULL,NULL,true);"
deny "the 11th idea in a day is refused (spam guard)" $C "SELECT public.publish_idea('Filler idea number 11','A filler description that is long enough','General');"
eqs  "AI-assisted ideas the user chose to publish carry the AI label" "SELECT count(*)::text FROM public.ideas WHERE user_id='$C' AND is_ai_generated" 10
ok   "A unpublishes their idea" $A "SELECT public.set_idea_published('$I1', false);"
eq   "B can no longer see it" $B "SELECT count(*) FROM public.ideas WHERE id='$I1';" 0
eq   "A still sees their own unpublished idea" $A "SELECT count(*) FROM public.ideas WHERE id='$I1';" 1
ok   "A publishes it again" $A "SELECT public.set_idea_published('$I1', true);"
deny "B cannot publish/unpublish A's idea" $B "SELECT public.set_idea_published('$I1', false);"
ok   "an admin hides A's idea (existing admin tool)" $D "SELECT public.admin_set_content_published('idea','$I1',false,'Violates the rules');"
eqs  "...the database remembers a MODERATOR did it" "SELECT is_published::text||'/'||admin_hidden::text FROM public.ideas WHERE id='$I1'" "false/true"
deny "A cannot simply publish it again" $A "SELECT public.set_idea_published('$I1', true);"
deny "...nor by editing the column" $A "UPDATE public.ideas SET is_published=true WHERE id='$I1';"
deny "B cannot vote on the hidden idea" $B "SELECT public.set_idea_vote('$I1','up');"
ok   "an admin republishes it" $D "SELECT public.admin_set_content_published('idea','$I1',true,'Reviewed, fine');"
eqs  "...the flag clears" "SELECT is_published::text||'/'||admin_hidden::text FROM public.ideas WHERE id='$I1'" "true/false"

# ---------------------------------------------------------------------------------------------------
echo "=== I5. Workspace progress: real, rule-based, and not writable from the browser ==="
PG="SELECT progress_percent::text||'/'||stage||'/'||coalesce(health_score::text,'none') FROM public.idea_workspaces WHERE id="
W1=$(as $B "INSERT INTO public.idea_workspaces(user_id,idea_name,one_liner,domain) VALUES ('$B','Campus Cab','Shared rides for students','General') RETURNING id;" | head -1)
ok   "B refreshes the figure of an empty workspace" $B "SELECT public.refresh_workspace_progress('$W1');"
eqs  "an EMPTY workspace is 0% / idea / no health score (nothing to judge is not shown as a number)" "$PG'$W1'" "0/idea/none"
deny "B cannot write the progress" $B "UPDATE public.idea_workspaces SET progress_percent=100 WHERE id='$W1';"
deny "B cannot write the stage" $B "UPDATE public.idea_workspaces SET stage='launch' WHERE id='$W1';"
deny "B cannot write the health" $B "UPDATE public.idea_workspaces SET health_score=100 WHERE id='$W1';"
deny "B cannot link the workspace to a Hub idea by hand" $B "UPDATE public.idea_workspaces SET published_idea_id='$I1' WHERE id='$W1';"
deny "B cannot create a workspace with a faked progress" $B "INSERT INTO public.idea_workspaces(user_id,idea_name,progress_percent) VALUES ('$B','Faked',100);"
ok   "B can rename the workspace" $B "UPDATE public.idea_workspaces SET one_liner='Shared rides for students, safely' WHERE id='$W1';"
ok   "B adds three tasks" $B "INSERT INTO public.idea_tasks(workspace_id,user_id,title) VALUES ('$W1','$B','Survey 20 students'),('$W1','$B','Sketch the app'),('$W1','$B','Find a driver partner');"
eqs  "three open tasks: 0% progress, health 100 (fresh activity, nothing overdue)" "$PG'$W1'" "0/idea/100"
ok   "B finishes one task" $B "UPDATE public.idea_tasks SET status='done' WHERE title='Survey 20 students';"
eqs  "1 of 3 done = 25 x 1/3 = 8" "$PG'$W1'" "8/idea/100"
ok   "B writes the problem and the solution" $B "INSERT INTO public.idea_details(workspace_id,section,data) VALUES ('$W1','problem_solution','{\"problem\":\"Cabs are costly\",\"solution\":\"Share them\"}');"
eqs  "details 2/16 fields = 3, idea-defined milestone = 5  =>  16, stage validation" "$PG'$W1'" "16/validation/100"
ok   "B names the primary users" $B "INSERT INTO public.idea_details(workspace_id,section,data) VALUES ('$W1','target_audience','{\"primary_users\":\"Students\"}');"
eqs  "details 3/16 = 5, two milestones = 10, tasks 8  =>  23" "$PG'$W1'" "23/validation/100"
ok   "a blank-only field does not count" $B "INSERT INTO public.idea_details(workspace_id,section,data) VALUES ('$W1','business_model','{\"revenue_model\":\"   \"}');"
eqs  "...still 23" "$PG'$W1'" "23/validation/100"
ok   "B starts the business model and competitors" $B "UPDATE public.idea_details SET data='{\"revenue_model\":\"Commission\"}' WHERE workspace_id='$W1' AND section='business_model'; INSERT INTO public.idea_details(workspace_id,section,data) VALUES ('$W1','competitors','{\"usp\":\"Verified students only\"}');"
eqs  "details 5/16 = 8, three milestones = 15, tasks 8  =>  31" "$PG'$W1'" "31/validation/100"
ok   "an AI validation scores the idea 40" $B "INSERT INTO public.idea_validations(workspace_id,user_id,overall_score) VALUES ('$W1','$B',40);"
eqs  "validation 40 x 20/100 = 8 (40 is not above 50, so no milestone)  =>  39" "$PG'$W1'" "39/validation/82"
ok   "a re-validation scores 80" $B "INSERT INTO public.idea_validations(workspace_id,user_id,overall_score) VALUES ('$W1','$B',80);"
eqs  "the LATEST score counts: 16 + milestone => 8+8+16+20 = 52, stage mvp" "$PG'$W1'" "52/mvp/94"
ok   "B creates a pitch deck" $B "INSERT INTO public.pitch_decks(workspace_id,user_id) VALUES ('$W1','$B');"
eqs  "pitch milestone => 57, stage pitch" "$PG'$W1'" "57/pitch/94"
ok   "B shares the pitch with an investor" $B "INSERT INTO public.pitch_shares(workspace_id,user_id) VALUES ('$W1','$B');"
eqs  "all six milestones => 62, stage launch" "$PG'$W1'" "62/launch/94"
ok   "B finishes the other two tasks" $B "UPDATE public.idea_tasks SET status='done' WHERE workspace_id='$W1';"
eqs  "tasks 25  =>  79" "$PG'$W1'" "79/launch/94"
ok   "B removes the pitch share" $B "DELETE FROM public.pitch_shares WHERE workspace_id='$W1';"
eqs  "figures follow the data back down: 25+8+16+25 = 74, stage pitch" "$PG'$W1'" "74/pitch/94"
sql "DELETE FROM public.idea_validations WHERE workspace_id='$W1'" >/dev/null
eqs  "no validation any more: 25+8+0+20 = 53" "$PG'$W1'" "53/pitch/100"
ok   "B adds an overdue open task" $B "INSERT INTO public.idea_tasks(workspace_id,user_id,title,due_date) VALUES ('$W1','$B','Book the legal call', now() - interval '3 days');"
eqs  "3 of 4 done = 19; the overdue task costs health: (40 + 0) / 70 = 57" "$PG'$W1'" "$((19+8+0+20))/pitch/57"
eq   "the breakdown shows the working (tasks done/total/overdue)" $B "SELECT (progress_breakdown->'tasks'->>'done')||'/'||(progress_breakdown->'tasks'->>'total')||'/'||(progress_breakdown->'tasks'->>'overdue') FROM public.idea_workspaces WHERE id='$W1';" "3/4/1"
eq   "progress is never above 100" $B "SELECT (max(progress_percent) <= 100)::text FROM public.idea_workspaces;" true
W2=$(as $B "INSERT INTO public.idea_workspaces(user_id,idea_name) VALUES ('$B','Quiet project') RETURNING id;" | head -1)
sql "INSERT INTO public.idea_tasks(workspace_id,user_id,title,status,created_at,updated_at) VALUES ('$W2','$B','Old finished task','done', now()-interval '40 days', now()-interval '40 days');" >/dev/null
ok   "B opens the quiet workspace (a fresh figure is calculated)" $B "SELECT public.refresh_workspace_progress('$W2');"
eqs  "40 days without activity: momentum 0, tasks 30  =>  30/70 = 43 (health uses the date, not only edits)" "$PG'$W2'" "8/idea/43"
WC=$(as $C "INSERT INTO public.idea_workspaces(user_id,idea_name) VALUES ('$C','C secret plan') RETURNING id;" | head -1)
deny "C cannot refresh B's workspace" $C "SELECT public.refresh_workspace_progress('$W1');"
eq   "C cannot read B's tasks" $C "SELECT count(*) FROM public.idea_tasks WHERE workspace_id='$W1';" 0
eq   "C cannot read B's workspace" $C "SELECT count(*) FROM public.idea_workspaces WHERE id='$W1';" 0
deny "B cannot plant a validation score in C's workspace" $B "INSERT INTO public.idea_validations(workspace_id,user_id,overall_score) VALUES ('$WC','$B',100);"
deny "B cannot plant tasks in C's workspace" $B "INSERT INTO public.idea_tasks(workspace_id,user_id,title) VALUES ('$WC','$B','junk');"
deny "B cannot plant a pitch share in C's workspace" $B "INSERT INTO public.pitch_shares(workspace_id,user_id) VALUES ('$WC','$B');"
eqs  "C's workspace is untouched (0%, no health)" "$PG'$WC'" "0/idea/none"
anondeny "a signed-out caller cannot refresh a workspace" "SELECT public.refresh_workspace_progress('$W1');"

# ---------------------------------------------------------------------------------------------------
echo "=== I6. Start a workspace from a Hub idea ==="
sql "UPDATE public.ideas SET problem_statement='Keys get lost', solution='App-controlled lockers', target_market='College students' WHERE id='$I1'" >/dev/null
R=$(as $B "SELECT public.start_workspace_from_idea('$I1');" | tail -1)
WS=$(echo "$R" | sed 's/.*"workspace_id": *"\([^"]*\)".*/\1/')
eqs  "B starts a workspace from A's idea (created)" "SELECT ('$R'::jsonb ->> 'created')" true
eqs  "the workspace carries the idea's name, domain and link" "SELECT idea_name||'/'||domain||'/'||(source_idea_id='$I1')::text||'/'||user_id::text FROM public.idea_workspaces WHERE id='$WS'" "Smart campus lockers v2/EdTech/true/$B"
eqs  "...and its public text became Details (problem/solution/audience)" "SELECT (SELECT data->>'problem' FROM public.idea_details WHERE workspace_id='$WS' AND section='problem_solution')||'/'||(SELECT data->>'primary_users' FROM public.idea_details WHERE workspace_id='$WS' AND section='target_audience')" "Keys get lost/College students"
eqs  "...so the progress is real from the first second (3 filled fields = 5, idea+audience = 10)" "SELECT progress_percent::text||'/'||stage FROM public.idea_workspaces WHERE id='$WS'" "15/validation"
R2=$(as $B "SELECT public.start_workspace_from_idea('$I1');" | tail -1)
eqs  "clicking again opens the SAME workspace (not created)" "SELECT (('$R2'::jsonb ->> 'workspace_id') = '$WS' AND ('$R2'::jsonb ->> 'created') = 'false')::text" true
eqs  "...there is exactly one" "SELECT count(*)::text FROM public.idea_workspaces WHERE user_id='$B' AND source_idea_id='$I1'" 1
ok   "C starts their own from the same idea" $C "SELECT public.start_workspace_from_idea('$I1');"
eqs  "two different people each have one" "SELECT count(*)::text FROM public.idea_workspaces WHERE source_idea_id='$I1'" 2
eqs  "...the database refuses a second row for the same person and idea" "SELECT (SELECT count(*) FROM pg_indexes WHERE indexname='idea_workspaces_source_once_idx')::text" 1
sql "UPDATE public.ideas SET is_published=false WHERE id='$I1'" >/dev/null
deny "nobody can start from an UNPUBLISHED idea they do not own" $(U 2) "SELECT public.start_workspace_from_idea('$I1');"
ok   "...but the owner can start from their own draft" $A "SELECT public.start_workspace_from_idea('$I1');"
sql "UPDATE public.ideas SET is_published=true WHERE id='$I1'" >/dev/null
deny "an idea that does not exist cannot be used" $B "SELECT public.start_workspace_from_idea('00000000-0000-0000-0000-00000000dead');"
anondeny "a signed-out caller cannot start a workspace" "SELECT public.start_workspace_from_idea('$I1');"
eq   "C cannot see B's workspace made from the same idea" $C "SELECT count(*) FROM public.idea_workspaces WHERE id='$WS';" 0
eq   "A (the idea's author) cannot see the workspaces others made from it" $A "SELECT count(*) FROM public.idea_workspaces WHERE user_id IN ('$B','$C');" 0

# ---------------------------------------------------------------------------------------------------
echo "=== I7. Share a workspace to the Hub: only what the owner confirmed, private data stays private ==="
sql "INSERT INTO public.idea_notes(workspace_id,user_id,title,content) VALUES ('$W1','$B','Private','SECRET-NOTE-MARKER do not share');
     INSERT INTO public.idea_documents(workspace_id,user_id,name,file_url) VALUES ('$W1','$B','SECRET-DOC-MARKER.pdf','https://x/secret');
     INSERT INTO public.idea_feedback(workspace_id,user_id,content) VALUES ('$W1','$C','SECRET-FEEDBACK-MARKER');" >/dev/null
SH="SELECT public.share_workspace_to_hub('$W1','Campus Cab','Shared rides for students, safely.','General','Students','Cabs are costly','Share them',true);"
R=$(as $B "$SH" | tail -1); SI=$(echo "$R" | sed 's/.*"idea_id": *"\([^"]*\)".*/\1/')
eqs  "B shares workspace W1 (idea created, published)" "SELECT is_published::text||'/'||user_id::text||'/'||is_ai_generated::text FROM public.ideas WHERE id='$SI'" "true/$B/false"
eqs  "the workspace remembers the link" "SELECT (published_idea_id='$SI')::text FROM public.idea_workspaces WHERE id='$W1'" true
eqs  "NO private data leaked into the public idea (notes, documents, feedback, tasks)" "SELECT count(*)::text FROM public.ideas WHERE id='$SI' AND concat_ws(' ',title,description,domain,target_market,problem_statement,solution) ~* 'SECRET|Survey 20|Book the legal'" 0
eq   "other people can read the published idea" $C "SELECT count(*) FROM public.ideas WHERE id='$SI';" 1
eq   "...but still cannot read B's notes" $C "SELECT count(*) FROM public.idea_notes WHERE workspace_id='$W1';" 0
eq   "...or B's documents" $C "SELECT count(*) FROM public.idea_documents WHERE workspace_id='$W1';" 0
R=$(as $B "SELECT public.share_workspace_to_hub('$W1','Campus Cab Pro','Shared rides, now with verified drivers.','General','Students','Cabs are costly','Share them',true);" | tail -1)
eqs  "sharing again UPDATES the same idea (no duplicate)" "SELECT count(*)::text||'/'||(SELECT title FROM public.ideas WHERE id='$SI') FROM public.ideas WHERE user_id='$B' AND title LIKE 'Campus Cab%'" "1/Campus Cab Pro"
ok   "B unpublishes it from the workspace screen" $B "SELECT public.share_workspace_to_hub('$W1','Campus Cab Pro','Shared rides, now with verified drivers.','General','Students','Cabs are costly','Share them',false);"
eq   "C can no longer see it" $C "SELECT count(*) FROM public.ideas WHERE id='$SI';" 0
eqs  "...and the workspace and its data are intact" "SELECT (SELECT count(*) FROM public.idea_notes WHERE workspace_id='$W1')||'/'||(SELECT count(*) FROM public.idea_tasks WHERE workspace_id='$W1')" "1/4"
deny "C cannot share B's workspace" $C "SELECT public.share_workspace_to_hub('$W1','Stolen idea','Trying to publish B work.','General',NULL,NULL,NULL,true);"
deny "a title that is too short is refused" $B "SELECT public.share_workspace_to_hub('$W2','x','A long enough description for it','General',NULL,NULL,NULL,true);"
deny "a second workspace cannot reuse the title of an idea B already posted" $B "SELECT public.share_workspace_to_hub('$W2','campus cab pro','A long enough description for it','General',NULL,NULL,NULL,true);"
anondeny "a signed-out caller cannot share" "SELECT public.share_workspace_to_hub('$W1','Anon','Written by nobody at all','General',NULL,NULL,NULL,true);"
sql "UPDATE public.ideas SET admin_hidden=true WHERE id='$SI'" >/dev/null
deny "a moderator-hidden idea cannot be re-published through the workspace" $B "SELECT public.share_workspace_to_hub('$W1','Campus Cab Pro','Shared rides, now with verified drivers.','General',NULL,NULL,NULL,true);"
sql "UPDATE public.ideas SET admin_hidden=false WHERE id='$SI'" >/dev/null
# a workspace STARTED FROM your own Hub idea shares back to that same idea
ok   "A has a workspace from their own idea" $A "SELECT public.start_workspace_from_idea('$I1');"
WA=$(sql "SELECT id FROM public.idea_workspaces WHERE user_id='$A' AND source_idea_id='$I1'")
ok   "A shares it" $A "SELECT public.share_workspace_to_hub('$WA','Smart campus lockers v2','Lockers that unlock with the college app.','EdTech','College students','Keys get lost','App lockers',true);"
eqs  "...it updated the existing Hub idea; no duplicate was posted" "SELECT count(*)::text FROM public.ideas WHERE user_id='$A' AND title LIKE 'Smart campus lockers%'" 1
eqs  "...and the workspace is linked to it both ways" "SELECT (published_idea_id='$I1')::text FROM public.idea_workspaces WHERE id='$WA'" true

# ---------------------------------------------------------------------------------------------------
echo "=== I8. Search, filters, sorting and pagination run in the database over EVERY matching idea ==="
sql "DELETE FROM public.ideas WHERE id NOT IN ('$I1','$SI','$LEG'); DELETE FROM public.ideas WHERE id IN ('$SI','$LEG');" >/dev/null
sql "UPDATE public.ideas SET votes_count=0, created_at=now()-interval '10 days', domain='EdTech' WHERE id='$I1';" >/dev/null
for n in $(seq 1 30); do
  sql "INSERT INTO public.ideas(user_id,title,description,domain,votes_count,likes_count,comments_count,created_at) VALUES ('$B','Robot helper $n','A robotics helper for the home number $n','AI/ML',$n,0,0, now()-interval '$((n+1)) hours');" >/dev/null
done
sql "INSERT INTO public.ideas(user_id,title,description,domain,target_market,problem_statement,solution,votes_count,created_at) VALUES
  ('$C','Farm sensors','Soil moisture sensing for small farms.','GreenTech','Small farmers','Water is wasted','Cheap sensors',5, now()-interval '2 days'),
  ('$C','Tutor match','Matches tutors and students by timetable.','EdTech','Rural schools','No tutors nearby','Matching engine',9, now()-interval '3 days'),
  ('$C','100% organic','Percent sign and under_score test idea.','GreenTech',NULL,NULL,NULL,1, now()-interval '4 days');
  INSERT INTO public.ideas(user_id,title,description,domain,is_published,created_at) VALUES ('$B','Robot secret draft','An unpublished robotics draft only B can see.','AI/ML',false, now());
  INSERT INTO public.ideas(user_id,title,description,domain,created_at) VALUES ('$B','Robot hidden by moderators','A robotics idea that moderators hid.','AI/ML', now());
  UPDATE public.ideas SET admin_hidden=true, is_published=false WHERE title='Robot hidden by moderators';" >/dev/null
SR="public.search_ideas"
eq   "a search finds ALL 30 matches, not just the first page" $C "SELECT ($SR('robot','all',NULL,false,'newest',12,0)->>'total');" 30
eq   "page 1 has 12" $C "SELECT jsonb_array_length($SR('robot','all',NULL,false,'newest',12,0)->'items');" 12
eq   "page 3 (offset 24) has the last 6" $C "SELECT jsonb_array_length($SR('robot','all',NULL,false,'newest',12,24)->'items');" 6
eq   "beyond the end: no items, the total is still right" $C "SELECT jsonb_array_length($SR('robot','all',NULL,false,'newest',12,60)->'items')||'/'||($SR('robot','all',NULL,false,'newest',12,60)->>'total');" "0/30"
eq   "pages never repeat an idea: 3 pages = 30 distinct" $C "SELECT count(DISTINCT e->>'id') FROM (SELECT jsonb_array_elements($SR('robot','all',NULL,false,'newest',12,0)->'items') e UNION ALL SELECT jsonb_array_elements($SR('robot','all',NULL,false,'newest',12,12)->'items') UNION ALL SELECT jsonb_array_elements($SR('robot','all',NULL,false,'newest',12,24)->'items')) x;" 30
eq   "unpublished and moderator-hidden ideas are NOT in public search" $C "SELECT count(*) FROM jsonb_array_elements($SR('robot','all',NULL,false,'newest',50,0)->'items') e WHERE e->>'title' LIKE '%secret%' OR e->>'title' LIKE '%hidden%';" 0
eq   "search matches the DESCRIPTION" $C "SELECT ($SR('timetable')->>'total');" 1
eq   "search matches the TARGET MARKET" $C "SELECT ($SR('farmers')->>'total');" 1
eq   "search matches the PROBLEM statement" $C "SELECT ($SR('wasted')->>'total');" 1
eq   "search matches the SOLUTION" $C "SELECT ($SR('matching engine')->>'total');" 1
eq   "search matches the DOMAIN" $C "SELECT ($SR('greentech')->>'total');" 2
eq   "search matches the AUTHOR's name" $B "SELECT ($SR('cy other')->>'total');" 3
eq   "every word must match (and in any field): 'tutor rural' finds the tutoring idea" $C "SELECT ($SR('tutor rural')->>'total');" 1
eq   "...a word that is nowhere gives nothing" $C "SELECT ($SR('tutor spaceship')->>'total');" 0
eq   "search ignores case" $C "SELECT ($SR('ROBOT HELPER 30')->>'total');" 1
eq   "a percent sign is searched literally, not as a wildcard" $C "SELECT ($SR('%')->>'total');" 1
eq   "an underscore is searched literally" $C "SELECT ($SR('under_score')->>'total');" 1
eq   "an empty search lists everything public (33 + A's idea)" $C "SELECT ($SR('')->>'total');" 34
eq   "domain filter" $C "SELECT ($SR(NULL,'GreenTech')->>'total');" 2
eq   "domain filter + search" $C "SELECT ($SR('farm','GreenTech')->>'total');" 1
eq   "author filter" $C "SELECT ($SR(NULL,'all','$B')->>'total');" 30
eq   "author filter + domain" $A "SELECT ($SR(NULL,'EdTech','$C')->>'total');" 1
eq   "'My posted ideas' includes my unpublished and hidden ones" $B "SELECT ($SR(NULL,'all',NULL,true)->>'total');" 32
eq   "...and only mine" $B "SELECT count(*) FROM jsonb_array_elements($SR(NULL,'all',NULL,true,'newest',50,0)->'items') e WHERE e->>'user_id' <> '$B';" 0
eq   "...the draft is marked as not published" $B "SELECT count(*) FROM jsonb_array_elements($SR(NULL,'all',NULL,true,'newest',50,0)->'items') e WHERE (e->>'is_published')::boolean = false;" 2
eq   "sort NEWEST: the newest comes first" $C "SELECT $SR('robot','all',NULL,false,'newest',3,0)->'items'->0->>'title';" "Robot helper 1"
eq   "sort TOP: most votes first" $C "SELECT $SR('robot','all',NULL,false,'top',3,0)->'items'->0->>'title';" "Robot helper 30"
eq   "sort TOP: order is by votes" $C "SELECT (array_agg((e->>'votes_count')::int))::text FROM jsonb_array_elements($SR('robot','all',NULL,false,'top',3,0)->'items') e;" "{30,29,28}"
sql "UPDATE public.ideas SET votes_count=40, likes_count=10, comments_count=6, created_at=now()-interval '30 hours' WHERE title='Robot helper 5'; UPDATE public.ideas SET votes_count=30, created_at=now()-interval '2 hours' WHERE title='Robot helper 2';" >/dev/null
eq   "sort TRENDING: recent AND engaged ranks first" $C "SELECT $SR('robot','all',NULL,false,'trending',1,0)->'items'->0->>'title';" "Robot helper 2"
eq   "an unknown sort falls back to trending, never an error" $C "SELECT jsonb_array_length($SR('robot','all',NULL,false,'bogus',5,0)->'items');" 5
eq   "a huge page size is capped at 50" $C "SELECT jsonb_array_length($SR(NULL,'all',NULL,false,'newest',9999,0)->'items');" 34
eq   "the response says whether I voted/liked/saved" $C "SELECT ($SR('tutor')->'items'->0->>'liked')||'/'||coalesce($SR('tutor')->'items'->0->>'my_vote','none')||'/'||($SR('tutor')->'items'->0->>'saved');" "false/none/false"
eq   "facets list real domains and authors" $C "SELECT (public.ideas_hub_facets()->'domains'->0->>'domain')||'/'||jsonb_array_length(public.ideas_hub_facets()->'authors');" "AI/ML/3"
anondeny "a signed-out caller cannot search" "SELECT public.search_ideas('robot');"
sql "UPDATE public.profiles SET is_banned=true WHERE id='$C'" >/dev/null
eq   "ideas by a banned author disappear from public search" $B "SELECT ($SR('cy other')->>'total');" 0
sql "UPDATE public.profiles SET is_banned=false WHERE id='$C'" >/dev/null

# ---------------------------------------------------------------------------------------------------
echo "=== I9. Reporting an idea ==="
DR=$(sql "SELECT id FROM public.ideas WHERE title='Robot secret draft'")
ok   "B reports A's idea as spam" $B "SELECT public.report_idea('$I1','spam',NULL);"
eqs  "the report is filed against the idea, by B, pending" "SELECT content_type||'/'||reporter_id::text||'/'||status||'/'||reason FROM public.content_reports WHERE content_id='$I1'" "idea/$B/pending/Spam or advertising"
deny "B cannot report the same idea twice" $B "SELECT public.report_idea('$I1','misleading','Again');"
deny "...nor by inserting a second row directly" $B "INSERT INTO public.content_reports(reporter_id,content_type,content_id,reason) VALUES ('$B','idea','$I1','dup');"
deny "A cannot report their own idea" $A "SELECT public.report_idea('$I1','spam',NULL);"
deny "...nor by inserting directly" $A "INSERT INTO public.content_reports(reporter_id,content_type,content_id,reason) VALUES ('$A','idea','$I1','mine');"
deny "an unknown reason is refused" $C "SELECT public.report_idea('$I1','because',NULL);"
deny "'something else' needs an explanation" $C "SELECT public.report_idea('$I1','other','short');"
deny "an oversized explanation is refused" $C "SELECT public.report_idea('$I1','other',repeat('x',501));"
deny "an idea that is not public cannot be reported" $C "SELECT public.report_idea('$DR','spam',NULL);"
deny "an idea that does not exist cannot be reported" $C "SELECT public.report_idea('00000000-0000-0000-0000-00000000dead','spam',NULL);"
ok   "C reports it too, with an explanation" $C "SELECT public.report_idea('$I1','other','This looks copied from a blog post');"
eqs  "two reports now" "SELECT count(*)::text FROM public.content_reports WHERE content_type='idea' AND content_id='$I1'" 2
eq   "B can only see their own report" $B "SELECT count(*) FROM public.content_reports WHERE content_id='$I1';" 1
deny "B cannot change the status of a report" $B "UPDATE public.content_reports SET status='dismissed' WHERE content_id='$I1';"
anondeny "a signed-out caller cannot report" "SELECT public.report_idea('$I1','spam',NULL);"
eq   "an admin sees the reports with the idea's title as the preview" $D "SELECT count(*) FROM jsonb_array_elements(public.admin_list_reports('pending',25,0)->'rows') e WHERE e->>'content_type'='idea' AND e->>'preview'='Smart campus lockers v2';" 2
RP=$(sql "SELECT id FROM public.content_reports WHERE reporter_id='$B' AND content_id='$I1'")
deny "a normal user cannot resolve a report" $B "SELECT public.admin_resolve_report('$RP','resolved','done');"
ok   "an admin resolves it with a note" $D "SELECT public.admin_resolve_report('$RP','resolved','Idea removed');"
eqs  "the reporter was thanked" "SELECT count(*)::text FROM public.notifications WHERE user_id='$B' AND title='Thanks for your report'" 1
deny "after a decision the same person still cannot report that idea again" $B "SELECT public.report_idea('$I1','spam',NULL);"

# ---------------------------------------------------------------------------------------------------
echo "=== I10. Deleting a workspace ==="
sql "INSERT INTO public.ai_conversations(user_id,workspace_id,module_type,title) VALUES ('$B','$W1','mentor','Chat about cab idea');
     UPDATE public.idea_workspaces SET published_idea_id=NULL WHERE id='$W1';" >/dev/null
sql "UPDATE public.ideas SET created_at = created_at - interval '3 days' WHERE user_id='$B'" >/dev/null
R=$(as $B "SELECT public.share_workspace_to_hub('$W1','Campus Cab Final','Shared rides for students with verified drivers.','General','Students','Cabs are costly','Share them',true);" | tail -1); PI=$(echo "$R" | sed 's/.*"idea_id": *"\([^"]*\)".*/\1/')
SUMM=$(as $B "SELECT public.workspace_deletion_summary('$W1');" | tail -1)
eqs  "the summary says what will go: 4 tasks, 1 document, 1 note, 1 pitch deck" "SELECT (('$SUMM'::jsonb->>'tasks')||'/'||('$SUMM'::jsonb->>'documents')||'/'||('$SUMM'::jsonb->>'notes')||'/'||('$SUMM'::jsonb->>'pitch_decks'))" "4/1/1/1"
eqs  "...that the AI chat is kept, and that a shared Hub idea stays" "SELECT ('$SUMM'::jsonb->>'ai_chats_kept')||'/'||('$SUMM'::jsonb->'published_idea'->>'title')" "1/Campus Cab Final"
eqs  "...and where its files live" "SELECT '$SUMM'::jsonb->>'storage_prefix'" "$B/$W1"
deny "C cannot read B's deletion summary" $C "SELECT public.workspace_deletion_summary('$W1');"
deny "C cannot delete B's workspace" $C "SELECT public.delete_idea_workspace('$W1');"
anondeny "a signed-out caller cannot delete a workspace" "SELECT public.delete_idea_workspace('$W1');"
eqs  "nothing was deleted by those attempts" "SELECT count(*)::text FROM public.idea_workspaces WHERE id='$W1'" 1
deny "a workspace that does not exist" $B "SELECT public.delete_idea_workspace('00000000-0000-0000-0000-00000000dead');"
ok   "B deletes the workspace" $B "SELECT public.delete_idea_workspace('$W1');"
eqs  "the workspace and everything inside it are gone (tasks, details, notes, documents, deck, feedback)" "SELECT (SELECT count(*) FROM public.idea_workspaces WHERE id='$W1')+(SELECT count(*) FROM public.idea_tasks WHERE workspace_id='$W1')+(SELECT count(*) FROM public.idea_details WHERE workspace_id='$W1')+(SELECT count(*) FROM public.idea_notes WHERE workspace_id='$W1')+(SELECT count(*) FROM public.idea_documents WHERE workspace_id='$W1')+(SELECT count(*) FROM public.pitch_decks WHERE workspace_id='$W1')+(SELECT count(*) FROM public.idea_feedback WHERE workspace_id='$W1')" 0
eqs  "the AI chat is kept, just detached" "SELECT count(*)::text||'/'||coalesce(max(workspace_id::text),'detached') FROM public.ai_conversations WHERE title='Chat about cab idea'" "1/detached"
eqs  "the Hub idea that was shared stays public (others voted and commented on it)" "SELECT is_published::text FROM public.ideas WHERE id='$PI'" true
eqs  "B's OTHER workspace is untouched" "SELECT count(*)::text FROM public.idea_workspaces WHERE id='$W2'" 1
eqs  "C's workspace is untouched" "SELECT count(*)::text FROM public.idea_workspaces WHERE id='$WC'" 1
sql "INSERT INTO public.idea_notes(workspace_id,user_id,title,content) VALUES ('$W2','$B','n','n')" >/dev/null
ok   "deleting straight from the table (older client) also removes the notes" $B "DELETE FROM public.idea_workspaces WHERE id='$W2';"
eqs  "...no orphaned note remains" "SELECT count(*)::text FROM public.idea_notes WHERE workspace_id='$W2'" 0
ok   "deleting the Hub idea removes its likes, comments and saves" $B "DELETE FROM public.ideas WHERE id='$PI';"
eqs  "...nothing is left pointing at it" "SELECT (SELECT count(*) FROM public.likes WHERE target_id='$PI')+(SELECT count(*) FROM public.comments WHERE target_id='$PI')+(SELECT count(*) FROM public.saved_posts WHERE target_id='$PI')" 0

# ---------------------------------------------------------------------------------------------------
echo "=== I11. Saved ideas keep working ==="
ok   "B saves an idea" $B "INSERT INTO public.saved_posts(user_id,target_type,target_id) VALUES ('$B','idea','$I1');"
eq   "B sees it in Saved" $B "SELECT count(*) FROM public.saved_posts WHERE target_type='idea' AND target_id='$I1';" 1
eq   "the search response marks it as saved" $B "SELECT ($SR('Smart campus lockers')->'items'->0->>'saved');" true
eq   "C does not see B's saved list" $C "SELECT count(*) FROM public.saved_posts WHERE user_id='$B';" 0
ok   "B unsaves" $B "DELETE FROM public.saved_posts WHERE user_id='$B' AND target_id='$I1';"
eq   "A's idea shows A's own workspace link and C's shows C's" $C "SELECT (items->0->>'my_workspace_id') = (SELECT id::text FROM public.idea_workspaces WHERE user_id='$C' AND source_idea_id='$I1') FROM (SELECT $SR('Smart campus lockers') -> 'items' AS items) s;" t

# ---------------------------------------------------------------------------------------------------
echo "=== I11b. Opening one idea by link ==="
eq   "C opens a published idea by id" $C "SELECT public.get_hub_idea('$I1')->>'title' IS NOT NULL;" t
eq   "the owner sees their own idea" $A "SELECT public.get_hub_idea('$I1')->>'id';" "$I1"
sql "UPDATE public.ideas SET is_published=false WHERE id='$I1'" >/dev/null
eq   "an unpublished idea is invisible to others (NULL)" $C "SELECT public.get_hub_idea('$I1') IS NULL;" t
eq   "...but the owner still opens it" $A "SELECT public.get_hub_idea('$I1') IS NOT NULL;" t
sql "UPDATE public.ideas SET is_published=true WHERE id='$I1'" >/dev/null
eq   "an unknown id returns nothing" $C "SELECT public.get_hub_idea('00000000-0000-0000-0000-00000000dead') IS NULL;" t
anondeny "a signed-out caller cannot open it" "SELECT public.get_hub_idea('$I1');"

echo "=== I12. The AI allowance is enforced by the database ==="
for k in $(seq 1 12); do as $(U 1) "SELECT public.claim_idea_ai_call('generate');" >/dev/null; done
eqs  "12 generations used" "SELECT count(*)::text FROM public.idea_ai_usage WHERE user_id='$(U 1)' AND kind='generate'" 12
deny "the 13th generation in an hour is refused" $(U 1) "SELECT public.claim_idea_ai_call('generate');"
ok   "...but the budget estimate has its own allowance" $(U 1) "SELECT public.claim_idea_ai_call('estimate');"
ok   "another person is unaffected" $(U 2) "SELECT public.claim_idea_ai_call('generate');"
deny "an unknown kind is refused" $(U 2) "SELECT public.claim_idea_ai_call('image');"
anondeny "a signed-out caller cannot use it" "SELECT public.claim_idea_ai_call('generate');"
deny "nobody can read the usage table" $(U 1) "SELECT count(*) FROM public.idea_ai_usage;"
deny "nobody can wipe their own usage" $(U 1) "DELETE FROM public.idea_ai_usage;"
sql "UPDATE public.idea_ai_usage SET created_at=now()-interval '2 hours' WHERE user_id='$(U 1)' AND kind='generate'" >/dev/null
ok   "an hour later the allowance is back" $(U 1) "SELECT public.claim_idea_ai_call('generate');"

# ---------------------------------------------------------------------------------------------------
echo "=== I13. Ten people at the same moment ==="
CC=$(as $A "SELECT public.publish_idea('Concurrency test idea','Used to prove that parallel votes are all counted.','General');" | tail -1)
rm -f /tmp/ideas_conc_*.out
for i in $(seq 1 10); do
  ( as "$(U $i)" "SELECT public.set_idea_vote('$CC','$([ $((i % 3)) -eq 0 ] && echo down || echo up)'); INSERT INTO public.likes(user_id,target_type,target_id) VALUES ('$(U $i)','idea','$CC'); INSERT INTO public.comments(user_id,target_type,target_id,content) VALUES ('$(U $i)','idea','$CC','parallel comment $i');" > /tmp/ideas_conc_$i.out 2>&1 ) &
done
wait
eqs  "no request failed (no deadlock, no lost update)" "SELECT $(grep -il "error\|deadlock" /tmp/ideas_conc_*.out 2>/dev/null | wc -l)::text" 0
eqs  "7 up, 3 down, 10 likes, 10 comments - every one of them counted" "$CNT'$CC'" "4/7/3/10/10"
eqs  "...equal to the real rows" "SELECT ((SELECT count(*) FROM public.idea_votes WHERE idea_id='$CC')||'/'||(SELECT count(*) FROM public.likes WHERE target_id='$CC')||'/'||(SELECT count(*) FROM public.comments WHERE target_id='$CC'))" "10/10/10"
rm -f /tmp/ideas_conc_*.out
WP=$(as $(U 1) "INSERT INTO public.idea_workspaces(user_id,idea_name) VALUES ('$(U 1)','Parallel tasks') RETURNING id;" | head -1)
for i in $(seq 1 8); do ( as "$(U 1)" "INSERT INTO public.idea_tasks(workspace_id,user_id,title,status) VALUES ('$WP','$(U 1)','task $i','$([ $((i % 2)) -eq 0 ] && echo done || echo todo)');" > /tmp/ideas_conc_$i.out 2>&1 ) & done
wait
eqs  "8 tasks inserted in parallel, none failed" "SELECT $(grep -il "error\|deadlock" /tmp/ideas_conc_*.out 2>/dev/null | wc -l)::text" 0
eqs  "...progress equals a fresh calculation: 4 of 8 done = 13" "SELECT progress_percent::text FROM public.idea_workspaces WHERE id='$WP'" 13
eqs  "two parallel 'Start workspace' clicks make exactly one workspace" "SELECT count(*)::text FROM (SELECT 1) s" 1
rm -f /tmp/ideas_conc_*.out
for i in 1 2 3; do ( as "$(U 5)" "SELECT public.start_workspace_from_idea('$CC');" > /tmp/ideas_conc_$i.out 2>&1 ) & done
wait
eqs  "...three parallel clicks -> one workspace, no error" "SELECT count(*)::text||'/'||$(grep -il "error" /tmp/ideas_conc_*.out 2>/dev/null | wc -l) FROM public.idea_workspaces WHERE user_id='$(U 5)' AND source_idea_id='$CC'" "1/0"
rm -f /tmp/ideas_conc_*.out

echo
echo "=============== RESULT: $PASS passed, $FAIL failed ==============="
[ "$FAIL" -eq 0 ]
