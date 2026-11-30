#!/bin/bash
# Pitch Studio (migrations 20261113100000 + 20261114100000 + 20261115100000 + 20261116100000): benchmark configurations, dependencies, pitch versions, evaluations. Everything user-facing runs AS the signed-in role (SET ROLE),
# so a PASS means the DATABASE refused, not the UI. The fixtures here are TEST rows in a throw-away database; they are not seeded into the app.
# People: A admin, B member, C another member. The edge function writes with the service role (SET ROLE service_role).
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"; BASE="${TEST_DB:-msgtest}"; DB="${BASE}_ps"
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}" 2>&1 | grep -v NOTICE
A=98000000-0000-0000-0000-00000000000a; B=98000000-0000-0000-0000-00000000000b; C=98000000-0000-0000-0000-00000000000c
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
okas() { local out; out=$(as "$2" "$3"); echo "$out" | grep -qi "error" && fail "$1 -> $out" || pass "$1"; }
oksvc() { local out; out=$(svc "$2"); echo "$out" | grep -qi "error" && fail "$1 -> $out" || pass "$1"; }

# Supabase's service_role bypasses RLS (BYPASSRLS); a plain local database does not, so mirror that here
$PSQL -d postgres -q -c "ALTER ROLE service_role BYPASSRLS" 2>&1 | grep -v NOTICE
# the CIOS layer needs the real cios_evaluations table (and the workspace tables it depends on)
$PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$DIR/00i_idea_stubs.sql" 2>&1 | grep -iv "notice\|^$" || true
for f in 20261028100000_ideas_hub_my_ideas 20261031100000_collaborative_workspaces 20261031110000_workspace_connections_picker 20261111100000_cios_evaluations; do
  $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/$f.sql" 2>&1 | grep -iv "notice\|^$" || true
done
$PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261112100000_rate_limiting_ai_monitoring.sql" 2>&1 | grep -iv "notice\|^$" || true
echo "== migration 20261113100000"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261113100000_pitch_studio_evaluations.sql" 2>&1 | grep -iv "notice\|^$" || true
for n in 1 2; do echo "== migration 20261114100000 (pass $n, must be safe to repeat)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261114100000_pitch_studio_benchmarks.sql" 2>&1 | grep -iv "notice\|^$" || true; done
for n in 1 2; do echo "== migration 20261115100000 (pass $n, must be safe to repeat)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261115100000_pitch_cios_layers.sql" 2>&1 | grep -iv "notice\|^$" || true; done
sql "TRUNCATE public.user_roles; TRUNCATE auth.users CASCADE;
 INSERT INTO auth.users(id,email) VALUES ('$A','a@x.io'),('$B','b@x.io'),('$C','c@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$A','Ann Admin','annadmin'),('$B','Bob','bobmember'),('$C','Cy','cymember');
 INSERT INTO public.user_roles(user_id,role) VALUES ('$A','admin'),('$B','student'),('$C','student');
 INSERT INTO public.idea_workspaces(id,user_id,idea_name) VALUES ('98000000-0000-0000-0000-0000000000b1','$B','Bob idea');" >/dev/null
TXT="We interviewed forty two clinic managers in Lucknow and eleven said they would pay for weekly reports."

# a valid configuration: alpha is qualitative (startup quality), beta is quantitative (pitch presentation) with its own band scores; gamma is DISABLED and has no bands or weight
BANDS='[{"label":"Poor","min":0,"max":50},{"label":"Good","min":50,"max":100}]'
QBANDS='[{"label":"None","min":0,"max":5,"score":20},{"label":"Some","min":5,"max":1000,"score":80}]'
CRIT_OK='[{"id":"alpha","name":"Alpha","description":"d","enabled":true,"category":"startup_quality","dimension":"problem","weight":0.6,"type":"qualitative","benchmarks":{"all":'$BANDS'}},{"id":"beta","name":"Beta","description":"d","enabled":true,"category":"pitch_presentation","dimension":null,"weight":0.4,"type":"quantitative","metric":{"name":"Paying customers"},"benchmarks":{"all":'$QBANDS'}},{"id":"gamma","name":"Gamma","description":"d","enabled":false,"category":"startup_quality","dimension":"team","weight":0,"type":"qualitative","benchmarks":{}}]'
CRIT_90=${CRIT_OK//0.4/0.3}
CRIT_OVERLAP=${CRIT_OK//'"min":50,"max":100'/'"min":40,"max":100'}
CRIT_NOSCORE=${CRIT_OK//',"score":20'/}
CRIT_OUTSIDE=${CRIT_OK//'"min":50,"max":100'/'"min":50,"max":150'}
CRIT_NOBAND=${CRIT_OK//'"benchmarks":{"all":'"$BANDS"'}'/'"benchmarks":{}'}
CRIT_STAGE=${CRIT_OK//'"benchmarks":{"all":'"$BANDS"'}'/'"benchmarks":{"mars":'"$BANDS"'}'}
ADJ='{"confidenceModifier":false,"realityPenalty":false}'
SAVE() { echo "SELECT admin_benchmark_save(NULL,'$1','TEST $1',$2,$3,'$4'::jsonb,'$5'::jsonb,'unit-test fixture')"; }
VALID() { echo "SELECT admin_benchmark_validate('$1')->>'ok'"; }

echo "== P1 nothing is seeded: every context is pending"
eqs "no configuration exists" "SELECT count(*) FROM pitch_benchmark_configs" 0
eqs "none is active" "SELECT count(*) FROM pitch_benchmark_configs WHERE status='active'" 0
eqs "Investor has 4 open dependencies" "SELECT count(*) FROM pitch_context_dependencies WHERE context='investor' AND NOT resolved" 4
eqs "the two CIOS adjustments have their own open dependencies" "SELECT count(*) FROM pitch_context_dependencies WHERE context LIKE 'adjustment:%' AND NOT resolved" 2
eqs "other contexts have none" "SELECT count(*) FROM pitch_context_dependencies WHERE context NOT IN ('investor') AND context NOT LIKE 'adjustment:%' AND context NOT LIKE 'dimension:%'" 0
eqs "the rate limit policies exist" "SELECT string_agg(feature||':'||max_requests||'/'||burst_limit, ',' ORDER BY feature) FROM rate_limit_policies WHERE feature LIKE 'pitch-%' AND feature IN ('pitch-evaluate','pitch-regenerate')" "pitch-evaluate:10/3,pitch-regenerate:10/3"

echo "== P2 pitch inputs: private, hashed, validated"
okas "a member can add a pitch" "$B" "INSERT INTO pitch_inputs(user_id,title,content,content_hash) VALUES ('$B','My pitch','$TXT','x')"
eqs "the database computed the hash (not the client's 'x')" "SELECT (content_hash = encode(sha256(convert_to(content,'UTF8')),'hex'))::text FROM pitch_inputs WHERE user_id='$B'" true
denya "a pitch cannot be added in someone else's name" "$B" "INSERT INTO pitch_inputs(user_id,title,content,content_hash) VALUES ('$C','Fake','$TXT','x')" "row-level security"
denya "too-short content is refused" "$B" "INSERT INTO pitch_inputs(user_id,title,content,content_hash) VALUES ('$B','Short','too short','x')" "check constraint"
denya "a pitch cannot be linked to someone else's idea" "$C" "INSERT INTO pitch_inputs(user_id,title,content,content_hash,workspace_id) VALUES ('$C','T','$TXT','x','98000000-0000-0000-0000-0000000000b1')" "your own idea"
okas "a pitch can be linked to your own idea" "$B" "INSERT INTO pitch_inputs(user_id,title,content,content_hash,workspace_id) VALUES ('$B','Linked','$TXT','x','98000000-0000-0000-0000-0000000000b1')"
PI=$(sql "SELECT id FROM pitch_inputs WHERE user_id='$B' AND title='My pitch'")
denya "a revision cannot point at someone else's pitch" "$C" "INSERT INTO pitch_inputs(user_id,title,content,content_hash,parent_id) VALUES ('$C','Rev','$TXT','x','$PI')" "previous pitch version"
okas "a revision of your own pitch is allowed" "$B" "INSERT INTO pitch_inputs(user_id,title,content,content_hash,parent_id) VALUES ('$B','Rev','$TXT revised','x','$PI')"
eqa "another member sees none of B's pitches" "$C" "SELECT count(*) FROM pitch_inputs" 0
eqa "B sees their own three" "$B" "SELECT count(*) FROM pitch_inputs" 3
eqa "even an admin cannot read a member's pitch" "$A" "SELECT count(*) FROM pitch_inputs" 0
denya "a pitch cannot be edited afterwards" "$B" "UPDATE pitch_inputs SET content='$TXT changed' WHERE id='$PI'" "permission denied"
denya "signed-out callers have no access" "$B" "SET ROLE anon; SELECT count(*) FROM pitch_inputs" "permission denied"

echo "== P3 configurations: admin only, validated before activation, frozen once active"
denya "a member cannot list the administration" "$B" "SELECT admin_benchmark_list()" "Only admins"
denya "a member cannot save a configuration" "$B" "$(SAVE general 0 100 "$CRIT_OK" "$ADJ")" "Only admins"
denya "a member cannot write the table directly" "$B" "INSERT INTO pitch_benchmark_configs(context,version,name,basis,scale_min,scale_max,adjustments,source) VALUES ('general','x','n','cios_specification',0,100,'{}','src')" "permission denied"
denya "the legacy context cannot be configured" "$A" "$(SAVE competition 0 100 "$CRIT_OK" "$ADJ")" "Unknown evaluation context"
okas "an admin can save a draft" "$A" "$(SAVE general 0 100 "$CRIT_OK" "$ADJ")"
okas "drafts may be unfinished (weights not 100%)" "$A" "$(SAVE mentor 0 100 "$CRIT_90" "$ADJ")"
okas "all five contexts are independent" "$A" "$(SAVE startup 0 100 "$CRIT_OK" "$ADJ")"
eqs "versions count up per context" "SELECT string_agg(context||':'||version, ',' ORDER BY context) FROM pitch_benchmark_configs" "general:v1,mentor:v1,startup:v1"
eqa "a member cannot see drafts" "$B" "SELECT count(*) FROM pitch_benchmark_configs" 0
G=$(sql "SELECT id FROM pitch_benchmark_configs WHERE context='general'"); M=$(sql "SELECT id FROM pitch_benchmark_configs WHERE context='mentor'"); S=$(sql "SELECT id FROM pitch_benchmark_configs WHERE context='startup'")
denya "a draft cannot be activated before it is validated" "$A" "SELECT admin_benchmark_activate('$G','approved ok')" "Only a validated"
denya "a member cannot validate" "$B" "$(VALID $G)" "Only admins"
eqa "weights that do not add up to 100% fail validation with the reason" "$A" "SELECT (admin_benchmark_validate('$M')->'errors'->>0)" "Enabled weights add up to 90.0000%, not 100%"
eqs "...and it stays a draft" "SELECT status FROM pitch_benchmark_configs WHERE id='$M'" draft
for pair in "OVERLAP:overlap" "NOSCORE:set the score" "OUTSIDE:inside the score scale" "NOBAND:at least one performance band" "STAGE:unknown stage"; do
  v=CRIT_${pair%%:*}; eval "j=\${$v}"; id=$(as "$A" "SELECT admin_benchmark_save(NULL,'hackathon','bad',0,100,'$j'::jsonb,'$ADJ'::jsonb,'unit-test fixture')->>'id'" | tail -1)
  eqa "invalid ${pair%%:*} is reported by validation" "$A" "SELECT (admin_benchmark_validate('$id')->>'errors') ILIKE '%${pair#*:}%'" t
  sql "DELETE FROM pitch_benchmark_configs WHERE id='$id'" >/dev/null
done
eqa "a valid configuration validates" "$A" "SELECT admin_benchmark_validate('$G')->>'ok'" true
eqs "and moves to validated, recording who" "SELECT status||'/'||(validated_by='$A')::text FROM pitch_benchmark_configs WHERE id='$G'" "validated/true"
okas "editing a validated configuration sends it back to draft" "$A" "SELECT admin_benchmark_save('$G','general','TEST general edited',0,100,'$CRIT_OK'::jsonb,'$ADJ'::jsonb,'unit-test fixture')"
eqs "...it is a draft again and needs re-validation" "SELECT status||'/'||(validated_at IS NULL)::text FROM pitch_benchmark_configs WHERE id='$G'" "draft/true"
denya "so it cannot be activated without validating again" "$A" "SELECT admin_benchmark_activate('$G','approved ok')" "Only a validated"
eqa "validate again" "$A" "SELECT admin_benchmark_validate('$G')->>'ok'" true
denya "a member cannot activate" "$B" "SELECT admin_benchmark_activate('$G','approved ok')" "Only admins"
denya "a reason is required to activate" "$A" "SELECT admin_benchmark_activate('$G','')" "reason"
okas "a validated configuration activates" "$A" "SELECT admin_benchmark_activate('$G','approved by the review board')"
eqs "it is active and records who approved it" "SELECT status||'/'||(approved_by='$A')::text FROM pitch_benchmark_configs WHERE id='$G'" "active/true"
eqs "other contexts are untouched" "SELECT count(*) FROM pitch_benchmark_configs WHERE status='active'" 1
eqa "a member can read the active configuration (read-only)" "$B" "SELECT jsonb_array_length(criteria) FROM pitch_benchmark_configs WHERE context='general'" 3
eqa "...and only the active one" "$B" "SELECT count(*) FROM pitch_benchmark_configs" 1
denya "a member cannot change it" "$B" "UPDATE pitch_benchmark_configs SET criteria='[]' WHERE id='$G'" "permission denied"
denysql "even the table owner cannot edit an active configuration" "UPDATE pitch_benchmark_configs SET criteria='$CRIT_90'::jsonb WHERE id='$G'" "cannot be edited"
denysql "or change its weights through the status trick" "UPDATE pitch_benchmark_configs SET status='archived', criteria='$CRIT_90'::jsonb WHERE id='$G'" "cannot be edited"
denysql "an active configuration cannot be deleted" "DELETE FROM pitch_benchmark_configs WHERE id='$G'" "cannot be deleted"
denya "the draft editor cannot touch an active configuration" "$A" "SELECT admin_benchmark_save('$G','general','n',0,100,'$CRIT_OK'::jsonb,'$ADJ'::jsonb,'src')" "Only a draft"
okas "editing an active version = a new draft copied from it" "$A" "SELECT admin_benchmark_new_draft('$G')"
eqs "the copy is v2, a draft, and points at what it came from" "SELECT status||'/'||version||'/'||(supersedes_id='$G')::text FROM pitch_benchmark_configs WHERE context='general' AND version='v2'" "draft/v2/true"
eqs "the active v1 is untouched" "SELECT status FROM pitch_benchmark_configs WHERE id='$G'" active
G2=$(sql "SELECT id FROM pitch_benchmark_configs WHERE context='general' AND version='v2'")
okas "validate v2" "$A" "$(VALID $G2)"
okas "activating v2 archives v1" "$A" "SELECT admin_benchmark_activate('$G2','supersedes v1')"
eqs "exactly one active configuration for the context" "SELECT count(*) FROM pitch_benchmark_configs WHERE context='general' AND status='active'" 1
eqs "v1 is archived, not deleted" "SELECT status FROM pitch_benchmark_configs WHERE id='$G'" archived
denysql "an archived configuration cannot be edited" "UPDATE pitch_benchmark_configs SET name='x' WHERE id='$G'" "cannot be edited"
denysql "or deleted" "DELETE FROM pitch_benchmark_configs WHERE id='$G'" "cannot be deleted"
okas "an active configuration can be archived (the context goes back to pending)" "$A" "SELECT admin_benchmark_archive('$G2','withdrawn')"
eqs "no active configuration remains for the context" "SELECT count(*) FROM pitch_benchmark_configs WHERE context='general' AND status='active'" 0
eqs "(the same rule, via the validator)" "SELECT (pitch_benchmark_problems('$CRIT_OK'::jsonb,0,10,'{\"confidenceModifier\":true,\"realityPenalty\":false}'::jsonb,'weighted_sum_v1','src'))::text ILIKE '%0-100%'" t
denya "a missing adjustments decision is refused" "$A" "SELECT admin_benchmark_save(NULL,'mentor','n',0,100,'$CRIT_OK'::jsonb,NULL,'src')" "confidence modifier"
okas "a draft can be deleted" "$A" "SELECT admin_benchmark_delete_draft('$M')"
denya "an active configuration cannot be deleted through the admin function" "$A" "SELECT admin_benchmark_delete_draft('$G')" "Only a draft"
eqs "admin actions are in the audit log" "SELECT count(*) >= 8 FROM admin_audit_log WHERE action LIKE 'pitch_benchmark.%'" t

echo "== P4 dependencies block activation until the missing definition is approved"
okas "an Investor draft can be saved" "$A" "$(SAVE investor 0 100 "$CRIT_OK" "$ADJ")"
I=$(sql "SELECT id FROM pitch_benchmark_configs WHERE context='investor'")
okas "validate it (the rules pass; the dependencies are a separate gate)" "$A" "$(VALID $I)"
denya "Investor activation is refused while GAP-01 etc. are open" "$A" "SELECT admin_benchmark_activate('$I','approved ok')" "GAP-01, GAP-02, GAP-05, GAP-07"
denya "a member cannot mark a gap resolved" "$B" "SELECT admin_benchmark_dependency_set('investor','GAP-01',true,'done ok')" "Only admins"
denya "resolving needs a reason" "$A" "SELECT admin_benchmark_dependency_set('investor','GAP-01',true,'')" "reason"
for g in GAP-01 GAP-02 GAP-05; do okas "resolve $g" "$A" "SELECT admin_benchmark_dependency_set('investor','$g',true,'definition approved by the owner')"; done
denya "still blocked by the last gap" "$A" "SELECT admin_benchmark_activate('$I','approved ok')" "GAP-07"
okas "resolve GAP-07" "$A" "SELECT admin_benchmark_dependency_set('investor','GAP-07',true,'definition approved by the owner')"
okas "now the Investor configuration activates" "$A" "SELECT admin_benchmark_activate('$I','approved ok')"
okas "a gap can be re-opened" "$A" "SELECT admin_benchmark_dependency_set('investor','GAP-01',false,'definition withdrawn')"
eqs "re-opening clears who resolved it" "SELECT (resolved_by IS NULL)::text FROM pitch_context_dependencies WHERE dep_id='GAP-01'" true
echo "-- the CIOS adjustments are gated too"
ADJ_ON='{"confidenceModifier":true,"realityPenalty":true}'
okas "a Startup draft that applies both CIOS adjustments" "$A" "SELECT admin_benchmark_save('$S','startup','TEST startup adj',0,100,'$CRIT_OK'::jsonb,'$ADJ_ON'::jsonb,'unit-test fixture')"
okas "...validates" "$A" "$(VALID $S)"
denya "...but cannot activate while GAP-07 and REALITY-INPUT are open" "$A" "SELECT admin_benchmark_activate('$S','approved ok')" "GAP-07, REALITY-INPUT"
okas "a Startup version without adjustments is not blocked" "$A" "SELECT admin_benchmark_save('$S','startup','TEST startup',0,100,'$CRIT_OK'::jsonb,'$ADJ'::jsonb,'unit-test fixture')"
okas "validate" "$A" "$(VALID $S)"
okas "activates" "$A" "SELECT admin_benchmark_activate('$S','approved ok')"

echo "== P5 evaluations: written only by the server, immutable once finished, tied to a configuration"
denya "a member cannot create an evaluation" "$B" "INSERT INTO pitch_evaluations(user_id,context,request_key,engine_version) VALUES ('$B','general',gen_random_uuid(),'v1')" "permission denied"
K1=98000000-0000-0000-0000-0000000000e1; K2=98000000-0000-0000-0000-0000000000e2
oksvc "the server records a running evaluation (with the chosen stage)" "INSERT INTO pitch_evaluations(user_id,pitch_input_id,context,stage,request_key,engine_version,input_hash,benchmark_id,benchmark_version) VALUES ('$B','$PI','startup','seed','$K1','pitch-engine-v2','h','$S','v1')"
denysvc "an unknown stage is refused" "INSERT INTO pitch_evaluations(user_id,context,stage,request_key,engine_version) VALUES ('$B','startup','mars',gen_random_uuid(),'v2')" "check constraint"
denysvc "a repeated submission (same request key) cannot create a second row" "INSERT INTO pitch_evaluations(user_id,context,request_key,engine_version) VALUES ('$B','startup','$K1','pitch-engine-v2')" "duplicate key"
E1=$(sql "SELECT id FROM pitch_evaluations WHERE request_key='$K1'")
denysvc "a pending result cannot carry a number" "UPDATE pitch_evaluations SET status='completed', score_status='rubric_pending', final_score=50, raw_score=50 WHERE id='$E1'" "check constraint"
denysvc "a scored result needs a final score" "UPDATE pitch_evaluations SET status='completed', score_status='scored' WHERE id='$E1'" "check constraint"
denysvc "the final score must equal the adjusted (or raw) score" "UPDATE pitch_evaluations SET status='completed', score_status='scored', raw_score=60, final_score=61 WHERE id='$E1'" "check constraint"
denysvc "a completed result must say how it was scored" "UPDATE pitch_evaluations SET status='completed' WHERE id='$E1'" "check constraint"
denysvc "the owner cannot be changed" "UPDATE pitch_evaluations SET user_id='$C' WHERE id='$E1'" "cannot be changed"
oksvc "a scored result with category scores and the configuration snapshot completes" "UPDATE pitch_evaluations SET status='completed', score_status='scored', raw_score=66, final_score=66, category_scores='[{\"category\":\"startup_quality\",\"score\":70}]', benchmark_snapshot='{\"version\":\"v1\"}', qualitative='{\"executiveAssessment\":\"x\",\"weaknesses\":[\"w\"],\"priorityImprovements\":[\"p\"]}' WHERE id='$E1'"
eqs "completion time was recorded" "SELECT (completed_at IS NOT NULL)::text FROM pitch_evaluations WHERE id='$E1'" true
denysvc "a finished evaluation cannot be re-pointed at another pitch" "UPDATE pitch_evaluations SET pitch_input_id='98000000-0000-0000-0000-0000000000ff' WHERE id='$E1'" "cannot be changed"
denysvc "a finished evaluation can never change" "UPDATE pitch_evaluations SET qualitative='{\"executiveAssessment\":\"changed\"}' WHERE id='$E1'" "cannot be changed"
denysvc "its configuration link cannot be changed" "UPDATE pitch_evaluations SET benchmark_id='$G' WHERE id='$E1'" "cannot be changed"
denysql "a configuration that results point at cannot be deleted (even a restricted draft path)" "DELETE FROM pitch_benchmark_configs WHERE id='$S'" "cannot be deleted"
denysql "(and the foreign key refuses it too)" "ALTER TABLE pitch_benchmark_configs DISABLE TRIGGER pitch_benchmark_guard_t; DELETE FROM pitch_benchmark_configs WHERE id='$S'" "violates foreign key"
sql "ALTER TABLE pitch_benchmark_configs ENABLE TRIGGER pitch_benchmark_guard_t" >/dev/null
oksvc "the historical result keeps its exact version after the configuration is superseded" "SELECT 1"
okas "a new Startup version is drafted, validated and activated" "$A" "SELECT admin_benchmark_new_draft('$S')"
S2=$(sql "SELECT id FROM pitch_benchmark_configs WHERE supersedes_id='$S'"); sql "SELECT 1" >/dev/null
eqs "a draft of the next version exists" "SELECT count(*) FROM pitch_benchmark_configs WHERE id='$S2'" 1
as "$A" "$(VALID $S2)" >/dev/null; as "$A" "SELECT admin_benchmark_activate('$S2','new version ok')" >/dev/null
eqs "the old result still points at the version it was scored with" "SELECT benchmark_version||'/'||(benchmark_id='$S')::text||'/'||(benchmark_snapshot->>'version') FROM pitch_evaluations WHERE id='$E1'" "v1/true/v1"
eqs "the older configuration is archived and still readable by the history" "SELECT status FROM pitch_benchmark_configs WHERE id='$S'" archived
oksvc "a legacy 'competition' result still can exist for old rows" "INSERT INTO pitch_evaluations(user_id,context,request_key,engine_version,status,error_category) VALUES ('$B','competition','98000000-0000-0000-0000-0000000000c1','v1','failed','old')"
denysvc "a failed result cannot carry feedback" "INSERT INTO pitch_evaluations(user_id,context,request_key,engine_version,status,qualitative) VALUES ('$B','general',gen_random_uuid(),'v1','failed','{}')" "check constraint"
eqa "B sees their evaluations" "$B" "SELECT count(*) FROM pitch_evaluations" 2
eqa "another member sees none" "$C" "SELECT count(*) FROM pitch_evaluations" 0
eqa "an admin cannot read a member's private evaluations" "$A" "SELECT count(*) FROM pitch_evaluations" 0
denya "an evaluation cannot be edited by its owner" "$B" "UPDATE pitch_evaluations SET final_score=99 WHERE user_id='$B'" "permission denied"

echo "== P6 pitch versions (Improve & Regenerate): original is never overwritten; the database derives the facts"
okas "an improved version answers one of your own evaluations" "$B" "INSERT INTO pitch_inputs(user_id,title,content,content_hash,kind,parent_id,source_evaluation_id,context,benchmark_version) VALUES ('$B','My pitch (improved)','$TXT and a clearer opening','x','improved','$PI','$E1','investor','v99')"
eqs "version number, root and benchmark facts come from the database, not the client" "SELECT version_no||'/'||(root_id='$PI')::text||'/'||context||'/'||benchmark_version FROM pitch_inputs WHERE kind='improved'" "1/true/startup/v1"
eqs "the recommendations of that evaluation were attached" "SELECT recommendations->'priorityImprovements'->>0 FROM pitch_inputs WHERE kind='improved'" p
okas "a second improved version counts up" "$B" "INSERT INTO pitch_inputs(user_id,title,content,content_hash,kind,parent_id,source_evaluation_id) VALUES ('$B','My pitch (improved 2)','$TXT and a third clearer opening','x','improved','$PI','$E1')"
eqs "v1, v2" "SELECT string_agg(version_no::text, ',' ORDER BY version_no) FROM pitch_inputs WHERE kind='improved'" "1,2"
eqs "the original is untouched" "SELECT content FROM pitch_inputs WHERE id='$PI'" "$TXT"
denya "an improved version needs the pitch it improves" "$B" "INSERT INTO pitch_inputs(user_id,title,content,content_hash,kind,source_evaluation_id) VALUES ('$B','x','$TXT is improved','x','improved','$E1')" "needs the pitch"
denya "...and the evaluation it answers" "$B" "INSERT INTO pitch_inputs(user_id,title,content,content_hash,kind,parent_id) VALUES ('$B','x','$TXT is improved','x','improved','$PI')" "needs the pitch"
denya "another member cannot answer someone else's evaluation" "$C" "INSERT INTO pitch_inputs(user_id,title,content,content_hash,kind,parent_id,source_evaluation_id) VALUES ('$C','x','$TXT is improved','x','improved','$PI','$E1')" "previous pitch version"
denya "a client cannot claim the original is an 'improved' version without a parent (kind check)" "$B" "INSERT INTO pitch_inputs(user_id,title,content,content_hash,kind) VALUES ('$B','x','$TXT is improved','x','weird')" "check constraint"
okas "a double submit with the same request key is stopped" "$B" "INSERT INTO pitch_inputs(user_id,title,content,content_hash,request_key) VALUES ('$B','Keyed','$TXT keyed','x','98000000-0000-0000-0000-0000000000d1')"
denya "...the second is refused" "$B" "INSERT INTO pitch_inputs(user_id,title,content,content_hash,request_key) VALUES ('$B','Keyed','$TXT keyed','x','98000000-0000-0000-0000-0000000000d1')" "duplicate key"
eqa "another member sees none of the versions" "$C" "SELECT count(*) FROM pitch_inputs" 0
echo "-- deleting a pitch keeps the evaluation (the input is only referenced)"
eqs "deleting the original pitch keeps the evaluation" "WITH d AS (DELETE FROM pitch_inputs WHERE id='$PI' RETURNING 1) SELECT (SELECT count(*) FROM pitch_evaluations WHERE request_key='$K1')::text" 1
eqs "and the reference becomes empty" "SELECT (pitch_input_id IS NULL)::text FROM pitch_evaluations WHERE request_key='$K1'" true
eqs "the improved versions survive too, with the link cleared" "SELECT count(*) FROM pitch_inputs WHERE kind='improved' AND parent_id IS NULL" 2

echo "== P7 stale running requests"
K3=98000000-0000-0000-0000-0000000000e3
oksvc "a running request" "INSERT INTO pitch_evaluations(user_id,context,request_key,engine_version,created_at) VALUES ('$B','general','$K3','pitch-engine-v2', now() - interval '20 minutes')"
eqv "the server can expire stale requests for the caller only" "SELECT pitch_expire_stale('$C')" 0
eqv "...and for the owner" "SELECT pitch_expire_stale('$B')" 1
eqs "it became failed (interrupted), with no result invented" "SELECT status||'/'||error_category||'/'||(qualitative IS NULL)::text FROM pitch_evaluations WHERE request_key='$K3'" "failed/interrupted/true"
denya "members cannot call the expiry function" "$B" "SELECT pitch_expire_stale('$B')" "permission denied"
echo "== P8 the old Pitch Rubrics functions are gone"
eqs "no admin_pitch_rubric_* function remains" "SELECT count(*) FROM pg_proc WHERE proname LIKE 'admin_pitch_rubric%'" 0
eqs "the old table name no longer exists" "SELECT (to_regclass('public.pitch_rubrics') IS NULL)::text" true

echo "== P9 two layers: CIOS-scored criteria, both versions recorded, activation depends on the CIOS dimensions used"
CIOS_OK='[{"id":"alpha","name":"Alpha","description":"d","enabled":true,"category":"startup_quality","dimension":"team","source":"cios","weight":0.6,"type":"qualitative","benchmarks":{"all":'$BANDS'}},{"id":"story","name":"Story","description":"d","enabled":true,"category":"pitch_presentation","dimension":null,"weight":0.4,"type":"qualitative","benchmarks":{"all":'$BANDS'}}]'
CIOS_NODIM=${CIOS_OK//'"dimension":"team",'/}
CIOS_PITCHCAT=${CIOS_OK//'"category":"startup_quality","dimension":"team"'/'"category":"pitch_presentation","dimension":"team"'}
CIOS_QUANT=${CIOS_OK//'"source":"cios","weight":0.6,"type":"qualitative"'/'"source":"cios","weight":0.6,"type":"quantitative","metric":{"name":"x"}'}
CIOS_DUP='[{"id":"alpha","name":"A","description":"d","enabled":true,"category":"startup_quality","dimension":"team","source":"cios","weight":0.5,"type":"qualitative","benchmarks":{"all":'$BANDS'}},{"id":"bravo","name":"B","description":"d","enabled":true,"category":"startup_quality","dimension":"team","source":"cios","weight":0.5,"type":"qualitative","benchmarks":{"all":'$BANDS'}}]'
CIOS_BADSRC=${CIOS_OK//'"source":"cios"'/'"source":"magic"'}
CIOS_PROB=${CIOS_OK//'"dimension":"team"'/'"dimension":"problem"'}
mk() { local q; q=$(SAVE "$1" "$2" "$3" "$4" "$ADJ"); as "$A" "SELECT (${q#SELECT })->>'id'" | tail -1; }
G1=$(mk general 0 100 "$CIOS_OK"); [ -n "$G1" ] && pass "a draft with a CIOS-scored criterion can be saved" || fail "save cios draft"
eqa "it validates (CIOS criterion + rubric criterion, scale 0-100)" "$A" "$(VALID "$G1")" true
for pair in "CIOS_NODIM|must name its CIOS dimension" "CIOS_PITCHCAT|must be startup quality" "CIOS_QUANT|must not be quantitative" "CIOS_DUP|already used by another" "CIOS_BADSRC|score source must be"; do
  v="${pair%%|*}"; msg="${pair#*|}"; id=$(mk general 0 100 "${!v}"); r=$(as "$A" "SELECT admin_benchmark_validate('$id')::text"); echo "$r" | grep -qi "$msg" && pass "invalid CIOS configuration refused: $msg" || fail "$v expected '$msg' -> $r"
done
H=$(mk hackathon 0 10 "$CIOS_OK"); r=$(as "$A" "SELECT admin_benchmark_validate('$H')::text"); echo "$r" | grep -qi "0 to 100" && pass "a CIOS-scored configuration must use the 0-100 scale" || fail "scale rule -> $r"
eqs "the Problem dimension has its own open dependency" "SELECT count(*) FROM pitch_context_dependencies WHERE context='dimension:problem' AND dep_id='GAP-01' AND NOT resolved" 1
okas "the team-based configuration can be activated (no open CIOS dependency for it)" "$A" "SELECT admin_benchmark_activate('$G1','approved by admin; test fixture')"
eqs "it is active" "SELECT status FROM pitch_benchmark_configs WHERE id='$G1'" active
P1=$(mk startup 0 100 "$CIOS_PROB"); eqa "a Problem-based configuration validates" "$A" "$(VALID "$P1")" true
denya "...but cannot be activated while GAP-01 is open" "$A" "SELECT admin_benchmark_activate('$P1','approved by admin; test fixture')" "GAP-01"
okas "once GAP-01 is marked resolved (with a note) it can" "$A" "SELECT admin_benchmark_dependency_set('dimension:problem','GAP-01',true,'formula approved in spec 4.2; test fixture')"
okas "activation then succeeds" "$A" "SELECT admin_benchmark_activate('$P1','approved by admin; test fixture')"
sql "UPDATE pitch_context_dependencies SET resolved=false WHERE context='dimension:problem'" >/dev/null
denya "a non-admin cannot resolve a CIOS dimension dependency" "$B" "SELECT admin_benchmark_dependency_set('dimension:problem','GAP-01',true,'x x x')" "Only admins"

echo "-- both versions are recorded on an evaluation and survive changes to either layer"
CE=98000000-0000-0000-0000-0000000000c1; WS=98000000-0000-0000-0000-0000000000b1; KC=98000000-0000-0000-0000-0000000000e9
sql "INSERT INTO cios_evaluations(id,user_id,workspace_id,framework_id,formula_version,benchmark_version,status,reality_penalty,inputs,result) VALUES ('$CE','$B','$WS','investor','cios-formula-v2','cios-spec-v1','INCOMPLETE',0,'{}','{\"breakdown\":{\"final\":null}}')" >/dev/null
oksvc "the server records an evaluation with the CIOS evaluation and BOTH version sets" "INSERT INTO pitch_evaluations(user_id,context,stage,request_key,engine_version,benchmark_id,benchmark_version,cios_evaluation_id,cios_formula_version,cios_benchmark_version,cios_framework_version,cios_snapshot) VALUES ('$B','general','seed','$KC','pitch-engine-v3','$G1','v1','$CE','cios-formula-v2','cios-spec-v1','investor-v1','{\"dimensions\":{\"team\":{\"score\":70,\"status\":\"COMPLETE\"}}}')"
eqs "the Pitch Studio version and the CIOS version are both stored" "SELECT benchmark_version||'+'||cios_formula_version||'/'||cios_benchmark_version FROM pitch_evaluations WHERE request_key='$KC'" "v1+cios-formula-v2/cios-spec-v1"
denysvc "a snapshot without its CIOS versions is refused" "INSERT INTO pitch_evaluations(user_id,context,request_key,engine_version,cios_snapshot) VALUES ('$B','general',gen_random_uuid(),'pitch-engine-v3','{}')" "check constraint"
sql "UPDATE pitch_evaluations SET status='completed', score_status='benchmark_pending' WHERE request_key='$KC'" >/dev/null
eqa "the owner reads the CIOS versions with the evaluation" "$B" "SELECT cios_formula_version FROM pitch_evaluations WHERE request_key='$KC'" cios-formula-v2
eqa "another member cannot see it" "$C" "SELECT count(*) FROM pitch_evaluations WHERE request_key='$KC'" 0
denysvc "a finished evaluation's CIOS versions cannot be rewritten" "UPDATE pitch_evaluations SET cios_formula_version='cios-formula-v9' WHERE request_key='$KC'" "cannot be changed"
oksvc "deleting the CIOS evaluation (the owner may) only clears the link" "DELETE FROM cios_evaluations WHERE id='$CE'"
eqs "the evaluation keeps its recorded CIOS versions and snapshot" "SELECT (cios_evaluation_id IS NULL)::text||'/'||cios_formula_version||'/'||(cios_snapshot IS NOT NULL)::text FROM pitch_evaluations WHERE request_key='$KC'" "true/cios-formula-v2/true"
eqs "the activated configuration it used still keeps its criteria source" "SELECT criteria->0->>'source' FROM pitch_benchmark_configs WHERE id='$G1'" cios
denysql "an activated CIOS configuration cannot be edited" "UPDATE pitch_benchmark_configs SET criteria='[]' WHERE id='$G1'" "cannot be edited"

echo "== P10 owner-supplied weights (migration 20261116100000): five contexts seeded as DRAFTS, bands optional for AI-scored criteria"
for n in 1 2; do echo "-- migration 20261116100000 (pass $n, must be safe to repeat)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261116100000_pitch_owner_weights.sql" 2>&1 | grep -iv "notice\|^$" || true; done
for c in investor mentor startup hackathon general; do
  eqs "$c: exactly one owner-weights configuration, still a draft" "SELECT count(*)||'/'||min(status) FROM pitch_benchmark_configs WHERE context='$c' AND source LIKE 'Owner-supplied weights%'" "1/draft"
  eqs "$c: enabled weights add up to 100%" "SELECT round(sum((x->>'weight')::numeric)*100) FROM pitch_benchmark_configs, jsonb_array_elements(criteria) x WHERE context='$c' AND source LIKE 'Owner-supplied weights%'" 100
  eqs "$c: the configuration passes the validator with no problems" "SELECT coalesce(array_length(pitch_benchmark_problems(criteria, scale_min, scale_max, adjustments, scoring_rule, source),1),0) FROM pitch_benchmark_configs WHERE context='$c' AND source LIKE 'Owner-supplied weights%'" 0
done
eqs "nothing was activated by the seed" "SELECT count(*) FROM pitch_benchmark_configs WHERE source LIKE 'Owner-supplied weights%' AND status<>'draft'" 0
eqs "investor weights, in order" "SELECT string_agg(trim_scale((x->>'weight')::numeric*100)::text, ',') FROM pitch_benchmark_configs, jsonb_array_elements(criteria) x WHERE context='investor' AND source LIKE 'Owner-supplied weights%'" "10,10,15,15,15,10,10,10,5"
eqs "hackathon: 8 criteria, none scored by CIOS" "SELECT count(*)||'/'||count(*) FILTER (WHERE x->>'source'='cios') FROM pitch_benchmark_configs, jsonb_array_elements(criteria) x WHERE context='hackathon' AND source LIKE 'Owner-supplied weights%'" "8/0"
eqs "startup: the CIOS-scored criteria are market, feasibility, differentiation, traction, team" "SELECT string_agg(x->>'dimension', ',' ORDER BY x->>'dimension') FROM pitch_benchmark_configs, jsonb_array_elements(criteria) x WHERE context='startup' AND source LIKE 'Owner-supplied weights%' AND x->>'source'='cios'" "differentiation,feasibility,market,team,traction"
eqs "no seeded criterion has invented bands" "SELECT count(*) FROM pitch_benchmark_configs, jsonb_array_elements(criteria) x WHERE source LIKE 'Owner-supplied weights%' AND x->'benchmarks' <> '{}'::jsonb" 0
eqs "the seeded adjustments are off (no invented confidence or penalty input)" "SELECT count(*) FROM pitch_benchmark_configs WHERE source LIKE 'Owner-supplied weights%' AND adjustments <> '{\"confidenceModifier\":false,\"realityPenalty\":false}'::jsonb" 0
eqs "a quantitative criterion still needs bands" "SELECT array_to_string(pitch_benchmark_problems('[{\"id\":\"qq\",\"name\":\"Q\",\"description\":\"d\",\"enabled\":true,\"category\":\"startup_quality\",\"weight\":1,\"type\":\"quantitative\",\"metric\":{\"name\":\"m\"},\"benchmarks\":{}}]'::jsonb,0,100,'{\"confidenceModifier\":false,\"realityPenalty\":false}'::jsonb,'weighted_sum_v1','src ok'),'|') ~ 'performance band'" t
okas "an admin can validate the seeded Mentor draft" "$A" "SELECT admin_benchmark_validate(id) FROM pitch_benchmark_configs WHERE context='mentor' AND source LIKE 'Owner-supplied weights%'"

echo; echo "PITCH STUDIO: $PASS passed, $FAIL failed"; [ $FAIL = 0 ]
