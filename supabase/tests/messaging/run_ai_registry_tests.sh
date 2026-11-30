#!/bin/bash
# AI capability registry (migration 20261117100000): platform -> module -> feature -> role, enforced by the database resolver the edge functions call. Everything user-facing
# runs AS the signed-in role (SET ROLE), so a PASS means the DATABASE refused. Fixtures are TEST rows in a throw-away database.
# People: A admin, B student, C mentor, D investor (no admin). The edge functions call the resolver with the service role.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"; BASE="${TEST_DB:-msgtest}"; DB="${BASE}_aireg"
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}" 2>&1 | grep -v NOTICE
A=97000000-0000-0000-0000-00000000000a; B=97000000-0000-0000-0000-00000000000b; C=97000000-0000-0000-0000-00000000000c; D=97000000-0000-0000-0000-00000000000d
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
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$A','Ann Admin','annadmin'),('$B','Bob','bobstudent'),('$C','Cy','cymentor'),('$D','Di','diinvestor');
 INSERT INTO public.user_roles(user_id,role) VALUES ('$A','admin'),('$B','student'),('$C','mentor'),('$D','investor');
 UPDATE public.ai_settings SET modules_enabled='{\"validation\":true,\"strategy\":true,\"chat\":true,\"match\":true,\"ideas_hub\":true}'::jsonb;" >/dev/null
$PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261112100000_rate_limiting_ai_monitoring.sql" 2>&1 | grep -iv "notice\|^$" || true
for n in 1 2; do echo "== migration 20261117100000 (pass $n, must be safe to repeat)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261117100000_ai_capability_registry.sql" 2>&1 | grep -iv "notice\|^$" || true; done
CHK() { echo "SELECT ai_capability_check('$1', ARRAY[$2]::text[], $3, '${4:-ai}')"; }
J() { echo "SELECT ($(CHK "$@"))->>'allowed'"; }
CODE() { echo "SELECT ($(CHK "$@"))->>'code'"; }

echo "== R1 the registry holds the real capabilities, all on, nothing invented"
eqs "one platform root" "SELECT count(*) FROM ai_capabilities WHERE kind='platform'" 1
eqs "every non-root capability has a parent" "SELECT count(*) FROM ai_capabilities WHERE kind<>'platform' AND parent_key IS NULL" 0
eqs "every feature maps to a real request-gate feature name (unique)" "SELECT count(limiter_feature)=count(DISTINCT limiter_feature) FROM ai_capabilities" t
eqs "everything starts on" "SELECT count(*) FROM ai_capabilities WHERE NOT enabled" 0
eqs "no role restriction is seeded" "SELECT count(*) FROM ai_capabilities WHERE allowed_roles IS NOT NULL" 0
for f in ai-chat ai-mentor idea-validator idea-generator idea-evolution idea-explorer strategy-builder pitch-evaluate pitch-regenerate pitch-feedback pitch-regenerator pitch-deck-generator match-engine investor-matcher role-intelligence admin-intelligence; do
  eqs "$f is registered" "SELECT count(*) FROM ai_capabilities WHERE limiter_feature='$f'" 1
done
eqs "the audit has a seed row for every capability" "SELECT count(*)=(SELECT count(*) FROM ai_capabilities) FROM ai_capability_audit WHERE action='seed'" t

echo "== R2 nobody but the service role can read or write the tables or call the resolver"
denya "a member cannot read the registry table" "$B" "SELECT count(*) FROM ai_capabilities" "permission denied"
denya "a member cannot write the registry table" "$B" "UPDATE ai_capabilities SET enabled=false" "permission denied"
denya "an admin session cannot write the table directly either (only the audited function)" "$A" "UPDATE ai_capabilities SET enabled=false" "permission denied"
denya "a member cannot call the resolver" "$B" "$(CHK idea-generator "" "'$B'")" "permission denied"
denyanon "a signed-out visitor cannot list the registry" "SELECT admin_ai_registry_list()" "permission denied\|Only admins"
denya "a member cannot list the registry through the admin function" "$B" "SELECT admin_ai_registry_list()" "Only admins"
denya "a member cannot change a capability" "$B" "SELECT admin_ai_capability_set('ideas_hub', false)" "Only admins"
denya "a mentor cannot change a capability" "$C" "SELECT admin_ai_capability_set('ideas_hub', false)" "Only admins"
denya "history is admin only" "$B" "SELECT admin_ai_capability_history(NULL)" "Only admins"
denysql "the history cannot be edited" "UPDATE ai_capability_audit SET reason='x'" "cannot be changed"
denysql "the history cannot be deleted" "DELETE FROM ai_capability_audit" "cannot be changed"

echo "== R3 hierarchy: a feature off blocks only itself; a module off blocks its features; the platform off blocks everything"
eqv "everything allowed to begin with" "$(J idea-generator "" "'$B'")" true
okas "admin switches off a single feature (Pitch Studio rewrite)" "$A" "SELECT admin_ai_capability_set('pitch_studio.rewrite', false, NULL, false, 'Down for repair', false, 'test')"
eqv "that feature is blocked" "$(J pitch-regenerator "" "'$B'")" false
eqv "...with the friendly message set by the admin" "SELECT (($(CHK pitch-regenerator "" "'$B'")))->>'message'" "Down for repair"
eqv "...and the sibling features in the same module still work" "$(J pitch-evaluate "" "'$B'")" true
eqv "...and the parent module is still on" "SELECT enabled FROM ai_capabilities WHERE key='pitch_studio'" t
okas "admin switches off a whole module (Ideas Hub)" "$A" "SELECT admin_ai_capability_set('ideas_hub', false, NULL, false, NULL, false, 'test')"
eqv "its feature is blocked" "$(J idea-generator "" "'$B'")" false
eqv "its default message is friendly and generic" "SELECT (($(CHK idea-generator "" "'$B'")))->>'message'" "This AI feature is currently unavailable."
eqv "an unrelated module is unaffected" "$(J idea-validator "" "'$B'")" true
okas "re-enabling the module restores its feature (child settings kept)" "$A" "SELECT admin_ai_capability_set('ideas_hub', true, NULL, false, NULL, false, 'test')"
eqv "the feature works again" "$(J idea-generator "" "'$B'")" true
eqv "a switched-off child stayed off when the parent came back" "$(J pitch-regenerator "" "'$B'")" false
okas "re-enable the feature" "$A" "SELECT admin_ai_capability_set('pitch_studio.rewrite', true, NULL, false, NULL, true, 'test')"
eqv "chat mode switches work through the 'also' list (ai-chat:market off)" "SELECT 1" 1
okas "admin switches the Market chat mode off" "$A" "SELECT admin_ai_capability_set('ai_chat.market', false, NULL, false, NULL, false, 'test')"
eqv "the market mode is blocked" "$(J ai-chat "'ai-chat:market'" "'$B'")" false
eqv "the mentor mode still works" "$(J ai-chat "'ai-chat:mentor'" "'$B'")" true
okas "restore the Market chat mode" "$A" "SELECT admin_ai_capability_set('ai_chat.market', true, NULL, false, NULL, false, 'test')"
denya "the emergency stop needs a reason" "$A" "SELECT admin_ai_capability_set('ai', false)" "reason"
okas "admin triggers the emergency stop with a reason" "$A" "SELECT admin_ai_capability_set('ai', false, NULL, false, 'Maintenance window', false, 'provider incident')"
for f in idea-generator ai-chat pitch-evaluate idea-validator; do eqv "stop: $f is blocked" "$(J $f "" "'$B'")" false; done
eqv "stop: even an admin's AI request is blocked (off is off)" "$(J idea-validator "" "'$A'")" false
eqv "stop: a signed-out visitor is blocked" "$(J ai-mentor "" NULL)" false
eqv "stop: an AI function the registry has never heard of is blocked too" "$(J brand-new-ai-fn "" "'$B'")" false
eqv "stop: a NON-AI request (account deletion) is not affected" "$(J delete-account "" "'$B'" api)" true
okas "admin ends the stop" "$A" "SELECT admin_ai_capability_set('ai', true, NULL, false, NULL, true, 'resolved')"
eqv "everything works again" "$(J idea-generator "" "'$B'")" true
eqv "an unknown AI function is allowed again" "$(J brand-new-ai-fn "" "'$B'")" true

echo "== R4 roles: server-side, cumulative, admin exempt from role limits only"
okas "admin limits the Strategy module to students and mentors" "$A" "SELECT admin_ai_capability_set('strategy', NULL, ARRAY['student','mentor'], false, NULL, false, 'test')"
eqv "a student is allowed" "$(J strategy-builder "" "'$B'")" true
eqv "a mentor is allowed" "$(J strategy-builder "" "'$C'")" true
eqv "an investor is refused" "$(J strategy-builder "" "'$D'")" false
eqv "...with the role code, not the disabled code" "$(CODE strategy-builder "" "'$D'")" capability_role
eqv "...and a message that does not name internals" "SELECT (($(CHK strategy-builder "" "'$D'")))->>'message'" "Your account does not have access to this AI feature."
eqv "an admin is exempt from the role limit" "$(J strategy-builder "" "'$A'")" true
eqv "a signed-out visitor is refused a role-limited feature" "$(J strategy-builder "" NULL)" false
eqv "a role limit is not a shutdown: other modules are unaffected for the investor" "$(J idea-validator "" "'$D'")" true
okas "a feature inside the module narrows further (students only)" "$A" "SELECT admin_ai_capability_set('strategy.build', NULL, ARRAY['student'], false, NULL, false, 'test')"
eqv "now the mentor is refused (module allows, feature does not)" "$(J strategy-builder "" "'$C'")" false
eqv "the student still passes both levels" "$(J strategy-builder "" "'$B'")" true
denya "an empty role list is refused (it would lock everyone out)" "$A" "SELECT admin_ai_capability_set('strategy.build', NULL, ARRAY[]::text[], false, NULL, false, 'test')" "at least one"
denya "an unknown role is refused" "$A" "SELECT admin_ai_capability_set('strategy.build', NULL, ARRAY['wizard'], false, NULL, false, 'test')" "valid role"
okas "back to all roles" "$A" "SELECT admin_ai_capability_set('strategy.build', NULL, NULL, true, NULL, false, 'test')"
okas "...for the module too" "$A" "SELECT admin_ai_capability_set('strategy', NULL, NULL, true, NULL, false, 'test')"
eqv "the investor is allowed again" "$(J strategy-builder "" "'$D'")" true

echo "== R5 the older module switches and the registry stay one truth"
okas "the older settings page switches Validation off" "$A" "SELECT admin_update_ai_settings(NULL, '{\"validation\":false,\"strategy\":true,\"chat\":true,\"match\":true,\"ideas_hub\":true}'::jsonb, NULL, 'test')"
eqs "the registry module followed" "SELECT enabled FROM ai_capabilities WHERE key='validation'" f
eqv "the resolver blocks the validator" "$(J idea-validator "" "'$B'")" false
okas "the registry switches it back on" "$A" "SELECT admin_ai_capability_set('validation', true, NULL, false, NULL, false, 'test')"
eqs "the older setting followed" "SELECT modules_enabled->>'validation' FROM ai_settings" true
okas "the registry switches Matching off" "$A" "SELECT admin_ai_capability_set('match', false, NULL, false, NULL, false, 'test')"
eqs "the older setting followed (off)" "SELECT modules_enabled->>'match' FROM ai_settings" false
okas "restore" "$A" "SELECT admin_ai_capability_set('match', true, NULL, false, NULL, false, 'test')"
eqs "the registry still has exactly one row per module (no duplicates)" "SELECT count(*) FROM ai_capabilities WHERE key IN ('validation','strategy','chat','match','ideas_hub')" 5

echo "== R6 audit, versions, concurrency"
eqs "every change wrote an audit row with the actor" "SELECT count(*)>10 FROM ai_capability_audit WHERE action IN ('update','legacy_sync') AND actor_id IS NOT NULL" t
eqs "the audit keeps before and after" "SELECT (before->>'enabled')||'>'||(after->>'enabled') FROM ai_capability_audit WHERE capability_key='ideas_hub' AND action='update' ORDER BY created_at LIMIT 1" "true>false"
eqa "history is readable by an admin" "$A" "SELECT jsonb_array_length(admin_ai_capability_history('ideas_hub'))>=2" t
eqs "the admin activity log also recorded it" "SELECT count(*)>0 FROM admin_audit_log WHERE action='ai.capability_disabled' AND target_id='ideas_hub'" t
V=$(sql "SELECT version FROM ai_capabilities WHERE key='explore.insights'")
okas "a change with the current version is accepted" "$A" "SELECT admin_ai_capability_set('explore.insights', false, NULL, false, NULL, false, 'test', $V)"
denya "a stale version is refused (someone else changed it)" "$A" "SELECT admin_ai_capability_set('explore.insights', true, NULL, false, NULL, false, 'test', $V)" "changed while you were editing"
denya "an unknown capability is refused" "$A" "SELECT admin_ai_capability_set('nope', false)" "does not exist"
denya "an empty change is refused" "$A" "SELECT admin_ai_capability_set('explore.insights')" "Nothing to change"
okas "restore" "$A" "SELECT admin_ai_capability_set('explore.insights', true, NULL, false, NULL, false, 'test')"
N=$(sql "SELECT count(*) FROM ai_capabilities")
eqa "the admin list shows every capability" "$A" "SELECT jsonb_array_length(admin_ai_registry_list()->'capabilities')=$N" t

echo "== R7 Pitch Studio availability is a switch only (benchmarks are separate; see the static test that no benchmark table is touched)"
okas "admin switches the whole Pitch Studio module off" "$A" "SELECT admin_ai_capability_set('pitch_studio', false, NULL, false, NULL, false, 'test')"
eqv "pitch evaluation is blocked" "$(J pitch-evaluate "" "'$B'")" false
okas "...and back on" "$A" "SELECT admin_ai_capability_set('pitch_studio', true, NULL, false, NULL, false, 'test')"
eqv "pitch evaluation works again with the same registry rows" "$(J pitch-evaluate "" "'$B'")" true

echo; echo "AI REGISTRY: $PASS passed, $FAIL failed"; [ $FAIL = 0 ]
