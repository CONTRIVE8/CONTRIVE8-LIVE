#!/bin/bash
# CIOS evaluation history (migration 20261111100000_cios_evaluations): immutable snapshots, ownership and workspace access, the arithmetic
# the database re-checks, retry safety and link integrity. Everything runs AS the signed-in person (SET ROLE authenticated + JWT subject),
# so a PASS means the DATABASE refused, not the UI. People: A owner/admin, B editor, C viewer, E outsider.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"
BASE="${TEST_DB:-msgtest}"
DB="${BASE}_cios"
if ! $PSQL -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname='${BASE}_team_tpl'" | grep -q 1; then $PSQL -d postgres -q -c "CREATE DATABASE ${BASE}_team_tpl TEMPLATE ${BASE}" 2>&1 | grep -v NOTICE; fi
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}_team_tpl" 2>&1 | grep -v NOTICE
A=98000000-0000-0000-0000-00000000000a; B=98000000-0000-0000-0000-00000000000b; C=98000000-0000-0000-0000-00000000000c; E=98000000-0000-0000-0000-00000000000e
W=98000000-0000-0000-0000-0000000000a1; W2=98000000-0000-0000-0000-0000000000a2
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
denyx() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "$4"; then echo "PASS  $1  (blocked: $4)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected an error containing '$4' -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }
anondeny() { local out; out=$(anon "$2"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1  (signed-out caller allowed) -> $out"; FAIL=$((FAIL+1)); fi; }

$PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$DIR/00i_idea_stubs.sql" 2>&1 | grep -iv "notice\|^$" || true
for f in 20261028100000_ideas_hub_my_ideas 20261031100000_collaborative_workspaces 20261031110000_workspace_connections_picker; do
  for pass in 1 2; do echo "== $f (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/$f.sql" 2>&1 | grep -iv "notice\|^$" || true; done
done
for pass in 1 2; do echo "== 20261111100000_cios_evaluations (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261111100000_cios_evaluations.sql" 2>&1 | grep -iv "notice\|^$" || true; done
sql "TRUNCATE public.user_roles; TRUNCATE public.notifications; TRUNCATE auth.users CASCADE; DELETE FROM public.idea_workspaces;
 INSERT INTO auth.users(id,email) VALUES ('$A','a@x.io'),('$B','b@x.io'),('$C','c@x.io'),('$E','e@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$A','Ann','annlead'),('$B','Bob','bobedit'),('$C','Cy','cyview'),('$E','Eve','eveout');
 INSERT INTO public.user_roles(user_id,role) VALUES ('$A','student'),('$B','student'),('$C','student'),('$E','student');
 INSERT INTO public.idea_workspaces(id,user_id,idea_name,domain) VALUES ('$W','$A','Alpha','EdTech'),('$W2','$E','Eves own','FinTech');
 INSERT INTO public.workspace_members(workspace_id,user_id,role) VALUES ('$W','$A','admin'),('$W','$B','editor'),('$W','$C','viewer'),('$W2','$E','admin')
   ON CONFLICT (workspace_id,user_id) DO UPDATE SET role=EXCLUDED.role;" >/dev/null

# a consistent row: framework 70, confidence 80 -> modifier 0.94, penalty 7 -> final = max(0, 70*0.94 - 7) = 58.8
row() { # owner workspace [task] [overrides...]
  echo "INSERT INTO public.cios_evaluations(user_id,workspace_id,task_id,framework_id,framework_version,formula_version,benchmark_version,status,framework_score,confidence_score,confidence_modifier,reality_penalty,final_score,inputs,result)
        VALUES ('$1',${2:-NULL},${3:-NULL},'investor','investor-v1','cios-formula-v2','cios-spec-v1','COMPLETE',70,80,0.94,7,58.8,'{\"customers\":500}','{\"breakdown\":{\"final\":58.8}}')"
}
echo "=== E1. Who can save a snapshot ==="
ok    "the owner saves an evaluation for their startup" $A "$(row $A "'$W'")"
ok    "an editor member saves one for the shared startup (as themselves)" $B "$(row $B "'$W'")"
denyx "a viewer cannot save one" $C "$(row $C "'$W'")" "row-level security"
denyx "an outsider cannot save one into someone else's startup" $E "$(row $E "'$W'")" "row-level security"
denyx "nobody can save one in another person's name" $A "$(row $B "'$W'")" "row-level security"
ok    "an evaluation without a startup is allowed (owner only)" $E "$(row $E NULL)"
anondeny "a signed-out caller cannot save" "$(row $A "'$W'")"

echo "=== E2. Who can read them ==="
eq "the owner sees both of the startup's evaluations" $A "SELECT count(*)::text FROM public.cios_evaluations WHERE workspace_id='$W'" 2
eq "a viewer member can read the startup's history" $C "SELECT count(*)::text FROM public.cios_evaluations WHERE workspace_id='$W'" 2
eq "an editor member can read it" $B "SELECT count(*)::text FROM public.cios_evaluations WHERE workspace_id='$W'" 2
eq "an outsider sees none of it" $E "SELECT count(*)::text FROM public.cios_evaluations WHERE workspace_id='$W'" 0
eq "an outsider only sees their own" $E "SELECT count(*)::text FROM public.cios_evaluations" 1
anondeny "a signed-out caller cannot read" "SELECT count(*) FROM public.cios_evaluations"

echo "=== E3. Snapshots never change ==="
EV=$(sql "SELECT id FROM public.cios_evaluations WHERE user_id='$A' AND workspace_id='$W' LIMIT 1" | tail -1)
as "$A" "UPDATE public.cios_evaluations SET final_score=99, framework_score=99 WHERE id='$EV'" >/dev/null
eqs "the owner's UPDATE changed nothing (no update policy)" "SELECT final_score::text FROM public.cios_evaluations WHERE id='$EV'" 58.800000
out=$(sql "UPDATE public.cios_evaluations SET final_score=99, framework_score=99 WHERE id='$EV'"); if echo "$out" | grep -qi "cannot be changed"; then echo "PASS  the database itself refuses to rewrite a saved evaluation"; PASS=$((PASS+1)); else echo "FAIL  trigger did not stop the rewrite -> $out"; FAIL=$((FAIL+1)); fi
out=$(sql "UPDATE public.cios_evaluations SET result='{\"breakdown\":{\"final\":58.8},\"x\":1}' WHERE id='$EV'"); if echo "$out" | grep -qi "cannot be changed"; then echo "PASS  the stored result and inputs cannot be rewritten either"; PASS=$((PASS+1)); else echo "FAIL  -> $out"; FAIL=$((FAIL+1)); fi
eq  "a collaborator cannot delete the owner's evaluation (0 rows)" $B "WITH d AS (DELETE FROM public.cios_evaluations WHERE id='$EV' RETURNING 1) SELECT count(*)::text FROM d" 0
eq  "the owner can delete their own history" $A "WITH d AS (DELETE FROM public.cios_evaluations WHERE id='$EV' RETURNING 1) SELECT count(*)::text FROM d" 1

echo "=== E4. The database re-checks the arithmetic ==="
bad() { echo "INSERT INTO public.cios_evaluations(user_id,workspace_id,framework_id,formula_version,benchmark_version,status,framework_score,confidence_score,confidence_modifier,reality_penalty,final_score,inputs,result) VALUES ('$A','$W','investor','cios-formula-v2','cios-spec-v1',$1)"; }
denyx "a final score that does not follow framework x modifier - penalty is refused" $A "$(bad "'COMPLETE',70,80,0.94,7,90,'{}','{\"breakdown\":{\"final\":90}}'")" "cios_final_formula"
denyx "a final score ABOVE framework x modifier is refused" $A "$(bad "'COMPLETE',70,80,0.94,0,70,'{}','{\"breakdown\":{\"final\":70}}'")" "cios_final_formula"
denyx "a modifier that does not match its confidence is refused" $A "$(bad "'COMPLETE',70,80,1,7,63,'{}','{\"breakdown\":{\"final\":63}}'")" "cios_modifier_formula"
denyx "a result whose own breakdown disagrees with the column is refused" $A "$(bad "'COMPLETE',70,80,0.94,7,58.8,'{}','{\"breakdown\":{\"final\":10}}'")" "cios_columns_match_result"
denyx "a COMPLETE evaluation must have a final score" $A "$(bad "'COMPLETE',70,80,0.94,7,NULL,'{}','{\"breakdown\":{\"final\":null}}'")" "cios_final_matches_status"
denyx "an unfinished evaluation cannot carry a final score" $A "$(bad "'PARTIAL',70,80,0.94,7,58.8,'{}','{\"breakdown\":{\"final\":58.8}}'")" "cios_final_matches_status"
denyx "a negative penalty is refused" $A "$(bad "'COMPLETE',70,80,0.94,-7,77.8,'{}','{\"breakdown\":{\"final\":77.8}}'")" "reality_penalty"
denyx "a penalty above the largest band (15) is refused" $A "$(bad "'COMPLETE',70,80,0.94,16,49.8,'{}','{\"breakdown\":{\"final\":49.8}}'")" "reality_penalty"
denyx "a framework score above 100 is refused" $A "$(bad "'UNSUPPORTED',120,NULL,NULL,0,NULL,'{}','{\"breakdown\":{\"final\":null}}'")" "framework_score"
denyx "a final score above 100 is refused" $A "$(bad "'COMPLETE',120,80,0.94,0,112.8,'{}','{\"breakdown\":{\"final\":112.8}}'")" "final_score"
denyx "an unknown status is refused" $A "$(bad "'DONE',NULL,NULL,NULL,0,NULL,'{}','{\"breakdown\":{\"final\":null}}'")" "status"
ok    "the final score is floored at 0 (framework 10 x 0.7 - 15)" $A "$(bad "'COMPLETE',10,0,0.7,15,0,'{}','{\"breakdown\":{\"final\":0}}'")"
ok    "an UNSUPPORTED evaluation is saved with no scores, not with zeros" $A "$(bad "'UNSUPPORTED',NULL,NULL,NULL,0,NULL,'{}','{\"breakdown\":{\"final\":null}}'")"
denyx "inputs must be a JSON object" $A "$(bad "'UNSUPPORTED',NULL,NULL,NULL,0,NULL,'[1]','{\"breakdown\":{\"final\":null}}'")" "inputs"
denyx "an oversized snapshot is refused" $A "$(bad "'UNSUPPORTED',NULL,NULL,NULL,0,NULL,(SELECT jsonb_build_object('x', repeat('a',210000))),'{\"breakdown\":{\"final\":null}}'")" "inputs"

echo "=== E5. Retries and links ==="
T1=98000000-0000-0000-0000-0000000000b1; T2=98000000-0000-0000-0000-0000000000b2
sql "INSERT INTO public.ai_tasks(id,user_id,workspace_id,module_type,task_type) VALUES ('$T1','$A','$W','market','cios_evaluation'),('$T2','$E',NULL,'market','cios_evaluation')" >/dev/null
ok    "a finished task is saved to history once" $A "$(row $A "'$W'" "'$T1'")"
denyx "retrying the same task cannot add a second row" $A "$(row $A "'$W'" "'$T1'")" "cios_evaluations_task_uniq"
denyx "a snapshot cannot be linked to someone else's task" $A "$(row $A "'$W'" "'$T2'")" "not yours"
sql "DELETE FROM public.ai_tasks WHERE id='$T1'" >/dev/null
eqs   "deleting the task keeps the history and clears the link" "SELECT count(*)::text||'/'||count(task_id)::text FROM public.cios_evaluations WHERE user_id='$A' AND workspace_id='$W' AND final_score=58.8" "1/0"
OLD=$(sql "SELECT id FROM public.cios_evaluations WHERE user_id='$A' AND workspace_id='$W' AND final_score=58.8 LIMIT 1" | tail -1)
ok    "a re-evaluation points at the one it follows" $A "INSERT INTO public.cios_evaluations(user_id,workspace_id,supersedes_id,framework_id,formula_version,benchmark_version,status,reality_penalty,inputs,result) VALUES ('$A','$W','$OLD','investor','cios-formula-v2','cios-spec-v1','INCOMPLETE',0,'{}','{\"breakdown\":{\"final\":null}}')"
EB=$(sql "SELECT id FROM public.cios_evaluations WHERE user_id='$B' AND workspace_id='$W' LIMIT 1" | tail -1)
denyx "it cannot point at someone else's evaluation" $A "INSERT INTO public.cios_evaluations(user_id,workspace_id,supersedes_id,framework_id,formula_version,benchmark_version,status,reality_penalty,inputs,result) VALUES ('$A','$W','$EB','investor','cios-formula-v2','cios-spec-v1','INCOMPLETE',0,'{}','{\"breakdown\":{\"final\":null}}')" "own evaluations"
eq    "the old evaluation is unchanged by the new one" $A "SELECT final_score::text FROM public.cios_evaluations WHERE id='$OLD'" 58.800000
as "$A" "DELETE FROM public.cios_evaluations WHERE id='$OLD'" >/dev/null
eqs   "deleting the older evaluation keeps the newer one" "SELECT count(*)::text||'/'||count(supersedes_id)::text FROM public.cios_evaluations WHERE user_id='$A' AND workspace_id='$W' AND status='INCOMPLETE'" "1/0"

echo "=== E6. Removing a startup removes its history; the table is not reachable without a session ==="
sql "DELETE FROM public.idea_workspaces WHERE id='$W2'" >/dev/null
eqs "history of a deleted startup goes with it" "SELECT count(*)::text FROM public.cios_evaluations WHERE workspace_id='$W2'" 0
eqs "row level security is on" "SELECT relrowsecurity::text FROM pg_class WHERE oid='public.cios_evaluations'::regclass" true
eqs "there is no UPDATE policy" "SELECT count(*)::text FROM pg_policies WHERE tablename='cios_evaluations' AND cmd='UPDATE'" 0
eqs "authenticated has no UPDATE privilege" "SELECT has_table_privilege('authenticated','public.cios_evaluations','UPDATE')::text" false
eqs "anon has no privileges at all" "SELECT (has_table_privilege('anon','public.cios_evaluations','SELECT') OR has_table_privilege('anon','public.cios_evaluations','INSERT'))::text" false

echo; echo "CIOS EVALUATIONS: $PASS passed, $FAIL failed"; [ "$FAIL" -eq 0 ]
