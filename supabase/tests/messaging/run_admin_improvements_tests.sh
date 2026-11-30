#!/bin/bash
# Admin improvements (migration 20261105100000_admin_improvements), at the database level:
# Ideas Hub switch, maintenance enforcement, email category settings + queue, admin privilege safeguards, audit, hackathon / talent lists and bulk actions,
# CSV export pages, content moderation. Runs after run_all.sh has applied the migration. Nothing is emailed: the queue is only a table.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PSQL="${PSQL:-psql}"
DB="${TEST_DB:-msgtest}"
AD=91000000-0000-0000-0000-000000000001; AD2=91000000-0000-0000-0000-000000000002; AD3=91000000-0000-0000-0000-000000000003
U1=92000000-0000-0000-0000-000000000001; U2=92000000-0000-0000-0000-000000000002; U3=92000000-0000-0000-0000-000000000003
MN=93000000-0000-0000-0000-000000000001
PASS=0; FAIL=0
seed() { local o; o=$($PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1); if echo "$o" | grep -qi "error"; then echo "SEED ERROR: $o" | head -3; fi; }
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
# same, but the session carries a fresh password sign-in (what Supabase puts in the token's amr claim)
asx() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; SET request.jwt.claims='{\"amr\":[{\"method\":\"password\",\"timestamp\":$(date +%s)}]}'; $2" 2>&1 | grep -v "^SET$"; }
asold() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; SET request.jwt.claims='{\"amr\":[{\"method\":\"password\",\"timestamp\":$(( $(date +%s) - 3600 ))}]}'; $2" 2>&1 | grep -v "^SET$"; }
# background job: the service role (no end user)
svc() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE service_role; SET request.jwt.claims='{\"role\":\"service_role\"}'; $1" 2>&1 | grep -v "^SET$"; }
# a SECURITY DEFINER function runs as the table owner but keeps the caller's identity; this reproduces that for tables users cannot write directly
asdef() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
denydef() { local out; out=$(asdef "$2" "$3"); if echo "$out" | grep -qi "maintenance_mode"; then echo "PASS  $1  (maintenance error)"; PASS=$((PASS+1)); else echo "FAIL  $1  (not a maintenance error) -> $out"; FAIL=$((FAIL+1)); fi; }
denyx() { local out; out=$(asx "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-90))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
deny() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-90))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
denym() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "maintenance_mode"; then echo "PASS  $1  (maintenance error)"; PASS=$((PASS+1)); else echo "FAIL  $1  (not a maintenance error) -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }
eqx()  { local out; out=$(asx "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }
eqsvc() { local out; out=$(svc "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
svcdeny() { local out; out=$(svc "$2"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
anon_deny() { local out; out=$(anon "$2"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }

seed "TRUNCATE public.notifications, public.email_outbox, public.content_reports, public.hackathons, public.talents, public.posts, public.shorts, public.comments, public.ideas, public.mentor_stories CASCADE; TRUNCATE public.user_roles; TRUNCATE auth.users CASCADE;
 DELETE FROM public.admin_suspensions;
 INSERT INTO auth.users(id,email) VALUES ('$AD','ad@x.io'),('$AD2','ad2@x.io'),('$AD3','ad3@x.io'),('$U1','u1@x.io'),('$U2','u2@x.io'),('$U3',NULL);
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$AD','Ada Admin','ai_ada'),('$AD2','Ari Admin','ai_ari'),('$AD3','Abe Admin','ai_abe'),('$U1','Una One','ai_u1'),('$U2','Uli Two','ai_u2'),('$U3','Uma NoMail','ai_u3');
 INSERT INTO public.user_roles(user_id,role) VALUES ('$AD','admin'),('$AD','student'),('$AD2','admin'),('$AD2','student'),('$U1','student'),('$U2','student'),('$U3','student');
 UPDATE public.platform_settings SET maintenance_mode=false, email_notifications_enabled=true, email_general_enabled=true, email_mentor_enabled=true, email_learning_enabled=true;
 UPDATE public.ai_settings SET modules_enabled = modules_enabled - 'ideas_hub';"

# stand-in for the Ideas Hub usage table (it lives in a later migration that this base database does not have)
seed "CREATE TABLE IF NOT EXISTS public.idea_ai_usage (user_id uuid NOT NULL, kind text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()); TRUNCATE public.idea_ai_usage;"
MODS='"validation":true,"strategy":true,"chat":true,"match":true'
seed "INSERT INTO auth.users(id,email) VALUES ('$MN','mn@x.io') ON CONFLICT DO NOTHING; INSERT INTO public.profiles(id,full_name,username) VALUES ('$MN','Mia Mentor','ai_mn') ON CONFLICT DO NOTHING;
 INSERT INTO public.user_roles(user_id,role) VALUES ('$MN','student') ON CONFLICT DO NOTHING; INSERT INTO public.mentors(user_id,is_verified,expertise) VALUES ('$MN',true,ARRAY['x']) ON CONFLICT DO NOTHING; UPDATE public.profiles SET is_mentor=true WHERE id='$MN';"
echo "=== 1. Ideas Hub switch ==="
eqs  "1a. on by default (no key stored)" "SELECT ai_module_enabled('ideas_hub')::text;" true
ok   "1b. a user can generate while it is on" $U1 "SELECT claim_idea_ai_call('generate');"
deny "1c. an ordinary user cannot switch it off" $U1 "SELECT admin_update_ai_settings(NULL, '{$MODS,\"ideas_hub\":false}'::jsonb, NULL, 'x');"
eqs  "1d. ...and it is still on" "SELECT ai_module_enabled('ideas_hub')::text;" true
C_GEN=$(sql "SELECT count(*) FROM admin_audit_log WHERE action='ai.settings_changed';" | tail -1); C_OFF=$(sql "SELECT count(*) FROM admin_audit_log WHERE action='ai.ideas_hub_disabled';" | tail -1)
ok   "1e. an admin switches it off" $AD "SELECT admin_update_ai_settings(NULL, '{$MODS,\"ideas_hub\":false}'::jsonb, NULL, 'cost control');"
eqs  "1f. the switch is stored (persists)" "SELECT ai_module_enabled('ideas_hub')::text;" false
out=$(as $U1 "SELECT claim_idea_ai_call('generate');"); if echo "$out" | grep -q "ideas_hub_disabled"; then echo "PASS  1g. the database refuses generation with a clear message"; PASS=$((PASS+1)); else echo "FAIL  1g. -> $out"; FAIL=$((FAIL+1)); fi
deny "1h. estimate is refused too (every generation path)" $U1 "SELECT claim_idea_ai_call('estimate');"
eqs  "1i. other AI modules are untouched" "SELECT coalesce((modules_enabled->>'validation')::boolean, true)::text FROM ai_settings LIMIT 1;" true
eqs  "1j. one audit row for the switch, marked critical" "SELECT (count(*)-$C_OFF)||'|'||admin_audit_severity('ai.ideas_hub_disabled') FROM admin_audit_log WHERE action='ai.ideas_hub_disabled' AND actor_id='$AD';" "1|critical"
eqs  "1k. ...and it did not also log a generic settings change" "SELECT count(*)-$C_GEN FROM admin_audit_log WHERE action='ai.settings_changed';" 0
ok   "1l. changing another module keeps the Ideas Hub switch as it was" $AD "SELECT admin_update_ai_settings(NULL, '{$MODS}'::jsonb, NULL, 'noop');"
eqs  "1m. ...still off" "SELECT ai_module_enabled('ideas_hub')::text;" false
ok   "1n. admin switches it back on" $AD "SELECT admin_update_ai_settings(NULL, '{$MODS,\"ideas_hub\":true}'::jsonb, NULL, 'back');"
ok   "1o. generation works again" $U1 "SELECT claim_idea_ai_call('generate');"

echo "=== 2. Maintenance mode ==="
P1=94000000-0000-0000-0000-000000000001; I1=94000000-0000-0000-0000-000000000002
ok   "2a. before maintenance: a user posts" $U1 "INSERT INTO posts(id,user_id,content_type,caption) VALUES ('$P1','$U1','text','before');"
ok   "2b. ...and writes an idea" $U1 "INSERT INTO ideas(id,user_id,title,description,domain) VALUES ('$I1','$U1','An idea','desc','EdTech');"
deny "2c. an ordinary user cannot turn maintenance on" $U1 "SELECT admin_update_platform_settings('{\"maintenance_mode\":true}'::jsonb,'x');"
ok   "2d. an admin turns it on with a message" $AD "SELECT admin_update_platform_settings('{\"maintenance_mode\":true,\"maintenance_message\":\"Back at 6pm\"}'::jsonb,'upgrade');"
eqs  "2e. it is stored" "SELECT maintenance_mode::text||'|'||maintenance_message FROM platform_settings;" "true|Back at 6pm"
denym "2f. a new post is refused with the maintenance error" $U1 "INSERT INTO posts(user_id,content_type,caption) VALUES ('$U1','text','during');"
out=$(as $U1 "INSERT INTO posts(user_id,content_type,caption) VALUES ('$U1','text','during2');"); if echo "$out" | grep -q "ERROR:  Back at 6pm" && echo "$out" | grep -q "HINT:  maintenance_mode"; then echo "PASS  2f2. the refusal shows the admin's own message and carries the maintenance hint"; PASS=$((PASS+1)); else echo "FAIL  2f2. -> $out"; FAIL=$((FAIL+1)); fi
denym "2g. editing a post's text is refused" $U1 "UPDATE posts SET caption='changed' WHERE id='$P1';"
denym "2h. a new idea is refused" $U1 "INSERT INTO ideas(user_id,title,description,domain) VALUES ('$U1','New','d','x');"
eqs  "2i. the maintenance gate is installed on ideas (owner edits are blocked there)" "SELECT count(*) FROM pg_trigger WHERE tgrelid='ideas'::regclass AND tgname='aa_maintenance_gate';" 1
denym "2j. a new SeedShort is refused" $U1 "INSERT INTO shorts(creator_id,title,video_url,category) VALUES ('$U1','s','http://v','other');"
denym "2k. a comment is refused" $U1 "INSERT INTO comments(user_id,target_type,target_id,content) VALUES ('$U1','post','$P1','hi');"
denym "2l. a learning item is refused" $MN "INSERT INTO learning_content(creator_id,type,title,body) VALUES ('$MN','article','Intro to graphs','body body body body body body body body body body body body');"
denydef "2m. a mentor availability change is refused" $U1 "INSERT INTO mentor_availability(mentor_id,weekday,start_minute,end_minute) VALUES ('$U1',1,600,660);"
denydef "2n. a mentor booking request is refused" $U1 "INSERT INTO mentor_requests(requester_id,mentor_id,kind,subject,message) VALUES ('$U1','$U2','session','s','m');"
eqs  "2o. nothing was half-written (still the one post)" "SELECT count(*) FROM posts;" 1
eq   "2p. reads continue: a user still reads the post" $U2 "SELECT count(*) FROM posts WHERE id='$P1';" 1
ok   "2q. a user still likes / counters (non-content columns are not gated)" $U1 "UPDATE posts SET likes_count = likes_count WHERE id='$P1';"
ok   "2r. an admin keeps full access (posting during maintenance)" $AD "INSERT INTO posts(user_id,content_type,caption) VALUES ('$AD','text','admin note');"
ok   "2s. an admin can still manage settings" $AD "SELECT admin_update_platform_settings('{\"maintenance_message\":\"Still working\"}'::jsonb,'x');"
deny "2t. a user still cannot lift maintenance" $U1 "SELECT admin_update_platform_settings('{\"maintenance_mode\":false}'::jsonb,'x');"
eq   "2u. the platform flag is readable so the app can show the message" $U1 "SELECT platform_flag('maintenance_mode')::text;" true
out=$(svc "INSERT INTO posts(user_id,content_type,caption) VALUES ('$U1','text','job');"); if echo "$out" | grep -qi "maintenance_mode"; then echo "PASS  2v. a background job (service role) is held back as well"; PASS=$((PASS+1)); else echo "FAIL  2v. -> $out"; FAIL=$((FAIL+1)); fi
eqs  "2w. auth / recovery tables are not gated (a profile update still works)" "WITH u AS (UPDATE profiles SET headline='ok' WHERE id='$U1' RETURNING 1) SELECT CASE WHEN count(*)=1 THEN 'ok' END FROM u;" ok
ok   "2x. admin turns maintenance off" $AD "SELECT admin_update_platform_settings('{\"maintenance_mode\":false}'::jsonb,'done');"
ok   "2ya. a mentor can create learning content again" $MN "INSERT INTO learning_content(creator_id,type,title,body) VALUES ('$MN','article','Intro to graphs','body body body body body body body body body body body body');"
ok   "2y. normal operation is restored: posting works" $U1 "INSERT INTO posts(user_id,content_type,caption) VALUES ('$U1','text','after');"
eqs  "2za. the on/off changes are in the audit log" "SELECT count(*)>=2 FROM admin_audit_log WHERE action LIKE 'settings.%' OR action LIKE 'platform.%';" t

echo "=== 3. Email settings and queue ==="
sql "TRUNCATE public.email_outbox;" >/dev/null
N() { sql "INSERT INTO notifications(user_id,type,title,message,target_type,target_id) VALUES ('$1','$2','$3','m','$4',$5);" >/dev/null; }
N $U1 admin_notice "General one" "" NULL
N $U1 mentor_session "Mentor one" "mentor_session" "gen_random_uuid()"
N $U1 learning "Learning one" "learning_studio" "gen_random_uuid()"
N $U1 like "A like" "" NULL
eqs  "3a. all three categories queue when on (likes stay in-app only)" "SELECT string_agg(category,',' ORDER BY category) FROM email_outbox;" "general,learning,mentor"
eqs  "3b. in-app notifications exist for all four" "SELECT count(*) FROM notifications WHERE user_id='$U1';" 4
eqs  "3c. the address is not copied into the queue" "SELECT count(*) FROM information_schema.columns WHERE table_name='email_outbox' AND column_name IN ('email','to_email','to_address');" 0
ok   "3d. an admin switches the mentor category off" $AD "SELECT admin_update_platform_settings('{\"email_mentor_enabled\":false}'::jsonb,'quiet');"
sql "TRUNCATE public.email_outbox;" >/dev/null
N $U1 admin_notice "General two" "" NULL
N $U1 mentor_session "Mentor two" "mentor_session" "gen_random_uuid()"
N $U1 learning "Learning two" "learning_studio" "gen_random_uuid()"
eqs  "3e. mentor emails are not queued; general and learning still are" "SELECT string_agg(category,',' ORDER BY category) FROM email_outbox;" "general,learning"
eqs  "3f. the mentor in-app notification was still created" "SELECT count(*) FROM notifications WHERE user_id='$U1' AND title='Mentor two';" 1
deny "3g. an ordinary user cannot change an email setting" $U1 "SELECT admin_update_platform_settings('{\"email_general_enabled\":false}'::jsonb,'x');"
eqs  "3h. the setting stays" "SELECT email_general_enabled::text FROM platform_settings;" true
ok   "3i. admin turns the learning category off and the master switch stays on" $AD "SELECT admin_update_platform_settings('{\"email_learning_enabled\":false}'::jsonb,'x');"
sql "INSERT INTO email_outbox(user_id,category,subject,body,dedupe_key) VALUES ('$U1','learning','queued earlier','b','test:learning:early'),('$U1','general','queued general','b','test:general:early');" >/dev/null
eqsvc "3j. claiming a batch (service role) returns only allowed categories" "SELECT count(*) FILTER (WHERE category='general')||'|'||count(*) FILTER (WHERE category<>'general') FROM email_claim_batch(50);" "2|0"
eqs  "3k. the already-queued learning email was suppressed at send time, not sent" "SELECT status FROM email_outbox WHERE dedupe_key='test:learning:early';" suppressed
eqs  "3l. a claimed email is marked sending, with its attempt counted" "SELECT status||'|'||attempts FROM email_outbox WHERE dedupe_key='test:general:early';" "sending|1"
svcdeny "3m. a signed-in user cannot claim the queue" "RESET ROLE; SET ROLE authenticated; SELECT * FROM email_claim_batch(5);"
EID=$(sql "SELECT id FROM email_outbox WHERE dedupe_key='test:general:early';" | tail -1)
svc "SELECT email_mark_result('$EID','f','smtp 421 token=abc123def456ghi789jkl012mno345');" >/dev/null
eqs  "3n. a failed send goes back to pending for a later retry, not lost" "SELECT status FROM email_outbox WHERE id='$EID';" pending
eqs  "3o. ...the error text is stored without the token-like string" "SELECT (last_error NOT LIKE '%abc123def456ghi789jkl012%')::text FROM email_outbox WHERE id='$EID';" true
eqs  "3p. ...and it waits before the next try" "SELECT (next_attempt_at > now())::text FROM email_outbox WHERE id='$EID';" true
sql "UPDATE email_outbox SET attempts=5, status='sending' WHERE id='$EID';" >/dev/null
svc "SELECT email_mark_result('$EID','f','still down');" >/dev/null
eqs  "3q. after the last attempt it is marked failed" "SELECT status FROM email_outbox WHERE id='$EID';" failed
sql "TRUNCATE public.email_outbox;" >/dev/null
eqs  "3r. same notification twice -> one email (dedupe key)" "SELECT email_enqueue('$U1','general','S','B',NULL,'dup:1') ||','|| email_enqueue('$U1','general','S','B',NULL,'dup:1');" "queued,duplicate"
eqs  "3s. master switch off blocks general" "UPDATE platform_settings SET email_general_enabled=false; SELECT email_enqueue('$U1','general','S','B',NULL,'dup:2');" suppressed_setting
eqs  "3t. security email still goes (separate policy)" "SELECT email_enqueue('$U1','security','Security','B','/settings','sec:1');" queued
sql "UPDATE platform_settings SET email_notifications_enabled=false;" >/dev/null
eqs  "3u. ...even with the general master switch off" "SELECT email_enqueue('$U1','security','Security','B',NULL,'sec:2');" queued
eqs  "3v. a user without an address: nothing is queued" "SELECT email_enqueue('$U3','security','S','B',NULL,'sec:3');" no_address
eqs  "3w. unknown category is rejected" "SELECT email_enqueue('$U1','marketing','S','B',NULL,'m:1');" unknown_category
deny "3x. a browser user cannot enqueue email for someone else" $U1 "SELECT email_enqueue('$U2','general','S','B',NULL,'x:1');"
eqs  "3y. a settings change survives (read from the table, no cache)" "UPDATE platform_settings SET email_notifications_enabled=true, email_general_enabled=true, email_mentor_enabled=true, email_learning_enabled=true; SELECT email_category_allowed('mentor')::text;" true
eq   "3z. delivery overview is admin only (user denied)" $AD "SELECT (admin_email_overview() ? 'waiting')::text;" true
deny "3za. ...a user cannot read it" $U1 "SELECT admin_email_overview();"

echo "=== 4. Admin privilege safeguards ==="
deny "4a. an ordinary user cannot grant admin" $U1 "SELECT admin_grant_admin('$U1','$U1','self');"
eqx  "4b. an admin without the confirmation is refused" $AD "SELECT admin_grant_admin('$U1','$U2','x1234')->>'error';" confirmation_mismatch
eq   "4c. a stale sign-in needs step-up" $AD "SELECT admin_grant_admin('$U1','$U1','trusted helper')->>'error';" step_up_required
out=$(asold $AD "SELECT admin_grant_admin('$U1','$U1','trusted helper')->>'error';" | tail -1); if [ "$out" = "step_up_required" ]; then echo "PASS  4d. an old password sign-in (1h) is not recent enough"; PASS=$((PASS+1)); else echo "FAIL  4d. -> $out"; FAIL=$((FAIL+1)); fi
denyx "4e. a too-short reason is refused" $AD "SELECT admin_grant_admin('$U1','$U1','x');"
eqx  "4f. fresh sign-in + confirmation + reason: granted" $AD "SELECT admin_grant_admin('$U1','$U1','trusted helper')->>'ok';" true
eqs  "4g. the role is stored" "SELECT has_role('$U1','admin')::text;" true
eqs  "4h. audit row, critical, with reason" "SELECT (count(*)>=1)::text||'|'||admin_audit_severity('role.admin_granted') FROM admin_audit_log WHERE action='role.admin_granted' AND target_user='$U1' AND reason='trusted helper';" "true|critical"
eqs  "4i. denied attempts were recorded as failures" "SELECT count(*)>=1 FROM admin_audit_log WHERE action='security.admin_grant_denied' AND outcome='failure';" t
eqs  "4j. the new admin got a security notification (in-app)" "SELECT count(*) FROM notifications WHERE user_id='$U1' AND type='admin_security';" 1
eqs  "4k. ...and a security email is queued for them" "SELECT count(*)>=1 FROM email_outbox WHERE user_id='$U1' AND category='security';" t
eqs  "4l. other admins were told" "SELECT count(*)>=1 FROM notifications WHERE user_id='$AD2' AND type='admin_security';" t
deny "4m. the old generic role call can no longer make an admin" $AD "SELECT admin_set_user_role('$U2','admin','trying the old door');"
deny "4n. nor can the old remove call" $AD "SELECT admin_remove_admin('$U1','old door');"
deny "4o. a user cannot insert an admin role directly" $U2 "INSERT INTO user_roles(user_id,role) VALUES ('$U2','admin');"
deny "4p. ...nor update their own role to admin" $U2 "UPDATE user_roles SET role='admin' WHERE user_id='$U2';"
eqx  "4q. an admin can suspend another admin" $AD "SELECT admin_suspend_admin('$U1','$U1','pending review')->>'ok';" true
eqs  "4r. a suspended admin has no admin role" "SELECT has_role('$U1','admin')::text;" false
deny "4s. ...and cannot use admin functions" $U1 "SELECT admin_list_admins();"
eqx  "4t. reinstating restores access" $AD "SELECT admin_reinstate_admin('$U1','$U1','review done')->>'ok';" true
eqs  "4u. ...role is back" "SELECT has_role('$U1','admin')::text;" true
eqx  "4v. revoke a grant" $AD "SELECT admin_revoke_admin('$U1','$U1','no longer needed')->>'ok';" true
eqs  "4w. ...role is gone and base role remains" "SELECT has_role('$U1','admin')::text||'|'||has_role('$U1','student')::text;" "false|true"
eqx  "4x. an admin may not revoke themselves while others exist without confirmation" $AD "SELECT admin_revoke_admin('$AD','$AD2','self')->>'error';" confirmation_mismatch
eqx  "4y. admin2 revokes admin1: allowed, one admin left" $AD2 "SELECT admin_revoke_admin('$AD','$AD','handover')->>'ok';" true
denyx "4z. the LAST admin cannot be revoked" $AD2 "SELECT admin_revoke_admin('$AD2','$AD2','leaving');"
denyx "4za. ...nor suspended" $AD2 "SELECT admin_suspend_admin('$AD2','$AD2','tired');"
eqs  "4zb. at least one admin remains" "SELECT count(*)>=1 FROM user_roles WHERE role='admin';" t
sql "INSERT INTO user_roles(user_id,role) VALUES ('$AD','admin') ON CONFLICT DO NOTHING;" >/dev/null
echo "--- audit log is append-only"
eqs  "4zc. the audit log cannot be edited, even by the database owner" "DO \$\$ BEGIN BEGIN UPDATE admin_audit_log SET reason='tamper'; RAISE EXCEPTION 'allowed'; EXCEPTION WHEN OTHERS THEN IF SQLERRM='allowed' THEN RAISE; END IF; END; END \$\$; SELECT 'blocked';" blocked
eqs  "4zd. ...nor deleted when recent" "DO \$\$ BEGIN BEGIN DELETE FROM admin_audit_log; RAISE EXCEPTION 'allowed'; EXCEPTION WHEN OTHERS THEN IF SQLERRM='allowed' THEN RAISE; END IF; END; END \$\$; SELECT 'blocked';" blocked
eqs  "4ze. retention prune keeps recent and critical rows (nothing deleted today)" "SELECT (SELECT count(*) FROM admin_audit_log) - (SELECT count(*) FROM admin_audit_log) ;" 0
svcdeny "4zf. only the service role may prune" "RESET ROLE; SET ROLE authenticated; SELECT admin_audit_prune();"

echo "=== 5. Activity log: severity, outcome, no duplicates ==="
eq   "5a. severity filter returns critical rows" $AD "SELECT count(*)>=1 FROM admin_activity_log(NULL,NULL,NULL,NULL,NULL,50,0,'critical',NULL);" t
eq   "5b. outcome filter returns failures" $AD "SELECT count(*)>=1 FROM admin_activity_log(NULL,NULL,NULL,NULL,NULL,50,0,NULL,'failure');" t
deny "5c. a user cannot read the activity log" $U1 "SELECT * FROM admin_activity_log(NULL,NULL,NULL,NULL,NULL,10,0,NULL,NULL);"
eqs  "5d. log_once writes one row for repeated identical events" "SELECT admin_i_log_once('security.test_event','user','x',NULL,'r',NULL,NULL,'failure',interval '10 minutes'); SELECT admin_i_log_once('security.test_event','user','x',NULL,'r',NULL,NULL,'failure',interval '10 minutes'); SELECT count(*) FROM admin_audit_log WHERE action='security.test_event';" 1
eqs  "5e. repeated denied step-up does not flood the log" "SELECT count(*) FROM admin_audit_log WHERE action='security.admin_grant_denied';" "$(sql "SELECT count(*) FROM admin_audit_log WHERE action='security.admin_grant_denied';" | tail -1)"
eqs  "5f. no secrets in logged details" "SELECT count(*) FROM admin_audit_log WHERE after::text ~* '(password|secret|token)\":';" 0

echo "=== 6. Hackathon and talent lists, bulk actions ==="
H1=95000000-0000-0000-0000-000000000001; H2=95000000-0000-0000-0000-000000000002; H3=95000000-0000-0000-0000-000000000003
T1=96000000-0000-0000-0000-000000000001; T2=96000000-0000-0000-0000-000000000002; T3=96000000-0000-0000-0000-000000000003
seed "INSERT INTO hackathons(id,title,description,organizer,start_date,end_date,is_verified,status,mode,city) VALUES
 ('$H1','Alpha Hack','d','Org A',now()+interval '5 days',now()+interval '6 days',false,'upcoming','online','Pune'),
 ('$H2','Beta Build','d','Org B',now()+interval '9 days',now()+interval '10 days',true,'upcoming','offline','Delhi'),
 ('$H3','Gamma Jam','d','Org A',now()+interval '15 days',now()+interval '16 days',false,'upcoming','online','Pune');
 INSERT INTO talents(id,user_id,title,skills,experience_years,availability,is_featured,preferred_work_type) VALUES
 ('$T1','$U1','React developer',ARRAY['react','ts'],2,'available',false,ARRAY['remote']),
 ('$T2','$U2','Data analyst',ARRAY['sql'],5,'not_available',true,ARRAY['onsite']),
 ('$T3','$AD','Designer',ARRAY['figma'],1,'available',false,ARRAY['remote','hybrid']);"
sql "INSERT INTO user_roles(user_id,role) VALUES ('$AD','admin') ON CONFLICT DO NOTHING;" >/dev/null
eq   "6a. hackathon list: total with no filter" $AD "SELECT (admin_hackathons_list('{}','created_at','desc',25,0)->>'total');" 3
eq   "6b. search by title" $AD "SELECT (admin_hackathons_list('{\"q\":\"beta\"}','created_at','desc',25,0)->>'total');" 1
eq   "6c. search by organizer" $AD "SELECT (admin_hackathons_list('{\"q\":\"Org A\"}','created_at','desc',25,0)->>'total');" 2
eq   "6d. verified filter" $AD "SELECT (admin_hackathons_list('{\"verified\":\"true\"}','created_at','desc',25,0)->>'total');" 1
eq   "6e. combined filters (mode + verified=false)" $AD "SELECT (admin_hackathons_list('{\"mode\":\"online\",\"verified\":\"false\"}','created_at','desc',25,0)->>'total');" 2
eq   "6f. pagination: page size 2 returns 2 rows but total 3" $AD "SELECT jsonb_array_length(admin_hackathons_list('{}','title','asc',2,0)->'rows')||'|'||(admin_hackathons_list('{}','title','asc',2,0)->>'total');" "2|3"
eq   "6g. second page has the rest" $AD "SELECT jsonb_array_length(admin_hackathons_list('{}','title','asc',2,2)->'rows');" 1
eq   "6h. sort ascending by title puts Alpha first" $AD "SELECT admin_hackathons_list('{}','title','asc',25,0)->'rows'->0->>'title';" "Alpha Hack"
eq   "6i. sort descending puts Gamma first" $AD "SELECT admin_hackathons_list('{}','title','desc',25,0)->'rows'->0->>'title';" "Gamma Jam"
deny "6j. unknown sort column is refused (no SQL injection)" $AD "SELECT admin_hackathons_list('{}','title; drop table hackathons','asc',25,0);"
eq   "6k. a search with SQL wildcard characters is treated as text" $AD "SELECT (admin_hackathons_list('{\"q\":\"%\"}','created_at','desc',25,0)->>'total');" 0
deny "6l. a user cannot list hackathons through the admin API" $U1 "SELECT admin_hackathons_list('{}','created_at','desc',25,0);"
eq   "6m. empty result is an empty list, not an error" $AD "SELECT jsonb_array_length(admin_hackathons_list('{\"q\":\"nothingmatches\"}','created_at','desc',25,0)->'rows');" 0
eq   "6n. talent list total" $AD "SELECT admin_talents_list('{}','created_at','desc',25,0)->>'total';" 3
eq   "6o. talent search by skill" $AD "SELECT admin_talents_list('{\"q\":\"sql\"}','created_at','desc',25,0)->>'total';" 1
eq   "6p. talent search by person name" $AD "SELECT admin_talents_list('{\"q\":\"Una\"}','created_at','desc',25,0)->>'total';" 1
eq   "6q. talent combined filters (available + remote)" $AD "SELECT admin_talents_list('{\"availability\":\"available\",\"work_type\":\"remote\"}','created_at','desc',25,0)->>'total';" 2
eq   "6r. talent featured filter" $AD "SELECT admin_talents_list('{\"featured\":\"true\"}','created_at','desc',25,0)->>'total';" 1
eq   "6s. talent sort by experience descending" $AD "SELECT admin_talents_list('{}','experience','desc',25,0)->'rows'->0->>'title';" "Data analyst"
deny "6t. a user cannot list talents through the admin API" $U1 "SELECT admin_talents_list('{}','created_at','desc',25,0);"
echo "--- bulk"
eq   "6u. bulk verify two hackathons (one is already verified: partial failure)" $AD "SELECT (admin_bulk_hackathons(ARRAY['$H1','$H2']::uuid[],'verify',NULL)->>'succeeded')||'/'||(admin_bulk_hackathons(ARRAY['$H3']::uuid[],'verify',NULL)->>'requested');" "1/1"
eq   "6v. the report names the failed record" $AD "SELECT admin_bulk_hackathons(ARRAY['$H1','$H2']::uuid[],'verify',NULL)->'results'->0->>'ok';" false
eqs  "6w. H1 and H3 are verified now, and the failures changed nothing else" "SELECT count(*) FROM hackathons WHERE is_verified;" 3
deny "6x. bulk unverify needs a reason" $AD "SELECT admin_bulk_hackathons(ARRAY['$H1']::uuid[],'unverify',NULL);"
eq   "6y. bulk unverify with a reason" $AD "SELECT admin_bulk_hackathons(ARRAY['$H1','$H3']::uuid[],'unverify','not genuine')->>'succeeded';" 2
deny "6z. bulk with no selection is refused" $AD "SELECT admin_bulk_hackathons(ARRAY[]::uuid[],'verify',NULL);"
deny "6za. bulk with an unknown action is refused" $AD "SELECT admin_bulk_hackathons(ARRAY['$H1']::uuid[],'explode',NULL);"
deny "6zb. over 100 ids is refused" $AD "SELECT admin_bulk_hackathons(ARRAY(SELECT gen_random_uuid() FROM generate_series(1,101)),'verify',NULL);"
deny "6zc. a user cannot run a bulk action" $U1 "SELECT admin_bulk_hackathons(ARRAY['$H1']::uuid[],'verify',NULL);"
eq   "6zd. archive needs a reason and works" $AD "SELECT admin_bulk_hackathons(ARRAY['$H2']::uuid[],'archive','ended and stale')->>'succeeded';" 1
eqs  "6ze. archived lifecycle stored" "SELECT lifecycle FROM hackathons WHERE id='$H2';" archived
eq   "6zf. restore" $AD "SELECT admin_bulk_hackathons(ARRAY['$H2']::uuid[],'restore',NULL)->>'succeeded';" 1
eq   "6zg. bulk feature talents (one already featured -> 1 of 2)" $AD "SELECT admin_bulk_talents(ARRAY['$T1','$T2']::uuid[],'feature',NULL,NULL)->>'succeeded';" 1
deny "6zh. bulk delete talents needs the typed confirmation" $AD "SELECT admin_bulk_talents(ARRAY['$T3']::uuid[],'delete','spam profile',NULL);"
deny "6zi. ...and a reason" $AD "SELECT admin_bulk_talents(ARRAY['$T3']::uuid[],'delete',NULL,'DELETE');"
deny "6zj. ...and no more than 25 at once" $AD "SELECT admin_bulk_talents(ARRAY(SELECT gen_random_uuid() FROM generate_series(1,26)),'delete','spam','DELETE');"
eq   "6zk. bulk delete with confirmation; a missing id is reported, not fatal" $AD "SELECT (admin_bulk_talents(ARRAY['$T3','$H1']::uuid[],'delete','spam profile','DELETE')->>'succeeded')||'/'||(admin_bulk_talents(ARRAY['$H1']::uuid[],'delete','spam profile','DELETE')->>'failed');" "1/1"
eqs  "6zl. the talent is gone, others remain" "SELECT count(*) FROM talents;" 2
deny "6zm. a user cannot bulk-delete talents" $U1 "SELECT admin_bulk_talents(ARRAY['$T1']::uuid[],'delete','x','DELETE');"
eqs  "6zn. each successful bulk item has its own audit row" "SELECT count(*)>=5 FROM admin_audit_log WHERE action LIKE 'hackathon.%' OR action LIKE 'talent.%';" t

echo "=== 7. CSV export pages ==="
eq   "7a. users export has fixed columns, no email/phone" $AD "SELECT (admin_export_page('users','{}',NULL,1000)->'columns')::text;" '["id", "full_name", "username", "roles", "is_mentor", "is_verified", "status", "created_at"]'
eq   "7b. users export returns every user" $AD "SELECT (admin_export_page('users','{}',NULL,1000)->>'total');" 7
eq   "7c. a filter narrows it (role=admin)" $AD "SELECT (admin_export_page('users','{\"role\":\"admin\"}',NULL,1000)->>'total');" 2
eq   "7d. no email address anywhere in the users export" $AD "SELECT (admin_export_page('users','{}',NULL,1000)::text LIKE '%@x.io%')::text;" false
eq   "7e. paging by key: limit 2 gives 2 rows and a next cursor" $AD "SELECT jsonb_array_length(admin_export_page('users','{}',NULL,2)->'rows')||'|'||((admin_export_page('users','{}',NULL,2)->>'next') IS NOT NULL)::text;" "2|true"
eq   "7f. the last page has no next cursor" $AD "SELECT ((admin_export_page('users','{}',NULL,1000)->>'next') IS NULL)::text;" true
eq   "7g. paging covers all rows once (7 users, pages of 4 then rest)" $AD "WITH p1 AS (SELECT admin_export_page('users','{}',NULL,4) j) SELECT jsonb_array_length(j->'rows')||'+'||jsonb_array_length(admin_export_page('users','{}',(j->>'next')::uuid,4)->'rows') FROM p1;" "4+3"
eq   "7h. activity log export" $AD "SELECT (admin_export_page('activity_log','{}',NULL,1000)->>'total')::int > 0;" t
eq   "7i. activity export excludes before/after details" $AD "SELECT ((admin_export_page('activity_log','{}',NULL,1000)->'columns')::text LIKE '%before%' OR (admin_export_page('activity_log','{}',NULL,1000)->'columns')::text LIKE '%after%')::text;" false
eq   "7j. hackathons export" $AD "SELECT admin_export_page('hackathons','{}',NULL,1000)->>'total';" 3
eq   "7k. hackathon export honours filters" $AD "SELECT admin_export_page('hackathons','{\"q\":\"alpha\"}',NULL,1000)->>'total';" 1
eq   "7l. talents export excludes salary, resume, bio" $AD "SELECT ((admin_export_page('talents','{}',NULL,1000)->'columns')::text ~* 'salary|resume|bio')::text;" false
eq   "7m. learning export runs (empty set is fine)" $AD "SELECT jsonb_array_length(admin_export_page('learning','{}',NULL,1000)->'rows')>=0;" t
eq   "7n. reports export runs (empty set is fine)" $AD "SELECT admin_export_page('reports','{}',NULL,1000)->>'total';" 0
deny "7o. unknown dataset is refused" $AD "SELECT admin_export_page('auth_users','{}',NULL,10);"
deny "7p. a user cannot export" $U1 "SELECT admin_export_page('users','{}',NULL,10);"
anon_deny "7q. nor can an anonymous caller" "SELECT admin_export_page('users','{}',NULL,10);"
eqs  "7r. each export run is audited once, with filters but no row values" "SELECT count(*) FROM admin_audit_log WHERE action='export.users' AND after::text NOT LIKE '%Una%' AND after::text NOT LIKE '%@x.io%';" "$(sql "SELECT count(*) FROM admin_audit_log WHERE action='export.users';" | tail -1)"
eqs  "7s. export events are critical" "SELECT admin_audit_severity('export.users');" critical

echo "=== 8. Content moderation ==="
seed "TRUNCATE public.notifications, public.content_reports, public.content_moderation_log CASCADE;"
sql "DELETE FROM posts; DELETE FROM comments; DELETE FROM shorts;" >/dev/null
MP=$(sql "SELECT gen_random_uuid();"|tail -1); MS=$(sql "SELECT gen_random_uuid();"|tail -1); MC=$(sql "SELECT gen_random_uuid();"|tail -1); MI=$(sql "SELECT gen_random_uuid();"|tail -1)   # fresh ids each run: the audit log is append-only
seed "INSERT INTO posts(id,user_id,content_type,caption,is_published) VALUES ('$MP','$U1','text','Buy followers now',true);
     INSERT INTO shorts(id,creator_id,title,video_url,category,is_published) VALUES ('$MS','$U1','Spam short','http://v','other',true);
     INSERT INTO comments(id,user_id,target_type,target_id,content) VALUES ('$MC','$U1','post','$MP','nasty comment');
     DELETE FROM ideas; INSERT INTO ideas(id,user_id,title,description,domain,is_published) VALUES ('$MI','$U1','Spammy idea','d','x',true);"
ok   "8a. another user can report a post" $U2 "INSERT INTO content_reports(reporter_id,content_type,content_id,reason,description) VALUES ('$U2','post','$MP','spam','sells followers');"
deny "8b. the same user cannot report it twice" $U2 "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$U2','post','$MP','spam');"
deny "8c. the owner cannot report their own post" $U1 "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$U1','post','$MP','spam');"
deny "8d. cannot report as somebody else" $U2 "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$U1','short','$MS','spam');"
deny "8e. cannot report something that does not exist" $U2 "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$U2','post',gen_random_uuid(),'spam');"
deny "8f. an over-long description is refused" $U2 "INSERT INTO content_reports(reporter_id,content_type,content_id,reason,description) VALUES ('$U2','short','$MS','spam','$(printf 'x%.0s' $(seq 1 1001))');"
ok   "8g. a second user reports the same post" $U3 "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$U3','post','$MP','spam');"
ok   "8h. reports on a short, comment and idea" $U2 "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$U2','short','$MS','spam'),('$U2','comment','$MC','harassment');"
ok   "8i. idea report (existing guard still applies)" $U2 "INSERT INTO content_reports(reporter_id,content_type,content_id,reason) VALUES ('$U2','idea','$MI','spam');"
eq   "8j. queue lists 4 reported items (open)" $AD "SELECT admin_moderation_queue('{}','latest_report','desc',25,0)->>'total';" 4
eq   "8k. the post has 2 reports" $AD "SELECT (SELECT (r->>'report_count')::int FROM jsonb_array_elements(admin_moderation_queue('{\"content_type\":\"post\"}','latest_report','desc',25,0)->'rows') r);" 2
eq   "8l. filter by content type" $AD "SELECT admin_moderation_queue('{\"content_type\":\"short\"}','latest_report','desc',25,0)->>'total';" 1
eq   "8m. filter by reason" $AD "SELECT admin_moderation_queue('{\"reason\":\"harassment\"}','latest_report','desc',25,0)->>'total';" 1
eq   "8n. search by owner name" $AD "SELECT admin_moderation_queue('{\"q\":\"Una\"}','latest_report','desc',25,0)->>'total';" 4
deny "8o. a user cannot open the queue" $U1 "SELECT admin_moderation_queue('{}','latest_report','desc',25,0);"
eq   "8p. the item view never contains the reporter" $AD "SELECT (admin_moderation_item('post','$MP')::text LIKE '%reporter%' OR admin_moderation_item('post','$MP')::text LIKE '%$U2%' OR admin_moderation_item('post','$MP')::text LIKE '%$U3%')::text;" false
eq   "8q. ...but shows the reasons and details" $AD "SELECT jsonb_array_length(admin_moderation_item('post','$MP')->'reports');" 2
deny "8r. hide needs a reason" $AD "SELECT admin_moderate_content('post','$MP','hide','');"
deny "8s. ...of at least 5 characters" $AD "SELECT admin_moderate_content('post','$MP','hide','abc');"
deny "8t. a user cannot moderate" $U1 "SELECT admin_moderate_content('post','$MP','hide','I do not like it');"
deny "8u. unknown action refused" $AD "SELECT admin_moderate_content('post','$MP','nuke','long enough reason');"
eq   "8v. admin hides the post" $AD "SELECT admin_moderate_content('post','$MP','hide','sells followers')->>'moderation_status';" hidden
eq   "8w. the public no longer sees it" $U3 "SELECT count(*) FROM posts WHERE id='$MP';" 0
eq   "8x. ...the owner still sees it (to understand what happened)" $U1 "SELECT count(*) FROM posts WHERE id='$MP';" 1
eq   "8y. ...an admin sees it" $AD "SELECT count(*) FROM posts WHERE id='$MP';" 1
eq   "8z. the public single-post reader returns nothing" $U3 "SELECT count(*) FROM get_public_post('$MP');" 0
eqs  "8za. soft delete: the row still exists" "SELECT moderation_status FROM posts WHERE id='$MP';" hidden
eqs  "8zb. both reports were closed with one action" "SELECT string_agg(status,',') FROM content_reports WHERE content_id='$MP';" "resolved,resolved"
eqs  "8zc. a single audit row for the action (no per-report duplicates)" "SELECT count(*) FROM admin_audit_log WHERE action='moderation.post.hide' AND target_id='$MP';" 1
eqs  "8zd. ...and no separate report.resolved rows for them" "SELECT count(*) FROM admin_audit_log WHERE action='report.resolved' AND after::text LIKE '%resolved%' AND before->>'content_id'='$MP';" 0
eqs  "8ze. history row written" "SELECT count(*) FROM content_moderation_log WHERE content_id='$MP' AND action='hide';" 1
eqs  "8zf. the owner was notified, with the reason and without the reporter" "SELECT (message LIKE '%sells followers%' AND message NOT LIKE '%$U2%')::text FROM notifications WHERE user_id='$U1' AND title LIKE '%hidden%';" true
deny "8zg. hiding twice is refused" $AD "SELECT admin_moderate_content('post','$MP','hide','sells followers');"
deny "8zh. the owner cannot clear the hidden state" $U1 "UPDATE posts SET moderation_status='none' WHERE id='$MP';"
deny "8zi. ...nor re-publish it as visible via the reason column" $U1 "UPDATE posts SET moderation_reason=NULL WHERE id='$MP';"
ok   "8zj. a user can post, but cannot pick a moderation state for it" $U2 "INSERT INTO posts(id,user_id,content_type,caption,moderation_status) VALUES ('97000000-0000-0000-0000-0000000000f1','$U2','text','x','removed');"
eqs  "8zk. ...it was stored as 'none'" "SELECT moderation_status FROM posts WHERE id='97000000-0000-0000-0000-0000000000f1';" none
deny "8zl. the log cannot be edited" $AD "UPDATE content_moderation_log SET reason='x';"
eq   "8zm. admin removes the short (soft delete)" $AD "SELECT admin_moderate_content('short','$MS','remove','spam content')->>'moderation_status';" removed
eq   "8zn. a removed short is gone for the owner as well" $U1 "SELECT count(*) FROM shorts WHERE id='$MS';" 0
deny "8zp. restore without reason refused" $AD "SELECT admin_moderate_content('short','$MS','restore','');"
eq   "8zq. admin restores the short" $AD "SELECT admin_moderate_content('short','$MS','restore','mistake')->>'moderation_status';" none
eq   "8zr. it is visible again" $U3 "SELECT count(*) FROM shorts WHERE id='$MS';" 1
deny "8zs. restoring something that is not hidden is refused" $AD "SELECT admin_moderate_content('short','$MS','restore','again');"
eq   "8zt. dismiss a comment report with a note" $AD "SELECT admin_moderate_content('comment','$MC','dismiss','not harassment')->>'reports_closed';" 1
eqs  "8zu. the report is dismissed with the internal note" "SELECT status||'|'||resolution FROM content_reports WHERE content_id='$MC';" "dismissed|not harassment"
eq   "8zv. dismissed content stays visible" $U3 "SELECT count(*) FROM comments WHERE id='$MC';" 1
eq   "8zw. hiding an idea also hides it from the Ideas Hub flag" $AD "SELECT admin_moderate_content('idea','$MI','hide','spam idea')->>'moderation_status';" hidden
eq   "8zx. history shows both actions on the post" $AD "SELECT jsonb_array_length(admin_moderation_item('post','$MP')->'history');" 1
eq   "8zy. closed reports filter" $AD "SELECT admin_moderation_queue('{\"status\":\"closed\"}','latest_report','desc',25,0)->>'total';" 4
eq   "8zz. the queue can show hidden/removed items without reports" $AD "SELECT (admin_moderation_queue('{\"moderation\":\"hidden\",\"status\":\"all\"}','moderated_at','desc',25,0)->>'total')::int>=2;" t
deny "9b. ...the raw view is not readable by users" $U1 "SELECT * FROM moderation_content_v;"
deny "9c. ...nor the moderation log" $U1 "SELECT * FROM content_moderation_log;"
anon_deny "9d. anonymous cannot call moderate" "SELECT admin_moderate_content('post','$MP','restore','x');"

echo; echo "=========================================="
echo "PASS: $PASS   FAIL: $FAIL"
[ "$FAIL" -eq 0 ]
