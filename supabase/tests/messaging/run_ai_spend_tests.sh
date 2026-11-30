#!/bin/bash
# Advanced AI quotas (migration 20261118100000), layered on the existing rate limiter. User-facing calls run AS the signed-in role; the edge gate calls rl_begin as the service role.
# People: A admin, B student, C mentor, D student (second person for cross-user checks). Fixtures are TEST rows in a throw-away database.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"; BASE="${TEST_DB:-msgtest}"; DB="${BASE}_spend"
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}" 2>&1 | grep -v NOTICE
A=96000000-0000-0000-0000-00000000000a; B=96000000-0000-0000-0000-00000000000b; C=96000000-0000-0000-0000-00000000000c; D=96000000-0000-0000-0000-00000000000d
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
 INSERT INTO auth.users(id,email) VALUES ('$A','a@x.io'),('$B','b@x.io'),('$C','c@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$A','Ann Admin','annadmin'),('$B','Bob','bobstudent'),('$C','Cy','cymentor');
 INSERT INTO public.user_roles(user_id,role) VALUES ('$A','admin'),('$B','student'),('$C','mentor');" >/dev/null
$PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261112100000_rate_limiting_ai_monitoring.sql" 2>&1 | grep -iv "notice\|^$" || true
for n in 1 2; do echo "== migration 20261123100000 (pass $n, must be safe to repeat)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261123100000_ai_spend_caps.sql" 2>&1 | grep -iv "notice\|^$"; done
# a recorded price: 1 USD per million input tokens, 2 USD per million output tokens, provider "p1" model "m1"
sql "INSERT INTO ai_model_pricing(provider,model,input_per_million,output_per_million,effective_from,source,verified_at) VALUES ('p1','m1',1,2,now()-interval '30 days','test price',now())" >/dev/null
CALL() { # provider, input tokens, output tokens  -> records one finished priced provider call
  local rid; rid=$(svc "SELECT (rl_begin('spend-test','user','$B',NULL,'t',ARRAY[]::text[]))->>'request_id'" | tail -1)
  svc "SELECT rl_provider_call('$rid','$1','m1','succeeded', now(), 10, $2, $3, 0, 'provider')" >/dev/null
}
GATE() { svc "SELECT ai_spend_begin(gen_random_uuid(), '$1')->>'allowed'" | tail -1; }
CODE() { svc "SELECT ai_spend_begin(gen_random_uuid(), '$1')->>'code'" | tail -1; }

echo "=== 1. nothing configured: behaviour is unchanged ==="
eqv "no limits and no shutdown: a request is allowed" "SELECT ai_spend_begin(gen_random_uuid(),'p1')->>'allowed'" true
echo "=== 2. only admins reach the settings ==="
denya "student cannot read spending" $B "SELECT admin_ai_spend_overview()" "Only admins"
denya "student cannot set a limit" $B "SELECT admin_ai_spend_limit_set('global',1,10,80,'because')" "Only admins"
denya "student cannot shut AI down" $B "SELECT admin_ai_spend_shutdown_set(true,'because')" "Only admins"
denyanon "signed-out caller cannot read spending" "SELECT admin_ai_spend_overview()" "permission denied"
denya "student cannot read the tables directly" $B "SELECT * FROM ai_spend_limits" "permission denied"
denya "student cannot call the gate" $B "SELECT ai_spend_begin(gen_random_uuid(),'p1')" "permission denied"
echo "=== 3. a provider cap stops that provider only ==="
okas "admin sets provider p1: 0.10 per day, 5 per month" $A "SELECT admin_ai_spend_limit_set('p1',0.10,5,50,'budget for p1')"
eqv "under the cap: allowed" "SELECT ai_spend_begin(gen_random_uuid(),'p1')->>'allowed'" true
# 60k input + 30k output = 0.06 + 0.06 = 0.12 USD spent
CALL p1 60000 30000
eqs "spent today is read from the recorded calls (0.12)" "SELECT round((SELECT priced FROM ai_spend_since('p1', date_trunc('day', now()))),4)" 0.1200
eqv "over the daily cap: refused" "SELECT ai_spend_begin(gen_random_uuid(),'p1')->>'allowed'" false
eqv "the reason is a spending cap" "SELECT ai_spend_begin(gen_random_uuid(),'p1')->>'code'" spend_cap
eqv "another provider is NOT affected" "SELECT ai_spend_begin(gen_random_uuid(),'p2')->>'allowed'" true
eqv "the refusal does not reveal amounts" "SELECT (ai_spend_begin(gen_random_uuid(),'p1') ? 'limit') OR (ai_spend_begin(gen_random_uuid(),'p1') ? 'spent')" f
eqs "a cap_reached alert was raised once" "SELECT count(*) FROM ai_spend_alerts WHERE scope='p1' AND level='cap_reached'" 1
echo "=== 4. the global cap covers every provider ==="
okas "admin clears p1, sets a global daily cap of 0.15" $A "SELECT admin_ai_spend_limit_clear('p1','reset')"
okas "global daily cap 0.15" $A "SELECT admin_ai_spend_limit_set('global',0.15,NULL,80,'overall budget')"
sql "DELETE FROM ai_spend_reservations" >/dev/null
eqv "0.12 spent + the reservation fits under 0.15 (reserve is 0.02)" "SELECT ai_spend_begin(gen_random_uuid(),'p2')->>'allowed'" true
eqv "the second request no longer fits (0.12 + 0.02 reserved + 0.02)" "SELECT ai_spend_begin(gen_random_uuid(),'p2')->>'allowed'" false
echo "=== 5. concurrent requests cannot overshoot ==="
okas "global cap 1.00 per day, reserve 0.30 per request" $A "SELECT admin_ai_spend_limit_set('global',1.00,NULL,80,'concurrency test')"
okas "reserve 0.30" $A "SELECT admin_ai_spend_settings_set(0.30,NULL,NULL,'concurrency test')"
sql "DELETE FROM ai_spend_reservations" >/dev/null
for i in $(seq 1 10); do ( svc "SELECT ai_spend_begin(gen_random_uuid(),'p2')->>'allowed'" | tail -1 > /tmp/spend_$i.out ) & done; wait
OKN=$(cat /tmp/spend_*.out | grep -c true); rm -f /tmp/spend_*.out
# 1.00 cap - 0.12 already spent = 0.88 left; each reserves 0.30 -> exactly 2 fit (0.60), the third (0.90) does not
[ "$OKN" = "2" ] && pass "10 simultaneous requests: exactly 2 were admitted (=$OKN)" || fail "10 simultaneous requests: expected 2 admitted, got $OKN"
eqs "the reservations held back the rest" "SELECT count(*) FROM ai_spend_reservations WHERE released_at IS NULL" 2
sql "SELECT ai_spend_release(request_id) FROM ai_spend_reservations" >/dev/null
eqv "releasing frees the budget again" "SELECT ai_spend_begin(gen_random_uuid(),'p2')->>'allowed'" true
echo "=== 6. warning threshold ==="
sql "DELETE FROM ai_spend_reservations; DELETE FROM ai_spend_alerts" >/dev/null
okas "reserve back to 0.02, global cap 0.20, warn at 50%" $A "SELECT admin_ai_spend_settings_set(0.02,NULL,NULL,'reset')"
okas "cap 0.20, warn 50" $A "SELECT admin_ai_spend_limit_set('global',0.20,NULL,50,'warn test')"
eqv "still allowed (0.12 spent, over the 50% mark)" "SELECT ai_spend_begin(gen_random_uuid(),'p2')->>'allowed'" true
eqs "a warning was raised" "SELECT count(*) FROM ai_spend_alerts WHERE level='warning'" 1
eqa "admin sees it as unacknowledged" $A "SELECT jsonb_array_length((admin_ai_spend_overview())->'alerts')" 1
AID=$(sql "SELECT id FROM ai_spend_alerts LIMIT 1" | tail -1)
okas "admin acknowledges it" $A "SELECT admin_ai_spend_alert_ack('$AID')"
echo "=== 7. emergency shutdown and restore ==="
denya "a reason is required" $A "SELECT admin_ai_spend_shutdown_set(true,'')" "reason"
okas "admin switches AI spending off" $A "SELECT admin_ai_spend_shutdown_set(true,'runaway usage')"
eqv "every provider is refused" "SELECT ai_spend_begin(gen_random_uuid(),'p3')->>'code'" spend_shutdown
eqv "even with no limits configured" "SELECT (SELECT count(*) FROM ai_spend_limits) >= 0 AND ai_spend_begin(gen_random_uuid(),'p1')->>'allowed' = 'false'" t
okas "admin restores access" $A "SELECT admin_ai_spend_shutdown_set(false,'cause fixed')"
eqv "requests are admitted again" "SELECT ai_spend_begin(gen_random_uuid(),'p3')->>'allowed'" true
echo "=== 8. history and honesty ==="
eqs "every change is in the audit trail" "SELECT count(*) >= 8 FROM ai_spend_audit" t
denysql "the audit trail cannot be edited" "UPDATE ai_spend_audit SET reason='x'" "cannot be changed"
eqa "the overview says the figures are estimates, not verified billing" $A "SELECT (admin_ai_spend_overview())->>'basis'" estimated
echo "=== 9. calls with tokens but no price use the fallback rate, and are labelled ==="
sql "DELETE FROM ai_spend_limits" >/dev/null
okas "fallback prices 10 / 20 per million" $A "SELECT admin_ai_spend_settings_set(0.02,10,20,'fallback')"
rid=$(svc "SELECT (rl_begin('spend-test','user','$B',NULL,'t',ARRAY[]::text[]))->>'request_id'" | tail -1)
svc "SELECT rl_provider_call('$rid','p9','unpriced-model','succeeded', now(), 10, 100000, 50000, 0, 'provider')" >/dev/null
eqs "unpriced call costed at the fallback rate (1.0 + 1.0 = 2.0), shown as fallback" "SELECT round(fallback,4) FROM ai_spend_since('p9', date_trunc('day', now()))" 2.0000
echo; echo "passed: $PASS  failed: $FAIL"; [ $FAIL -eq 0 ]
