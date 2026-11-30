#!/bin/bash
# Rate limiting + AI usage monitoring (migration 20261112100000). Everything user-facing runs AS the signed-in role (SET ROLE), so a PASS means the
# DATABASE refused, not the UI. Includes a real concurrency test: many separate database connections hit one limit at the same instant.
# People: A admin, B ordinary member, C another member. Service-role calls use SET ROLE service_role (what the edge functions use).
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"
BASE="${TEST_DB:-msgtest}"
DB="${BASE}_rl"
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}" 2>&1 | grep -v NOTICE
A=97000000-0000-0000-0000-00000000000a; B=97000000-0000-0000-0000-00000000000b; C=97000000-0000-0000-0000-00000000000c
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
svc() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE service_role; $1" 2>&1 | grep -v "^SET$"; }
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
pass() { echo "PASS  $1"; PASS=$((PASS+1)); }
fail() { echo "FAIL  $1"; FAIL=$((FAIL+1)); }
eqs() { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then pass "$1 (=$out)"; else fail "$1  expected '$3' got '$out'"; fi; }
eqv() { local out; out=$(svc "$2" | tail -1); if [ "$out" = "$3" ]; then pass "$1 (=$out)"; else fail "$1  expected '$3' got '$out'"; fi; }
eqa() { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then pass "$1 (=$out)"; else fail "$1  expected '$4' got '$out'"; fi; }
denya() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "$4"; then pass "$1  (blocked: $4)"; else fail "$1  expected '$4' -> $out"; fi; }
denysvc() { local out; out=$(svc "$2"); if echo "$out" | grep -qi "$3"; then pass "$1  (blocked: $3)"; else fail "$1  expected '$3' -> $out"; fi; }
okadmin() { local out; out=$(as "$A" "$2"); if echo "$out" | grep -qi "error"; then fail "$1 -> $out"; else pass "$1"; fi; }

for pass_n in 1 2; do echo "== migration (pass $pass_n)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261112100000_rate_limiting_ai_monitoring.sql" 2>&1 | grep -iv "notice\|^$" || true; done
sql "TRUNCATE public.user_roles; TRUNCATE auth.users CASCADE;
 INSERT INTO auth.users(id,email) VALUES ('$A','a@x.io'),('$B','b@x.io'),('$C','c@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$A','Ann Admin','annadmin'),('$B','Bob','bobmember'),('$C','Cy','cymember');
 INSERT INTO public.user_roles(user_id,role) VALUES ('$A','admin'),('$B','student'),('$C','student');" >/dev/null
begin() { local u="NULL::uuid" h="NULL"; [ -n "$3" ] && u="'$3'::uuid"; [ -n "$4" ] && h="'$4'"; svc "SELECT rl_begin('$1','${2:-user}', $u, $h, 'test', '{}', NULL, 'ai')"; }
allowed() { echo "$1" | grep -o '"allowed": [a-z]*' | head -1 | awk '{print $2}'; }
rid() { echo "$1" | grep -o '"request_id": "[^"]*"' | head -1 | cut -d'"' -f4; }

echo "== E1 limits, 429 decisions and retry timing"
sql "INSERT INTO rate_limit_policies(name,feature,scope,max_requests,window_seconds) VALUES ('t1','t-basic','user',3,3600)" >/dev/null
n=0; for i in 1 2 3; do r=$(begin t-basic user $B); [ "$(allowed "$r")" = "true" ] && n=$((n+1)); done
[ $n = 3 ] && pass "3 requests inside a limit of 3 are allowed" || fail "allowed $n of 3"
r=$(begin t-basic user $B); [ "$(allowed "$r")" = "false" ] && pass "the 4th request is refused" || fail "4th allowed: $r"
ra=$(echo "$r" | grep -o '"retry_after_seconds": [0-9]*' | awk '{print $2}'); { [ -n "$ra" ] && [ "$ra" -ge 1 ] && [ "$ra" -le 3600 ]; } && pass "retry time is between 1 and 3600 s (=$ra)" || fail "retry '$ra'"
r2=$(begin t-basic user $C); [ "$(allowed "$r2")" = "true" ] && pass "another person is not affected" || fail "other user blocked"
eqs "the refusal is recorded as rate_limited" "SELECT count(*) FROM request_events WHERE feature='t-basic' AND status='rate_limited' AND rate_limited AND user_id='$B'" 1
eqs "refused requests did not use up the counter" "SELECT count FROM rate_limit_windows WHERE key LIKE 't-basic|user|$B|w' LIMIT 1" 3
eqs "allowed requests are recorded as started" "SELECT count(*) FROM request_events WHERE feature='t-basic' AND status='started' AND user_id='$B'" 3

echo "== E2 concurrency: 40 parallel connections, limit 10"
sql "INSERT INTO rate_limit_policies(name,feature,scope,max_requests,window_seconds) VALUES ('t2','t-conc','user',10,3600)" >/dev/null
seq 1 40 | xargs -P 20 -I% $PSQL -d "$DB" -At -c "SET ROLE service_role; SELECT (rl_begin('t-conc','user','$B',NULL,'c','{}',NULL,'ai')->>'allowed')" 2>/dev/null | grep -c true > /tmp/rl_conc_allowed.txt
got=$(cat /tmp/rl_conc_allowed.txt); [ "$got" = "10" ] && pass "exactly 10 of 40 simultaneous requests were allowed" || fail "allowed $got of 40 (expected exactly 10)"
eqs "40 events recorded, 30 limited" "SELECT count(*) FILTER (WHERE rate_limited)::text || '/' || count(*) FROM request_events WHERE feature='t-conc'" "30/40"

echo "== E3 several counters, quotas, burst, scope"
sql "INSERT INTO rate_limit_policies(name,feature,scope,max_requests,window_seconds) VALUES ('t3a','t-main','user',100,3600),('t3b','t-extra','user',1,3600)" >/dev/null
begin t-extra user $C >/dev/null
r=$(svc "SELECT rl_begin('t-main','user','$C',NULL,'x','{t-extra}',NULL,'ai')"); [ "$(allowed "$r")" = "false" ] && pass "refused when an extra counter is full" || fail "extra counter ignored: $r"
eqs "the main counter was not consumed by that refusal" "SELECT coalesce((SELECT count FROM rate_limit_windows WHERE key LIKE 't-main|user|$C|w'),0)" 0
sql "INSERT INTO rate_limit_policies(name,feature,scope,max_requests,window_seconds,daily_quota) VALUES ('t3c','t-daily','user',100,3600,2)" >/dev/null
for i in 1 2; do begin t-daily user $B >/dev/null; done
r=$(begin t-daily user $B); [ "$(allowed "$r")" = "false" ] && pass "the daily quota stops the 3rd request" || fail "daily quota ignored"
ra=$(echo "$r" | grep -o '"retry_after_seconds": [0-9]*' | awk '{print $2}'); [ "${ra:-0}" -ge 1 ] && [ "${ra:-0}" -le 86400 ] && pass "daily retry time is within a day (=$ra)" || fail "daily retry '$ra'"
sql "INSERT INTO rate_limit_policies(name,feature,scope,max_requests,window_seconds,burst_limit) VALUES ('t3d','t-burst','user',100,3600,2)" >/dev/null
for i in 1 2; do begin t-burst user $B >/dev/null; done
r=$(begin t-burst user $B); [ "$(allowed "$r")" = "false" ] && pass "the burst limit stops a rapid 3rd request" || fail "burst ignored"
sql "INSERT INTO rate_limit_policies(name,feature,scope,max_requests,window_seconds) VALUES ('t3e','t-ip','ip',2,3600)" >/dev/null
for i in 1 2; do begin t-ip ip "" aaaaaaaa11111111 >/dev/null; done
r=$(svc "SELECT rl_begin('t-ip','ip',NULL,'aaaaaaaa11111111','x','{}',NULL,'ai')"); [ "$(allowed "$r")" = "false" ] && pass "a network address is limited" || fail "ip limit ignored"
r=$(svc "SELECT rl_begin('t-ip','ip',NULL,'bbbbbbbb22222222','x','{}',NULL,'ai')"); [ "$(allowed "$r")" = "true" ] && pass "a different network address is not blocked" || fail "other network blocked"
sql "INSERT INTO rate_limit_policies(name,feature,scope,max_requests,window_seconds) VALUES ('t3f','t-share','user',2,3600)" >/dev/null
for u in $B $C; do for i in 1 2; do begin t-share user $u >/dev/null; done; done
r=$(begin t-share user $B); [ "$(allowed "$r")" = "false" ] && pass "each person has their own counter even from one network" || fail "?"
denysvc "a per-person limit needs a person" "SELECT rl_begin('t-basic','user',NULL,NULL,'x','{}',NULL,'ai')" "user is required"
denysvc "a per-network limit needs a network key" "SELECT rl_begin('t-ip','ip',NULL,'abc','x','{}',NULL,'ai')" "network key"
denysvc "a bad feature id is refused" "SELECT rl_begin('Bad Feature!','user','$B',NULL,'x','{}',NULL,'ai')" "Invalid feature"

echo "== E4 window expiry"
sql "INSERT INTO rate_limit_policies(name,feature,scope,max_requests,window_seconds) VALUES ('t4','t-exp','user',1,10)" >/dev/null
begin t-exp user $B >/dev/null; r=$(begin t-exp user $B); [ "$(allowed "$r")" = "false" ] && pass "second request in the window refused" || fail "no refusal"
sleep 11; r=$(begin t-exp user $B); [ "$(allowed "$r")" = "true" ] && pass "allowed again once the window has passed" || fail "still blocked after the window: $r"

echo "== E5 safe defaults when policy is missing or disabled"
r=$(begin ai-chat user $B); [ "$(allowed "$r")" = "true" ] && pass "a seeded policy applies" || fail "seeded policy"
ACP=$(sql "SELECT id FROM rate_limit_policies WHERE feature='ai-chat' AND scope='user'" | tail -1)
denya "turning a policy off without confirming is refused" "$A" "SELECT admin_upsert_rate_policy('$ACP','ai-chat','user',NULL,90,3600,12,500,NULL,false,'test disable')" "confirmation_required"
okadmin "an admin can disable the ai-chat policy (confirmed)" "SELECT admin_upsert_rate_policy('$ACP','ai-chat','user',NULL,90,3600,12,500,NULL,false,'test disable',true)"
n=0; for i in $(seq 1 16); do r=$(begin ai-chat user $C); [ "$(allowed "$r")" = "true" ] && n=$((n+1)); done
[ "$n" = "12" ] && pass "with the policy off, the built-in burst limit still applies (12 of 16 allowed)" || fail "disabled policy let $n through (expected 12)"
r=$(begin brand-new-feature user $B); [ "$(allowed "$r")" = "true" ] && pass "an unknown feature gets the generic limit, not none" || fail "unknown feature"
eqs "unknown feature limit is recorded (generic 20/h)" "SELECT limit_max FROM request_events WHERE feature='brand-new-feature' LIMIT 1" 20
eqs "a signed-out network gets a tighter built-in limit than a person" "SELECT max_requests FROM rl_resolve('idea-generator','ip',NULL)" 6

echo "== E6 who can touch what"
denya "a member cannot read the counters" "$B" "SELECT * FROM rate_limit_windows" "permission denied"
denya "a member cannot change a counter" "$B" "UPDATE rate_limit_windows SET count=0" "permission denied"
denya "a member cannot change a policy directly" "$B" "UPDATE rate_limit_policies SET max_requests=100000" "permission denied"
denya "a member cannot write a usage event" "$B" "INSERT INTO request_events(feature,input_tokens) VALUES ('x',1)" "permission denied"
denya "a member cannot read request events" "$B" "SELECT * FROM request_events" "permission denied"
denya "a member cannot read pricing" "$B" "SELECT * FROM ai_model_pricing" "permission denied"
denya "a member cannot call rl_begin" "$B" "SELECT rl_begin('ai-chat','user','$B',NULL,'x','{}',NULL,'ai')" "permission denied"
denya "a member cannot call rl_finish" "$B" "SELECT rl_finish(gen_random_uuid(),'succeeded')" "permission denied"
denya "a member cannot call rl_provider_call" "$B" "SELECT rl_provider_call(gen_random_uuid(),'p','m','succeeded',now(),1)" "permission denied"
for f in "admin_rl_overview()" "admin_ai_overview()" "admin_request_log()" "admin_list_rate_policies()" "admin_list_model_pricing()"; do denya "a member cannot run $f" "$B" "SELECT $f" "Only admins"; done
denya "a member cannot change a policy through the function" "$B" "SELECT admin_upsert_rate_policy(NULL,'x-feat','user',NULL,5,60,NULL,NULL,NULL,true,'because')" "Only admins"
denya "a member cannot purge" "$B" "SELECT admin_purge_request_events(30,'because')" "Only admins"
denya "a member cannot read a request" "$B" "SELECT admin_request_detail(gen_random_uuid())" "Only admins"
out=$(anon "SELECT admin_rl_overview()"); echo "$out" | grep -qi "permission denied\|error" && pass "a signed-out caller cannot run admin functions" || fail "anon: $out"
out=$(anon "SELECT rl_begin('ai-chat','user','$B',NULL,'x','{}',NULL,'ai')"); echo "$out" | grep -qi "permission denied" && pass "a signed-out caller cannot call rl_begin" || fail "anon rl_begin: $out"
denya "an admin cannot edit counters directly either" "$A" "UPDATE rate_limit_windows SET count=0" "permission denied"
denya "the policy history cannot be rewritten (even by the table owner)" "$A" "DELETE FROM rate_limit_policy_audit" "permission denied"
denyx() { local out; out=$(sql "$2"); if echo "$out" | grep -qi "$3"; then pass "$1  (blocked: $3)"; else fail "$1 -> $out"; fi; }
denyx "history is append-only for everyone" "UPDATE rate_limit_policy_audit SET reason='x'" "cannot be changed"
denyx "history rows cannot be deleted" "DELETE FROM rate_limit_policy_audit" "cannot be changed"

echo "== E7 policy editing: validation, confirmation, audit"
P=$(sql "SELECT id FROM rate_limit_policies WHERE feature='pitch-feedback' AND scope='user'" | tail -1)
denya "a limit of 0 is refused" "$A" "SELECT admin_upsert_rate_policy('$P','pitch-feedback','user',NULL,0,3600,NULL,NULL,NULL,true,'why')" "between 1 and 100000"
denya "a window below 10 s is refused" "$A" "SELECT admin_upsert_rate_policy('$P','pitch-feedback','user',NULL,10,5,NULL,NULL,NULL,true,'why')" "between 10 seconds"
denya "a burst above the maximum is refused" "$A" "SELECT admin_upsert_rate_policy('$P','pitch-feedback','user',NULL,10,3600,11,NULL,NULL,true,'why')" "burst limit"
denya "a monthly quota below the daily quota is refused" "$A" "SELECT admin_upsert_rate_policy('$P','pitch-feedback','user',NULL,10,3600,NULL,50,10,true,'why')" "monthly quota"
denya "a reason is required" "$A" "SELECT admin_upsert_rate_policy('$P','pitch-feedback','user',NULL,10,3600,NULL,NULL,NULL,true,'')" "reason"
denya "feature and scope cannot be changed" "$A" "SELECT admin_upsert_rate_policy('$P','strategy-builder','user',NULL,10,3600,NULL,NULL,NULL,true,'why')" "cannot be changed"
denya "doubling the rate needs confirmation" "$A" "SELECT admin_upsert_rate_policy('$P','pitch-feedback','user',NULL,100,3600,NULL,NULL,NULL,true,'why')" "confirmation_required"
denya "removing the daily quota needs confirmation" "$A" "SELECT admin_upsert_rate_policy('$P','pitch-feedback','user',NULL,20,3600,4,NULL,NULL,true,'why')" "confirmation_required"
eqs "nothing changed by the refused edits" "SELECT max_requests FROM rate_limit_policies WHERE id='$P'" 20
okadmin "a tightening edit needs no confirmation" "SELECT admin_upsert_rate_policy('$P','pitch-feedback','user',NULL,15,3600,4,100,NULL,true,'tighten for the launch')"
eqs "the edit took effect" "SELECT max_requests FROM rate_limit_policies WHERE id='$P'" 15
eqs "who changed it is recorded" "SELECT updated_by FROM rate_limit_policies WHERE id='$P'" "$A"
eqs "the history keeps old and new values and the reason" "SELECT (old_values->>'max_requests') || '>' || (new_values->>'max_requests') || ' ' || reason FROM rate_limit_policy_audit WHERE policy_id='$P' AND action='update'" "20>15 tighten for the launch"
eqs "the edit is in the admin audit log" "SELECT count(*) FROM admin_audit_log WHERE action='rate_policy.update' AND target_id='$P'" 1
okadmin "a new policy can be created" "SELECT admin_upsert_rate_policy(NULL,'new-feature','user',NULL,5,60,NULL,NULL,NULL,true,'new endpoint')"
denya "a duplicate policy is refused" "$A" "SELECT admin_upsert_rate_policy(NULL,'new-feature','user',NULL,5,60,NULL,NULL,NULL,true,'again')" "already exists"
denya "a policy cannot be created switched off" "$A" "SELECT admin_upsert_rate_policy(NULL,'off-feature','user',NULL,5,60,NULL,NULL,NULL,false,'testing it')" "enabled"
r=$(begin new-feature user $B); eqs "a new policy takes effect on the next request" "SELECT limit_max FROM request_events WHERE id='$(rid "$r")'" 5
okadmin "history can be read by an admin" "SELECT admin_policy_history('$P')"
eqa "history lists the update newest first" "$A" "SELECT admin_policy_history('$P')->0->>'action'" "update"

echo "== E8 telemetry: one record per request, exact tokens, honest cost"
sql "INSERT INTO rate_limit_policies(name,feature,scope,max_requests,window_seconds) VALUES ('tele','tele','user',1000,3600)" >/dev/null
r=$(begin tele user $B); R=$(rid "$r")
eqv "finishing records success once" "SELECT rl_finish('$R','succeeded')" "t"
eqv "finishing again changes nothing" "SELECT rl_finish('$R','failed','late')" "f"
eqs "the request kept its first outcome" "SELECT status FROM request_events WHERE id='$R'" "succeeded"
eqs "a duration was recorded" "SELECT (duration_ms IS NOT NULL)::text FROM request_events WHERE id='$R'" "true"
r=$(begin tele user $B); R=$(rid "$r")
eqv "a provider call without token data is saved" "SELECT (rl_provider_call('$R','lovable','google/gemini-test','succeeded',now(),120) IS NOT NULL)" "t"
svc "SELECT rl_finish('$R','succeeded')" >/dev/null
eqs "missing token data stays unknown (NULL), never 0" "SELECT coalesce(input_tokens::text,'null') || '/' || coalesce(token_source,'null') || '/' || coalesce(estimated_cost::text,'null') FROM request_events WHERE id='$R'" "null/null/null"
r=$(begin tele user $B); R=$(rid "$r")
svc "SELECT rl_provider_call('$R','lovable','google/gemini-test','succeeded',now(),200,1000,500,0,'provider','prov-req-1')" >/dev/null
svc "SELECT rl_finish('$R','succeeded')" >/dev/null
eqs "provider-reported tokens are stored as given" "SELECT input_tokens||'/'||output_tokens||'/'||total_tokens||'/'||token_source FROM request_events WHERE id='$R'" "1000/500/1500/provider"
eqs "no price on record means cost is unavailable, not 0" "SELECT coalesce(estimated_cost::text,'null') FROM request_events WHERE id='$R'" "null"
okadmin "an admin can record a verified price" "SELECT admin_upsert_model_pricing('lovable','google/gemini-test','USD',0.30,2.50,NULL,now()-interval '1 hour','https://example.test/pricing',now(),'initial price')"
denya "a price needs a source" "$A" "SELECT admin_upsert_model_pricing('lovable','m2','USD',1,1,NULL,now(),'',now(),'why')" "where you read it"
r=$(begin tele user $B); R=$(rid "$r")
svc "SELECT rl_provider_call('$R','lovable','google/gemini-test','succeeded',now(),200,1000,500,0,'provider')" >/dev/null; svc "SELECT rl_finish('$R','succeeded')" >/dev/null
eqs "cost = 1000*0.30/1M + 500*2.50/1M = 0.00155" "SELECT estimated_cost::text||' '||cost_currency FROM request_events WHERE id='$R'" "0.00155000 USD"
r=$(begin tele user $B); R=$(rid "$r")
svc "SELECT rl_provider_call('$R','lovable','google/gemini-test','succeeded',now(),200,1000,500,0,'estimated')" >/dev/null; svc "SELECT rl_finish('$R','succeeded')" >/dev/null
eqs "estimated tokens are labelled estimated and get no cost" "SELECT token_source||'/'||coalesce(estimated_cost::text,'null') FROM request_events WHERE id='$R'" "estimated/null"
r=$(begin tele user $B); R=$(rid "$r")
svc "SELECT rl_provider_call('$R','lovable','google/gemini-unpriced','succeeded',now(),200,1000,500,0,'provider')" >/dev/null; svc "SELECT rl_finish('$R','succeeded')" >/dev/null
eqs "a model with no price has no cost" "SELECT coalesce(estimated_cost::text,'null') FROM request_events WHERE id='$R'" "null"
R_OLD=$(sql "SELECT id FROM request_events WHERE estimated_cost IS NOT NULL ORDER BY created_at LIMIT 1" | tail -1)
okadmin "a new price can follow" "SELECT admin_upsert_model_pricing('lovable','google/gemini-test','USD',0.60,5.00,NULL,now()+interval '1 second','https://example.test/pricing-2',now(),'price change')"
eqs "the earlier request keeps the cost it had" "SELECT estimated_cost::text FROM request_events WHERE id='$R_OLD'" "0.00155000"
eqs "the old price was closed, not overwritten" "SELECT count(*) FROM ai_model_pricing WHERE model='google/gemini-test' AND effective_to IS NOT NULL" 1
sleep 2; r=$(begin tele user $B); R=$(rid "$r")
svc "SELECT rl_provider_call('$R','lovable','google/gemini-test','succeeded',now(),200,1000,500,0,'provider')" >/dev/null; svc "SELECT rl_finish('$R','succeeded')" >/dev/null
eqs "a request after the change uses the new price (0.0031)" "SELECT estimated_cost::text FROM request_events WHERE id='$R'" "0.00310000"
r=$(begin tele user $B); R=$(rid "$r")
svc "SELECT rl_provider_call('$R','lovable','google/gemini-test','succeeded',now(),200,1000,500,0,'provider')" >/dev/null
svc "SELECT rl_finish('$R','succeeded')" >/dev/null
svc "SELECT rl_provider_call('$R','google','text-embedding-004','succeeded',now(),40)" >/dev/null
eqs "a call added after the request finished is folded into its totals" "SELECT provider_call_count||'/'||input_tokens||'/'||cost_partial::text FROM request_events WHERE id='$R'" "2/1000/true"
eqs "cost covers the priced call and is flagged partial because another call had no usage" "SELECT (estimated_cost IS NOT NULL)::text FROM request_events WHERE id='$R'" "true"
eqs "the request duration was not rewritten by the late call" "SELECT (completed_at <= now() AND duration_ms < 60000)::text FROM request_events WHERE id='$R'" "true"
r=$(begin tele user $B); R=$(rid "$r")
svc "SELECT rl_provider_call('$R','lovable','google/gemini-test','succeeded',now(),200,1000,500,0,'provider')" >/dev/null; svc "SELECT rl_finish('$R','succeeded')" >/dev/null
eqs "a fully priced request is not partial" "SELECT cost_partial::text FROM request_events WHERE id='$R'" "false"
r=$(begin tele user $B); R=$(rid "$r")
svc "SELECT rl_provider_call('$R','lovable','google/gemini-test','failed',now(),50,NULL,NULL,NULL,NULL,NULL,'timeout')" >/dev/null
svc "SELECT rl_provider_call('$R','lovable','google/gemini-test','succeeded',now(),200,100,50,0,'provider')" >/dev/null
svc "SELECT rl_finish('$R','succeeded')" >/dev/null
eqs "a retry is two provider calls but ONE logical request" "SELECT provider_call_count||'/'||(SELECT count(*) FROM request_events WHERE id='$R') FROM request_events WHERE id='$R'" "2/1"
r=$(begin tele user $B); R=$(rid "$r")
svc "SELECT rl_provider_call('$R','lovable','google/gemini-test','failed',now(),80,NULL,NULL,NULL,NULL,NULL,'provider_error')" >/dev/null
svc "SELECT rl_finish('$R','failed','provider_error')" >/dev/null
eqs "a provider failure is a failed request, not a rate limit" "SELECT status||'/'||rate_limited::text||'/'||error_category FROM request_events WHERE id='$R'" "failed/false/provider_error"
r=$(begin tele user $B); R=$(rid "$r")
svc "SELECT rl_finish('$R','cancelled','client_cancelled')" >/dev/null
eqs "a cancelled request is recorded as cancelled" "SELECT status FROM request_events WHERE id='$R'" "cancelled"
r=$(begin tele user $B); R=$(rid "$r")
svc "SELECT rl_finish('$R','succeeded',NULL,'{\"prompt\":\"my secret idea\",\"authorization\":\"Bearer abc\",\"stream\":true,\"module\":\"mentor\"}')" >/dev/null
eqs "prompt and credential keys never reach the log; safe keys do" "SELECT (metadata ? 'prompt')::text||'/'||(metadata ? 'authorization')::text||'/'||(metadata->>'module') FROM request_events WHERE id='$R'" "false/false/mentor"
denysvc "negative tokens are refused" "SELECT rl_provider_call('$R','p','m','succeeded',now(),1,-5,1,0,'provider')" "cannot be negative"
sql "UPDATE request_events SET status='started', completed_at=NULL WHERE id='$R'" >/dev/null
denysvc "an invalid terminal status is refused" "SELECT rl_finish('$R','banana')" "Invalid status"

echo "== E9 dashboard numbers match known requests"
sql "TRUNCATE request_events CASCADE" >/dev/null
sql "INSERT INTO rate_limit_policies(name,feature,scope,max_requests,window_seconds) VALUES ('t9','t-dash','user',3,3600) ON CONFLICT DO NOTHING" >/dev/null
sql "INSERT INTO ai_model_pricing(provider,model,input_per_million,output_per_million,effective_from,source,verified_at) VALUES ('lovable','dash-model',1,2,now()-interval '1 day','test source',now()) ON CONFLICT DO NOTHING" >/dev/null
for i in 1 2 3; do r=$(begin t-dash user $B); R=$(rid "$r"); svc "SELECT rl_provider_call('$R','lovable','dash-model','succeeded',now(),100,1000,200,0,'provider')" >/dev/null; svc "SELECT rl_finish('$R','succeeded')" >/dev/null; done
r=$(begin t-dash user $B)   # 4th: rate limited
r=$(svc "SELECT rl_begin('ai-mentor','user','$C',NULL,'x','{}',NULL,'ai')"); R=$(rid "$r"); svc "SELECT rl_provider_call('$R','lovable','dash-model','failed',now(),90,NULL,NULL,NULL,NULL,NULL,'provider_error')" >/dev/null; svc "SELECT rl_finish('$R','failed','provider_error')" >/dev/null
r=$(svc "SELECT rl_begin('mentor-meeting','user','$C',NULL,'book','{}',NULL,'api')"); R=$(rid "$r"); svc "SELECT rl_finish('$R','succeeded')" >/dev/null
O=$(as "$A" "SELECT admin_ai_overview(now()-interval '1 day', now()+interval '1 hour')" | tail -1)
j() { echo "$O" | python3 -c "import sys,json; d=json.load(sys.stdin); print(eval(sys.argv[1]))" "$1"; }
[ "$(j "d['totals']['recorded']")" = "5" ] && pass "AI overview: 5 AI requests (the API request is not counted)" || fail "recorded $(j "d['totals']['recorded']")"
[ "$(j "d['totals']['succeeded']")" = "3" ] && [ "$(j "d['totals']['failed']")" = "1" ] && [ "$(j "d['totals']['rate_limited']")" = "1" ] && pass "AI overview: 3 succeeded, 1 failed, 1 rate limited" || fail "split wrong"
[ "$(j "d['totals']['success_rate']")" = "75.0" ] && pass "success rate = 3 / (3+1) = 75% (rate-limited is not a provider failure)" || fail "rate $(j "d['totals']['success_rate']")"
[ "$(j "d['totals']['provider_input_tokens']")" = "3000" ] && [ "$(j "d['totals']['provider_output_tokens']")" = "600" ] && pass "provider tokens add up (3000 in, 600 out)" || fail "tokens"
[ "$(j "round(float(d['totals']['estimated_cost']),6)")" = "0.0042" ] && pass "estimated cost = 3 x (1000x1 + 200x2)/1M = 0.0042" || fail "cost $(j "d['totals']['estimated_cost']")"
[ "$(j "d['totals']['requests_without_tokens']")" = "1" ] && pass "the failed request is counted as 'no token data', not 0 tokens" || fail "no-token count"
[ "$(j "[x for x in d['by_feature'] if x['feature']=='t-dash'][0]['requests']")" = "4" ] && pass "per-feature table: t-dash has 4 requests" || fail "by feature"
O2=$(as "$A" "SELECT admin_rl_overview(now()-interval '1 day', now()+interval '1 hour')" | tail -1)
j2() { echo "$O2" | python3 -c "import sys,json; d=json.load(sys.stdin); print(eval(sys.argv[1]))" "$1"; }
[ "$(j2 "d['totals']['total']")" = "6" ] && [ "$(j2 "d['totals']['rate_limited']")" = "1" ] && [ "$(j2 "d['totals']['allowed']")" = "5" ] && [ "$(j2 "d['totals']['unique_users']")" = "2" ] && pass "rate-limit overview: 6 total, 5 allowed, 1 limited, 2 users (includes the API request)" || fail "rl totals $(j2 "d['totals']")"
[ "$(j2 "len(d['recent_violations'])")" = "1" ] && pass "one recent violation listed" || fail "violations"
[ "$(j2 "d['recent_violations'][0]['user']['name']")" = "Bob" ] && pass "violation names the person, with no email" || fail "violation user"
L=$(as "$A" "SELECT admin_request_log(now()-interval '1 day', now()+interval '1 hour', NULL, NULL, NULL, 'failed', NULL, NULL, 10, 0)" | tail -1)
[ "$(echo "$L" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d['total'], len(d['rows']))")" = "1 1" ] && pass "request log filters by status" || fail "log filter: $L"
L=$(as "$A" "SELECT admin_request_log(now()-interval '1 day', now()+interval '1 hour', NULL, NULL, NULL, NULL, NULL, NULL, 2, 0)" | tail -1)
[ "$(echo "$L" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d['total'], len(d['rows']))")" = "6 2" ] && pass "request log pages (total 6, 2 returned)" || fail "log page"
echo "$L" | grep -qi "email\|authorization\|prompt" && fail "request log leaks sensitive keys" || pass "request log carries no email, credential or prompt fields"
D=$(as "$A" "SELECT admin_request_detail('$R')" | tail -1); echo "$D" | grep -q "provider_calls" && pass "request detail includes provider calls" || fail "detail"
denya "a range over 92 days is refused" "$A" "SELECT admin_ai_overview(now()-interval '200 days', now())" "92 days"
denya "an inverted range is refused" "$A" "SELECT admin_rl_overview(now(), now()-interval '1 day')" "before its end"
eqa "an empty period reports zero requests, with telemetry still known to exist" "$A" "SELECT (admin_ai_overview(now()-interval '300 days', now()-interval '299 days'))->'totals'->>'recorded'" "0"
echo "== E10 retention"
denya "retention below 7 days is refused" "$A" "SELECT admin_purge_request_events(1,'cleanup')" "between 7 and 3650"
sql "UPDATE request_events SET created_at = now() - interval '200 days' WHERE feature='mentor-meeting'" >/dev/null
okadmin "an admin can purge old history" "SELECT admin_purge_request_events(100,'retention clean-up')"
eqs "only the old row was deleted" "SELECT count(*) FROM request_events" 5
eqs "the purge is in the audit log" "SELECT count(*) FROM admin_audit_log WHERE action='request_events.purge'" 1

echo; echo "RATE LIMITING + AI MONITORING: $PASS passed, $FAIL failed"
[ "$FAIL" = "0" ]
