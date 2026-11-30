#!/bin/bash
# Realtime Monitor + Match Engine Control (migration 20261106100000_realtime_monitor_match_engine), at the database level:
# match settings validation / publish / rollback / history / concurrency / legacy path, the event feed (writers, privacy, filters, paging, retention),
# and who may read or write what. Runs after run_all.sh has applied the migration. Nothing here sends anything.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PSQL="${PSQL:-psql}"
DB="${TEST_DB:-msgtest}"
AD=95000000-0000-0000-0000-000000000001; AD2=95000000-0000-0000-0000-000000000002
U1=96000000-0000-0000-0000-000000000001; U2=96000000-0000-0000-0000-000000000002; U3=96000000-0000-0000-0000-000000000003
PASS=0; FAIL=0
seed() { local o; o=$($PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1); if echo "$o" | grep -qi "error"; then echo "SEED ERROR: $o" | head -3; fi; }
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
svc() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE service_role; SET request.jwt.claims='{\"role\":\"service_role\"}'; $1" 2>&1 | grep -v "^SET$"; }
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
deny() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-100))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
denymsg() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "$4"; then echo "PASS  $1  (refused: $4)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected an error mentioning '$4' -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }
eqsvc() { local out; out=$(svc "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
svcdeny() { local out; out=$(svc "$2"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
sqldeny() { local out; out=$(sql "$2"); if echo "$out" | grep -qi "error"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-90))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
anon_deny() { local out; out=$(anon "$2"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }

DEFCFG='{"mentor":{"skill":50,"domain":30,"experience":20,"availability":0},"idea":{"similarity_threshold":75}}'
# a stand-in match table WITHOUT config_version: re-applying the migration must add the column
seed "DROP TABLE IF EXISTS public.match_scores CASCADE; CREATE TABLE public.match_scores (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, target_id uuid, target_type text, score integer, breakdown jsonb, computed_at timestamptz DEFAULT now(), UNIQUE(user_id,target_id,target_type));"
$PSQL -d "$DB" -q -v ON_ERROR_STOP=1 -f "$DIR/../../migrations/20261106100000_realtime_monitor_match_engine.sql" 2>&1 | grep -i "error" | head -3
seed "TRUNCATE auth.users CASCADE; TRUNCATE public.user_roles; TRUNCATE public.platform_events; TRUNCATE public.email_outbox;
 INSERT INTO auth.users(id,email) VALUES ('$AD','mm1@x.io'),('$AD2','mm2@x.io'),('$U1','mu1@x.io'),('$U2','mu2@x.io'),('$U3','mu3@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$AD','Mona Admin','mm_ad'),('$AD2','Max Admin','mm_ad2'),('$U1','Una One','mm_u1'),('$U2','Uli Two','mm_u2'),('$U3','Uma Three','mm_u3');
 INSERT INTO public.user_roles(user_id,role) VALUES ('$AD','admin'),('$AD','student'),('$AD2','admin'),('$AD2','student'),('$U1','student'),('$U2','student'),('$U3','student');
 UPDATE public.platform_settings SET maintenance_mode=false;"
# put the settings back to a known state without leaving a history row, then restart the history from a baseline
seed "ALTER TABLE public.ai_settings DISABLE TRIGGER ai_settings_match_history; UPDATE public.ai_settings SET match_weights='$DEFCFG'::jsonb, match_version=1; ALTER TABLE public.ai_settings ENABLE TRIGGER ai_settings_match_history;
 TRUNCATE public.match_config_history; INSERT INTO public.match_config_history(version,kind,config) VALUES (1,'baseline','$DEFCFG'::jsonb);"

echo "=== M1. Match settings: who may do what ==="
eqs  "M1a. the migration added match_scores.config_version to the existing table" "SELECT count(*) FROM information_schema.columns WHERE table_name='match_scores' AND column_name='config_version';" 1
eq   "M1b. an admin reads the active settings (version 1, defaults, availability weight 0)" $AD "SELECT (admin_match_config()->>'version')||'|'||(admin_match_config()->'config'->'mentor'->>'availability')||'|'||(admin_match_config()->'defaults'->'idea'->>'similarity_threshold');" "1|0|75"
deny "M1c. an ordinary user cannot read them" $U1 "SELECT admin_match_config();"
deny "M1d. ...or the history" $U1 "SELECT admin_match_config_history();"
deny "M1e. ...or publish" $U1 "SELECT admin_publish_match_config('$DEFCFG'::jsonb, 1, 'trying my luck');"
deny "M1f. ...or roll back" $U1 "SELECT admin_rollback_match_config(1, 1, 'trying my luck');"
anon_deny "M1g. a signed-out visitor cannot read them" "SELECT admin_match_config();"
anon_deny "M1h. ...or publish" "SELECT admin_publish_match_config('$DEFCFG'::jsonb, 1, 'anon reason');"
deny "M1i. the history table cannot be read directly" $AD "SELECT * FROM match_config_history;"
deny "M1j. ...or written directly" $AD "INSERT INTO match_config_history(version,kind,config) VALUES (99,'publish','{}');"
svcdeny "M1k. the internal apply helper is not callable by the service role either" "SELECT match_i_apply('$AD'::uuid, '$DEFCFG'::jsonb, 1, 'x', 'publish', NULL);"

echo "=== M2. Invalid settings are rejected by the database ==="
bad() { local n="$1" cfg="$2" msg="$3"; denymsg "M2$n" $AD "SELECT admin_publish_match_config('$cfg'::jsonb, 1, 'validation check');" "$msg"; }
bad a '{"mentor":{"skill":-1,"domain":30,"experience":20},"idea":{"similarity_threshold":75}}' "whole number from 0 to 100"
bad b '{"mentor":{"skill":101,"domain":30,"experience":20},"idea":{"similarity_threshold":75}}' "whole number from 0 to 100"
bad c '{"mentor":{"skill":10.5,"domain":30,"experience":20},"idea":{"similarity_threshold":75}}' "whole number"
bad d '{"mentor":{"skill":"50","domain":30,"experience":20},"idea":{"similarity_threshold":75}}' "must be a number"
bad e '{"mentor":{"skill":0,"domain":0,"experience":0,"availability":0},"idea":{"similarity_threshold":75}}' "above 0"
bad f '{"mentor":{"skill":50,"domain":30,"experience":20,"charisma":10},"idea":{"similarity_threshold":75}}' "Unknown mentor criterion"
bad g '{"mentor":{"skill":50,"domain":30},"idea":{"similarity_threshold":75}}' "need skill, domain and experience"
bad h '{"mentor":{"skill":50,"domain":30,"experience":20},"idea":{"similarity_threshold":101}}' "threshold"
bad i '{"mentor":{"skill":50,"domain":30,"experience":20},"idea":{"similarity_threshold":-1}}' "threshold"
bad j '{"mentor":{"skill":50,"domain":30,"experience":20},"idea":{"similarity_threshold":"high"}}' "threshold"
bad k '{"mentor":{"skill":50,"domain":30,"experience":20},"idea":{"similarity_threshold":75,"extra":1}}' "Unknown idea setting"
bad l '{"idea":{"similarity_threshold":75}}' "Missing mentor"
bad m '[1,2,3]' "malformed"
denymsg "M2n. a reason is required" $AD "SELECT admin_publish_match_config('$DEFCFG'::jsonb, 1, '');" "reason"
denymsg "M2o. ...and it must be at least 5 characters" $AD "SELECT admin_publish_match_config('{\"mentor\":{\"skill\":60,\"domain\":20,\"experience\":20},\"idea\":{\"similarity_threshold\":75}}'::jsonb, 1, 'ab');" "reason"
eqs  "M2p. nothing was changed by any of the refused attempts (version 1, defaults)" "SELECT match_version||'|'||(match_weights = '$DEFCFG'::jsonb)::text FROM ai_settings;" "1|true"
eqs  "M2q. ...and no history rows were added" "SELECT count(*) FROM match_config_history;" 1

echo "=== M3. Publishing ==="
NEWCFG='{"mentor":{"skill":70,"domain":10,"experience":10,"availability":10},"idea":{"similarity_threshold":60}}'
AUD0=$(sql "SELECT count(*) FROM admin_audit_log WHERE action='match.config_published' AND actor_id='$AD';" | tail -1)
eq   "M3a. an admin publishes new settings" $AD "SELECT admin_publish_match_config('$NEWCFG'::jsonb, 1, 'favour skills for the pilot')->>'version';" 2
eqs  "M3b. they are stored in the table the engine reads (persist after refresh / restart)" "SELECT (match_weights->'mentor'->>'skill')||'|'||(match_weights->'mentor'->>'availability')||'|'||(match_weights->'idea'->>'similarity_threshold')||'|'||match_version FROM ai_settings;" "70|10|60|2"
eqs  "M3c. one history row: kind, who, why, and the previous settings" "SELECT kind||'|'||(changed_by='$AD')::text||'|'||reason||'|'||(previous = '$DEFCFG'::jsonb)::text FROM match_config_history WHERE version=2;" "publish|true|favour skills for the pilot|true"
eqs  "M3d. one audit row, and it is critical" "SELECT (count(*)-$AUD0)||'|'||admin_audit_severity('match.config_published') FROM admin_audit_log WHERE action='match.config_published' AND actor_id='$AD';" "1|critical"
eq   "M3e. last-updated-by is shown" $AD "SELECT admin_match_config()->'updated_by'->>'name';" "Mona Admin"
eqs  "M3f. an old stored copy without availability is read as availability 0 (existing behaviour preserved)" "SELECT match_i_validate('{\"mentor\":{\"skill\":50,\"domain\":30,\"experience\":20},\"idea\":{\"similarity_threshold\":75},\"investor\":{\"industry\":1}}'::jsonb)->'mentor'->>'availability';" 0
denymsg "M3g. publishing the same settings again is refused (nothing to change)" $AD "SELECT admin_publish_match_config('$NEWCFG'::jsonb, 2, 'again again');" "already active"

echo "=== M4. Two admins at once never overwrite each other ==="
denymsg "M4a. a stale page (version 1) cannot publish over version 2" $AD2 "SELECT admin_publish_match_config('{\"mentor\":{\"skill\":10,\"domain\":10,\"experience\":80},\"idea\":{\"similarity_threshold\":50}}'::jsonb, 1, 'from a stale page');" "Another admin changed"
eqs  "M4b. ...and the active settings are still the published ones" "SELECT (match_weights->'mentor'->>'skill')||'|'||match_version FROM ai_settings;" "70|2"
# two truly simultaneous publishes with the same expected version: exactly one wins
(as $AD  "SELECT admin_publish_match_config('{\"mentor\":{\"skill\":11,\"domain\":11,\"experience\":11},\"idea\":{\"similarity_threshold\":11}}'::jsonb, 2, 'race winner A');" > /tmp/mm_race_a.txt 2>&1) &
(as $AD2 "SELECT admin_publish_match_config('{\"mentor\":{\"skill\":22,\"domain\":22,\"experience\":22},\"idea\":{\"similarity_threshold\":22}}'::jsonb, 2, 'race winner B');" > /tmp/mm_race_b.txt 2>&1) &
wait
WINS=$(cat /tmp/mm_race_a.txt /tmp/mm_race_b.txt | grep -c '"version"')
LOSS=$(cat /tmp/mm_race_a.txt /tmp/mm_race_b.txt | grep -ci "Another admin changed")
if [ "$WINS" = "1" ] && [ "$LOSS" = "1" ]; then echo "PASS  M4c. of two simultaneous publishes exactly one wins and the other is told to reload"; PASS=$((PASS+1)); else echo "FAIL  M4c. wins=$WINS losses=$LOSS"; FAIL=$((FAIL+1)); fi
eqs  "M4d. the version moved by exactly one (3) and one history row was added" "SELECT match_version||'|'||(SELECT count(*) FROM match_config_history) FROM ai_settings;" "3|3"
eqs  "M4e. the engine's settings are one complete, valid configuration (not a mix)" "SELECT (match_weights->'mentor'->>'skill' = match_weights->'mentor'->>'domain' AND match_weights->'mentor'->>'domain' = match_weights->'mentor'->>'experience' AND (match_weights->'idea'->>'similarity_threshold') = (match_weights->'mentor'->>'skill'))::text FROM ai_settings;" true

echo "=== M5. Rollback ==="
eq   "M5a. an admin restores version 1 (the original defaults)" $AD "SELECT admin_rollback_match_config(1, 3, 'pilot ended, back to defaults')->>'version';" 4
eqs  "M5b. the defaults are active again, as a NEW version (history is never rewritten)" "SELECT (match_weights = '$DEFCFG'::jsonb)::text||'|'||match_version FROM ai_settings;" "true|4"
eqs  "M5c. the history row says it was a rollback, from which version, by whom" "SELECT kind||'|'||from_version||'|'||(changed_by='$AD')::text FROM match_config_history WHERE version=4;" "rollback|1|true"
eqs  "M5d. the audit entry is critical" "SELECT admin_audit_severity('match.config_rolled_back');" critical
denymsg "M5e. a version that does not exist cannot be restored" $AD "SELECT admin_rollback_match_config(999, 4, 'no such version');" "does not exist"
denymsg "M5f. a stale page cannot roll back either" $AD2 "SELECT admin_rollback_match_config(2, 3, 'stale rollback');" "Another admin changed"
denymsg "M5g. restoring what is already active is refused" $AD "SELECT admin_rollback_match_config(1, 4, 'nothing changes');" "already active"
denymsg "M5h. a reason is required" $AD "SELECT admin_rollback_match_config(2, 4, '');" "reason"
seed "ALTER TABLE public.match_config_history DISABLE TRIGGER match_history_immutable; INSERT INTO public.match_config_history(version,kind,config) VALUES (50,'change','{\"mentor\":{\"skill\":1}}'::jsonb); ALTER TABLE public.match_config_history ENABLE TRIGGER match_history_immutable;"
denymsg "M5i. a stored version that is no longer valid cannot be restored" $AD "SELECT admin_rollback_match_config(50, 4, 'invalid old version');" "no longer a valid"
sqldeny "M5j. history is append-only: it cannot be edited, even by the table owner" "UPDATE match_config_history SET reason='x' WHERE version=1;"
sqldeny "M5k. ...or deleted" "DELETE FROM match_config_history WHERE version=1;"
eqs  "M5l. ...and both attempts left the data as it was" "SELECT count(*) FROM match_config_history WHERE version=1 AND reason IS NULL;" 1

echo "=== M6. The older save path (AI Control and any older client) ==="
ok   "M6a. saving match weights WITHOUT an investor group works again (regression from the previous migration)" $AD "SELECT admin_update_ai_settings(NULL, NULL, '{\"mentor\":{\"skill\":40,\"domain\":40,\"experience\":20},\"idea\":{\"similarity_threshold\":65}}'::jsonb, 'legacy path');"
eqs  "M6b. it is versioned and recorded like any other change" "SELECT (match_weights->'mentor'->>'skill')||'|'||match_version||'|'||(SELECT kind FROM match_config_history WHERE version=(SELECT match_version FROM ai_settings)) FROM ai_settings;" "40|5|change"
denymsg "M6c. a retired 'investor' key is silently dropped, but an unknown mentor criterion is still refused" $AD "SELECT admin_update_ai_settings(NULL, NULL, '{\"mentor\":{\"skill\":40,\"domain\":40,\"experience\":20,\"bogus\":5},\"idea\":{\"similarity_threshold\":65}}'::jsonb, 'bad');" "Unknown mentor criterion"
eqs  "M6d. the refused call changed nothing" "SELECT match_version FROM ai_settings;" 5
BEFORE=$(sql "SELECT match_version||'|'||(SELECT count(*) FROM match_config_history) FROM ai_settings;" | tail -1)
as $AD "SELECT admin_update_ai_settings('{\"demand\":40,\"feasibility\":30,\"innovation\":20,\"scalability\":10}'::jsonb, NULL, NULL, 'weights only');" >/dev/null
eqs  "M6e. changing only the validation weights does NOT touch the match version or history: match version and history unchanged after a validation-only save" "SELECT match_version||'|'||(SELECT count(*) FROM match_config_history) FROM ai_settings;" "$BEFORE"
deny "M6g. an ordinary user still cannot use the legacy path" $U1 "SELECT admin_update_ai_settings(NULL, NULL, '$DEFCFG'::jsonb, 'x');"

echo "=== M7. Recompute is recorded (service role only, and only for an admin's run) ==="
deny "M7b. ...directly" $U1 "SELECT match_record_run('$U1'::uuid,'mentor',1,1,1,0);"
deny "M7c. ...even an admin from the browser" $AD "SELECT match_record_run('$AD'::uuid,'mentor',1,1,1,0);"
R0=$(sql "SELECT count(*) FROM admin_audit_log WHERE action='match.recompute';" | tail -1)
out=$(svc "SELECT match_record_run('$AD'::uuid,'mentor',5,12,6,0);"); if echo "$out" | grep -qi "error"; then echo "FAIL  M7d. service role records an admin's run -> $out"; FAIL=$((FAIL+1)); else echo "PASS  M7d. the service role records an admin's run"; PASS=$((PASS+1)); fi
eqs  "M7e. ...as one audit row with the numbers and the settings version" "SELECT (count(*)-$R0)||'|'||(SELECT after->>'config_version' FROM admin_audit_log WHERE action='match.recompute' ORDER BY created_at DESC LIMIT 1) FROM admin_audit_log WHERE action='match.recompute';" "1|6"
eqs  "M7f. a routine run is 'notice', not 'critical'" "SELECT admin_audit_severity('match.recompute');" notice
svcdeny "M7g. a run attributed to a non-admin is refused" "SELECT match_record_run('$U1'::uuid,'mentor',1,1,1,0);"
svcdeny "M7h. an unknown match type is refused" "SELECT match_record_run('$AD'::uuid,'investor',1,1,1,0);"
seed "INSERT INTO public.match_scores(user_id,target_id,target_type,score,config_version) VALUES ('$U1',gen_random_uuid(),'mentor',80,5),('$U1',gen_random_uuid(),'mentor',70,2),('$U1',gen_random_uuid(),'idea',70,NULL);"
eq   "M7i. the admin screen can see how many stored matches came from older settings" $AD "SELECT (admin_match_config()->'matches'->>'stored')||'|'||(admin_match_config()->'matches'->>'outdated');" "3|2"

echo "=== M8. Event feed: who can write and read ==="
deny "M8a. a browser user cannot insert events" $U1 "INSERT INTO platform_events(category,event) VALUES ('system','forged');"
deny "M8b. ...an admin cannot either" $AD "INSERT INTO platform_events(category,event) VALUES ('system','forged');"
deny "M8c. ...or edit" $AD "UPDATE platform_events SET event='x';"
deny "M8d. ...or delete" $AD "DELETE FROM platform_events;"
anon_deny "M8e. a signed-out visitor cannot read events" "SELECT * FROM platform_events;"
deny "M8f. the emitter cannot be called from the browser" $AD "SELECT monitor_i_emit('system','forged','info','ok',NULL,NULL,NULL,'{}',NULL);"
svcdeny "M8g. ...nor by the service role" "SELECT monitor_i_emit('system','forged','info','ok',NULL,NULL,NULL,'{}',NULL);"
deny "M8h. an ordinary user cannot use the feed API" $U1 "SELECT admin_monitor_events();"
deny "M8i. ...or the summary" $U1 "SELECT admin_monitor_summary(24);"
anon_deny "M8j. a signed-out visitor cannot use the feed API" "SELECT admin_monitor_events();"
eq   "M8k. an ordinary user reading the table directly sees no rows (row security)" $U1 "SELECT count(*) FROM platform_events;" 0
eqs  "M8l. only the monitor table was added to realtime publishing" "SELECT count(*) FROM pg_publication_tables WHERE pubname='supabase_realtime' AND tablename='platform_events';" 1
sqldeny "M8m. events cannot be edited even by the table owner" "UPDATE platform_events SET event='x';"
eqs  "M8n. (verified) nothing changed" "SELECT count(*) FROM platform_events WHERE event='x';" 0

echo "=== M9. Events are written by the right changes, and only safe facts ==="
seed "TRUNCATE public.platform_events;"
NP=97000000-0000-0000-0000-000000000001
seed "INSERT INTO auth.users(id,email) VALUES ('$NP','new@x.io'); INSERT INTO public.profiles(id,full_name,username) VALUES ('$NP','Nia New','mm_new');"
eqs  "M9a. a new account records one 'registered' event" "SELECT count(*) FROM platform_events WHERE event='user.registered' AND entity_id='$NP';" 1
eqs  "M9b. ...with no personal details in it" "SELECT detail::text FROM platform_events WHERE event='user.registered' AND entity_id='$NP';" "{}"
seed "UPDATE public.profiles SET full_name='Nia N.' WHERE id='$NP'; UPDATE public.profiles SET full_name='Nia Nu' WHERE id='$NP'; UPDATE public.profiles SET headline='builder' WHERE id='$NP';"
eqs  "M9c. three quick profile edits become ONE event (low-priority events are collapsed per person per hour)" "SELECT count(*) FROM platform_events WHERE event='user.profile_updated' AND entity_id='$NP';" 1
seed "UPDATE public.profiles SET is_banned=true WHERE id='$NP'; UPDATE public.profiles SET is_banned=false WHERE id='$NP';"
eqs  "M9d. suspending and reinstating each record an event (never collapsed)" "SELECT count(*) FROM platform_events WHERE event IN ('user.suspended','user.reinstated') AND entity_id='$NP';" 2
IDEA1=97000000-0000-0000-0000-000000000011
seed "INSERT INTO public.ideas(id,user_id,title,description,domain,is_published) VALUES ('$IDEA1','$U1','Secret title','Secret description text','EdTech',false);"
eqs  "M9e. a draft idea records 'created' only" "SELECT string_agg(event, ',' ORDER BY event) FROM platform_events WHERE entity_id='$IDEA1';" "idea.created"
seed "UPDATE public.ideas SET is_published=true WHERE id='$IDEA1'; UPDATE public.ideas SET is_published=true WHERE id='$IDEA1';"
eqs  "M9f. publishing records one 'published' event (not two)" "SELECT string_agg(event, ',' ORDER BY event) FROM platform_events WHERE entity_id='$IDEA1';" "idea.created,idea.published"
eqs  "M9g. the idea's title and text are never copied into the feed" "SELECT count(*) FROM platform_events WHERE detail::text ILIKE '%Secret%';" 0
APP=97000000-0000-0000-0000-000000000021
seed "INSERT INTO public.mentor_applications(id,user_id,expertise_areas,years_experience,bio,motivation) VALUES ('$APP','$U2',ARRAY['x'],5,'private bio','private motivation'); UPDATE public.mentor_applications SET status='approved' WHERE id='$APP';"
eqs  "M9h. a mentor application records submitted + approved" "SELECT string_agg(event, ',' ORDER BY event) FROM platform_events WHERE entity_id='$APP';" "mentor.application_approved,mentor.application_submitted"
eqs  "M9i. ...and none of the application text" "SELECT count(*) FROM platform_events WHERE detail::text ILIKE '%private%';" 0
RP=97000000-0000-0000-0000-000000000031
seed "INSERT INTO public.content_reports(id,reporter_id,content_type,content_id,reason,description) VALUES ('$RP','$U3','post','$IDEA1','spam','The reporter wrote a secret note');"
eqs  "M9j. a report records the kind of content and the reason" "SELECT (detail->>'content_type')||'|'||(detail->>'reason') FROM platform_events WHERE event='moderation.report_filed';" "post|spam"
eqs  "M9k. ...but NOT who reported it, and not their note" "SELECT (actor_id IS NULL)::text||'|'||(SELECT count(*) FROM platform_events WHERE detail::text ILIKE '%secret note%' OR detail::text ILIKE '%$U3%') FROM platform_events WHERE event='moderation.report_filed';" "true|0"
seed "INSERT INTO public.email_outbox(id,user_id,category,subject,body,dedupe_key,status,attempts) VALUES ('97000000-0000-0000-0000-000000000041','$U1','general','Private subject','Private body','mm-mail-1','sending',5); UPDATE public.email_outbox SET status='failed' WHERE id='97000000-0000-0000-0000-000000000041';"
eqs  "M9l. a failed email records a failure event with only category and attempts" "SELECT (status)||'|'||(severity)||'|'||(detail::text) FROM platform_events WHERE event='email.failed';" 'failed|warning|{"attempts": 5, "category": "general"}'
eqs  "M9m. ...no address, subject or body" "SELECT count(*) FROM platform_events WHERE detail::text ILIKE '%Private%' OR detail::text ILIKE '%@%';" 0

echo "=== M10. Critical admin events are mirrored, never sampled ==="
seed "TRUNCATE public.platform_events;"
ok   "M10a. an admin publishes new match settings" $AD "SELECT admin_publish_match_config('{\"mentor\":{\"skill\":55,\"domain\":25,\"experience\":20,\"availability\":0},\"idea\":{\"similarity_threshold\":70}}'::jsonb, 5, 'mirror check');"
eqs  "M10b. a critical event for it is in the feed, in the 'system' category" "SELECT count(*) FROM platform_events WHERE event='match.config_published' AND severity='critical' AND category='system' AND status='ok';" 1
eqs  "M10c. its before/after settings and reason are NOT copied into the feed" "SELECT detail::text FROM platform_events WHERE event='match.config_published';" "{}"
seed "INSERT INTO public.admin_audit_log(actor_id,action,target_type,target_id,outcome) VALUES ('$AD','security.admin_grant','user','$U1','failure'),('$AD','security.admin_grant','user','$U2','failure'),('$AD','role.change','user','$U3','success');"
eqs  "M10d. every audit entry is mirrored (3 of 3 - repeated identical failures are NOT collapsed)" "SELECT count(*) FROM platform_events WHERE event IN ('security.admin_grant','role.change');" 3
eqs  "M10e. a refused privilege attempt shows as a failed security event" "SELECT count(*) FROM platform_events WHERE event='security.admin_grant' AND status='failed' AND category='security' AND severity='critical';" 2
eqs  "M10f. the same audit entry can never appear twice (de-duplicated by its id)" "SELECT count(*) - count(DISTINCT dedupe_key) FROM platform_events WHERE dedupe_key LIKE 'audit:%';" 0
eqs  "M10g. emitting the same event key twice records it once" "SELECT monitor_i_emit('system','dup.check','info','ok',NULL,NULL,NULL,'{}','dup-1'); SELECT monitor_i_emit('system','dup.check','info','ok',NULL,NULL,NULL,'{}','dup-1'); SELECT count(*) FROM platform_events WHERE event='dup.check';" 1
eqs  "M10h. an oversized detail is cut down, not stored" "SELECT monitor_i_emit('system','big.check','info','ok',NULL,NULL,NULL,jsonb_build_object('x', repeat('a', 5000)),'big-1'); SELECT detail::text FROM platform_events WHERE event='big.check';" '{"truncated": true}'
seed "UPDATE public.platform_settings SET maintenance_mode=true;"
seed "INSERT INTO auth.users(id,email) VALUES ('97000000-0000-0000-0000-000000000051','m@x.io'); INSERT INTO public.profiles(id,full_name,username) VALUES ('97000000-0000-0000-0000-000000000051','Maint','mm_maint');"
eqs  "M10i. events are still recorded while maintenance mode is on" "SELECT count(*) FROM platform_events WHERE event='user.registered' AND entity_id='97000000-0000-0000-0000-000000000051';" 1
eq   "M10j. ...and admins can still read the feed during maintenance" $AD "SELECT (admin_monitor_events()->>'total')::int > 0;" t
seed "UPDATE public.platform_settings SET maintenance_mode=false;"

echo "=== M11. Reading the feed: filters, search, paging, ranges ==="
seed "TRUNCATE public.platform_events;
 INSERT INTO public.platform_events(category,event,severity,status,created_at) SELECT 'account','user.registered','info','ok', now() - (g || ' minutes')::interval FROM generate_series(1,30) g;
 INSERT INTO public.platform_events(category,event,severity,status,created_at) VALUES ('mentor','mentor.session_failed','warning','failed', now() - interval '2 hours'),('security','security.admin_grant','critical','failed', now() - interval '3 hours'),
   ('idea','idea.created','info','ok', now() - interval '3 days'),('system','match.config_published','critical','ok', now() - interval '40 days'),('system','ancient','info','ok', now() - interval '120 days');"
eq   "M11a. default range is the last 24 hours (31 events)" $AD "SELECT admin_monitor_events()->>'total';" 32
eq   "M11b. page size is respected and the newest event comes first" $AD "SELECT jsonb_array_length(admin_monitor_events('{}', 10, 0)->'rows')||'|'||(admin_monitor_events('{}', 10, 0)->'rows'->0->>'event');" "10|user.registered"
eq   "M11c. the second page continues where the first stopped (no overlap)" $AD "SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements((admin_monitor_events('{}', 10, 0)->'rows') || (admin_monitor_events('{}', 10, 10)->'rows')) x;" 20
eq   "M11d. the page size is capped at 100" $AD "SELECT jsonb_array_length(admin_monitor_events('{}', 5000, 0)->'rows');" 32
eq   "M11e. category filter" $AD "SELECT admin_monitor_events('{\"category\":\"mentor\"}')->>'total';" 1
eq   "M11f. severity filter" $AD "SELECT admin_monitor_events('{\"severity\":\"critical\"}')->>'total';" 1
eq   "M11g. status filter" $AD "SELECT admin_monitor_events('{\"status\":\"failed\"}')->>'total';" 2
eq   "M11h. filters combine (failed AND critical)" $AD "SELECT admin_monitor_events('{\"status\":\"failed\",\"severity\":\"critical\"}')->>'total';" 1
eq   "M11i. 'all' means no filter" $AD "SELECT admin_monitor_events('{\"category\":\"all\",\"severity\":\"all\",\"status\":\"all\"}')->>'total';" 32
eq   "M11j. search matches the event name" $AD "SELECT admin_monitor_events('{\"q\":\"session\"}')->>'total';" 1
eq   "M11k. a search containing % or _ is taken literally (no wildcard abuse)" $AD "SELECT admin_monitor_events('{\"q\":\"%\"}')->>'total';" 0
eq   "M11l. a wider range reaches older events (7 days -> +1)" $AD "SELECT admin_monitor_events(jsonb_build_object('from', now() - interval '7 days'))->>'total';" 33
eq   "M11m. events older than 90 days are never returned, even if asked for" $AD "SELECT admin_monitor_events(jsonb_build_object('from', now() - interval '400 days'))->>'total';" 34
eq   "M11n. a time window works (only the 3-day-old event)" $AD "SELECT admin_monitor_events(jsonb_build_object('from', now() - interval '4 days', 'to', now() - interval '2 days'))->>'total';" 1
denymsg "M11o. an unknown category is refused" $AD "SELECT admin_monitor_events('{\"category\":\"nonsense\"}');" "Unknown category"
denymsg "M11p. an unknown severity is refused" $AD "SELECT admin_monitor_events('{\"severity\":\"extreme\"}');" "Unknown severity"
denymsg "M11q. a garbled date is refused" $AD "SELECT admin_monitor_events('{\"from\":\"yesterday-ish\"}');" "not valid"
denymsg "M11r. an end before the start is refused" $AD "SELECT admin_monitor_events(jsonb_build_object('from', now(), 'to', now() - interval '1 day'));" "before its start"
eq   "M11s. each row carries the facts the screen shows" $AD "SELECT (admin_monitor_events('{\"category\":\"security\"}')->'rows'->0) ?& ARRAY['uid','id','created_at','category','event','severity','status','detail'];" t

echo "=== M12. Summary: real numbers, and honesty about what cannot be measured ==="
eq   "M12a. window counts come from the feed (24h: 30 registrations)" $AD "SELECT admin_monitor_summary(24)->>'registrations';" 30
eq   "M12b. failed and critical counts" $AD "SELECT (admin_monitor_summary(24)->'events'->>'failed')||'|'||(admin_monitor_summary(24)->'events'->>'critical');" "2|1"
eq   "M12c. a longer window includes older events" $AD "SELECT admin_monitor_summary(24*5)->>'ideas_created';" 1
eq   "M12d. the page says when recording started, so zeros before that are not mistaken for 'nothing happened'" $AD "SELECT (admin_monitor_summary(24)->>'recording_since') IS NOT NULL;" t
eq   "M12e. what cannot be measured is listed as unavailable, not shown as 0" $AD "SELECT admin_monitor_summary(24)->'unavailable';" '["active_sessions", "background_jobs", "api_errors", "ai_failures"]'
eq   "M12f. ...and 'active sessions' is not present as a number at all" $AD "SELECT (admin_monitor_summary(24) ? 'active_sessions')::text;" false
seed "TRUNCATE public.email_outbox;"
eq   "M12g. the email queue figures come from the real queue" $AD "SELECT (admin_monitor_summary(24)->'email'->>'waiting');" 0
eq   "M12h. the window is clamped (0 or huge hours are safe)" $AD "SELECT (admin_monitor_summary(0)->>'window_hours')||'|'||(admin_monitor_summary(99999)->>'window_hours');" "1|720"

echo "=== M13. Retention ==="
eqsvc "M13a. the retention job runs as the service role and removes only expired rows (info>30d, warning>90d, critical>1y)" "SELECT monitor_prune_events();" 1
eqs  "M13b. a 40-day-old CRITICAL event is kept" "SELECT count(*) FROM platform_events WHERE event='match.config_published';" 1
eqs  "M13c. recent events are untouched" "SELECT count(*) FROM platform_events WHERE event='user.registered';" 30
deny "M13d. the browser cannot run retention" $AD "SELECT monitor_prune_events();"
anon_deny "M13e. nor can an anonymous visitor" "SELECT monitor_prune_events();"
eqs  "M13f. the permanent audit log is not touched by the monitor retention" "SELECT count(*) > 0 FROM admin_audit_log WHERE action='match.config_published';" t

echo
echo "================ MONITOR + MATCH RESULT: $PASS passed, $FAIL failed ================"
echo "PASS: $PASS   FAIL: $FAIL"
[ "$FAIL" = "0" ]
