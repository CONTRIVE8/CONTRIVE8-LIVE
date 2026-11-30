#!/bin/bash
# Maintenance mode on COLLABORATIVE WORKSPACES. The workspace tables only exist in a database built with the team migrations, so this works on a copy of the
# team template (made by run_team_tests.sh), applies the admin-improvements migration twice there, and checks the gate on every workspace write path.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"
BASE="${TEST_DB:-msgtest}"
DB="${BASE}_adminws"
if ! $PSQL -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname='${BASE}_team_tpl'" | grep -q 1; then echo "run run_team_tests.sh first (it builds ${BASE}_team_tpl)"; exit 1; fi
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}_team_tpl" 2>&1 | grep -v NOTICE
# the same build order production has: stubs, Ideas Hub, collaborative workspaces, connections picker, then the admin improvements (twice)
$PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$DIR/00i_idea_stubs.sql" 2>&1 | grep -iv "notice\|^$"
for f in 20261028100000_ideas_hub_my_ideas 20261031100000_collaborative_workspaces 20261031110000_workspace_connections_picker; do
  $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/$f.sql" 2>&1 | grep -iv "notice\|^$"
done
for pass in 1 2; do $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261105100000_admin_improvements.sql" 2>&1 | grep -iv "notice\|^$"; done
A=98000000-0000-0000-0000-00000000000a; B=98000000-0000-0000-0000-00000000000b; AD=98000000-0000-0000-0000-00000000000d
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
chk() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "$4"; then echo "PASS  $1  ($4)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' -> $out"; FAIL=$((FAIL+1)); fi; }
ok()  { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
eqs() { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }

sql "TRUNCATE public.user_roles; TRUNCATE public.notifications; TRUNCATE auth.users CASCADE; DELETE FROM public.idea_workspaces;
 INSERT INTO auth.users(id,email) VALUES ('$A','a@x.io'),('$B','b@x.io'),('$AD','ad@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$A','Ann','wsann'),('$B','Bob','wsbob'),('$AD','Dev Admin','wsadm');
 INSERT INTO public.user_roles(user_id,role) VALUES ('$A','student'),('$B','student'),('$AD','admin');
 UPDATE public.platform_settings SET maintenance_mode=false;" >/dev/null
echo "=== WS. Maintenance mode and collaborative workspaces ==="
OUT=$(as $A "SELECT public.create_team_workspace('Team Alpha','A shared idea','EdTech','98000000-0000-0000-0000-000000000001','[]'::jsonb);" | tail -1)
W=$(echo "$OUT" | sed -n 's/.*"workspace_id": *"\([^"]*\)".*/\1/p')
eqs "WS1. a workspace is created while the platform is running normally" "SELECT count(*) FROM public.idea_workspaces WHERE id='$W';" 1
ok  "WS2. ...and its owner adds a task" $A "INSERT INTO public.idea_tasks(workspace_id,user_id,title) VALUES ('$W','$A','first task');"
sql "UPDATE public.platform_settings SET maintenance_mode=true, maintenance_message='Back at 6pm';" >/dev/null
chk "WS3. creating a workspace is refused in maintenance" $A "SELECT public.create_team_workspace('Team Beta','x','EdTech','98000000-0000-0000-0000-000000000002','[]'::jsonb);" "maintenance_mode"
chk "WS4. adding a task is refused" $A "INSERT INTO public.idea_tasks(workspace_id,user_id,title) VALUES ('$W','$A','during');" "maintenance_mode"
chk "WS5. adding a note is refused" $A "INSERT INTO public.idea_notes(workspace_id,user_id,content) VALUES ('$W','$A','n');" "maintenance_mode"
chk "WS6. editing the workspace's own text is refused" $A "UPDATE public.idea_workspaces SET idea_name='Renamed' WHERE id='$W';" "maintenance_mode"
chk "WS7. inviting a member is refused" $A "SELECT public.invite_workspace_member('$W','wsbob','editor');" "maintenance_mode"
eqs "WS8. nothing was half-written: still one task and the old name" "SELECT (SELECT count(*) FROM public.idea_tasks WHERE workspace_id='$W')||'|'||(SELECT idea_name FROM public.idea_workspaces WHERE id='$W');" "1|Team Alpha"
eqs "WS9. the owner can still read the workspace" "SET ROLE authenticated; SET request.jwt.claim.sub='$A'; SELECT count(*) FROM public.idea_workspaces WHERE id='$W';" 1
ok  "WS10. an admin keeps working during maintenance" $AD "UPDATE public.idea_workspaces SET idea_name='Admin fix' WHERE id='$W';"
sql "UPDATE public.platform_settings SET maintenance_mode=false;" >/dev/null
ok  "WS11. maintenance off: tasks work again" $A "INSERT INTO public.idea_tasks(workspace_id,user_id,title) VALUES ('$W','$A','after');"
ok  "WS12. ...and inviting works again" $A "SELECT public.invite_workspace_member('$W','wsbob','editor');"
echo; echo "WORKSPACE MAINTENANCE RESULT: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
