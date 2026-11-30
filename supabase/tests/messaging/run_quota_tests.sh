#!/bin/bash
# Advanced AI quotas (migration 20261118100000), layered on the existing rate limiter. User-facing calls run AS the signed-in role; the edge gate calls rl_begin as the service role.
# People: A admin, B student, C mentor, D student (second person for cross-user checks). Fixtures are TEST rows in a throw-away database.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"; BASE="${TEST_DB:-msgtest}"; DB="${BASE}_quota"
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}" 2>&1 | grep -v NOTICE
A=98000000-0000-0000-0000-00000000000a; B=98000000-0000-0000-0000-00000000000b; C=98000000-0000-0000-0000-00000000000c; D=98000000-0000-0000-0000-00000000000d
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
svc() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE service_role; $1" 2>&1 | grep -v "^SET$"; }
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
pass() { echo "PASS  $1"; PASS=$((PASS+1)); }
fail() { echo "FAIL  $1"; FAIL=$((FAIL+1)); }
eqs() { local out; out=$(sql "$2" | tail -1); [ "$out" = "$3" ] && pass "$1 (=$out)" || fail "$1  expected '$3' got '$out'"; }
eqa() { local out; out=$(as "$2" "$3" | tail -1); [ "$out" = "$4" ] && pass "$1 (=$out)" || fail "$1  expected '$4' got '$out'"; }
eqv() { local out; out=$(svc "$2" | tail -1); [ "$out" = "$3" ] && pass "$1 (=$out)" || fail "$1  expected '$3' got '$out'"; }
denya() { local out; out=$(as "$2" "$3"); echo "$out" | grep -qi "$4" && pass "$1  (blocked: $4)" || fail "$1  expected '$4' -> $out"; }
denysvc() { local out; out=$(svc "$2"); echo "$out" | grep -qi "$3" && pass "$1  (blocked: $3)" || fail "$1  expected '$3' -> $out"; }
denysql() { local out; out=$(sql "$2"); echo "$out" | grep -qi "$3" && pass "$1  (blocked: $3)" || fail "$1  expected '$3' -> $out"; }
denyanon() { local out; out=$(anon "$2"); echo "$out" | grep -qi "$3" && pass "$1  (blocked: $3)" || fail "$1  expected '$3' -> $out"; }
okas() { local out; out=$(as "$2" "$3"); echo "$out" | grep -qi "error" && fail "$1 -> $out" || pass "$1"; }

$PSQL -d postgres -q -c "ALTER ROLE service_role BYPASSRLS" 2>&1 | grep -v NOTICE
sql "TRUNCATE public.user_roles; TRUNCATE auth.users CASCADE;
 INSERT INTO auth.users(id,email) VALUES ('$A','a@x.io'),('$B','b@x.io'),('$C','c@x.io'),('$D','d@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$A','Ann Admin','annadmin'),('$B','Bob','bobstudent'),('$C','Cy','cymentor'),('$D','Di','distudent');
 INSERT INTO public.user_roles(user_id,role) VALUES ('$A','admin'),('$B','student'),('$C','mentor'),('$D','student');" >/dev/null
$PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261112100000_rate_limiting_ai_monitoring.sql" 2>&1 | grep -iv "notice\|^$" || true
# production-like state BEFORE the quota migration: a few real policies
sql "INSERT INTO rate_limit_policies(name,feature,scope,max_requests,window_seconds,burst_limit,daily_quota,monthly_quota) VALUES ('prod chat','ai-chat','user',90,3600,12,500,NULL)" >/dev/null
sql "INSERT INTO rate_limit_policies(name,feature,scope,role_scope,max_requests,window_seconds) VALUES ('prod role','ai-chat','user','student',40,3600)" >/dev/null
BEFORE=$(sql "SELECT md5(string_agg(concat_ws('|',feature,scope,coalesce(role_scope,''),max_requests,window_seconds,burst_limit,daily_quota,monthly_quota,enabled),';' ORDER BY id::text)) FROM rate_limit_policies" | tail -1)
BEFORE_REQ=$(sql "SELECT count(*) FROM request_events" | tail -1)
for n in 1 2; do echo "== migration 20261118100000 (pass $n, must be safe to repeat)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261118100000_advanced_ai_quotas.sql" 2>&1 | grep -iv "notice\|^$" || true; done
BEGINQ() { echo "SELECT rl_begin('$1','user','$2',NULL,'t',ARRAY[${3:-}]::text[])"; }
ALLOWED() { svc "$(BEGINQ "$@")" | tail -1 | python3 -c "import sys,json; print(json.loads(sys.stdin.read())['allowed'])"; }
FIELD() { local f="$1"; shift; svc "$(BEGINQ "$@")" | tail -1 | python3 -c "import sys,json; print(json.loads(sys.stdin.read()).get('$f'))"; }
# stay clear of a minute/hour/day boundary so a test never straddles a window edge
SEC=$(date -u +%S); [ "$SEC" -ge 52 ] && sleep 9
reset() { sql "DELETE FROM rate_limit_windows; DELETE FROM request_events; DELETE FROM rate_limit_user_overrides;" >/dev/null; }

echo "== Q1 nothing changes until an admin configures it"
eqs "existing policy values unchanged by the migration" "SELECT md5(string_agg(concat_ws('|',feature,scope,coalesce(role_scope,''),max_requests,window_seconds,burst_limit,daily_quota,monthly_quota,enabled),';' ORDER BY id::text)) FROM rate_limit_policies" "$BEFORE"
eqs "no new limit is switched on" "SELECT count(*) FROM rate_limit_policies WHERE minute_quota IS NOT NULL OR token_hour_quota IS NOT NULL OR token_day_quota IS NOT NULL OR token_month_quota IS NOT NULL OR max_input_tokens IS NOT NULL OR max_output_tokens IS NOT NULL OR max_total_tokens IS NOT NULL OR max_concurrent IS NOT NULL OR global_concurrent IS NOT NULL" 0
eqs "usage history kept" "SELECT count(*) FROM request_events" "$BEFORE_REQ"
eqs "no global policy exists, so no global limit" "SELECT count(*) FROM rate_limit_policies WHERE feature='all-ai'" 0
eqv "all-ai resolves to unlimited" "SELECT rl_effective('all-ai','user','$B')->>'unlimited'" true
reset
[ "$(ALLOWED ai-chat $B)" = "True" ] && pass "a normal request is still allowed" || fail "a normal request is refused"
eqv "the student role policy (40/hour) still wins over the all-roles one" "SELECT rl_effective('ai-chat','user','$B')->>'max_requests'" 40
eqv "...and the mentor gets the all-roles one (90/hour)" "SELECT rl_effective('ai-chat','user','$C')->>'max_requests'" 90

echo "== Q2 security: only an admin can read or change quotas; nobody can reach the tables"
denya "a member cannot read overrides" "$B" "SELECT count(*) FROM rate_limit_user_overrides" "permission denied"
denya "a member cannot write overrides" "$B" "INSERT INTO rate_limit_user_overrides(user_id,max_requests) VALUES ('$B',99999)" "permission denied"
denya "a member cannot read the quota history" "$B" "SELECT count(*) FROM rate_limit_quota_audit" "permission denied"
denya "a member cannot call rl_begin" "$B" "$(BEGINQ ai-chat $B)" "permission denied"
denya "a member cannot call rl_effective" "$B" "SELECT rl_effective('ai-chat','user','$B')" "permission denied"
denya "a student cannot list quota policies" "$B" "SELECT admin_quota_policies()" "Only admins"
denya "a mentor cannot set limits" "$C" "SELECT admin_quota_limits_set('00000000-0000-0000-0000-000000000001',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'test reason')" "Only admins"
denya "a student cannot give themselves an override" "$B" "SELECT admin_quota_override_set('$B','ai-chat','{\"max_requests\":9999}'::jsonb,false,NULL,NULL,'test reason')" "Only admins"
denya "a student cannot restore their own access" "$B" "SELECT admin_quota_override_clear('$B',NULL,'test reason')" "Only admins"
denya "a student cannot reset their counters" "$B" "SELECT admin_quota_reset_user('$B','test reason')" "Only admins"
denya "a student cannot search people" "$B" "SELECT admin_quota_find_users('bob')" "Only admins"
denya "a student cannot see the overview" "$B" "SELECT admin_quota_overview()" "Only admins"
denyanon "a signed-out visitor cannot use admin quota functions" "SELECT admin_quota_overview()" "permission denied"
denyanon "a signed-out visitor has no allowance view" "SELECT my_ai_quota()" "permission denied"
denya "an admin must give a reason" "$A" "SELECT admin_quota_override_set('$B','ai-chat','{\"max_requests\":5}'::jsonb,false,NULL,NULL,'')" "reason"
denya "an admin cannot pause their own AI access" "$A" "SELECT admin_quota_override_set('$A',NULL,'{}'::jsonb,true,NULL,NULL,'test')" "your own"
denya "an unknown limit name is rejected" "$A" "SELECT admin_quota_override_set('$B','ai-chat','{\"admin\":1}'::jsonb,false,NULL,NULL,'test')" "Unknown limit"
denya "a non-number is rejected" "$A" "SELECT admin_quota_override_set('$B','ai-chat','{\"max_requests\":\"lots\"}'::jsonb,false,NULL,NULL,'test')" "number"
denya "an out-of-range value is rejected" "$A" "SELECT admin_quota_override_set('$B','ai-chat','{\"max_requests\":0}'::jsonb,false,NULL,NULL,'test')" "out of its allowed range"
denya "an end date in the past is rejected" "$A" "SELECT admin_quota_override_set('$B','ai-chat','{\"max_requests\":5}'::jsonb,false,NULL,now()-interval '1 day','test')" "past"
denya "an unknown person is rejected" "$A" "SELECT admin_quota_override_set('99999999-0000-0000-0000-000000000001','ai-chat','{}'::jsonb,false,NULL,NULL,'test')" "User not found"
eqs "none of that changed anything" "SELECT count(*) FROM rate_limit_user_overrides" 0

echo "== Q3 request limits: per minute, hour, day, month; counted, reset, never over-spent"
reset
sql "INSERT INTO rate_limit_policies(name,feature,scope,max_requests,window_seconds,daily_quota,monthly_quota) VALUES ('t gen','idea-generator','user',100,3600,100,1000)" >/dev/null
PID=$(sql "SELECT id FROM rate_limit_policies WHERE feature='idea-generator'" | tail -1)
okas "admin sets 2 per minute" "$A" "SELECT admin_quota_limits_set('$PID',2,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'test minute')"
[ "$(ALLOWED idea-generator $B)" = "True" ] && pass "request 1 of 2" || fail "request 1"
[ "$(ALLOWED idea-generator $B)" = "True" ] && pass "request 2 of 2" || fail "request 2"
[ "$(ALLOWED idea-generator $B)" = "False" ] && pass "request 3 is refused" || fail "request 3 was allowed"
eqv "the refusal names the minute limit" "SELECT ($(BEGINQ idea-generator $B))::jsonb->>'dimension'" minute
eqv "...with the limit" "SELECT ($(BEGINQ idea-generator $B))::jsonb->>'limit'" 2
eqv "...and a retry time within a minute" "SELECT (($(BEGINQ idea-generator $B))::jsonb->>'retry_after_seconds')::int BETWEEN 1 AND 60" t
eqv "a different person is not affected" "SELECT ($(BEGINQ idea-generator $D))::jsonb->>'allowed'" true
eqs "refused attempts are recorded as rejected" "SELECT count(*)>=3 FROM request_events WHERE user_id='$B' AND rate_limited AND metadata->>'dimension'='minute'" t
okas "admin switches the minute limit off (empty)" "$A" "SELECT admin_quota_limits_set('$PID',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'off')"
[ "$(ALLOWED idea-generator $B)" = "True" ] && pass "allowed again once the limit is off" || fail "still refused"
# hour
reset
sql "UPDATE rate_limit_policies SET max_requests=3, burst_limit=NULL WHERE id='$PID'" >/dev/null
for i in 1 2 3; do ALLOWED idea-generator $B >/dev/null; done
eqv "hour limit refuses the 4th" "SELECT ($(BEGINQ idea-generator $B))::jsonb->>'allowed'" false
eqv "...as 'hour'" "SELECT ($(BEGINQ idea-generator $B))::jsonb->>'dimension'" hour
# a refused request consumed nothing (the 3-counter policy 'all-ai' below must not be charged either)
reset
sql "UPDATE rate_limit_policies SET max_requests=100, daily_quota=2 WHERE id='$PID'" >/dev/null
for i in 1 2; do ALLOWED idea-generator $B >/dev/null; done
eqv "daily limit refuses the 3rd" "SELECT ($(BEGINQ idea-generator $B))::jsonb->>'dimension'" day
eqv "...and says when it resets (next UTC midnight)" "SELECT (($(BEGINQ idea-generator $B))::jsonb->>'reset_at')::timestamptz = date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' + interval '1 day'" t
okas "admin resets this person's counters" "$A" "SELECT admin_quota_reset_user('$B','test reset')"
[ "$(ALLOWED idea-generator $B)" = "True" ] && pass "allowed again after the counter reset" || fail "still refused after reset"
reset
sql "UPDATE rate_limit_policies SET daily_quota=NULL, monthly_quota=2 WHERE id='$PID'" >/dev/null
for i in 1 2; do ALLOWED idea-generator $B >/dev/null; done
eqv "monthly limit refuses the 3rd" "SELECT ($(BEGINQ idea-generator $B))::jsonb->>'dimension'" month
eqv "...resetting on the first of next month (UTC)" "SELECT (($(BEGINQ idea-generator $B))::jsonb->>'reset_at')::timestamptz = date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' + interval '1 month'" t
# window rollover: a count from the previous minute / day does not count today
reset
sql "UPDATE rate_limit_policies SET monthly_quota=NULL, daily_quota=1 WHERE id='$PID'" >/dev/null
ALLOWED idea-generator $B >/dev/null
sql "UPDATE rate_limit_windows SET window_start = window_start - interval '1 day' WHERE key LIKE '%|d'" >/dev/null
[ "$(ALLOWED idea-generator $B)" = "True" ] && pass "yesterday's count does not count today (reset at midnight)" || fail "yesterday's count still counted"
echo "== Q3b near-boundary and simultaneous requests: never more than the limit"
reset
sql "UPDATE rate_limit_policies SET daily_quota=NULL, max_requests=5 WHERE id='$PID'" >/dev/null
for i in $(seq 1 12); do ( svc "$(BEGINQ idea-generator $B)" | tail -1 | python3 -c "import sys,json; print(json.loads(sys.stdin.read())['allowed'])" > /tmp/q_par_$i.txt ) & done; wait
OK=$(cat /tmp/q_par_*.txt | grep -c True); rm -f /tmp/q_par_*.txt
[ "$OK" = "5" ] && pass "12 simultaneous requests against a limit of 5: exactly 5 allowed" || fail "12 simultaneous against limit 5 allowed $OK"
eqs "refused ones recorded, allowed ones recorded" "SELECT count(*) FILTER (WHERE rate_limited)||'/'||count(*) FILTER (WHERE NOT rate_limited) FROM request_events WHERE user_id='$B'" "7/5"

echo "== Q4 global limit (all-ai) counts every AI module together; a module off the limit stays usable only while the global has room"
reset
sql "INSERT INTO rate_limit_policies(name,feature,scope,max_requests,window_seconds,daily_quota) VALUES ('global','all-ai','user',1000,3600,3)" >/dev/null
sql "UPDATE rate_limit_policies SET max_requests=100, daily_quota=NULL WHERE id='$PID'" >/dev/null
eqv "with a global policy, all-ai is no longer unlimited" "SELECT coalesce(rl_effective('all-ai','user','$B')->>'unlimited','no')" no
for f in idea-generator ai-mentor idea-validator; do ALLOWED "$f" $B "'all-ai'" >/dev/null; done
eqv "the 4th AI request (a different module) is refused by the global daily limit" "SELECT ($(BEGINQ strategy-builder $B "'all-ai'"))::jsonb->>'limited_feature'" all-ai
eqv "...a person's other days are unaffected: another person still allowed" "SELECT ($(BEGINQ strategy-builder $D "'all-ai'"))::jsonb->>'allowed'" true
eqv "a refused module request did not consume the module's own count" "SELECT coalesce(max(count),0) FROM rate_limit_windows WHERE key LIKE 'strategy-builder|user|$B|%'" 0

echo "== Q5 tokens: hour/day/month quotas from recorded usage; per-request caps handed to the caller"
reset
sql "DELETE FROM rate_limit_policies WHERE feature='all-ai'" >/dev/null
okas "admin sets token quotas (hour 1000, day 5000, month 20000) and caps" "$A" "SELECT admin_quota_limits_set('$PID',NULL,1000,5000,20000,3000,800,3500,NULL,NULL,'tokens')"
denya "hour above day is rejected" "$A" "SELECT admin_quota_limits_set('$PID',NULL,9000,5000,20000,NULL,NULL,NULL,NULL,NULL,'test reason')" "grow with the period"
denya "a zero cap is rejected" "$A" "SELECT admin_quota_limits_set('$PID',NULL,NULL,NULL,NULL,0,NULL,NULL,NULL,NULL,'test reason')" "at least 1"
[ "$(ALLOWED idea-generator $B)" = "True" ] && pass "allowed with no tokens used yet" || fail "refused with no usage"
eqv "the caller is told the per-request caps" "WITH r AS (SELECT $(BEGINQ idea-generator $B | sed 's/^SELECT //') AS j) SELECT (j->>'max_input_tokens')||'/'||(j->>'max_output_tokens')||'/'||(j->>'max_total_tokens') FROM r" "3000/800/3500"
sql "INSERT INTO request_events(kind,feature,user_id,scope,status,total_tokens,token_source) VALUES ('ai','idea-generator','$B','user','succeeded',1000,'provider')" >/dev/null
eqv "1000 of 1000 tokens this hour: refused" "SELECT ($(BEGINQ idea-generator $B))::jsonb->>'dimension'" tokens_hour
eqv "...with the limit and the retry time" "SELECT ($(BEGINQ idea-generator $B))::jsonb->>'limit'" 1000
eqv "another person's tokens are separate" "SELECT ($(BEGINQ idea-generator $D))::jsonb->>'allowed'" true
eqv "another module's tokens are not counted against this module" "SELECT ($(BEGINQ ai-mentor $B))::jsonb->>'allowed'" true
sql "UPDATE request_events SET created_at = date_trunc('hour', now()) - interval '1 minute', started_at = date_trunc('hour', now()) - interval '1 minute' WHERE feature='idea-generator' AND total_tokens=1000" >/dev/null
sql "UPDATE request_events SET total_tokens = 5000 WHERE total_tokens=1000" >/dev/null
DAYSTART=$(sql "SELECT date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' < date_trunc('hour', now()) - interval '1 minute'" | tail -1)
if [ "$DAYSTART" = "t" ]; then eqv "an earlier hour today still counts toward the daily quota (5000/5000)" "SELECT ($(BEGINQ idea-generator $B))::jsonb->>'dimension'" tokens_day; else pass "(skipped: first hour of the UTC day)"; fi
reset
sql "INSERT INTO request_events(kind,feature,user_id,scope,status,total_tokens) VALUES ('ai','idea-generator','$B','user','failed',1200)" >/dev/null
eqv "tokens burned by a failed request count too" "SELECT ($(BEGINQ idea-generator $B))::jsonb->>'dimension'" tokens_hour
okas "admin resets the person's usage" "$A" "SELECT admin_quota_reset_user('$B','tokens reset')"
sql "UPDATE rate_limit_user_overrides SET tokens_reset_at = now() + interval '0 seconds' WHERE user_id='$B'" >/dev/null
eqv "after the reset the old tokens no longer count" "SELECT ($(BEGINQ idea-generator $B))::jsonb->>'allowed'" true
eqs "the request history itself is kept" "SELECT count(*) FROM request_events WHERE total_tokens=1200" 1

echo "== Q6 concurrency: reserved atomically, released on finish, recovered after a crash"
reset
okas "admin sets 2 concurrent" "$A" "SELECT admin_quota_limits_set('$PID',NULL,NULL,NULL,NULL,NULL,NULL,NULL,2,NULL,'conc')"
sql "UPDATE rate_limit_policies SET max_requests=100, daily_quota=NULL WHERE id='$PID'" >/dev/null
R1=$(FIELD request_id idea-generator $B); R2=$(FIELD request_id idea-generator $B)
eqv "two in flight: both allowed, then the 3rd is refused" "SELECT ($(BEGINQ idea-generator $B))::jsonb->>'dimension'" concurrent
eqv "...a refused one does not take a slot" "SELECT rl_active_count('$B','idea-generator')" 2
eqv "finishing one releases its slot" "SELECT rl_finish('$R1','succeeded')" t
eqv "...so a new one gets in" "SELECT ($(BEGINQ idea-generator $B))::jsonb->>'allowed'" true
eqv "a failed request releases its slot" "SELECT rl_finish('$R2','failed','provider_error')" t
eqv "a cancelled one releases its slot" "SELECT rl_finish((SELECT id FROM request_events WHERE user_id='$B' AND status='started' LIMIT 1),'cancelled','client_cancel')" t
eqv "finishing twice is harmless" "SELECT rl_finish('$R1','succeeded')" f
eqv "no slots left held" "SELECT rl_active_count('$B','idea-generator')" 0
# crash recovery: a reservation older than 10 minutes stops counting
ALLOWED idea-generator $B >/dev/null; ALLOWED idea-generator $B >/dev/null
sql "UPDATE request_events SET started_at = now() - interval '11 minutes' WHERE user_id='$B' AND status='started'" >/dev/null
eqv "reservations from a crashed worker (>10 min) no longer count" "SELECT ($(BEGINQ idea-generator $B))::jsonb->>'allowed'" true
# parallel
reset
for i in $(seq 1 10); do ( svc "$(BEGINQ idea-generator $B)" | tail -1 | python3 -c "import sys,json; print(json.loads(sys.stdin.read())['allowed'])" > /tmp/q_cc_$i.txt ) & done; wait
OK=$(cat /tmp/q_cc_*.txt | grep -c True); rm -f /tmp/q_cc_*.txt
[ "$OK" = "2" ] && pass "10 simultaneous starts with a concurrency limit of 2: exactly 2 get in" || fail "10 simultaneous with limit 2 allowed $OK"
reset
okas "admin sets a global concurrency of 3 for the module" "$A" "SELECT admin_quota_limits_set('$PID',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,3,'global conc')"
for u in $B $D $C; do ALLOWED idea-generator $u >/dev/null; done
eqv "everyone together may not exceed the global concurrency" "SELECT ($(BEGINQ idea-generator $A))::jsonb->>'dimension'" concurrent_global
sql "UPDATE rate_limit_policies SET global_concurrent=NULL WHERE id='$PID'" >/dev/null
echo "== Q7 overrides: precedence override > role/module; temporary; suspension; never silently overwritten"
reset
sql "UPDATE rate_limit_policies SET max_concurrent=NULL, max_requests=4, daily_quota=NULL, token_hour_quota=NULL, token_day_quota=NULL, token_month_quota=NULL, max_input_tokens=NULL, max_output_tokens=NULL, max_total_tokens=NULL WHERE id='$PID'" >/dev/null
eqv "no override: the module policy applies, and the origin says so" "SELECT rl_effective('idea-generator','user','$B')->>'origin_max_requests'" "module policy"
okas "admin gives Bob 6 requests per hour" "$A" "SELECT admin_quota_override_set('$B','idea-generator','{\"max_requests\":6}'::jsonb,false,NULL,NULL,'raised for the demo')"
eqv "the override wins" "SELECT rl_effective('idea-generator','user','$B')->>'max_requests'" 6
eqv "...and the origin says override" "SELECT rl_effective('idea-generator','user','$B')->>'origin_max_requests'" override
eqv "another person keeps the policy value" "SELECT rl_effective('idea-generator','user','$D')->>'max_requests'" 4
for i in 1 2 3 4 5 6; do ALLOWED idea-generator $B >/dev/null; done
eqv "Bob gets his 6, then is refused" "SELECT ($(BEGINQ idea-generator $B))::jsonb->>'allowed'" false
okas "admin LOWERS Bob below the policy (2)" "$A" "SELECT admin_quota_override_set('$B','idea-generator','{\"max_requests\":2}'::jsonb,false,NULL,NULL,'abuse')"
eqv "a lowered override applies" "SELECT rl_effective('idea-generator','user','$B')->>'max_requests'" 2
# changing the policy must not wipe the override
okas "admin edits the module policy afterwards" "$A" "SELECT admin_quota_limits_set('$PID',5,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'policy edit')"
eqv "Bob's override survives the policy edit" "SELECT rl_effective('idea-generator','user','$B')->>'max_requests'" 2
eqv "...and the new minute limit comes from the policy" "SELECT rl_effective('idea-generator','user','$B')->>'minute_quota'" 5
# temporary
okas "a temporary override that starts in the future" "$A" "SELECT admin_quota_override_set('$D','idea-generator','{\"max_requests\":50}'::jsonb,false,now()+interval '1 day',now()+interval '2 days','later')"
eqv "not yet active -> policy applies" "SELECT rl_effective('idea-generator','user','$D')->>'max_requests'" 4
sql "UPDATE rate_limit_user_overrides SET starts_at=now()-interval '2 days', expires_at=now()-interval '1 day' WHERE user_id='$D'" >/dev/null
eqv "expired -> policy applies again" "SELECT rl_effective('idea-generator','user','$D')->>'max_requests'" 4
sql "UPDATE rate_limit_user_overrides SET starts_at=now()-interval '1 hour', expires_at=now()+interval '1 hour' WHERE user_id='$D'" >/dev/null
eqv "inside its window -> the override applies" "SELECT rl_effective('idea-generator','user','$D')->>'max_requests'" 50
# an all-modules override
okas "an all-modules override for Cy" "$A" "SELECT admin_quota_override_set('$C',NULL,'{\"max_requests\":9}'::jsonb,false,NULL,NULL,'all modules')"
eqv "applies to a module" "SELECT rl_effective('idea-generator','user','$C')->>'max_requests'" 9
eqv "applies to another module" "SELECT rl_effective('ai-mentor','user','$C')->>'max_requests'" 9
eqv "an override never reaches the global policy" "SELECT coalesce(rl_effective('all-ai','user','$C')->>'unlimited','no')" true
# suspension
reset
okas "admin pauses Bob's AI access for Ideas generator" "$A" "SELECT admin_quota_override_set('$B','idea-generator','{}'::jsonb,true,NULL,NULL,'investigating')"
eqv "Bob is refused there" "SELECT ($(BEGINQ idea-generator $B))::jsonb->>'dimension'" suspended
eqv "...and nothing was counted" "SELECT count(*) FROM rate_limit_windows WHERE key LIKE '%$B%'" 0
eqv "Bob can still use another module" "SELECT ($(BEGINQ ai-mentor $B))::jsonb->>'allowed'" true
okas "admin pauses everything for Di" "$A" "SELECT admin_quota_override_set('$D',NULL,'{}'::jsonb,true,NULL,NULL,'all')"
eqv "Di is refused everywhere" "SELECT ($(BEGINQ ai-mentor $D))::jsonb->>'dimension'" suspended
eqv "...even via an extra counter" "SELECT ($(BEGINQ idea-generator $D "'all-ai'"))::jsonb->>'dimension'" suspended
okas "admin restores Di" "$A" "SELECT admin_quota_override_clear('$D',NULL,'resolved')"
eqv "Di is allowed again" "SELECT ($(BEGINQ ai-mentor $D))::jsonb->>'allowed'" true
sql "INSERT INTO rate_limit_user_overrides(user_id,feature,suspended,expires_at,starts_at) VALUES ('$D','ai-mentor',true,now()-interval '1 minute',now()-interval '1 day')" >/dev/null
eqv "expired pause ignored" "SELECT ($(BEGINQ ai-mentor $D))::jsonb->>'allowed'" true

echo "== Q8 audit: who, what, before/after, why"
eqs "every admin change was recorded" "SELECT count(*)>=8 FROM rate_limit_quota_audit WHERE actor_id='$A'" t
eqs "...with a reason" "SELECT count(*) FROM rate_limit_quota_audit WHERE reason IS NULL OR reason=''" 0
eqs "a pause was recorded as a suspension" "SELECT count(*)>=1 FROM rate_limit_quota_audit WHERE action='suspended' AND target_user='$B'" t
eqs "a restore was recorded" "SELECT count(*)>=1 FROM rate_limit_quota_audit WHERE action='override_cleared' AND target_user='$D'" t
eqs "a policy change keeps before and after" "SELECT count(*)>=1 FROM rate_limit_quota_audit WHERE action='limits_set' AND old_values IS NOT NULL AND new_values IS NOT NULL" t
eqs "the platform admin log has them too" "SELECT count(*)>=1 FROM admin_audit_log WHERE action LIKE 'quota.%'" t
eqs "rejected requests carry the reason" "SELECT count(*)>=1 FROM request_events WHERE rate_limited AND metadata->>'dimension' IS NOT NULL" t

denysql "the quota history cannot be edited" "UPDATE rate_limit_quota_audit SET reason='x'" "cannot be changed"
denysql "the quota history cannot be deleted" "DELETE FROM rate_limit_quota_audit" "cannot be changed"
echo "== Q9 admin views"
reset
ALLOWED idea-generator $B >/dev/null
eqa "overview works for an admin" "$A" "SELECT (admin_quota_overview()->>'requests_today')::int >= 0" t
eqa "user search finds by name" "$A" "SELECT jsonb_array_length(admin_quota_find_users('bob'))" 1
eqa "...by id" "$A" "SELECT jsonb_array_length(admin_quota_find_users('$B'))" 1
eqa "one-letter search returns nothing" "$A" "SELECT jsonb_array_length(admin_quota_find_users('b'))" 0
eqa "the user view shows the effective limit and its origin" "$A" "SELECT admin_quota_user('$B','idea-generator')->'effective'->>'origin_max_requests'" "module policy"
eqa "a member sees only their own allowance" "$B" "SELECT jsonb_typeof(my_ai_quota('idea-generator')->'limits')" array
eqa "...with no admin settings, tokens or costs" "$B" "SELECT (my_ai_quota('idea-generator')::text ~* 'token|cost|policy|override|role') " f
eqa "my allowance shows used and limit for the hour" "$B" "SELECT (my_ai_quota('idea-generator')->'limits'->0->>'used')||'/'||(my_ai_quota('idea-generator')->'limits'->0->>'limit')" "1/4"
denya "bad feature name rejected" "$B" "SELECT my_ai_quota('Bad Name!')" "Invalid feature"

echo "== Q9b policy editor, usage report, people approaching or at their limit"
okas "admin creates a role limit for students on a module" "$A" "SELECT admin_quota_policy_save(NULL,'strategy-builder','student',20,3600,60,NULL,5,NULL,50000,NULL,4000,1000,5000,2,NULL,true,'student cap')"
eqs "it exists as a role policy" "SELECT count(*) FROM rate_limit_policies WHERE feature='strategy-builder' AND role_scope='student' AND minute_quota=5 AND max_concurrent=2" 1
eqv "a student gets the role limit" "SELECT rl_effective('strategy-builder','user','$B')->>'origin_max_requests'" "role policy"
eqv "...a mentor does not" "SELECT rl_effective('strategy-builder','user','$C')->>'origin_max_requests' <> 'role policy'" t
SPID=$(sql "SELECT id FROM rate_limit_policies WHERE feature='strategy-builder' AND role_scope='student'" | tail -1)
denya "a second one for the same feature and role is refused" "$A" "SELECT admin_quota_policy_save(NULL,'strategy-builder','student',20,3600,60,NULL,5,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,true,'again')" "already exists"
denya "the feature and role of an existing limit cannot change" "$A" "SELECT admin_quota_policy_save('$SPID','strategy-builder','mentor',20,3600,60,NULL,5,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,true,'swap')" "cannot be changed"
denya "input cap above total cap refused" "$A" "SELECT admin_quota_policy_save(NULL,'ai-mentor','mentor',20,3600,60,NULL,5,NULL,NULL,NULL,9000,NULL,5000,NULL,NULL,true,'caps')" "cannot be larger"
denya "a student cannot save a policy" "$B" "SELECT admin_quota_policy_save(NULL,'ai-mentor',NULL,20,3600,60,NULL,5,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,true,'nope')" "Only admins"
okas "admin switches that role limit off without deleting it" "$A" "SELECT admin_quota_policy_save('$SPID','strategy-builder','student',20,3600,60,NULL,5,NULL,50000,NULL,4000,1000,5000,2,NULL,false,'pause rule')"
eqv "a switched-off role limit no longer applies" "SELECT rl_effective('strategy-builder','user','$B')->>'origin_max_requests' <> 'role policy'" t
reset
sql "UPDATE rate_limit_policies SET max_requests=10, window_seconds=3600, daily_quota=5, monthly_quota=NULL, minute_quota=NULL, max_concurrent=NULL WHERE id='$PID'" >/dev/null
for i in 1 2 3 4; do ALLOWED idea-generator $B >/dev/null; done; for i in 1 2 3 4 5; do ALLOWED idea-generator $D >/dev/null; done
eqa "one person is approaching (4 of 5), one is exhausted (5 of 5)" "$A" "SELECT (admin_quota_overview()->>'approaching_people')||'/'||(admin_quota_overview()->>'exhausted_people')" "1/1"
eqa "utilization is reported" "$A" "SELECT (admin_quota_overview()->>'utilization_pct') IS NOT NULL" t
eqa "rejections are broken down by reason" "$A" "SELECT admin_quota_overview()->'rejected_by_dimension' ? 'day' OR admin_quota_overview()->>'rejected_today' = '0'" t
eqa "usage report: series, reasons and features" "$A" "SELECT jsonb_typeof(admin_quota_usage(now()-interval '1 day', now()+interval '1 hour', NULL)->'series')||jsonb_typeof(admin_quota_usage(now()-interval '1 day', now(), NULL)->'by_feature')" "arrayarray"
eqa "a 30-day report is bucketed by day" "$A" "SELECT admin_quota_usage(now()-interval '30 days', now(), NULL)->>'bucket'" day
eqa "a 24-hour report is bucketed by hour" "$A" "SELECT admin_quota_usage(now()-interval '1 day', now(), NULL)->>'bucket'" hour
denya "a bad period is refused" "$A" "SELECT admin_quota_usage(now(), now()-interval '1 day', NULL)" "valid period"
denya "a student cannot read the usage report" "$B" "SELECT admin_quota_usage(now()-interval '1 day', now(), NULL)" "Only admins"
sql "INSERT INTO request_events(kind,feature,user_id,scope,status,total_tokens,token_source) VALUES ('ai','idea-generator','$B','user','succeeded',100,'provider'),('ai','idea-generator','$B','user','succeeded',50,'estimated')" >/dev/null
eqa "provider-reported and estimated tokens are reported separately" "$A" "SELECT (SELECT (sum((x->>'tokens_provider')::int) FILTER (WHERE x->>'tokens_provider' IS NOT NULL))||'/'||(sum((x->>'tokens_estimated')::int) FILTER (WHERE x->>'tokens_estimated' IS NOT NULL)) FROM jsonb_array_elements(admin_quota_usage(now()-interval '1 day', now()+interval '1 hour', NULL)->'series') x)" "100/50"

echo "== Q10 isolation: Pitch Studio benchmarks, CIOS and scoring are not touched"
if grep -v '^[[:space:]]*--' "$MIG/20261118100000_advanced_ai_quotas.sql" | grep -qiE 'pitch_|cios|benchmark|criteria|weight'; then fail "the quota migration references Pitch/CIOS/benchmark objects"; else pass "the quota migration references no Pitch Studio, CIOS, benchmark, criteria or weight object"; fi

echo; echo "RESULT: $PASS passed, $FAIL failed"
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" 2>&1 | grep -v NOTICE
[ "$FAIL" = "0" ]
