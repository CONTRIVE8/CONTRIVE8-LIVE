#!/bin/bash
# HackRadar Find Teammates (migration 20261108100000) at the database level: validated posts, ownership, limits, duplicates, automatic closure, My Posts,
# skill matching, search / filters / sorting / paging, responses, invitations, alerts, link privacy, team capacity under concurrent requests,
# registration team-size rules (also under concurrency) and the old team features (regression).
# Everything runs AS the signed-in person (SET ROLE authenticated + the JWT subject), exactly as the browser's requests do, so a pass means the DATABASE refused.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PSQL="${PSQL:-psql}"; DB="${TEST_DB:-msgtest}"
A=99000000-0000-0000-0000-0000000000a1; B=99000000-0000-0000-0000-0000000000b2; C=99000000-0000-0000-0000-0000000000c3
D=99000000-0000-0000-0000-0000000000d4; E=99000000-0000-0000-0000-0000000000e5; F=99000000-0000-0000-0000-0000000000f6
G=99000000-0000-0000-0000-0000000000a7; H=99000000-0000-0000-0000-0000000000a8; I=99000000-0000-0000-0000-0000000000a9
H1=99100000-0000-0000-0000-000000000001; H2=99100000-0000-0000-0000-000000000002; H3=99100000-0000-0000-0000-000000000003; H4=99100000-0000-0000-0000-000000000004
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
seed() { local o; o=$(sql "$1"); if echo "$o" | grep -qi "error"; then echo "SEED ERROR: $o" | head -3; fi; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
deny() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-100))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
denymsg() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "$4"; then echo "PASS  $1  (refused: $4)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected an error mentioning '$4' -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }
aeq()  { local out; out=$(anon "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
anon_deny() { local out; out=$(anon "$2"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
# the id of the newest post of someone, by headline
PID() { sql "SELECT id FROM public.hackathon_teammate_posts WHERE headline='$1' ORDER BY created_at DESC LIMIT 1" | tail -1; }
NOTIF() { sql "SELECT count(*) FROM public.notifications WHERE user_id='$1' AND title='$2'" | tail -1; }
LIST() { echo "SELECT public.list_teammate_posts($1)"; }

seed "TRUNCATE auth.users CASCADE; TRUNCATE public.user_roles; TRUNCATE public.notifications; TRUNCATE public.email_outbox; DELETE FROM public.hackathons; TRUNCATE public.hackathon_teammate_post_events, public.hackathon_teammate_post_responses, public.teammate_alerts, public.teammate_alert_deliveries, public.hackradar_job_log; DELETE FROM public.privacy_settings; DELETE FROM public.notification_preferences;
 INSERT INTO auth.users(id,email) VALUES ('$A','tma@x.io'),('$B','tmb@x.io'),('$C','tmc@x.io'),('$D','tmd@x.io'),('$E','tme@x.io'),('$F','tmf@x.io'),('$G','tmg@x.io'),('$H','tmh@x.io'),('$I','tmi@x.io');
 INSERT INTO public.profiles(id,full_name,username,skills,tech_stack,github_url,portfolio_url) VALUES
   ('$A','Ann Author','tm_ann','{python}','{}','https://github.com/ann','https://ann.example.org'),
   ('$B','Bob Builder','tm_bob','{ML,JS,Figma}','{Node}',NULL,NULL),
   ('$C','Cy Newcomer','tm_cy','{}','{}',NULL,NULL),('$D','Dev Admin','tm_dev','{}','{}',NULL,NULL),('$E','Eve Banned','tm_eve','{}','{}',NULL,NULL),
   ('$F','Fay Founder','tm_fay','{}','{}',NULL,NULL),('$G','Gus Member','tm_gus','{}','{}',NULL,NULL),('$H','Hal Helper','tm_hal','{}','{}',NULL,NULL),('$I','Ivy Private','tm_ivy','{}','{}',NULL,NULL);
 UPDATE public.profiles SET is_banned=true WHERE id='$E';
 INSERT INTO public.user_roles(user_id,role) VALUES ('$A','student'),('$B','student'),('$C','student'),('$D','admin'),('$E','student'),('$F','student'),('$G','student'),('$H','student'),('$I','student');
 INSERT INTO public.privacy_settings(user_id,message_policy) VALUES ('$I','nobody') ON CONFLICT (user_id) DO UPDATE SET message_policy='nobody';
 INSERT INTO public.hackathons(id,title,description,organizer,status,start_date,end_date,registration_deadline,team_size_min,team_size_max) VALUES
   ('$H1','Open Hack One','d','Org','upcoming',now()+interval '10 days',now()+interval '30 days',now()+interval '20 days',1,4),
   ('$H2','Finished Hack','d','Org','completed',now()-interval '30 days',now()-interval '10 days',now()-interval '40 days',1,4),
   ('$H3','Closed Registration Hack','d','Org','upcoming',now()+interval '10 days',now()+interval '30 days',now()-interval '1 day',1,4),
   ('$H4','Hosted Pair Hack','d','Org','upcoming',now()+interval '10 days',now()+interval '30 days',now()+interval '20 days',2,3);
 UPDATE public.hackathons SET hosted_on_platform=true, is_verified=true, allows_solo=false WHERE id='$H4';
 INSERT INTO public.hackathon_details(hackathon_id,registration_mode,registration_open) VALUES ('$H4','platform',true);"

echo "=== T1. Skills are normalised in ONE place; unrelated skills stay apart ==="
eqs "T1a. ML and Machine Learning are the same skill" "SELECT normalize_skill('ML')=normalize_skill(' Machine   Learning ')" t
eqs "T1b. JS / JavaScript / java script" "SELECT normalize_skill('JS')=normalize_skill('JavaScript') AND normalize_skill('java script')='javascript'" t
eqs "T1c. UI/UX Design and User Interface Design" "SELECT normalize_skill('UI/UX Design')=normalize_skill('User Interface Design')" t
eqs "T1d. UX design is NOT merged with UI/UX design" "SELECT normalize_skill('UX Design')<>normalize_skill('UI/UX Design')" t
eqs "T1e. Java is NOT JavaScript, C is NOT C++, React is NOT React Native" "SELECT normalize_skill('Java')<>normalize_skill('JavaScript') AND normalize_skill('C')<>normalize_skill('C++') AND normalize_skill('React')<>normalize_skill('React Native')" t
eqs "T1f. C++ and .NET keep their symbols" "SELECT normalize_skill('C++') || '|' || normalize_skill('.NET')" "c++|.net"
eqs "T1g. a list is de-duplicated and empty items vanish" "SELECT cardinality(normalize_skills(ARRAY['ml','Machine Learning','',NULL,'  ','JS','javascript']))" 2
eqs "T1h. the limits live in one function" "SELECT teammate_limit('max_open_posts_per_hackathon')" 3

echo "=== T2. Creating a post: validated on the server, whatever the browser sends ==="
ok   "T2a. a valid individual post" $A "SELECT create_teammate_post('$H1','Need a designer for Open Hack','I build backends and need UI help.',ARRAY['Figma','React'],ARRAY['Designer'],'Backend dev','Evenings IST',NULL,NULL,'https://github.com/ann','https://ann.example.org');"
eqs  "T2b. it is open and has its normalised skills" "SELECT status||'|'||array_to_string(skills_norm,',') FROM hackathon_teammate_posts WHERE headline='Need a designer for Open Hack'" "open|figma,react"
anon_deny "T2c. a signed-out visitor cannot post" "SELECT create_teammate_post('$H1','Anonymous post attempt');"
deny "T2d. a banned account cannot post" $E "SELECT create_teammate_post('$H1','Banned person post');"
denymsg "T2e. headline too short" $A "SELECT create_teammate_post('$H1','Hi');" "at least"
denymsg "T2f. headline too long" $A "SELECT create_teammate_post('$H1',repeat('x',121));" "at most"
denymsg "T2g. message too long" $A "SELECT create_teammate_post('$H1','A fine headline here',repeat('m',1001));" "at most"
denymsg "T2h. too many skills" $A "SELECT create_teammate_post('$H1','Too many skills here',NULL,ARRAY['a1','a2','a3','a4','a5','a6','a7','a8','a9','b1','b2','b3','b4']);" "at most 12"
denymsg "T2i. odd characters in a skill" $A "SELECT create_teammate_post('$H1','Odd skill characters',NULL,ARRAY['<script>']);" "letters, numbers"
denymsg "T2j. a skill longer than 40" $A "SELECT create_teammate_post('$H1','Long skill name here',NULL,ARRAY[repeat('s',41)]);" "1-40"
denymsg "T2k. a GitHub link that is not GitHub" $A "SELECT create_teammate_post('$H1','Bad github link post',NULL,'{}','{}',NULL,NULL,NULL,NULL,'https://evil.example.com/ann');" "GitHub link"
denymsg "T2l. a javascript: portfolio link" $A "SELECT create_teammate_post('$H1','Bad portfolio link',NULL,'{}','{}',NULL,NULL,NULL,NULL,NULL,'javascript:alert(1)');" "portfolio link"
denymsg "T2m. teammates needed out of range" $A "SELECT create_teammate_post('$H1','Spots out of range',NULL,'{}','{}',NULL,NULL,NULL,0);" "between 1 and"
denymsg "T2n. a hackathon that is over" $A "SELECT create_teammate_post('$H2','Post for finished hack');" "no longer accepting"
denymsg "T2o. a hackathon whose registration closed" $A "SELECT create_teammate_post('$H3','Post for closed registration');" "no longer accepting"
denymsg "T2p. a hackathon that does not exist" $A "SELECT create_teammate_post('99999999-0000-0000-0000-000000000000','Ghost hackathon post');" "Choose a hackathon"
denymsg "T2q. the same headline twice (any case / spacing)" $A "SELECT create_teammate_post('$H1','  NEED a designer   for open hack ');" "already have an open post"
deny "T2r. direct INSERT into the table is closed" $A "INSERT INTO hackathon_teammate_posts(hackathon_id,user_id,headline) VALUES ('$H1','$A','Direct insert');"
deny "T2s. direct UPDATE is closed" $A "UPDATE hackathon_teammate_posts SET status='open' WHERE user_id='$A';"
deny "T2t. direct DELETE is closed" $A "DELETE FROM hackathon_teammate_posts WHERE user_id='$A';"
ok   "T2u. a second and third post" $A "SELECT create_teammate_post('$H1','Looking for an ML engineer',NULL,ARRAY['Machine Learning','Python']); SELECT create_teammate_post('$H1','Weekend hacker wanted');"
denymsg "T2v. the fourth open post is refused (limit of 3 per hackathon)" $A "SELECT create_teammate_post('$H1','A fourth post');" "at most 3 open posts"
ok   "T2w. another hackathon has its own allowance" $A "SELECT create_teammate_post('$H4','Pair wanted for hosted hack');"
eqs  "T2x. the history recorded the creations" "SELECT count(*) FROM hackathon_teammate_post_events WHERE action='created' AND actor_id='$A'" 4

echo "=== T3. Teams: a post can only be tied to the poster's own open team ==="
TA=$(as $F "SELECT create_hackathon_team('$H1','Fay Force','We ship',ARRAY['Designer'],ARRAY['React'],3);" | tail -1)
denymsg "T3a. someone else's team cannot be attached" $A "SELECT create_teammate_post('$H1','Hijack their team',NULL,'{}','{}',NULL,NULL,'$TA');" "Only the team owner"
denymsg "T3b. a team of another hackathon cannot be attached" $F "SELECT create_teammate_post('$H4','Wrong hackathon team',NULL,'{}','{}',NULL,NULL,'$TA');" "different hackathon"
denymsg "T3c. a team that does not exist" $F "SELECT create_teammate_post('$H1','Ghost team post',NULL,'{}','{}',NULL,NULL,'99999999-0000-0000-0000-000000000001');" "Team not found"
ok   "T3d. the owner can post for their team (needs 2)" $F "SELECT create_teammate_post('$H1','Fay Force needs two builders','Join us',ARRAY['React','Node'],ARRAY['Frontend'],NULL,NULL,'$TA',2);"
eqs  "T3e. the team owner joining their own team did NOT close the post" "SELECT status FROM hackathon_teammate_posts WHERE headline='Fay Force needs two builders'" open
eqs  "T3f. members_at_post was recorded" "SELECT members_at_post||'/'||spots_needed FROM hackathon_teammate_posts WHERE headline='Fay Force needs two builders'" "1/2"
denymsg "T3g. a team can have one open post" $F "SELECT create_teammate_post('$H1','Fay Force second post',NULL,'{}','{}',NULL,NULL,'$TA');" "already has an open post"
ok   "T3h. a closed team cannot be posted for" $F "UPDATE hackathon_teams SET is_open=false WHERE id='$TA';"
eqs  "T3i. closing the team closed its post (reason)" "SELECT status||'|'||closed_reason FROM hackathon_teammate_posts WHERE headline='Fay Force needs two builders'" "closed|team_closed"
eqs  "T3j. and the author was told" "SELECT count(*) FROM notifications WHERE user_id='$F' AND title='Your teammate post was closed'" 1
denymsg "T3k. ...a closed team cannot get a new post" $F "SELECT create_teammate_post('$H1','Post for a closed team',NULL,'{}','{}',NULL,NULL,'$TA');" "Reopen your team"
denymsg "T3l. ...and the post cannot be reopened while the team is closed" $F "SELECT reopen_teammate_post('$(PID 'Fay Force needs two builders')');" "Reopen your team first"
ok   "T3m. reopen the team, then the post" $F "UPDATE hackathon_teams SET is_open=true WHERE id='$TA'; SELECT reopen_teammate_post('$(PID 'Fay Force needs two builders')');"
eqs  "T3n. the post is open again with a fresh member count" "SELECT status||'|'||members_at_post FROM hackathon_teammate_posts WHERE headline='Fay Force needs two builders'" "open|1"
denymsg "T3o. a member who is not the owner cannot post for the team" $G "SELECT create_teammate_post('$H1','Gus posts for Fay',NULL,'{}','{}',NULL,NULL,'$TA');" "Only the team owner"
denymsg "T3p. someone already on a team cannot post an individual search" $F "SELECT create_teammate_post('$H1','Fay solo search');" "already on a team"

echo "=== T4. Reading: closed posts and links are protected on the server ==="
aeq  "T4a. a signed-out visitor can read open posts" "SELECT count(*)>0 FROM hackathon_teammate_posts WHERE status='open'" t
anon_deny "T4b. ...but not the link columns" "SELECT github_url FROM hackathon_teammate_posts;"
anon_deny "T4c. ...nor the search column" "SELECT search_text FROM hackathon_teammate_posts;"
deny "T4d. a signed-in stranger cannot read the link columns either" $B "SELECT portfolio_url FROM hackathon_teammate_posts;"
anon_deny "T4e. SELECT * is refused (it would include the links)" "SELECT * FROM hackathon_teammate_posts;"
ok   "T4f. the author closes a post by hand" $A "SELECT close_teammate_post('$(PID 'Weekend hacker wanted')');"
eqs  "T4g. ...status and reason" "SELECT status||'|'||closed_reason FROM hackathon_teammate_posts WHERE headline='Weekend hacker wanted'" "closed|manual"
eq   "T4h. a stranger cannot see the closed post" $B "SELECT count(*) FROM hackathon_teammate_posts WHERE headline='Weekend hacker wanted'" 0
eq   "T4i. the author still sees it" $A "SELECT count(*) FROM hackathon_teammate_posts WHERE headline='Weekend hacker wanted'" 1
eq   "T4j. an administrator sees it" $D "SELECT count(*) FROM hackathon_teammate_posts WHERE headline='Weekend hacker wanted'" 1
deny "T4k. a stranger cannot close someone's post" $B "SELECT close_teammate_post('$(PID 'Looking for an ML engineer')');"
deny "T4l. a stranger cannot reopen it" $B "SELECT reopen_teammate_post('$(PID 'Weekend hacker wanted')');"
deny "T4m. a stranger cannot edit it" $B "SELECT update_teammate_post('$(PID 'Looking for an ML engineer')','Hijacked headline');"
deny "T4n. a stranger cannot delete it" $B "SELECT delete_teammate_post('$(PID 'Looking for an ML engineer')');"
ok   "T4o. the author reopens it" $A "SELECT reopen_teammate_post('$(PID 'Weekend hacker wanted')');"
ok   "T4p. the author edits it" $A "SELECT update_teammate_post('$(PID 'Weekend hacker wanted')','Weekend hacker wanted (updated)','New text',ARRAY['Rust'],'{}',NULL,'Weekends',NULL,NULL,NULL);"
eqs  "T4q. the edit is stored and normalised" "SELECT array_to_string(skills_norm,',')||'|'||availability FROM hackathon_teammate_posts WHERE headline='Weekend hacker wanted (updated)'" "rust|Weekends"
denymsg "T4r. an edit is validated like a new post" $A "SELECT update_teammate_post('$(PID 'Weekend hacker wanted (updated)')','x');" "at least"
denymsg "T4s. an edit cannot make a duplicate of another open post" $A "SELECT update_teammate_post('$(PID 'Weekend hacker wanted (updated)')','Looking for an ML engineer');" "already have an open post"
denymsg "T4t. reopening an open post is refused" $A "SELECT reopen_teammate_post('$(PID 'Weekend hacker wanted (updated)')');" "already open"

echo "=== T5. Link privacy: the AUTHOR decides, the database enforces it ==="
POST_A=$(PID 'Need a designer for Open Hack')
eq   "T5a. default = signed-in only: a signed-in stranger sees the links" $B "SELECT (public.list_teammate_posts(NULL,'$H1',NULL,NULL,'any',NULL,'newest',50,0)->'items')::jsonb @> '[{\"id\":\"$POST_A\"}]' AND (SELECT it->'links'->>'github' FROM jsonb_array_elements(public.list_teammate_posts(NULL,'$H1',NULL,NULL,'any',NULL,'newest',50,0)->'items') it WHERE it->>'id'='$POST_A')='https://github.com/ann';" t
aeq  "T5b. ...a signed-out visitor does not (and is told to sign in)" "SELECT coalesce((SELECT it->>'links' FROM jsonb_array_elements(public.list_teammate_posts(NULL,'$H1',NULL,NULL,'any',NULL,'newest',50,0)->'items') it WHERE it->>'id'='$POST_A'),'none')||'|'||(SELECT it->>'links_locked' FROM jsonb_array_elements(public.list_teammate_posts(NULL,'$H1',NULL,NULL,'any',NULL,'newest',50,0)->'items') it WHERE it->>'id'='$POST_A');" "none|sign_in"
ok   "T5c. the author makes the links public" $A "SELECT set_teammate_links_visibility('public');"
aeq  "T5d. ...now a signed-out visitor sees them" "SELECT (SELECT it->'links'->>'github' FROM jsonb_array_elements(public.list_teammate_posts(NULL,'$H1',NULL,NULL,'any',NULL,'newest',50,0)->'items') it WHERE it->>'id'='$POST_A');" "https://github.com/ann"
ok   "T5e. the author makes them private" $A "SELECT set_teammate_links_visibility('private');"
eq   "T5f. ...a signed-in stranger no longer sees them" $B "SELECT coalesce((SELECT it->>'links' FROM jsonb_array_elements(public.list_teammate_posts(NULL,'$H1',NULL,NULL,'any',NULL,'newest',50,0)->'items') it WHERE it->>'id'='$POST_A'),'none');" none
eq   "T5g. ...no hint that links exist either" $B "SELECT coalesce((SELECT it->>'links_locked' FROM jsonb_array_elements(public.list_teammate_posts(NULL,'$H1',NULL,NULL,'any',NULL,'newest',50,0)->'items') it WHERE it->>'id'='$POST_A'),'none');" none
eq   "T5h. ...the author still sees their own" $A "SELECT (SELECT it->'links'->>'portfolio' FROM jsonb_array_elements(public.list_teammate_posts(NULL,'$H1',NULL,NULL,'any',NULL,'newest',50,0)->'items') it WHERE it->>'id'='$POST_A');" "https://ann.example.org"
denymsg "T5i. an unknown visibility is refused" $A "SELECT set_teammate_links_visibility('friends');" "Choose public"
anon_deny "T5j. a signed-out visitor cannot change a setting" "SELECT set_teammate_links_visibility('public');"
ok   "T5k. back to signed-in" $A "SELECT set_teammate_links_visibility('signed_in');"
seed "UPDATE profiles SET profile_visibility='only_me' WHERE id='$A'"
eq   "T5l. an 'Only me' profile hides its links from everyone else, whatever the post setting" $B "SELECT coalesce((SELECT it->>'links' FROM jsonb_array_elements(public.list_teammate_posts(NULL,'$H1',NULL,NULL,'any',NULL,'newest',50,0)->'items') it WHERE it->>'id'='$POST_A'),'none');" none
seed "UPDATE profiles SET profile_visibility='public' WHERE id='$A'"

echo "=== T6. Skill matching (real data only) ==="
ok   "T6a. a post that needs four skills" $A "SELECT create_teammate_post('$H4','Need ML JS React Python for the pair hack',NULL,ARRAY['Machine Learning','JavaScript','React','Python']);"
ok   "T6h. a post that lists no skills" $A "SELECT create_teammate_post('$H4','Open to anyone for the pair hack');"
M="(SELECT it->'match' FROM jsonb_array_elements(public.list_teammate_posts('ML JS React Python',NULL,NULL,NULL,'any',NULL,'newest',50,0)->'items') it LIMIT 1)"
eq   "T6b. Bob has ML, JS (aliases) of the four = 50% partial" $B "SELECT ($M->>'percent')||'|'||($M->>'level')||'|'||($M->>'required');" "50|partial|4"
eq   "T6c. matched skills are named" $B "SELECT array_to_string(ARRAY(SELECT jsonb_array_elements_text($M->'matched') ORDER BY 1),',');" "JavaScript,Machine Learning"
eq   "T6d. missing skills are named" $B "SELECT array_to_string(ARRAY(SELECT jsonb_array_elements_text($M->'missing') ORDER BY 1),',');" "Python,React"
eq   "T6e. a person with no recorded skills is told to add some (no percentage invented)" $C "SELECT coalesce(($M->>'percent'),'null')||'|'||($M->>'level');" "null|add_skills"
aeq  "T6f. a signed-out visitor gets no percentage either" "SELECT coalesce(($M->>'percent'),'null')||'|'||($M->>'level');" "null|sign_in"
eq   "T6g. Ann (python only) = 25% = few matching skills" $A "SELECT ($M->>'percent')||'|'||($M->>'level');" "25|few"
seed "UPDATE hackathon_teammate_posts SET status='closed', closed_reason='manual' WHERE headline='Weekend hacker wanted (updated)'"
eq   "T6i. no required skills = no percentage, never a division by zero" $B "SELECT coalesce((SELECT it->'match'->>'percent' FROM jsonb_array_elements(public.list_teammate_posts('open to anyone',NULL,NULL,NULL,'any',NULL,'newest',50,0)->'items') it LIMIT 1),'null')||'|'||(SELECT it->'match'->>'level' FROM jsonb_array_elements(public.list_teammate_posts('open to anyone',NULL,NULL,NULL,'any',NULL,'newest',50,0)->'items') it LIMIT 1);" "null|no_requirements"
seed "UPDATE profiles SET skills='{ML,JS,Figma,React,Python}' WHERE id='$B'"
eq   "T6j. a full match is 100% strong" $B "SELECT ($M->>'percent')||'|'||($M->>'level');" "100|strong"
seed "UPDATE profiles SET skills='{ML,JS,Figma}' WHERE id='$B'"

echo "=== T7. Search, filters, sorting and paging happen in the database ==="
L1="public.list_teammate_posts(%s)"
eq   "T7a. only open posts of recruiting hackathons are listed" $B "SELECT (public.list_teammate_posts(NULL,NULL,NULL,NULL,'any',NULL,'newest',50,0)->>'total');" 6
eq   "T7b. a hackathon filter" $B "SELECT (public.list_teammate_posts(NULL,'$H4',NULL,NULL,'any',NULL,'newest',50,0)->>'total');" 3
eq   "T7c. search by headline words" $B "SELECT (public.list_teammate_posts('ml engineer',NULL,NULL,NULL,'any',NULL,'newest',50,0)->>'total');" 1
eq   "T7d. search by hackathon name" $B "SELECT (public.list_teammate_posts('hosted pair',NULL,NULL,NULL,'any',NULL,'newest',50,0)->>'total');" 3
eq   "T7e. search by required skill" $B "SELECT (public.list_teammate_posts('figma',NULL,NULL,NULL,'any',NULL,'newest',50,0)->>'total');" 1
eq   "T7f. search by desired role" $B "SELECT (public.list_teammate_posts('frontend',NULL,NULL,NULL,'any',NULL,'newest',50,0)->>'total');" 1
eq   "T7g. wildcard characters are searched literally (no match-everything)" $B "SELECT (public.list_teammate_posts('%',NULL,NULL,NULL,'any',NULL,'newest',50,0)->>'total');" 0
eq   "T7h. a skill filter uses aliases (ML finds Machine Learning)" $B "SELECT (public.list_teammate_posts(NULL,NULL,ARRAY['ML'],NULL,'any',NULL,'newest',50,0)->>'total');" 2
eq   "T7i. a role filter" $B "SELECT (public.list_teammate_posts(NULL,NULL,NULL,'Designer','any',NULL,'newest',50,0)->>'total');" 1
eq   "T7j. team posts only" $B "SELECT (public.list_teammate_posts(NULL,NULL,NULL,NULL,'team',NULL,'newest',50,0)->>'total');" 1
eq   "T7k. people looking for a team only" $B "SELECT (public.list_teammate_posts(NULL,NULL,NULL,NULL,'individual',NULL,'newest',50,0)->>'total');" 5
eq   "T7l. minimum skill match 50% (Bob matches 4 of the posts that list skills)" $B "SELECT (public.list_teammate_posts(NULL,NULL,NULL,NULL,'any',50,'newest',50,0)->>'total');" 4
eq   "T7l2. ...and no post reaches 51% for Bob" $B "SELECT (public.list_teammate_posts(NULL,NULL,NULL,NULL,'any',51,'newest',50,0)->>'total');" 0
eq   "T7m. filters combine (hackathon + skill + kind)" $B "SELECT (public.list_teammate_posts(NULL,'$H4',ARRAY['react'],NULL,'individual',NULL,'newest',50,0)->>'total');" 1
eq   "T7n. sort by match puts the best match first" $B "SELECT (public.list_teammate_posts(NULL,NULL,NULL,NULL,'any',NULL,'match',50,0)->'items'->0->>'headline');" "Need ML JS React Python for the pair hack"
eq   "T7o. newest first" $B "SELECT (public.list_teammate_posts(NULL,NULL,NULL,NULL,'any',NULL,'newest',50,0)->'items'->0->>'headline');" "Open to anyone for the pair hack"
eq   "T7p. oldest first" $B "SELECT (public.list_teammate_posts(NULL,NULL,NULL,NULL,'any',NULL,'oldest',50,0)->'items'->0->>'headline');" "Need a designer for Open Hack"
seed "UPDATE hackathon_teammate_posts SET created_at='2026-01-01 10:00:00+00'"
eq   "T7q. equal timestamps sort deterministically (same order twice)" $B "SELECT (SELECT string_agg(it->>'id',',') FROM jsonb_array_elements(public.list_teammate_posts(NULL,NULL,NULL,NULL,'any',NULL,'newest',50,0)->'items') it) = (SELECT string_agg(it->>'id',',') FROM jsonb_array_elements(public.list_teammate_posts(NULL,NULL,NULL,NULL,'any',NULL,'newest',50,0)->'items') it);" t
eq   "T7r. paging: pages of 3 add up to everything, with no repeats" $B "SELECT (SELECT count(DISTINCT id) FROM (SELECT it->>'id' AS id FROM jsonb_array_elements(public.list_teammate_posts(NULL,NULL,NULL,NULL,'any',NULL,'newest',3,0)->'items') it UNION ALL SELECT it->>'id' FROM jsonb_array_elements(public.list_teammate_posts(NULL,NULL,NULL,NULL,'any',NULL,'newest',3,3)->'items') it UNION ALL SELECT it->>'id' FROM jsonb_array_elements(public.list_teammate_posts(NULL,NULL,NULL,NULL,'any',NULL,'newest',3,6)->'items') it) q);" 6
eq   "T7s. the page size is capped at 50" $B "SELECT (public.list_teammate_posts(NULL,NULL,NULL,NULL,'any',NULL,'newest',9999,0)->>'limit');" 50
eq   "T7t. an offset past the end is an empty page, with the total" $B "SELECT jsonb_array_length(public.list_teammate_posts(NULL,NULL,NULL,NULL,'any',NULL,'newest',3,100)->'items')||'/'||(public.list_teammate_posts(NULL,NULL,NULL,NULL,'any',NULL,'newest',3,100)->>'total');" "0/6"
eq   "T7u. a bad sort / kind falls back safely" $B "SELECT (public.list_teammate_posts(NULL,NULL,NULL,NULL,'nonsense',NULL,'nonsense',50,-5)->>'total');" 6
aeq  "T7v. a signed-out visitor can browse the board" "SELECT (public.list_teammate_posts(NULL,NULL,NULL,NULL,'any',NULL,'newest',50,0)->>'total');" 6
seed "UPDATE profiles SET is_banned=true WHERE id='$A'"
eq   "T7w. a banned author's posts disappear from the board" $B "SELECT (public.list_teammate_posts(NULL,NULL,NULL,NULL,'any',NULL,'newest',50,0)->>'total');" 1
seed "UPDATE profiles SET is_banned=false WHERE id='$A'"

echo "=== T8. Closing by itself (triggers + the sweep) ==="
ok   "T8a. an individual post closes when its author joins a team" $A "SELECT create_hackathon_team('$H1','Ann Team','x');"
eqs  "T8b. ...her two open searches were closed with the reason" "SELECT count(*) FROM hackathon_teammate_posts WHERE user_id='$A' AND hackathon_id='$H1' AND team_id IS NULL AND status='closed' AND closed_reason='author_joined_team'" 2
eqs  "T8b2. ...and none of her searches for this hackathon is still open" "SELECT count(*) FROM hackathon_teammate_posts WHERE user_id='$A' AND hackathon_id='$H1' AND team_id IS NULL AND status='open'" 0
eqs  "T8c. ...and the author was NOT notified about their own action" "SELECT count(*) FROM notifications WHERE user_id='$A' AND title='Your teammate post was closed'" 0
eqs  "T8d. posts for OTHER hackathons stay open" "SELECT status FROM hackathon_teammate_posts WHERE headline='Need ML JS React Python for the pair hack'" open
# team post that asks for exactly 1 member
TAA=$(sql "SELECT id FROM hackathon_teams WHERE name='Ann Team'" | tail -1)
ok   "T8e. Ann posts for her team (one more member needed)" $A "SELECT create_teammate_post('$H1','Ann Team needs one more',NULL,ARRAY['Rust'],'{}',NULL,NULL,'$TAA',1);"
ok   "T8f. Bob applies" $B "SELECT apply_to_team('$TAA','I can help','Backend');"
eqs  "T8g. the owner was notified, with the applicant's name" "SELECT message FROM notifications WHERE user_id='$A' AND title='New team application' LIMIT 1" 'Bob Builder applied to join "Ann Team" for Open Hack One.'
APP=$(sql "SELECT id FROM hackathon_team_applications WHERE team_id='$TAA' AND applicant_id='$B'" | tail -1)
deny "T8h. Bob cannot accept his own application" $B "SELECT respond_team_application('$APP',true);"
deny "T8i. a stranger cannot accept it" $C "SELECT respond_team_application('$APP',true);"
ok   "T8j. the owner accepts" $A "SELECT respond_team_application('$APP',true);"
eqs  "T8k. the recruitment goal (1 member) was reached: the post closed" "SELECT status||'|'||closed_reason FROM hackathon_teammate_posts WHERE headline='Ann Team needs one more'" "closed|recruitment_complete"
eqs  "T8l. ...and the author was told" "SELECT message FROM notifications WHERE user_id='$A' AND title='Your teammate post was closed' LIMIT 1" 'Your post "Ann Team needs one more" was closed because your recruitment goal was completed.'
eqs  "T8m. Bob was told the application was accepted" "SELECT count(*) FROM notifications WHERE user_id='$B' AND title='Application accepted'" 1
ok   "T8o. reopening is allowed: the team still has room" $A "SELECT reopen_teammate_post('$(PID 'Ann Team needs one more')');"
eqs  "T8p. ...with a fresh count: the goal restarts" "SELECT members_at_post||'/'||spots_needed FROM hackathon_teammate_posts WHERE headline='Ann Team needs one more'" "2/1"
# full team
seed "UPDATE hackathon_teams SET max_size=3 WHERE id='$TAA'"
ok   "T8q. a third member fills the team" $A "SELECT invite_to_team('$TAA','$G','Join us','Dev');"
INV=$(sql "SELECT id FROM hackathon_team_invites WHERE team_id='$TAA' AND invitee_id='$G'" | tail -1)
eqs  "T8r. the invitee was notified" "SELECT count(*) FROM notifications WHERE user_id='$G' AND title='Team invitation'" 1
ok   "T8s. Gus accepts" $G "SELECT respond_team_invite('$INV',true);"
eqs  "T8t. the team is full: its post is closed (full, not just goal)" "SELECT closed_reason FROM hackathon_teammate_posts WHERE headline='Ann Team needs one more'" "team_full"
eqs  "T8u. the inviter heard about the acceptance" "SELECT count(*) FROM notifications WHERE user_id='$A' AND title='Invitation accepted'" 1
denymsg "T8v. a full team's post cannot be reopened" $A "SELECT reopen_teammate_post('$(PID 'Ann Team needs one more')');" "full"
denymsg "T8w. a full team cannot get a new post" $A "SELECT create_teammate_post('$H1','Another for the full team',NULL,'{}','{}',NULL,NULL,'$TAA');" "full"
# deleted team
TC=$(as $C "SELECT create_hackathon_team('$H1','Cy Crew','x');" | tail -1)
ok   "T8x. Cy posts for the crew" $C "SELECT create_teammate_post('$H1','Cy Crew wants builders',NULL,'{}','{}',NULL,NULL,'$TC');"
seed "DELETE FROM hackathon_teams WHERE id='$TC'"
eqs  "T8y. deleting a team closes its post (and keeps it as a record)" "SELECT status||'|'||closed_reason FROM hackathon_teammate_posts WHERE headline='Cy Crew wants builders'" "closed|team_deleted"
denymsg "T8z. such a post cannot be reopened" $C "SELECT reopen_teammate_post('$(PID 'Cy Crew wants builders')');" "no longer exists"
# hackathon ends
ok   "T8A. a post for a hackathon that is about to end" $C "SELECT create_teammate_post('$H1','Cy looking before it ends');"
seed "UPDATE hackathons SET registration_deadline=now()-interval '1 minute' WHERE id='$H1'"
eqs  "T8B. when registration closes every open post of that hackathon closes immediately" "SELECT count(*) FROM hackathon_teammate_posts WHERE hackathon_id='$H1' AND status='open'" 0
eqs  "T8C. ...with the reason" "SELECT closed_reason FROM hackathon_teammate_posts WHERE headline='Cy looking before it ends'" "hackathon_ended"
eqs  "T8D. ...and the author was told why" "SELECT count(*) FROM notifications WHERE user_id='$C' AND message LIKE '%no longer accepts teams%'" 1
denymsg "T8E. it cannot be reopened" $C "SELECT reopen_teammate_post('$(PID 'Cy looking before it ends')');" "no longer accepts teams"
eq   "T8F. the board no longer lists the hackathon" $C "SELECT (public.list_teammate_posts(NULL,'$H1',NULL,NULL,'any',NULL,'newest',50,0)->>'total');" 0
seed "UPDATE hackathons SET registration_deadline=now()+interval '20 days' WHERE id='$H1'"
# the sweep
seed "UPDATE hackathon_teammate_posts SET status='open', closed_at=NULL, closed_reason=NULL WHERE headline='Cy looking before it ends'"
seed "ALTER TABLE hackathon_teammate_posts DISABLE TRIGGER trg_hackathon_teammate_posts_updated; UPDATE hackathon_teammate_posts SET updated_at=now()-interval '61 days' WHERE headline='Cy looking before it ends'; ALTER TABLE hackathon_teammate_posts ENABLE TRIGGER trg_hackathon_teammate_posts_updated;"
seed "SELECT teammate_maintenance()"
eqs  "T8G. the sweep closes a post nobody touched for 60 days" "SELECT status||'|'||closed_reason FROM hackathon_teammate_posts WHERE headline='Cy looking before it ends'" "closed|expired"
seed "UPDATE hackathon_teammate_posts SET status='open', closed_at=NULL, closed_reason=NULL, updated_at=now() WHERE headline='Cy looking before it ends'"
seed "UPDATE hackathons SET end_date=now()-interval '1 hour', status='upcoming' WHERE id='$H1'"
eqs  "T8H. an ended hackathon closes its posts even when its status was not updated" "SELECT count(*) FROM hackathon_teammate_posts WHERE hackathon_id='$H1' AND status='open'" 0
seed "UPDATE hackathons SET end_date=now()+interval '30 days' WHERE id='$H1'"
deny "T8I. the sweep is not callable by a signed-in person" $A "SELECT teammate_maintenance();"
deny "T8J. internal helpers are not callable either" $A "SELECT teammate_i_close_posts(ARRAY['$POST_A']::uuid[],'manual');"

echo "=== T9. Delete rules and My Posts ==="
ok   "T9a. a post with no responses can be deleted" $G "SELECT create_teammate_post('$H4','A post to delete');"
ok   "T9b. ...deleted" $G "SELECT delete_teammate_post('$(PID 'A post to delete')');"
eqs  "T9c. the history survives the deletion" "SELECT count(*) FROM hackathon_teammate_post_events WHERE action='deleted'" 1
eq   "T9d. My Posts lists my open and closed posts" $A "SELECT jsonb_array_length(public.my_teammate_posts('all')) >= 5;" t
eq   "T9e. ...filtered to closed" $A "SELECT (SELECT bool_and(it->>'status'='closed') FROM jsonb_array_elements(public.my_teammate_posts('closed')) it);" t
eq   "T9f. ...with the reason a closed post cannot be reopened" $A "SELECT it->>'reopen_problem' FROM jsonb_array_elements(public.my_teammate_posts('closed')) it WHERE it->>'headline'='Ann Team needs one more';" "Your team is full"
eq   "T9g. My Posts shows my own links" $A "SELECT it->>'github_url' FROM jsonb_array_elements(public.my_teammate_posts('all')) it WHERE it->>'headline'='Need a designer for Open Hack';" "https://github.com/ann"
eq   "T9h. nobody else's posts are in my list" $C "SELECT jsonb_array_length(public.my_teammate_posts('all'));" 2
anon_deny "T9i. a signed-out visitor has no My Posts" "SELECT my_teammate_posts('all');"
seed "UPDATE hackathons SET registration_deadline=now()+interval '20 days', end_date=now()+interval '30 days', status='upcoming' WHERE id='$H1'"

echo "=== T10. Responses to a post without a team ==="
ok   "T10a. Hal posts a search" $H "SELECT create_teammate_post('$H1','Hal wants a hackathon team',NULL,ARRAY['Go']);"
HP=$(PID 'Hal wants a hackathon team')
ok   "T10b. Bob responds" $B "SELECT respond_to_teammate_post('$HP','Happy to team up');"
eqs  "T10c. the author was notified (with the responder's name)" "SELECT message FROM notifications WHERE user_id='$H' AND title='New response to your teammate post' LIMIT 1" 'Bob Builder responded to "Hal wants a hackathon team".'
denymsg "T10d. one response per person per post" $B "SELECT respond_to_teammate_post('$HP','Again');" "already responded"
denymsg "T10e. you cannot respond to your own post" $H "SELECT respond_to_teammate_post('$HP','Me');" "your own post"
denymsg "T10f. a team post is answered with Apply, not a response" $A "SELECT respond_to_teammate_post('$(PID 'Ann Team needs one more')');" "no longer open\|belongs to a team"
denymsg "T10g. a closed post cannot be answered" $C "SELECT respond_to_teammate_post('$(PID 'Cy Crew wants builders')');" "no longer open"
denymsg "T10h. an over-long message is refused" $C "SELECT respond_to_teammate_post('$HP',repeat('m',501));" "at most"
ok   "T10i. Ivy (messages: nobody) posts" $I "SELECT create_teammate_post('$H1','Ivy wants a team',NULL,ARRAY['Go']);"
denymsg "T10j. someone who accepts no messages cannot be written to through a post" $B "SELECT respond_to_teammate_post('$(PID 'Ivy wants a team')','hello');" "not accepting messages"
eq   "T10k. the board says so (message button off for Ivy)" $B "SELECT it->'actions'->>'can_message' FROM jsonb_array_elements(public.list_teammate_posts('ivy wants',NULL,NULL,NULL,'any',NULL,'newest',5,0)->'items') it LIMIT 1;" false
eq   "T10l. ...and on for Hal" $B "SELECT it->'actions'->>'can_message' FROM jsonb_array_elements(public.list_teammate_posts('hal wants',NULL,NULL,NULL,'any',NULL,'newest',5,0)->'items') it LIMIT 1;" true
eq   "T10m. the board says Bob already responded" $B "SELECT it->'actions'->>'responded' FROM jsonb_array_elements(public.list_teammate_posts('hal wants',NULL,NULL,NULL,'any',NULL,'newest',5,0)->'items') it LIMIT 1;" true
eq   "T10n. the author reads the responses" $H "SELECT jsonb_array_length(public.list_teammate_post_responses('$HP'));" 1
deny "T10o. nobody else can" $C "SELECT list_teammate_post_responses('$HP');"
anon_deny "T10p. a signed-out visitor cannot respond" "SELECT respond_to_teammate_post('$HP','hi');"
deny "T10q. the responses table is not readable directly" $B "SELECT * FROM hackathon_teammate_post_responses;"
denymsg "T10r. a post with responses cannot be deleted by its author" $H "SELECT delete_teammate_post('$HP');" "kept for the record"
ok   "T10s. an administrator can (moderation)" $D "SELECT delete_teammate_post('$HP');"
eqs  "T10t. responses were removed with it, history kept" "SELECT count(*) FROM hackathon_teammate_post_responses WHERE post_id='$HP'" 0
ok   "T10u. Hal posts again" $H "SELECT create_teammate_post('$H1','Hal wants a hackathon team 2',NULL,ARRAY['Go']);"
ok   "T10v. an administrator can close any post" $D "SELECT close_teammate_post('$(PID 'Hal wants a hackathon team 2')');"
eqs  "T10w. ...with the reason, and the author told" "SELECT closed_reason||'|'||(SELECT count(*) FROM notifications WHERE user_id='$H' AND message LIKE '%closed by an administrator%') FROM hackathon_teammate_posts WHERE headline='Hal wants a hackathon team 2'" "admin|1"
denymsg "T10x. ...and the author cannot reopen an admin-closed post" $H "SELECT reopen_teammate_post('$(PID 'Hal wants a hackathon team 2')');" "administrator closed"
eq   "T10y. the board offers 'Invite to my team' to a team owner (Ann owns an open team... which is full) - not offered" $A "SELECT coalesce((SELECT it->'actions'->>'invite_team' FROM jsonb_array_elements(public.list_teammate_posts('ivy wants',NULL,NULL,NULL,'any',NULL,'newest',5,0)->'items') it LIMIT 1),'none');" none

echo "=== T11. Invitations and applications: every state, every notification ==="
FT=$(sql "SELECT id FROM hackathon_teams WHERE name='Fay Force'" | tail -1)
eq   "T11a. Fay (owner of an open team of 3 with 1 member) is offered 'Invite to my team' on Ivy's post" $F "SELECT it->'actions'->'invite_team'->>'name' FROM jsonb_array_elements(public.list_teammate_posts('ivy wants',NULL,NULL,NULL,'any',NULL,'newest',5,0)->'items') it LIMIT 1;" "Fay Force"
ok   "T11b. Fay invites Ivy" $F "SELECT invite_to_team('$FT','$I','Join Fay Force','Frontend');"
eq   "T11c. the offer disappears once an invitation is pending" $F "SELECT coalesce((SELECT it->'actions'->>'invite_team' FROM jsonb_array_elements(public.list_teammate_posts('ivy wants',NULL,NULL,NULL,'any',NULL,'newest',5,0)->'items') it LIMIT 1),'none');" none
denymsg "T11d. no second pending invitation" $F "SELECT invite_to_team('$FT','$I');" "already has a pending"
denymsg "T11e. you cannot invite yourself" $F "SELECT invite_to_team('$FT','$F');" "someone else"
denymsg "T11f. only the owner invites" $G "SELECT invite_to_team('$FT','$C');" "Only the team owner"
denymsg "T11g. a banned person cannot be invited" $F "SELECT invite_to_team('$FT','$E');" "someone else"
INV2=$(sql "SELECT id FROM hackathon_team_invites WHERE team_id='$FT' AND invitee_id='$I'" | tail -1)
deny "T11h. someone else cannot answer Ivy's invitation" $C "SELECT respond_team_invite('$INV2',true);"
ok   "T11i. Ivy declines" $I "SELECT respond_team_invite('$INV2',false);"
eqs  "T11j. the inviter is told it was declined" "SELECT count(*) FROM notifications WHERE user_id='$F' AND title='Invitation declined'" 1
eqs  "T11k. the state is 'declined'" "SELECT status FROM hackathon_team_invites WHERE id='$INV2'" declined
ok   "T11l. Fay invites Cy, then cancels" $F "SELECT invite_to_team('$FT','$C');"
CINV=$(sql "SELECT id FROM hackathon_team_invites WHERE team_id='$FT' AND invitee_id='$C'" | tail -1)
ok   "T11m. cancel" $F "SELECT cancel_team_invite('$CINV');"
eqs  "T11n. the invitee is told" "SELECT count(*) FROM notifications WHERE user_id='$C' AND title='Invitation cancelled'" 1
deny "T11o. a cancelled invitation cannot be accepted" $C "SELECT respond_team_invite('$CINV',true);"
ok   "T11p. an invitation that nobody answers expires" $F "SELECT invite_to_team('$FT','$C');"
seed "UPDATE hackathon_team_invites SET created_at=now()-interval '15 days' WHERE team_id='$FT' AND invitee_id='$C' AND status='pending'"
seed "SELECT teammate_maintenance()"
eqs  "T11q. ...state 'expired'" "SELECT status FROM hackathon_team_invites WHERE team_id='$FT' AND invitee_id='$C' AND id<>'$CINV'" expired
eqs  "T11r. ...both sides were told" "SELECT count(*) FROM notifications WHERE title='Team invitation expired' AND user_id IN ('$C','$F')" 2
ok   "T11s. an applicant can withdraw" $C "SELECT apply_to_team('$FT','hi'); SELECT withdraw_team_application((SELECT id FROM hackathon_team_applications WHERE team_id='$FT' AND applicant_id='$C' AND status='pending'));"
ok   "T11t. Cy applies again (after withdrawing)" $C "SELECT apply_to_team('$FT','hi again');"
denymsg "T11u. no duplicate applications" $C "SELECT apply_to_team('$FT','third');" "already applied"
denymsg "T11v. the owner cannot apply to their own team" $F "SELECT apply_to_team('$FT');" "your own team"
denymsg "T11w. someone already on a team of this hackathon cannot apply to another" $G "SELECT apply_to_team('$FT');" "already on a team"
ok   "T11y. the owner rejects" $F "SELECT respond_team_application((SELECT id FROM hackathon_team_applications WHERE team_id='$FT' AND applicant_id='$C' AND status='pending'),false);"
eqs  "T11z. the applicant was told" "SELECT count(*) FROM notifications WHERE user_id='$C' AND title='Application update'" 1
# the board explains why a person cannot apply
ok   "T11A. Fay posts for her team again" $F "SELECT create_teammate_post('$H1','Fay Force still hiring',NULL,ARRAY['Node'],ARRAY['Backend'],NULL,NULL,'$FT');"
FP="public.list_teammate_posts('fay force still',NULL,NULL,NULL,'any',NULL,'newest',5,0)->'items'->0->'actions'->>'apply_block'"
eq   "T11B. a person who can apply gets no block reason" $H "SELECT coalesce($FP,'none');" none
eq   "T11C. a team member is told they are already on a team" $G "SELECT $FP;" already_on_team
eq   "T11D. the team owner is told it is their own post" $F "SELECT $FP;" own
aeq  "T11E. a signed-out visitor is told to sign in" "SELECT $FP;" sign_in
ok   "T11F. Hal applies" $H "SELECT apply_to_team('$FT','hello');"
eq   "T11G. ...and then the board says 'already applied'" $H "SELECT $FP;" already_applied

echo "=== T12. Saved alerts ==="
ok   "T12a. Bob saves an alert for ML posts" $B "SELECT save_teammate_alert(NULL,'ML posts',ARRAY['ML'],'{}',NULL,'any',false,false);"
denymsg "T12b. an alert needs at least one criterion" $B "SELECT save_teammate_alert(NULL,'Empty','{}','{}',NULL,'any',false,false);" "at least one"
denymsg "T12c. a bad kind is refused" $B "SELECT save_teammate_alert(NULL,'Bad',ARRAY['ML'],'{}',NULL,'sometimes',false,false);" "Choose any post"
AL=$(sql "SELECT id FROM teammate_alerts WHERE user_id='$B' LIMIT 1" | tail -1)
ok   "T12d. a second alert that overlaps (hackathon + role)" $B "SELECT save_teammate_alert(NULL,'Hosted hack',ARRAY['Python'],ARRAY['Designer'],'$H4','any',true,false);"
ok   "T12e. Hal posts something that needs Machine Learning" $H "SELECT create_teammate_post('$H4','Machine learning builder for hosted hack',NULL,ARRAY['Machine Learning','Python'],ARRAY['Designer']);"
eqs  "T12f. Bob got ONE notification although two alerts match" "SELECT count(*) FROM notifications WHERE user_id='$B' AND title='A teammate post matches your alert'" 1
eqs  "T12g. the author was not notified about their own post" "SELECT count(*) FROM notifications WHERE user_id='$H' AND title='A teammate post matches your alert'" 0
eqs  "T12h. the email was queued for the alert that asked for email (not 'delivered': queued)" "SELECT coalesce(email_result,'none') FROM teammate_alert_deliveries WHERE user_id='$B'" "$(sql "SELECT CASE WHEN public.email_category_allowed('general') THEN 'queued' ELSE 'suppressed_setting' END" | tail -1)"
ok   "T12i. a post that does not match makes no alert" $H "SELECT create_teammate_post('$H4','Pottery wanted for hosted hack',NULL,ARRAY['Pottery']);"
eqs  "T12j. still one" "SELECT count(*) FROM notifications WHERE user_id='$B' AND title='A teammate post matches your alert'" 1
ok   "T12k. Bob pauses the ML alert and changes the other" $B "SELECT save_teammate_alert('$AL','ML posts',ARRAY['ML'],'{}',NULL,'any',false,true);"
seed "DELETE FROM hackathon_teammate_posts WHERE headline='Machine learning builder for hosted hack'"
seed "DELETE FROM teammate_alerts WHERE user_id='$B' AND name='Hosted hack'"
ok   "T12l. Hal posts ML again" $H "SELECT create_teammate_post('$H4','ML builder wanted for hosted hack',NULL,ARRAY['ML']);"
eqs  "T12m. a paused alert stays silent" "SELECT count(*) FROM notifications WHERE user_id='$B' AND title='A teammate post matches your alert'" 1
ok   "T12n. resume it" $B "SELECT save_teammate_alert('$AL','ML posts',ARRAY['ML'],'{}',NULL,'any',false,false);"
ok   "T12o. another ML post" $H "SELECT create_teammate_post('$H4','Another ML post for the hosted hack',NULL,ARRAY['Machine Learning']);"
eqs  "T12p. a resumed alert notifies again" "SELECT count(*) FROM notifications WHERE user_id='$B' AND title='A teammate post matches your alert'" 2
deny "T12q. someone else cannot edit Bob's alert" $C "SELECT save_teammate_alert('$AL','Mine now',ARRAY['ML'],'{}',NULL,'any',false,false);"
deny "T12r. ...or delete it" $C "SELECT delete_teammate_alert('$AL');"
eq   "T12s. ...or read it" $C "SELECT count(*) FROM teammate_alerts;" 0
deny "T12t. direct writes to alerts are closed" $B "INSERT INTO teammate_alerts(user_id,skills) VALUES ('$B','{x}');"
seed "INSERT INTO teammate_alert_deliveries(user_id,post_id) SELECT '$B', gen_random_uuid() FROM generate_series(1,10) ON CONFLICT DO NOTHING"
ok   "T12u. Fay posts ML (a third time)" $F "SELECT create_teammate_post('$H4','Third ML post for the hosted hack',NULL,ARRAY['ML']);"
eqs  "T12v. the daily cap keeps the inbox sane (no third notification today)" "SELECT count(*) FROM notifications WHERE user_id='$B' AND title='A teammate post matches your alert'" 2
seed "DELETE FROM teammate_alert_deliveries WHERE alert_id IS NULL"
seed "INSERT INTO notification_preferences(user_id,hackradar) VALUES ('$B',false) ON CONFLICT (user_id) DO UPDATE SET hackradar=false"
seed "UPDATE hackathon_teammate_posts SET status='closed', closed_reason='manual' WHERE headline='Third ML post for the hosted hack'"
ok   "T12w. Gus posts ML (a fourth time)" $G "SELECT create_teammate_post('$H4','Fourth ML post for the hosted hack',NULL,ARRAY['ML']);"
eqs  "T12x. a person who switched HackRadar notifications off gets none" "SELECT count(*) FROM notifications WHERE user_id='$B' AND title='A teammate post matches your alert'" 2
seed "UPDATE notification_preferences SET hackradar=true WHERE user_id='$B'"
ok   "T12y. Bob deletes his alert" $B "SELECT delete_teammate_alert('$AL');"
ok   "T12z. the alert limit" $C "SELECT save_teammate_alert(NULL,'a1',ARRAY['x1'],'{}',NULL,'any',false,false),save_teammate_alert(NULL,'a2',ARRAY['x2'],'{}',NULL,'any',false,false),save_teammate_alert(NULL,'a3',ARRAY['x3'],'{}',NULL,'any',false,false),save_teammate_alert(NULL,'a4',ARRAY['x4'],'{}',NULL,'any',false,false),save_teammate_alert(NULL,'a5',ARRAY['x5'],'{}',NULL,'any',false,false),save_teammate_alert(NULL,'a6',ARRAY['x6'],'{}',NULL,'any',false,false),save_teammate_alert(NULL,'a7',ARRAY['x7'],'{}',NULL,'any',false,false),save_teammate_alert(NULL,'a8',ARRAY['x8'],'{}',NULL,'any',false,false),save_teammate_alert(NULL,'a9',ARRAY['x9'],'{}',NULL,'any',false,false),save_teammate_alert(NULL,'a10',ARRAY['x10'],'{}',NULL,'any',false,false);"
denymsg "T12A. ...the 11th is refused" $C "SELECT save_teammate_alert(NULL,'a11',ARRAY['x11'],'{}',NULL,'any',false,false);" "at most 10"

echo "=== T13. Team capacity and one-team-per-hackathon under concurrent requests ==="
seed "DELETE FROM hackathon_team_members WHERE team_id IN (SELECT id FROM hackathon_teams WHERE hackathon_id='$H4'); DELETE FROM hackathon_teams WHERE hackathon_id='$H4'; UPDATE hackathons SET hosted_on_platform=false WHERE id='$H4';"
CAP=$(as $F "SELECT create_hackathon_team('$H4','Capacity Crew','x',ARRAY[]::text[],ARRAY[]::text[],2);" | tail -1)
ok   "T13a. invite two people for the LAST place" $F "SELECT invite_to_team('$CAP','$B'); SELECT invite_to_team('$CAP','$C');"
IB=$(sql "SELECT id FROM hackathon_team_invites WHERE team_id='$CAP' AND invitee_id='$B'" | tail -1)
IC=$(sql "SELECT id FROM hackathon_team_invites WHERE team_id='$CAP' AND invitee_id='$C'" | tail -1)
( as $B "SELECT respond_team_invite('$IB',true);" > /tmp/tm_race1.out 2>&1 & as $C "SELECT respond_team_invite('$IC',true);" > /tmp/tm_race2.out 2>&1 & wait )
eqs  "T13b. both pressed Accept at once: the team has exactly 2 members" "SELECT count(*) FROM hackathon_team_members WHERE team_id='$CAP'" 2
eqs  "T13c. exactly one acceptance succeeded and the other was refused as full" "SELECT (SELECT count(*) FROM hackathon_team_invites WHERE team_id='$CAP' AND status='accepted')" 1
# one team per hackathon, two invitations accepted at once
TX=$(as $G "SELECT create_hackathon_team('$H4','Gus Squad','x');" | tail -1)
TY=$(as $H "SELECT create_hackathon_team('$H4','Hal Squad','x');" | tail -1)
ok   "T13d. two teams invite the same free person (Ivy)" $G "SELECT invite_to_team('$TX','$I');"
ok   "T13e. ...from both" $H "SELECT invite_to_team('$TY','$I');"
IX=$(sql "SELECT id FROM hackathon_team_invites WHERE team_id='$TX' AND invitee_id='$I'" | tail -1)
IY=$(sql "SELECT id FROM hackathon_team_invites WHERE team_id='$TY' AND invitee_id='$I'" | tail -1)
( as $I "SELECT respond_team_invite('$IX',true);" > /tmp/tm_race3.out 2>&1 & as $I "SELECT respond_team_invite('$IY',true);" > /tmp/tm_race4.out 2>&1 & wait )
eqs  "T13f. she accepted both at once: she is on ONE team of this hackathon" "SELECT count(*) FROM hackathon_team_members m JOIN hackathon_teams t ON t.id=m.team_id WHERE m.user_id='$I' AND t.hackathon_id='$H4'" 1
( as $A "SELECT create_hackathon_team('$H4','Ann Twin One','x');" > /tmp/tm_race5.out 2>&1 & as $A "SELECT create_hackathon_team('$H4','Ann Twin Two','x');" > /tmp/tm_race6.out 2>&1 & wait )
eqs  "T13h. ...Ann owns exactly one team of this hackathon" "SELECT count(*) FROM hackathon_team_members m JOIN hackathon_teams t ON t.id=m.team_id WHERE m.user_id='$A' AND t.hackathon_id='$H4'" 1
deny "T13i. direct writes to members are still closed" $B "INSERT INTO hackathon_team_members(team_id,user_id) VALUES ('$CAP','$B');"
deny "T13j. direct writes to applications are still closed" $B "UPDATE hackathon_team_applications SET status='accepted';"

echo "=== T14. Registration: the organizer's team-size rules cannot be bypassed ==="
seed "UPDATE hackathons SET hosted_on_platform=true WHERE id='$H4'; DELETE FROM hackathon_team_members WHERE team_id IN (SELECT id FROM hackathon_teams WHERE hackathon_id='$H4'); DELETE FROM hackathon_teams WHERE hackathon_id='$H4'; DELETE FROM hackathon_applications WHERE hackathon_id='$H4';"
eq   "T14a. a person without a team is told they need one (min 2)" $B "SELECT public.hackathon_team_readiness('$H4')->>'code';" no_team
RT=$(as $F "SELECT create_hackathon_team('$H4','Register Squad','x',ARRAY[]::text[],ARRAY[]::text[],3);" | tail -1)
eq   "T14b. a team below the minimum: readiness says how many are missing" $F "SELECT (public.hackathon_team_readiness('$H4')->>'code')||'|'||(public.hackathon_team_readiness('$H4')->>'needed');" "team_too_small|1"
denymsg "T14c. registering it is refused by the database, with the hint the screen uses" $F "SELECT register_for_hackathon('$H4','$RT','{}','');" "needs 2 to 3"
denymsg "T14d. ...and the refusal carries the 'team_size' hint" $F "SELECT register_for_hackathon('$H4','$RT','{}','');" "team_size"
denymsg "T14e. registering alone is refused (no solo)" $B "SELECT register_for_hackathon('$H4',NULL,'{}','');" "Create or join a team first"
ok   "T14f. a second member joins" $F "SELECT invite_to_team('$RT','$B');"
ok   "T14g. ...accepts" $B "SELECT respond_team_invite((SELECT id FROM hackathon_team_invites WHERE team_id='$RT' AND invitee_id='$B' AND status='pending'),true);"
eq   "T14h. readiness: ready" $F "SELECT public.hackathon_team_readiness('$H4')->>'code';" ready
eq   "T14i. a member who is not the owner is told so" $B "SELECT public.hackathon_team_readiness('$H4')->>'code';" not_owner
denymsg "T14j. only the owner registers the team" $B "SELECT register_for_hackathon('$H4','$RT','{}','');" "Only the team owner"
# race: a member leaves (slowly) while the owner registers: the registration must see the final size
( $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$B'; BEGIN; SELECT leave_team('$RT'); SELECT pg_sleep(2); COMMIT;" > /tmp/tm_race7.out 2>&1 & sleep 0.6; as $F "SELECT register_for_hackathon('$H4','$RT','{}','');" > /tmp/tm_race8.out 2>&1; wait )
chk() { if grep -qi "$2" "$3"; then echo "PASS  $1"; PASS=$((PASS+1)); else echo "FAIL  $1  ($3 did not contain '$2': $(head -c 200 $3))"; FAIL=$((FAIL+1)); fi; }
eqs  "T14k. the member left while the owner pressed Register: NO registration was made for a team below the minimum" "SELECT count(*) FROM hackathon_applications WHERE hackathon_id='$H4' AND status<>'withdrawn'" 0
chk "T14l. the owner was told the team size was wrong (not a generic failure)" "needs 2 to 3" /tmp/tm_race8.out
eqs  "T14l2. the member really did leave (the team is the owner alone again)" "SELECT count(*) FROM hackathon_team_members WHERE team_id='$RT'" 1
ok   "T14m. the member rejoins" $F "SELECT invite_to_team('$RT','$B'); "
ok   "T14n. ...accepts again" $B "SELECT respond_team_invite((SELECT id FROM hackathon_team_invites WHERE team_id='$RT' AND invitee_id='$B' AND status='pending'),true);"
ok   "T14o. the owner registers the team of 2" $F "SELECT register_for_hackathon('$H4','$RT','{}','');"
eqs  "T14p. the registration counts both people" "SELECT participants FROM hackathon_applications WHERE team_id='$RT' AND status<>'withdrawn'" 2
denymsg "T14q. a registered team cannot drop below the minimum (member leaves)" $B "SELECT leave_team('$RT');" "registered"
denymsg "T14r. ...nor can the owner remove a member" $F "SELECT remove_team_member('$RT','$B');" "registered"
ok   "T14s. a third member may still join (max 3) and the registration follows" $F "SELECT invite_to_team('$RT','$C');"
ok   "T14t. ...accepts" $C "SELECT respond_team_invite((SELECT id FROM hackathon_team_invites WHERE team_id='$RT' AND invitee_id='$C' AND status='pending'),true);"
eqs  "T14u. the registered head-count is now 3" "SELECT participants FROM hackathon_applications WHERE team_id='$RT' AND status<>'withdrawn'" 3
deny "T14v. the team cannot be raised above the organizer's maximum" $F "UPDATE hackathon_teams SET max_size=5 WHERE id='$RT';"
ok   "T14w. with 3 members the third can leave (3 > min 2) and the count follows" $C "SELECT leave_team('$RT');"
eqs  "T14x. ...head-count back to 2" "SELECT participants FROM hackathon_applications WHERE team_id='$RT' AND status<>'withdrawn'" 2
denymsg "T14y. a team of 2 cannot be registered twice" $F "SELECT register_for_hackathon('$H4','$RT','{}','');" "already registered"
deny "T14z. a new team of a hosted hackathon cannot exceed the maximum" $G "SELECT create_hackathon_team('$H4','Too Big','x',ARRAY[]::text[],ARRAY[]::text[],8); UPDATE hackathon_teams SET max_size=8 WHERE name='Too Big';"

echo "=== T15. Legacy rows and the old features keep working ==="
seed "INSERT INTO hackathon_teammate_posts(hackathon_id,user_id,headline,looking_for_skills,message,status) VALUES ('$H4','$G','Legacy post from before','{React.js,JS}','old message','open')"
eqs  "T15a. an old-style row is normalised by the trigger" "SELECT array_to_string(skills_norm,',') FROM hackathon_teammate_posts WHERE headline='Legacy post from before'" "javascript,react"
eq   "T15b. ...and shows on the board" $C "SELECT (public.list_teammate_posts('legacy post',NULL,NULL,NULL,'any',NULL,'newest',5,0)->>'total');" 1
eq   "T15c. applications are visible only to the applicant and the team owner" $B "SELECT count(*) FROM hackathon_team_applications WHERE applicant_id<>'$B';" 0
eq   "T15d. teams stay publicly readable" $C "SELECT count(*)>0 FROM hackathon_teams;" t
aeq  "T15e. ...also for signed-out visitors" "SELECT count(*)>0 FROM hackathon_teams;" t
eq   "T15f. only admins read the post history" $B "SELECT count(*) FROM hackathon_teammate_post_events;" 0
eq   "T15g. ...an administrator does" $D "SELECT count(*)>5 FROM hackathon_teammate_post_events;" t
eq   "T15h. skill aliases are public and read-only" $B "SELECT count(*)>20 FROM skill_aliases;" t
deny "T15i. ...nobody can edit them" $B "INSERT INTO skill_aliases(alias,canonical) VALUES ('zz','yy');"
eqs  "T15j. the maintenance job is registered in the HackRadar job" "SELECT position('teammate_maintenance' in pg_get_functiondef('public.hackradar_maintenance()'::regprocedure))>0" t
seed "SELECT hackradar_maintenance()"
eqs  "T15k. ...and it logs its run" "SELECT count(*) FROM hackradar_job_log WHERE job='teammates'" 1

echo; echo "RESULT: $PASS passed, $FAIL failed"
[ "$FAIL" = "0" ]
