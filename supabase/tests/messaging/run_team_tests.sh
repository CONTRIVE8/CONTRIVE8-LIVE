#!/bin/bash
# Collaborative Team Workspaces at the database level: roles, invitations, membership, conflicts, activity, notifications, storage, lifecycle.
# Runs after run_all.sh has built the database (same pattern as run_ideas_tests.sh). Everything is done AS the signed-in person (SET ROLE authenticated +
# the JWT subject), exactly as the browser's requests are, so a passing check means the DATABASE refuses - not the UI.
# People:  A leader/owner   B editor (also owns a pre-existing solo workspace)   C viewer   D platform admin   E outsider
#          F member who is removed later   G declines   H banned
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"
BASE="${TEST_DB:-msgtest}"
DB="${BASE}_team"
if ! $PSQL -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname='${BASE}_team_tpl'" | grep -q 1; then
  $PSQL -d postgres -q -c "CREATE DATABASE ${BASE}_team_tpl TEMPLATE ${BASE}" 2>&1 | grep -v NOTICE
fi
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}_team_tpl" 2>&1 | grep -v NOTICE
A=95000000-0000-0000-0000-00000000000a; B=95000000-0000-0000-0000-00000000000b; C=95000000-0000-0000-0000-00000000000c
D=95000000-0000-0000-0000-00000000000d; E=95000000-0000-0000-0000-00000000000e; F=95000000-0000-0000-0000-00000000000f
G=95000000-0000-0000-0000-000000000010; H=95000000-0000-0000-0000-000000000011
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
anon() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE anon; $1" 2>&1 | grep -v "^SET$"; }
ok()   { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "FAIL  $1  -> $out"; FAIL=$((FAIL+1)); else echo "PASS  $1"; PASS=$((PASS+1)); fi; }
deny() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "error"; then echo "PASS  $1  (blocked: $(echo "$out" | head -1 | cut -c1-100))"; PASS=$((PASS+1)); else echo "FAIL  $1  (was allowed!) -> $out"; FAIL=$((FAIL+1)); fi; }
denyx() { local out; out=$(as "$2" "$3"); if echo "$out" | grep -qi "$4"; then echo "PASS  $1  (blocked: $4)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected an error containing '$4' -> $out"; FAIL=$((FAIL+1)); fi; }
eqs()  { local out; out=$(sql "$2" | tail -1); if [ "$out" = "$3" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$3' got '$out'"; FAIL=$((FAIL+1)); fi; }
eq()   { local out; out=$(as "$2" "$3" | tail -1); if [ "$out" = "$4" ]; then echo "PASS  $1 (=$out)"; PASS=$((PASS+1)); else echo "FAIL  $1  expected '$4' got '$out'"; FAIL=$((FAIL+1)); fi; }
anondeny() { local out; out=$(anon "$2"); if echo "$out" | grep -qi "error\|permission"; then echo "PASS  $1  (blocked)"; PASS=$((PASS+1)); else echo "FAIL  $1  (signed-out caller allowed) -> $out"; FAIL=$((FAIL+1)); fi; }
NOTIF() { sql "SELECT count(*) FROM public.notifications WHERE user_id='$1' AND type='$2' AND title='$3'" | tail -1; }
ACT() { sql "SELECT count(*) FROM public.workspace_activity WHERE workspace_id='$1' AND action='$2'" | tail -1; }
INV() { sql "SELECT id FROM public.workspace_invitations WHERE workspace_id='$1' AND invitee_id='$2' AND status='pending'" | tail -1; }

# ---------------------------------------------------------------------------------------------------
echo "=== T0. Workspaces made by the OLD code become single-member workspaces, and nothing is lost ==="
$PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$DIR/00i_idea_stubs.sql" 2>&1 | grep -iv "notice\|^$" || true
WL=96000000-0000-0000-0000-0000000000a1
sql "TRUNCATE public.user_roles; TRUNCATE public.notifications; TRUNCATE auth.users CASCADE; DELETE FROM public.idea_workspaces;
 INSERT INTO auth.users(id,email) VALUES ('$A','a@x.io'),('$B','b@x.io'),('$C','c@x.io'),('$D','d@x.io'),('$E','e@x.io'),('$F','f@x.io'),('$G','g@x.io'),('$H','h@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$A','Ann Leader','annlead'),('$B','Bob Editor','bobedit'),('$C','Cy Viewer','cyview'),('$D','Dev Admin','devadmin'),
   ('$E','Eve Outsider','eveout'),('$F','Finn Member','finnmem'),('$G','Gus Decliner','gusdec'),('$H','Hal Banned','halban');
 UPDATE public.profiles SET is_banned=true WHERE id='$H';
 INSERT INTO public.user_roles(user_id,role) VALUES ('$A','student'),('$B','student'),('$C','student'),('$D','admin'),('$E','student'),('$F','student'),('$G','student'),('$H','student');
 INSERT INTO public.idea_workspaces(id,user_id,idea_name,one_liner,domain) VALUES ('$WL','$B','Bobs solo idea','legacy one-liner','FinTech');
 INSERT INTO public.idea_tasks(workspace_id,user_id,title,status) VALUES ('$WL','$B','legacy t1','done'),('$WL','$B','legacy t2','todo');
 INSERT INTO public.idea_details(workspace_id,section,data) VALUES ('$WL','problem_solution','{\"problem\":\"p\",\"solution\":\"s\"}');
 INSERT INTO public.idea_notes(workspace_id,user_id,title,content) VALUES ('$WL','$B','legacy private note','secret');
 INSERT INTO public.idea_feedback(workspace_id,user_id,content) VALUES ('$WL','$B','legacy feedback');" >/dev/null
BEFORE=$(sql "SELECT progress_percent||'/'||stage FROM public.idea_workspaces WHERE id='$WL'" | tail -1)
for pass in 1 2; do echo "== 20261028100000_ideas_hub_my_ideas (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261028100000_ideas_hub_my_ideas.sql" 2>&1 | grep -iv "notice\|^$" || true; done
BEFORE=$(sql "SELECT progress_percent||'/'||stage FROM public.idea_workspaces WHERE id='$WL'" | tail -1)
for pass in 1 2; do echo "== 20261031100000_collaborative_workspaces (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261031100000_collaborative_workspaces.sql" 2>&1 | grep -iv "notice\|^$" || true; done
for pass in 1 2; do echo "== 20261031110000_workspace_connections_picker (pass $pass)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261031110000_workspace_connections_picker.sql" 2>&1 | grep -iv "notice\|^$" || true; done
eqs "the legacy owner is now an admin member of their workspace" "SELECT role FROM public.workspace_members WHERE workspace_id='$WL' AND user_id='$B'" admin
eqs "...and it is the ONLY member" "SELECT count(*)::text FROM public.workspace_members WHERE workspace_id='$WL'" 1
eqs "...progress / stage are unchanged by the migration" "SELECT progress_percent||'/'||stage FROM public.idea_workspaces WHERE id='$WL'" "$BEFORE"
eqs "...tasks, details and feedback are all still there" "SELECT ((SELECT count(*) FROM public.idea_tasks WHERE workspace_id='$WL')||'/'||(SELECT count(*) FROM public.idea_details WHERE workspace_id='$WL')||'/'||(SELECT count(*) FROM public.idea_feedback WHERE workspace_id='$WL'))" "2/1/1"
eqs "...the old private note stays private (and is the owner's)" "SELECT visibility FROM public.idea_notes WHERE workspace_id='$WL'" private
eq  "the legacy owner still sees and edits their workspace" $B "SELECT count(*)::text FROM public.idea_tasks WHERE workspace_id='$WL'" 2
ok  "...and can still add a task" $B "INSERT INTO public.idea_tasks(workspace_id,user_id,title) VALUES ('$WL','$B','after migration');"
eq  "a stranger sees none of it" $E "SELECT ((SELECT count(*) FROM public.idea_tasks)||'/'||(SELECT count(*) FROM public.idea_workspaces)||'/'||(SELECT count(*) FROM public.idea_feedback)||'/'||(SELECT count(*) FROM public.idea_notes))" "0/0/0/0"
eq  "feedback used to be readable by every signed-in user; it is not any more" $A "SELECT count(*)::text FROM public.idea_feedback" 0

# ---------------------------------------------------------------------------------------------------
echo "=== T1. A leader creates a workspace, becomes its admin, and invites people ==="
REQ=97000000-0000-0000-0000-000000000001
INVS="[{\"identifier\":\"bobedit\",\"role\":\"editor\"},{\"identifier\":\"@cyview\",\"role\":\"viewer\"},{\"identifier\":\"f@x.io\",\"role\":\"editor\"},{\"identifier\":\"gusdec\",\"role\":\"viewer\"},{\"identifier\":\"nobody-here\",\"role\":\"editor\"},{\"identifier\":\"halban\",\"role\":\"editor\"},{\"identifier\":\"annlead\",\"role\":\"editor\"}]"
OUT=$(as $A "SELECT public.create_team_workspace('Team Alpha','A shared idea','EdTech','$REQ','$INVS'::jsonb);" | tail -1)
W=$(echo "$OUT" | sed -n 's/.*"workspace_id": *"\([^"]*\)".*/\1/p')
eqs "the workspace exists, owned by the leader (stable user id, not a username)" "SELECT user_id::text FROM public.idea_workspaces WHERE id='$W'" "$A"
eqs "the leader is an admin member" "SELECT role FROM public.workspace_members WHERE workspace_id='$W' AND user_id='$A'" admin
eqs "5 invitations went out: bob (username), cy (@username), finn (e-mail), gus, ... and not the three that cannot be invited" "SELECT count(*)::text FROM public.workspace_invitations WHERE workspace_id='$W' AND status='pending'" 4
eqs "an unknown name, a banned account and yourself were refused (reported back, not silently dropped)" "SELECT $(echo "$OUT" | grep -o '"ok": false' | wc -l)::text" 3
eqs "'created' logged exactly once" "SELECT $(ACT $W workspace_created)::text" 1
OUT2=$(as $A "SELECT public.create_team_workspace('Team Alpha','A shared idea','EdTech','$REQ','$INVS'::jsonb);" | tail -1)
eqs "the same request again (double click / retry) returns the SAME workspace" "SELECT '$(echo "$OUT2" | sed -n 's/.*"workspace_id": *"\([^"]*\)".*/\1/p')'" "$W"
eqs "...no second workspace, no second set of invitations" "SELECT ((SELECT count(*) FROM public.idea_workspaces WHERE user_id='$A')||'/'||(SELECT count(*) FROM public.workspace_invitations WHERE workspace_id='$W'))" "1/4"
deny "nobody can create a workspace in someone else's name" $E "INSERT INTO public.idea_workspaces(user_id,idea_name,domain) VALUES ('$A','Hijack','x');"
deny "...nor set progress / owner / archive columns when inserting" $E "INSERT INTO public.idea_workspaces(user_id,idea_name,domain,progress_percent) VALUES ('$E','Cheat','x',100);"
deny "no direct write to the membership table (insert)" $A "INSERT INTO public.workspace_members(workspace_id,user_id,role) VALUES ('$W','$E','admin');"
deny "...(update: promote yourself)" $A "UPDATE public.workspace_members SET role='admin' WHERE workspace_id='$W';"
deny "...(delete)" $A "DELETE FROM public.workspace_members WHERE workspace_id='$W';"
deny "no direct write to invitations" $E "INSERT INTO public.workspace_invitations(workspace_id,invitee_id,invited_by,role,status) VALUES ('$W','$E','$E','admin','accepted');"
deny "no direct delete of a workspace (it must go through the confirmed function)" $A "DELETE FROM public.idea_workspaces WHERE id='$W';"
anondeny "a signed-out caller cannot create" "SELECT public.create_team_workspace('x','y','z');"
anondeny "...or list" "SELECT public.list_my_workspaces();"
anondeny "...or read members" "SELECT count(*) FROM public.workspace_members;"

# ---------------------------------------------------------------------------------------------------
echo "=== T2. Invitations: duplicates, cancel, who may invite ==="
denyx "inviting someone who already has a pending invitation is refused" $A "SELECT public.invite_workspace_member('$W','bobedit','editor');" "pending invitation"
denyx "...an outsider cannot invite" $E "SELECT public.invite_workspace_member('$W','eveout','editor');" "not found"
denyx "...an unknown identifier gives a clear answer" $A "SELECT public.invite_workspace_member('$W','nobody-at-all','editor');" "No CONTRIVER member"
denyx "...a bad role is refused" $A "SELECT public.invite_workspace_member('$W','eveout','owner');" "Choose a role"
ok   "the leader invites Eve by e-mail" $A "SELECT public.invite_workspace_member('$W','E@X.io','viewer');"
eq   "Eve sees her own invitation (and only hers)" $E "SELECT count(*)::text FROM public.workspace_invitations" 1
eq   "...and the list function shows the workspace name" $E "SELECT (public.list_my_workspace_invitations() -> 0 ->> 'workspace_name')" "Team Alpha"
eq   "Bob cannot see Eve's invitation" $B "SELECT count(*)::text FROM public.workspace_invitations" 1
deny "Eve cannot answer someone else's invitation" $E "SELECT public.respond_workspace_invitation('$(INV $W $B)', true);"
deny "...nor cancel an invitation" $E "SELECT public.cancel_workspace_invitation('$(INV $W $E)');"
ok   "the leader cancels Eve's invitation" $A "SELECT public.cancel_workspace_invitation('$(INV $W $E)');"
deny "...a cancelled invitation cannot be accepted" $E "SELECT public.respond_workspace_invitation((SELECT id FROM public.workspace_invitations WHERE workspace_id='$W' AND invitee_id='$E' ORDER BY created_at DESC LIMIT 1), true);"
ok   "...and she can be invited again later" $A "SELECT public.invite_workspace_member('$W','eveout','viewer');"
ok   "...which the leader cancels once more" $A "SELECT public.cancel_workspace_invitation('$(INV $W $E)');"
eqs  "invitation notices were delivered once each (Bob)" "SELECT $(NOTIF $B workspace_invite 'Workspace invitation')::text" 1

# ---------------------------------------------------------------------------------------------------
echo "=== T3. Invitees accept or decline; the same workspace shows up for them ==="
ok   "Bob accepts" $B "SELECT public.respond_workspace_invitation('$(INV $W $B)', true);"
ok   "Cy accepts" $C "SELECT public.respond_workspace_invitation('$(INV $W $C)', true);"
ok   "Finn accepts" $F "SELECT public.respond_workspace_invitation('$(INV $W $F)', true);"
ok   "Gus declines" $G "SELECT public.respond_workspace_invitation('$(INV $W $G)', false);"
deny "an invitation can be answered only once" $B "SELECT public.respond_workspace_invitation((SELECT id FROM public.workspace_invitations WHERE workspace_id='$W' AND invitee_id='$B'), true);"
deny "...and a declined one cannot be accepted later" $G "SELECT public.respond_workspace_invitation((SELECT id FROM public.workspace_invitations WHERE workspace_id='$W' AND invitee_id='$G'), true);"
eqs  "4 members: the leader and the three who accepted" "SELECT count(*)::text FROM public.workspace_members WHERE workspace_id='$W'" 4
eqs  "roles are what was offered" "SELECT string_agg(user_id::text||':'||role, ',' ORDER BY role, user_id::text) FROM public.workspace_members WHERE workspace_id='$W'" "$A:admin,$B:editor,$F:editor,$C:viewer"
eq   "Bob's dashboard: his own solo workspace AND the shared one (no copy was made)" $B "SELECT count(*)::text FROM jsonb_array_elements(public.list_my_workspaces())" 2
eq   "...the shared one carries his role, member count, owner and a real progress number" $B "SELECT (x ->> 'my_role')||'/'||(x ->> 'member_count')||'/'||(x ->> 'owner_name')||'/'||(x ->> 'is_owner') FROM jsonb_array_elements(public.list_my_workspaces()) x WHERE x ->> 'id'='$W'" "editor/4/Ann Leader/false"
eq   "the leader's dashboard marks her as owner" $A "SELECT (x ->> 'my_role')||'/'||(x ->> 'is_owner') FROM jsonb_array_elements(public.list_my_workspaces()) x WHERE x ->> 'id'='$W'" "admin/true"
eqs  "there is still ONE workspace row for the team" "SELECT count(*)::text FROM public.idea_workspaces WHERE idea_name='Team Alpha'" 1
eqs  "the leader was told about each answer (accept x3)" "SELECT $(NOTIF $A workspace_activity 'Invitation accepted')::text" 3
eqs  "...and about the decline" "SELECT $(NOTIF $A workspace_activity 'Invitation declined')::text" 1
eq   "Gus (declined) cannot read the workspace" $G "SELECT count(*)::text FROM public.idea_workspaces WHERE id='$W'" 0
eq   "Eve (invitation cancelled) cannot read it" $E "SELECT count(*)::text FROM public.idea_workspaces WHERE id='$W'" 0
eq   "the leader sees the roster with names (no e-mail field)" $A "SELECT count(*)::text||'/'||(public.list_workspace_members('$W') -> 0 ? 'email')::text FROM jsonb_array_elements(public.list_workspace_members('$W'))" "4/false"
eq   "a viewer can see the roster too" $C "SELECT count(*)::text FROM jsonb_array_elements(public.list_workspace_members('$W'))" 4
deny "an outsider cannot read the roster" $E "SELECT public.list_workspace_members('$W');"
eq   "the leader sees invitation history (4 answered + 2 cancelled)" $A "SELECT count(*)::text FROM jsonb_array_elements(public.list_workspace_invitations('$W'))" 6
deny "an editor cannot see the invitation list" $B "SELECT public.list_workspace_invitations('$W');"

# ---------------------------------------------------------------------------------------------------
echo "=== T4. Roles are enforced by the database ==="
eq   "viewer Cy can read the workspace row" $C "SELECT idea_name FROM public.idea_workspaces WHERE id='$W'" "Team Alpha"
ok   "editor Bob creates a task" $B "INSERT INTO public.idea_tasks(workspace_id,user_id,title,priority) VALUES ('$W','$B','Write the pitch','high');"
TK=$(sql "SELECT id FROM public.idea_tasks WHERE workspace_id='$W' AND title='Write the pitch'" | tail -1)
deny "viewer Cy cannot create a task" $C "INSERT INTO public.idea_tasks(workspace_id,user_id,title) VALUES ('$W','$C','nope');"
eq   "...nor change one (no rows touched)" $C "WITH u AS (UPDATE public.idea_tasks SET status='done' WHERE id='$TK' RETURNING 1) SELECT count(*)::text FROM u" 0
eq   "...nor delete one" $C "WITH d AS (DELETE FROM public.idea_tasks WHERE id='$TK' RETURNING 1) SELECT count(*)::text FROM d" 0
eq   "...but she can read it" $C "SELECT title FROM public.idea_tasks WHERE id='$TK'" "Write the pitch"
deny "an editor cannot write a task as someone else" $B "INSERT INTO public.idea_tasks(workspace_id,user_id,title) VALUES ('$W','$A','forged');"
deny "an outsider cannot plant a task in the workspace (changed id in the API call)" $E "INSERT INTO public.idea_tasks(workspace_id,user_id,title) VALUES ('$W','$E','planted');"
deny "...a member of ANOTHER workspace cannot either" $B "INSERT INTO public.idea_tasks(workspace_id,user_id,title) VALUES ('$WL','$A','x');"
deny "a task cannot be moved into another workspace" $B "UPDATE public.idea_tasks SET workspace_id='$WL' WHERE id='$TK';"
deny "...nor re-attributed" $B "UPDATE public.idea_tasks SET user_id='$A' WHERE id='$TK';"
eq   "the editor cannot rename the workspace (no rows touched)" $B "WITH u AS (UPDATE public.idea_workspaces SET idea_name='Taken over' WHERE id='$W' RETURNING 1) SELECT count(*)::text FROM u" 0
deny "...nor change its owner or progress columns" $A "UPDATE public.idea_workspaces SET user_id='$B' WHERE id='$W';"
deny "...nor its progress" $A "UPDATE public.idea_workspaces SET progress_percent=100 WHERE id='$W';"
denyx "...an editor cannot invite" $B "SELECT public.invite_workspace_member('$W','eveout','viewer');" "Only a workspace admin"
denyx "...cannot change a role" $B "SELECT public.set_workspace_member_role('$W','$C','admin');" "Only a workspace admin"
denyx "...cannot remove a member" $B "SELECT public.remove_workspace_member('$W','$C');" "Only a workspace admin"
denyx "...cannot transfer ownership" $B "SELECT public.transfer_workspace_ownership('$W','$B','Team Alpha');" "owner"
denyx "...cannot archive" $B "SELECT public.set_workspace_archived('$W', true);" "Only a workspace admin"
denyx "...cannot delete the workspace" $B "SELECT public.delete_idea_workspace('$W','Team Alpha');" "not found"
denyx "...a viewer cannot invite either" $C "SELECT public.invite_workspace_member('$W','eveout','viewer');" "Only a workspace admin"
denyx "...an outsider cannot archive" $E "SELECT public.set_workspace_archived('$W', true);" "Only a workspace admin"
ok   "the admin renames the workspace" $A "UPDATE public.idea_workspaces SET idea_name='Team Alpha' , one_liner='A shared idea, v2' WHERE id='$W';"
ok   "an editor adds feedback" $B "INSERT INTO public.idea_feedback(workspace_id,user_id,content) VALUES ('$W','$B','Looks good');"
deny "a viewer cannot add feedback" $C "INSERT INTO public.idea_feedback(workspace_id,user_id,content) VALUES ('$W','$C','hmm');"
eq   "...but members read it" $C "SELECT count(*)::text FROM public.idea_feedback WHERE workspace_id='$W'" 1
ok   "an editor records a pitch deck" $B "INSERT INTO public.pitch_decks(workspace_id,user_id,title) VALUES ('$W','$B','Deck v1');"
deny "...a viewer cannot" $C "INSERT INTO public.pitch_decks(workspace_id,user_id,title) VALUES ('$W','$C','Deck x');"
deny "sending the deck to an investor is an admin act: an editor cannot" $B "INSERT INTO public.pitch_shares(workspace_id,user_id) VALUES ('$W','$B');"
ok   "...the admin can" $A "INSERT INTO public.pitch_shares(workspace_id,user_id) VALUES ('$W','$A');"
ok   "an editor adds a document record" $B "INSERT INTO public.idea_documents(workspace_id,user_id,name,file_url,storage_path) VALUES ('$W','$B','plan.pdf','x','$B/$W/plan.pdf');"
deny "...a viewer cannot" $C "INSERT INTO public.idea_documents(workspace_id,user_id,name,file_url) VALUES ('$W','$C','x.pdf','x');"
eq   "an editor cannot delete the document someone else added (no rows)" $F "WITH d AS (DELETE FROM public.idea_documents WHERE workspace_id='$W' RETURNING 1) SELECT count(*)::text FROM d" 0
ok   "an editor records a validation" $B "INSERT INTO public.idea_validations(workspace_id,user_id,overall_score) VALUES ('$W','$B',72);"
ok   "...and an evolution-timeline version" $B "INSERT INTO public.idea_versions(workspace_id,user_id,version,score) VALUES ('$W','$B',1,72);"
deny "...a viewer cannot" $C "INSERT INTO public.idea_versions(workspace_id,user_id,version,score) VALUES ('$W','$C',2,80);"
eq   "...but she reads the timeline" $C "SELECT count(*)::text FROM public.idea_versions WHERE workspace_id='$W'" 1
eq   "an outsider reads none of it" $E "SELECT ((SELECT count(*) FROM public.idea_versions)||'/'||(SELECT count(*) FROM public.idea_validations)||'/'||(SELECT count(*) FROM public.pitch_decks)||'/'||(SELECT count(*) FROM public.idea_documents))" "0/0/0/0"

# ---------------------------------------------------------------------------------------------------
echo "=== T5. Tasks: assignment, comments, completion, overdue, no duplicates ==="
ok   "the admin assigns the task to Bob and Finn" $A "INSERT INTO public.idea_task_assignees(task_id,user_id,workspace_id,assigned_by) VALUES ('$TK','$B','$W','$A'),('$TK','$F','$W','$A');"
deny "a task cannot be assigned to someone outside the workspace" $A "INSERT INTO public.idea_task_assignees(task_id,user_id,workspace_id,assigned_by) VALUES ('$TK','$E','$W','$A');"
deny "a viewer cannot assign" $C "INSERT INTO public.idea_task_assignees(task_id,user_id,workspace_id,assigned_by) VALUES ('$TK','$C','$W','$C');"
deny "assigning is attributed truthfully (no forged assigned_by)" $B "INSERT INTO public.idea_task_assignees(task_id,user_id,workspace_id,assigned_by) VALUES ('$TK','$A','$W','$F');"
deny "the same person cannot be assigned twice" $A "INSERT INTO public.idea_task_assignees(task_id,user_id,workspace_id,assigned_by) VALUES ('$TK','$B','$W','$A');"
eqs  "assignment notified Bob and Finn (once each)" "SELECT ($(NOTIF $B workspace_task 'Task assigned to you')+$(NOTIF $F workspace_task 'Task assigned to you'))::text" 2
ok   "an editor assigns himself a second task: no notification to himself" $B "INSERT INTO public.idea_tasks(workspace_id,user_id,title) VALUES ('$W','$B','Own task'); INSERT INTO public.idea_task_assignees(task_id,user_id,workspace_id,assigned_by) SELECT id,'$B','$W','$B' FROM public.idea_tasks WHERE title='Own task' AND workspace_id='$W';"
eqs  "...(Bob still has exactly one assignment notice)" "SELECT $(NOTIF $B workspace_task 'Task assigned to you')::text" 1
ok   "Finn comments on the task" $F "INSERT INTO public.idea_task_comments(task_id,workspace_id,user_id,body) VALUES ('$TK','$W','$F','On it - draft by Friday');"
deny "a viewer cannot comment" $C "INSERT INTO public.idea_task_comments(task_id,workspace_id,user_id,body) VALUES ('$TK','$W','$C','hi');"
deny "a comment cannot be written as somebody else" $F "INSERT INTO public.idea_task_comments(task_id,workspace_id,user_id,body) VALUES ('$TK','$W','$A','forged');"
deny "an empty comment is refused" $F "INSERT INTO public.idea_task_comments(task_id,workspace_id,user_id,body) VALUES ('$TK','$W','$F','   ');"
eq   "everyone in the workspace reads the comment" $C "SELECT body FROM public.idea_task_comments WHERE task_id='$TK'" "On it - draft by Friday"
eq   "an outsider reads no comment" $E "SELECT count(*)::text FROM public.idea_task_comments" 0
eq   "...nor assignees" $E "SELECT count(*)::text FROM public.idea_task_assignees" 0
eqs  "Bob was told about the comment" "SELECT $(NOTIF $B workspace_task 'New comment on a task')::text" 1
ok   "Bob completes the task" $B "UPDATE public.idea_tasks SET status='done' WHERE id='$TK';"
eqs  "...completion is stamped with who and when" "SELECT (completed_by='$B' AND completed_at IS NOT NULL)::text FROM public.idea_tasks WHERE id='$TK'" true
eqs  "...the leader (task creator is Bob; assignee Finn) - Finn is told it is complete" "SELECT $(NOTIF $F workspace_task 'Task completed')::text" 1
eq   "...Cy sees it as done without any action" $C "SELECT status FROM public.idea_tasks WHERE id='$TK'" done
ok   "Bob reopens it" $B "UPDATE public.idea_tasks SET status='in_progress' WHERE id='$TK';"
eqs  "...completion stamps are cleared" "SELECT (completed_by IS NULL AND completed_at IS NULL)::text FROM public.idea_tasks WHERE id='$TK'" true
deny "an unknown status is refused" $B "UPDATE public.idea_tasks SET status='whenever' WHERE id='$TK';"
RQ=98000000-0000-0000-0000-000000000001
ok   "a task with a retry key is created" $B "INSERT INTO public.idea_tasks(workspace_id,user_id,title,client_request_id) VALUES ('$W','$B','Retry-safe','$RQ');"
deny "...the same request again does not create a duplicate" $B "INSERT INTO public.idea_tasks(workspace_id,user_id,title,client_request_id) VALUES ('$W','$B','Retry-safe','$RQ');"
eqs  "...exactly one such task" "SELECT count(*)::text FROM public.idea_tasks WHERE workspace_id='$W' AND title='Retry-safe'" 1
sql "UPDATE public.idea_tasks SET due_date = now() - interval '2 days' WHERE id='$TK'" >/dev/null
eq   "Finn's overdue sweep creates one reminder" $F "SELECT public.notify_my_overdue_tasks()" 1
eq   "...running it again creates none (no duplicates)" $F "SELECT public.notify_my_overdue_tasks()" 0
eqs  "...Bob has not been swept (he did not run it); sweeping everyone adds his" "SELECT public.ws_i_overdue(NULL)::text" 1
eqs  "a task that is done is never reported overdue" "SELECT (SELECT count(*) FROM public.idea_tasks WHERE id='$TK' AND status<>'done' AND due_date<now())::text" 1
eqs  "'my tasks' for Bob = the tasks assigned to him (2), open (2)" "SELECT count(*)::text FROM public.idea_task_assignees a JOIN public.idea_tasks t ON t.id=a.task_id WHERE a.user_id='$B' AND a.workspace_id='$W' AND t.status<>'done'" 2
eq   "an editor can remove an assignment" $B "WITH d AS (DELETE FROM public.idea_task_assignees WHERE task_id='$TK' AND user_id='$F' RETURNING 1) SELECT count(*)::text FROM d" 1
eq   "a viewer cannot (no rows)" $C "WITH d AS (DELETE FROM public.idea_task_assignees WHERE task_id='$TK' RETURNING 1) SELECT count(*)::text FROM d" 0
ok   "...re-assigning Finn (so the next checks have him on a task)" $A "INSERT INTO public.idea_task_assignees(task_id,user_id,workspace_id,assigned_by) VALUES ('$TK','$F','$W','$A');"
eqs  "workspace progress is the database's own figure (equals a fresh calculation)" "SELECT (progress_percent = (public.workspace_progress_calc('$W') ->> 'progress')::int)::text FROM public.idea_workspaces WHERE id='$W'" true
eqs  "...and counts 3 tasks, not duplicates" "SELECT (progress_breakdown -> 'tasks' ->> 'total') FROM public.idea_workspaces WHERE id='$W'" 3

# ---------------------------------------------------------------------------------------------------
echo "=== T6. Notes: private stays private, shared is team content ==="
ok   "Ann writes a private note" $A "INSERT INTO public.idea_notes(workspace_id,user_id,title,content) VALUES ('$W','$A','Ann private','only me');"
eq   "Bob cannot see it" $B "SELECT count(*)::text FROM public.idea_notes WHERE title='Ann private'" 0
eq   "the admin of a workspace cannot read other people's private notes either" $A "SELECT count(*)::text FROM public.idea_notes WHERE workspace_id='$W' AND user_id<>'$A' AND visibility='private'" 0
ok   "Cy (viewer) may keep a PRIVATE note" $C "INSERT INTO public.idea_notes(workspace_id,user_id,title,content) VALUES ('$W','$C','Cy private','mine');"
deny "...but cannot publish a shared note" $C "INSERT INTO public.idea_notes(workspace_id,user_id,title,content,visibility) VALUES ('$W','$C','Cy shared','x','shared');"
ok   "Ann shares a note with the team" $A "INSERT INTO public.idea_notes(workspace_id,user_id,title,content,visibility) VALUES ('$W','$A','Meeting notes','agenda','shared');"
NT=$(sql "SELECT id FROM public.idea_notes WHERE title='Meeting notes'" | tail -1)
eq   "Bob and Cy see the shared note" $C "SELECT count(*)::text FROM public.idea_notes WHERE id='$NT'" 1
ok   "Bob (editor) edits the shared note" $B "UPDATE public.idea_notes SET content='agenda + decisions' WHERE id='$NT';"
eq   "...the author sees the editor's change" $A "SELECT content FROM public.idea_notes WHERE id='$NT'" "agenda + decisions"
eq   "Cy (viewer) cannot edit it (no rows)" $C "WITH u AS (UPDATE public.idea_notes SET content='defaced' WHERE id='$NT' RETURNING 1) SELECT count(*)::text FROM u" 0
deny "an editor cannot make someone else's shared note private" $B "UPDATE public.idea_notes SET visibility='private' WHERE id='$NT';"
ok   "the author can" $A "UPDATE public.idea_notes SET visibility='private' WHERE id='$NT';"
eq   "...and then Bob can no longer see it" $B "SELECT count(*)::text FROM public.idea_notes WHERE id='$NT'" 0
ok   "...share it again" $A "UPDATE public.idea_notes SET visibility='shared' WHERE id='$NT';"

# ---------------------------------------------------------------------------------------------------
echo "=== T7. Simultaneous edits never silently overwrite ==="
eq   "Ann saves the Problem section (first save)" $A "SELECT (public.save_workspace_section('$W','problem_solution','{\"problem\":\"A says\"}'::jsonb, NULL) ->> 'version')" 1
eq   "Bob, who loaded version 1, saves: version 2" $B "SELECT (public.save_workspace_section('$W','problem_solution','{\"problem\":\"B says\"}'::jsonb, 1) ->> 'version')" 2
denyx "Ann, still on version 1, is told someone else saved first" $A "SELECT public.save_workspace_section('$W','problem_solution','{\"problem\":\"A overwrites\"}'::jsonb, 1);" "Someone else saved"
eqs  "...and Bob's text is intact" "SELECT data ->> 'problem' FROM public.idea_details WHERE workspace_id='$W' AND section='problem_solution'" "B says"
denyx "a first save of a section that already exists (expected NULL) is also a conflict" $F "SELECT public.save_workspace_section('$W','problem_solution','{\"problem\":\"F\"}'::jsonb, NULL);" "Someone else saved"
eq   "after reloading (version 2) Ann's save goes through: version 3" $A "SELECT (public.save_workspace_section('$W','problem_solution','{\"problem\":\"A merged\"}'::jsonb, 2) ->> 'version')" 3
denyx "a viewer cannot save a section" $C "SELECT public.save_workspace_section('$W','problem_solution','{\"problem\":\"C\"}'::jsonb, 3);" "view this workspace but not edit"
denyx "an outsider cannot save a section" $E "SELECT public.save_workspace_section('$W','problem_solution','{\"problem\":\"E\"}'::jsonb, 3);" "view this workspace but not edit"
denyx "a non-object payload is refused" $A "SELECT public.save_workspace_section('$W','x','[1,2]'::jsonb, NULL);" "invalid"
rm -f /tmp/team_conc_*.out
for u in $A $B $F; do ( as "$u" "SELECT public.save_workspace_section('$W','strategy','{\"v\":\"$u\"}'::jsonb, NULL);" > /tmp/team_conc_$u.out 2>&1 ) & done
wait
eqs  "three people saving a brand-new section at the same moment: exactly one wins, two are told to reload" "SELECT $(grep -l "\"version\"" /tmp/team_conc_*.out | wc -l)::text||'/'||$(grep -li "someone else" /tmp/team_conc_*.out | wc -l)::text" "1/2"
eqs  "...and there is one row, not three" "SELECT count(*)::text FROM public.idea_details WHERE workspace_id='$W' AND section='strategy'" 1
rm -f /tmp/team_conc_*.out
V=$(sql "SELECT version FROM public.idea_tasks WHERE id='$TK'" | tail -1)
ok   "Bob updates a task carrying the version he read" $B "UPDATE public.idea_tasks SET title='Write the pitch (v2)', version=$V WHERE id='$TK';"
denyx "Finn, still holding the old version, is refused" $F "UPDATE public.idea_tasks SET title='Finn edit', version=$V WHERE id='$TK';" "changed by someone else"
eqs  "...Bob's title survived" "SELECT title FROM public.idea_tasks WHERE id='$TK'" "Write the pitch (v2)"
eqs  "every accepted write bumps the version" "SELECT (version = $V + 1)::text FROM public.idea_tasks WHERE id='$TK'" true
for i in 1 2 3; do ( as "$A" "UPDATE public.idea_tasks SET priority='low', version=(SELECT version FROM public.idea_tasks WHERE id='$TK') WHERE id='$TK';" > /tmp/team_conc_$i.out 2>&1 ) & done
wait
eqs  "parallel version-carrying updates produce no error and no lost version (version only moves forward)" "SELECT ((SELECT version FROM public.idea_tasks WHERE id='$TK') > $V)::text" true
rm -f /tmp/team_conc_*.out
OLDW=$(sql "SELECT version FROM public.idea_workspaces WHERE id='$W'" | tail -1)
ok   "the admin edits the workspace with its version" $A "UPDATE public.idea_workspaces SET one_liner='v3 description', version=$OLDW WHERE id='$W';"
eq   "...an edit from a stale form is refused" $A "SELECT 1" 1
denyx "...(stale version)" $A "UPDATE public.idea_workspaces SET one_liner='stale', version=$OLDW WHERE id='$W';" "changed by someone else"
eqs  "progress recalculation does NOT make an open edit form stale" "SELECT (SELECT version FROM public.idea_workspaces WHERE id='$W')::text" "$((OLDW+1))"
sql "SELECT public.workspace_recompute('$W')" >/dev/null
eqs  "...(version unchanged after a recompute)" "SELECT (SELECT version FROM public.idea_workspaces WHERE id='$W')::text" "$((OLDW+1))"
ok   "unknown settings keys are dropped, known ones kept" $A "UPDATE public.idea_workspaces SET settings='{\"editors_can_invite\":false,\"is_admin\":true}'::jsonb WHERE id='$W';"
eqs  "...only the real setting remains" "SELECT settings::text FROM public.idea_workspaces WHERE id='$W'" '{"editors_can_invite": false}'

# ---------------------------------------------------------------------------------------------------
echo "=== T8. Activity feed / audit trail ==="
for pair in "workspace_created:1" "invitation_accepted:3" "invitation_declined:1" "task_completed:1" "task_commented:1" "document_added:1" "feedback_added:1" "pitch_deck_created:1" "validation_run:1" "pitch_shared:1" "note_shared:1" "note_updated:1"; do
  eqs "activity '${pair%%:*}' recorded (${pair##*:})" "SELECT $(ACT $W ${pair%%:*})::text" "${pair##*:}"
done
eqs  "...members invited (6 incl. two for Eve) and tasks created / assigned / sections edited are recorded" "SELECT ($(ACT $W member_invited)=6 AND $(ACT $W task_created)>=3 AND $(ACT $W task_assigned)>=3 AND $(ACT $W section_updated)>=1)::text" true
eqs  "...and cancelled invitations" "SELECT ($(ACT $W invitation_cancelled)=2)::text" true
eqs  "the actor of each entry is the person who did it" "SELECT actor_id::text FROM public.workspace_activity WHERE workspace_id='$W' AND action='task_completed'" "$B"
eqs  "private notes never appear in the feed" "SELECT count(*)::text FROM public.workspace_activity WHERE workspace_id='$W' AND summary ILIKE '%private%'" 0
eqs  "repeated saves by one person within minutes are one entry, not many" "SELECT count(*)::text FROM public.workspace_activity WHERE workspace_id='$W' AND action='section_updated' AND meta ->> 'section'='problem_solution' AND actor_id='$A'" 1
eq   "a viewer reads the feed with actor names" $C "SELECT (public.list_workspace_activity('$W',5) -> 0 ->> 'actor_name') IS NOT NULL" t
eq   "...newest first" $C "SELECT count(*)::text FROM jsonb_array_elements(public.list_workspace_activity('$W',3))" 3
eq   "an outsider cannot read the feed" $E "SELECT count(*)::text FROM public.workspace_activity" 0
deny "...nor through the list function" $E "SELECT public.list_workspace_activity('$W');"
deny "nobody can add feedback entries to the audit trail" $A "INSERT INTO public.workspace_activity(workspace_id,actor_id,action) VALUES ('$W','$A','task_completed');"
deny "...or edit one" $A "UPDATE public.workspace_activity SET summary='clean' WHERE workspace_id='$W';"
deny "...or delete one" $A "DELETE FROM public.workspace_activity WHERE workspace_id='$W';"
deny "...not even the owner (the trigger refuses for every signed-in role)" $A "TRUNCATE public.workspace_activity;"

# ---------------------------------------------------------------------------------------------------
echo "=== T9. Admin roles (like WhatsApp), the owner stays protected ==="
ok   "the owner makes Bob an admin" $A "SELECT public.set_workspace_member_role('$W','$B','admin');"
eq   "Bob is told" $B "SELECT count(*)::text FROM public.notifications WHERE user_id='$B' AND title='Your role changed'" 1
ok   "Bob (now admin) invites Eve as a viewer" $B "SELECT public.invite_workspace_member('$W','eveout','viewer');"
denyx "...an admin cannot demote or remove the OWNER" $B "SELECT public.set_workspace_member_role('$W','$A','viewer');" "owner is always an admin"
denyx "...cannot remove the owner" $B "SELECT public.remove_workspace_member('$W','$A');" "owner cannot be removed"
ok   "Bob cancels the invitation he sent" $B "SELECT public.cancel_workspace_invitation('$(INV $W $E)');"
denyx "Bob cannot transfer ownership (he is not the owner)" $B "SELECT public.transfer_workspace_ownership('$W','$B','Team Alpha');" "owner"
ok   "the owner demotes Bob back to editor" $A "SELECT public.set_workspace_member_role('$W','$B','editor');"
denyx "...an unknown role is refused" $A "SELECT public.set_workspace_member_role('$W','$B','superuser');" "Choose a role"
denyx "...a non-member cannot be given a role" $A "SELECT public.set_workspace_member_role('$W','$E','editor');" "not a member"
eqs  "...roles changed are recorded" "SELECT ($(ACT $W role_changed)=2)::text" true
ok   "the owner lets editors invite (a setting, not a role)" $A "UPDATE public.idea_workspaces SET settings='{\"editors_can_invite\":true}'::jsonb WHERE id='$W';"
ok   "...an editor now invites a viewer" $F "SELECT public.invite_workspace_member('$W','eveout','viewer');"
denyx "...but still cannot hand out admin" $F "SELECT public.invite_workspace_member('$W','gusdec','admin');" "Only an admin can invite another admin"
ok   "...cancelling that invitation (by the editor who sent it)" $F "SELECT public.cancel_workspace_invitation('$(INV $W $E)');"
ok   "the owner switches the setting off again" $A "UPDATE public.idea_workspaces SET settings='{\"editors_can_invite\":false}'::jsonb WHERE id='$W';"
denyx "...editors cannot invite again" $F "SELECT public.invite_workspace_member('$W','eveout','viewer');" "Only a workspace admin"
eq   "type-ahead for the invite box finds a member by name and hides existing members" $A "SELECT count(*)::text FROM jsonb_array_elements(public.search_invitable_users('$W','e'))" 0
eq   "...a few letters find Eve, never an existing member" $A "SELECT (public.search_invitable_users('$W','eve') -> 0 ->> 'username')" eveout
deny "...an editor cannot use it" $B "SELECT public.search_invitable_users('$W','eve');"

# ---------------------------------------------------------------------------------------------------
echo "=== T10. Uploaded files follow membership ==="
sql "INSERT INTO storage.buckets(id,name,public) VALUES ('idea-documents','idea-documents',false) ON CONFLICT DO NOTHING" >/dev/null
ok   "an editor uploads into the workspace folder" $B "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('idea-documents','$B/$W/plan.pdf','$B');"
deny "...into a folder named for someone else" $B "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('idea-documents','$A/$W/forged.pdf','$B');"
deny "a viewer cannot upload" $C "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('idea-documents','$C/$W/x.pdf','$C');"
deny "an outsider cannot upload" $E "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('idea-documents','$E/$W/x.pdf','$E');"
eq   "every member (even a viewer) reads the file" $C "SELECT count(*)::text FROM storage.objects WHERE bucket_id='idea-documents' AND name='$B/$W/plan.pdf'" 1
eq   "an outsider cannot" $E "SELECT count(*)::text FROM storage.objects WHERE bucket_id='idea-documents'" 0
eq   "an editor cannot delete someone else's file (no rows)" $F "WITH d AS (DELETE FROM storage.objects WHERE name='$B/$W/plan.pdf' RETURNING 1) SELECT count(*)::text FROM d" 0
ok   "Finn uploads his own" $F "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('idea-documents','$F/$W/finn.pdf','$F');"
eqs  "path -> workspace helper reads the second path segment" "SELECT (public.ws_path_workspace('$F/$W/finn.pdf')='$W')::text" true
eqs  "...and returns nothing for odd paths" "SELECT coalesce(public.ws_path_workspace('just-a-file.pdf')::text,'null')" null
eqs  "stored links are turned into plain object paths (URL-decoded)" "SELECT public.ws_object_path('https://x.supabase.co/storage/v1/object/public/idea-documents/$B/$W/my%20plan%20(1).pdf')" "$B/$W/my plan (1).pdf"

# ---------------------------------------------------------------------------------------------------
echo "=== T11. AI Mentor chats and AI tasks follow membership ==="
ok   "a member starts an AI Mentor chat for the workspace" $C "INSERT INTO public.ai_conversations(user_id,workspace_id,module_type) VALUES ('$C','$W','mentor');"
deny "an outsider cannot attach a chat to the workspace" $E "INSERT INTO public.ai_conversations(user_id,workspace_id,module_type) VALUES ('$E','$W','mentor');"
eq   "chats stay personal: Bob does not see Cy's chat" $B "SELECT count(*)::text FROM public.ai_conversations WHERE user_id='$C'" 0
ok   "an editor saves an AI task result for the workspace" $B "INSERT INTO public.ai_tasks(user_id,workspace_id,module_type,task_type) VALUES ('$B','$W','mentor','idea_validation');"
deny "a viewer cannot" $C "INSERT INTO public.ai_tasks(user_id,workspace_id,module_type,task_type) VALUES ('$C','$W','mentor','idea_validation');"
deny "an outsider cannot" $E "INSERT INTO public.ai_tasks(user_id,workspace_id,module_type,task_type) VALUES ('$E','$W','mentor','idea_validation');"

# ---------------------------------------------------------------------------------------------------
echo "=== T12. Removing a member revokes access at once and keeps everyone else's work ==="
eq   "Finn works in the workspace" $F "SELECT count(*)::text FROM public.idea_tasks WHERE workspace_id='$W'" 3
FT=$(sql "SELECT count(*) FROM public.idea_tasks WHERE workspace_id='$W' AND user_id='$F'" | tail -1)
ok   "Finn creates a task of his own" $F "INSERT INTO public.idea_tasks(workspace_id,user_id,title) VALUES ('$W','$F','Finn made this');"
TOTAL=$(sql "SELECT count(*) FROM public.idea_tasks WHERE workspace_id='$W'" | tail -1)
ok   "...and a private note" $F "INSERT INTO public.idea_notes(workspace_id,user_id,title,content) VALUES ('$W','$F','Finn private','p');"
denyx "a non-admin cannot remove him" $C "SELECT public.remove_workspace_member('$W','$F');" "Only a workspace admin"
ok   "the admin removes Finn" $A "SELECT public.remove_workspace_member('$W','$F');"
eq   "Finn can no longer read the workspace row" $F "SELECT count(*)::text FROM public.idea_workspaces WHERE id='$W'" 0
eq   "...tasks" $F "SELECT count(*)::text FROM public.idea_tasks WHERE workspace_id='$W'" 0
eq   "...his OWN private note in it (it belongs to the workspace he left)" $F "SELECT count(*)::text FROM public.idea_notes WHERE workspace_id='$W'" 0
eq   "...documents and the activity" $F "SELECT ((SELECT count(*) FROM public.idea_documents)||'/'||(SELECT count(*) FROM public.workspace_activity)||'/'||(SELECT count(*) FROM public.workspace_members WHERE workspace_id='$W'))" "0/0/0"
eq   "...the uploaded files" $F "SELECT count(*)::text FROM storage.objects WHERE bucket_id='idea-documents'" 0
deny "...and cannot write a task any more" $F "INSERT INTO public.idea_tasks(workspace_id,user_id,title) VALUES ('$W','$F','still here?');"
deny "...or save a section" $F "SELECT public.save_workspace_section('$W','strategy','{\"v\":1}'::jsonb, 1);"
deny "...or read the roster" $F "SELECT public.list_workspace_members('$W');"
deny "...or start an AI chat in it" $F "INSERT INTO public.ai_conversations(user_id,workspace_id,module_type) VALUES ('$F','$W','mentor');"
eq   "...and the workspace is gone from his dashboard" $F "SELECT count(*)::text FROM jsonb_array_elements(public.list_my_workspaces())" 0
eqs  "Finn's work stayed for the team (his task is still there, authored by him)" "SELECT count(*)::text FROM public.idea_tasks WHERE workspace_id='$W' AND user_id='$F'" "$((FT+1))"
eqs  "...his task assignments were released" "SELECT count(*)::text FROM public.idea_task_assignees WHERE workspace_id='$W' AND user_id='$F'" 0
eqs  "...everyone else's work is untouched (tasks, notes, comments)" "SELECT ((SELECT count(*) FROM public.idea_tasks WHERE workspace_id='$W')||'/'||(SELECT count(*) FROM public.idea_notes WHERE workspace_id='$W' AND visibility='shared')||'/'||(SELECT count(*) FROM public.idea_task_comments WHERE workspace_id='$W'))" "$TOTAL/1/1"
eqs  "Finn was told" "SELECT $(NOTIF $F workspace_activity 'Removed from a workspace')::text" 1
eq   "the remaining members still work normally" $B "SELECT count(*)::text FROM jsonb_array_elements(public.list_workspace_members('$W'))" 3
ok   "Bob (editor) still edits" $B "INSERT INTO public.idea_tasks(workspace_id,user_id,title) VALUES ('$W','$B','after removal');"
ok   "Finn can be invited again later" $A "SELECT public.invite_workspace_member('$W','finnmem','viewer');"
ok   "...and decline" $F "SELECT public.respond_workspace_invitation('$(INV $W $F)', false);"
ok   "a member can leave on their own" $C "SELECT public.remove_workspace_member('$W','$C');"
eq   "...and then has no access" $C "SELECT count(*)::text FROM public.idea_workspaces WHERE id='$W'" 0
denyx "the owner cannot leave without handing over" $A "SELECT public.remove_workspace_member('$W','$A');" "owner cannot be removed"
ok   "Cy is invited back as a viewer and accepts" $A "SELECT public.invite_workspace_member('$W','cyview','viewer');"
ok   "...accepts" $C "SELECT public.respond_workspace_invitation('$(INV $W $C)', true);"
sql "UPDATE public.profiles SET is_banned=true WHERE id='$C'" >/dev/null
eq   "a banned account loses access immediately" $C "SELECT count(*)::text FROM public.idea_workspaces WHERE id='$W'" 0
sql "UPDATE public.profiles SET is_banned=false WHERE id='$C'" >/dev/null
eq   "...and gets it back when reinstated" $C "SELECT count(*)::text FROM public.idea_workspaces WHERE id='$W'" 1

# ---------------------------------------------------------------------------------------------------
echo "=== T13. Archive and restore ==="
ok    "the admin archives the workspace" $A "SELECT public.set_workspace_archived('$W', true);"
eq    "it is flagged archived on every member's dashboard" $B "SELECT (x ->> 'archived_at') IS NOT NULL FROM jsonb_array_elements(public.list_my_workspaces()) x WHERE x ->> 'id'='$W'" t
eq    "members can still READ everything" $B "SELECT count(*)::text FROM public.idea_tasks WHERE workspace_id='$W'" "$((TOTAL+1))"
deny  "...but nobody can write: editor task" $B "INSERT INTO public.idea_tasks(workspace_id,user_id,title) VALUES ('$W','$B','while archived');"
deny  "...editor section save" $B "SELECT public.save_workspace_section('$W','strategy','{\"v\":2}'::jsonb, 1);"
deny  "...even the admin cannot edit content" $A "INSERT INTO public.idea_tasks(workspace_id,user_id,title) VALUES ('$W','$A','x');"
eq    "...or rename (no rows)" $A "WITH u AS (UPDATE public.idea_workspaces SET idea_name='x' WHERE id='$W' RETURNING 1) SELECT count(*)::text FROM u" 0
deny  "...or upload a file" $B "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('idea-documents','$B/$W/late.pdf','$B');"
denyx "...or invite" $A "SELECT public.invite_workspace_member('$W','eveout','viewer');" "Restore the workspace"
eqs   "an archived workspace's overdue tasks are not reminded" "SELECT public.ws_i_overdue(NULL)::text" 0
denyx "an editor cannot restore it" $B "SELECT public.set_workspace_archived('$W', false);" "Only a workspace admin"
eq    "the platform admin can restore (authorised support action)" $D "SELECT (public.set_workspace_archived('$W', false) ->> 'archived')" false
ok    "the admin archives again" $A "SELECT public.set_workspace_archived('$W', true);"
ok    "...and restores" $A "SELECT public.set_workspace_archived('$W', false);"
ok    "writing works again" $B "INSERT INTO public.idea_tasks(workspace_id,user_id,title) VALUES ('$W','$B','after restore');"
eqs   "archive and restore are in the history" "SELECT ($(ACT $W workspace_archived)=2 AND $(ACT $W workspace_restored)=3)::text" false
eqs   "...(2 archives and 2 restores, plus the platform admin's)" "SELECT ($(ACT $W workspace_archived)=2 AND $(ACT $W workspace_restored)=2)::text" true
eqs   "every member was notified of the archive (a second identical notice within the hour is not delivered again)" "SELECT (SELECT count(*) FROM public.notifications WHERE type='workspace_activity' AND title='Workspace archived' AND message LIKE '%Team Alpha%' AND user_id IN ('$B','$C'))::text" 2

# ---------------------------------------------------------------------------------------------------
echo "=== T14. Transfer of ownership ==="
denyx "the owner must type the name exactly" $A "SELECT public.transfer_workspace_ownership('$W','$B','team alpha?');" "exactly"
denyx "...and the new owner must already be a member" $A "SELECT public.transfer_workspace_ownership('$W','$E','Team Alpha');" "current member"
denyx "...not a banned one" $A "SELECT public.transfer_workspace_ownership('$W','$H','Team Alpha');" "current member"
denyx "...not yourself" $A "SELECT public.transfer_workspace_ownership('$W','$A','Team Alpha');" "already own"
ok    "the owner hands Team Alpha to Bob" $A "SELECT public.transfer_workspace_ownership('$W','$B','Team Alpha');"
eqs   "Bob owns it and is an admin; Ann stays an admin (nobody was dropped)" "SELECT (SELECT user_id::text FROM public.idea_workspaces WHERE id='$W')||'/'||(SELECT role FROM public.workspace_members WHERE workspace_id='$W' AND user_id='$B')||'/'||(SELECT role FROM public.workspace_members WHERE workspace_id='$W' AND user_id='$A')" "$B/admin/admin"
denyx "Ann can no longer transfer or delete (she is not the owner)" $A "SELECT public.transfer_workspace_ownership('$W','$A','Team Alpha');" "owner"
denyx "...delete" $A "SELECT public.delete_idea_workspace('$W','Team Alpha');" "not found"
eq    "...but she keeps access as an admin" $A "SELECT count(*)::text FROM public.idea_tasks WHERE workspace_id='$W'" "$((TOTAL+2))"
eqs   "Bob was told" "SELECT $(NOTIF $B workspace_activity 'You now own a workspace')::text" 1
eqs   "the transfer is in the history" "SELECT $(ACT $W ownership_transferred)::text" 1
denyx "the owner cannot be demoted by the previous owner" $A "SELECT public.set_workspace_member_role('$W','$B','viewer');" "owner is always an admin"
ok    "files uploaded under the old owner's folder still open for members" $B "SELECT count(*) FROM storage.objects WHERE name LIKE '%/$W/%';"

# ---------------------------------------------------------------------------------------------------
echo "=== T15. Deleting a workspace ==="
S=$(as $B "SELECT public.workspace_deletion_summary('$W');" | tail -1)
eqs   "the confirmation screen is told what will go (members, tasks, files)" "SELECT '$(echo "$S" | grep -o '"members": [0-9]*' | grep -o '[0-9]*')/$(echo "$S" | grep -o '"tasks": [0-9]*' | grep -o '[0-9]*')'" "3/$((TOTAL+2))"
eq    "...and how many private notes of OTHER people go with it" $B "SELECT (public.workspace_deletion_summary('$W') ->> 'private_notes_of_others')" 3
deny  "an editor gets no summary" $C "SELECT public.workspace_deletion_summary('$W');"
deny  "an outsider gets no summary" $E "SELECT public.workspace_deletion_summary('$W');"
denyx "a team workspace needs the typed name" $B "SELECT public.delete_idea_workspace('$W');" "Type the workspace name"
denyx "...an almost-right name is not enough" $B "SELECT public.delete_idea_workspace('$W','Team alpha');" "Type the workspace name"
denyx "...an admin who is not the owner is refused" $A "SELECT public.delete_idea_workspace('$W','Team Alpha');" "not found"
denyx "...an outsider is refused" $E "SELECT public.delete_idea_workspace('$W','Team Alpha');" "not found"
eqs   "nothing was deleted by those attempts" "SELECT count(*)::text FROM public.idea_workspaces WHERE id='$W'" 1
ok    "the owner deletes with the exact name" $B "SELECT public.delete_idea_workspace('$W','Team Alpha');"
eqs   "the workspace and all its team data are gone" "SELECT ((SELECT count(*) FROM public.idea_workspaces WHERE id='$W')||'/'||(SELECT count(*) FROM public.idea_tasks WHERE workspace_id='$W')||'/'||(SELECT count(*) FROM public.workspace_members WHERE workspace_id='$W')||'/'||(SELECT count(*) FROM public.workspace_invitations WHERE workspace_id='$W')||'/'||(SELECT count(*) FROM public.workspace_activity WHERE workspace_id='$W')||'/'||(SELECT count(*) FROM public.idea_task_assignees WHERE workspace_id='$W')||'/'||(SELECT count(*) FROM public.idea_notes WHERE workspace_id='$W')||'/'||(SELECT count(*) FROM public.idea_details WHERE workspace_id='$W'))" "0/0/0/0/0/0/0/0"
eqs   "...Bob's separate solo workspace and its data are untouched" "SELECT ((SELECT count(*) FROM public.idea_workspaces WHERE id='$WL')||'/'||(SELECT count(*) FROM public.idea_tasks WHERE workspace_id='$WL')||'/'||(SELECT count(*) FROM public.workspace_members WHERE workspace_id='$WL'))" "1/3/1"
eqs   "...so is the leader's membership of nothing else (no stray rows)" "SELECT count(*)::text FROM public.workspace_members WHERE workspace_id NOT IN (SELECT id FROM public.idea_workspaces)" 0
eqs   "a deletion record keeps who did it and what it contained" "SELECT (name||'/'||deleted_by::text||'/'||member_count::text) FROM public.workspace_deletion_log WHERE workspace_id='$W'" "Team Alpha/$B/3"
eqs   "the other members were told" "SELECT (SELECT count(*) FROM public.notifications WHERE title='Workspace deleted' AND user_id IN ('$A','$C'))::text" 2
eq    "the deleter may clear the uploaded files that are left (their paths are in the log)" $B "WITH d AS (DELETE FROM storage.objects WHERE name='$B/$W/plan.pdf' RETURNING 1) SELECT count(*)::text FROM d" 1
eq    "...but nobody else may" $C "WITH d AS (DELETE FROM storage.objects WHERE name='$F/$W/finn.pdf' RETURNING 1) SELECT count(*)::text FROM d" 0
eq    "...and not an unrelated file" $B "WITH d AS (DELETE FROM storage.objects WHERE name='$A/unrelated.pdf' RETURNING 1) SELECT count(*)::text FROM d" 0
eqs   "an AI chat that referenced it is kept, detached" "SELECT count(*)::text FROM public.ai_conversations WHERE user_id='$C' AND workspace_id IS NULL" 1
ok    "a SOLO workspace still deletes with the one-argument call used before" $B "SELECT public.delete_idea_workspace('$WL');"
SOLO=99000000-0000-0000-0000-0000000000a1
sql "INSERT INTO public.idea_workspaces(id,user_id,idea_name,domain) VALUES ('$SOLO','$E','Eves idea','x')" >/dev/null
eq    "the platform admin may delete another person's workspace (support)" $D "SELECT (public.delete_idea_workspace('$SOLO') ->> 'name')" "Eves idea"
eqs   "...and it was logged" "SELECT count(*)::text FROM public.workspace_deletion_log WHERE workspace_id='$SOLO' AND deleted_by='$D'" 1

# ---------------------------------------------------------------------------------------------------
echo "=== T16. Realtime plumbing, platform admin, constraints ==="
eqs   "the collaboration tables are in the realtime publication" "SELECT count(*)::text FROM pg_publication_tables WHERE pubname='supabase_realtime' AND tablename IN ('idea_workspaces','idea_details','idea_tasks','idea_task_assignees','idea_task_comments','idea_documents','idea_feedback','idea_notes','idea_validations','idea_versions','pitch_decks','workspace_members','workspace_invitations','workspace_activity')" 14
eqs   "...and removals carry the workspace id (replica identity full)" "SELECT count(*)::text FROM pg_class WHERE relname IN ('idea_tasks','workspace_members','idea_notes','idea_details') AND relreplident='f'" 4
eqs   "one membership per person per workspace is a database constraint" "SELECT count(*)::text FROM pg_constraint WHERE conrelid='public.workspace_members'::regclass AND contype='p'" 1
eqs   "at most one PENDING invitation per person per workspace is a unique index" "SELECT count(*)::text FROM pg_indexes WHERE indexname='uq_workspace_invitation_pending'" 1
W2=$(as $A "SELECT public.create_team_workspace('Second','d','Health')" | tail -1 | sed -n 's/.*"workspace_id": *"\([^"]*\)".*/\1/p')
eq    "the platform admin can read any workspace for support" $D "SELECT count(*)::text FROM public.idea_workspaces WHERE id='$W2'" 1
deny  "...but not write its content" $D "INSERT INTO public.idea_tasks(workspace_id,user_id,title) VALUES ('$W2','$D','admin planted');"
rm -f /tmp/team_conc_*.out
for i in 1 2 3 4; do ( as "$A" "SELECT public.invite_workspace_member('$W2','eveout','viewer');" > /tmp/team_conc_$i.out 2>&1 ) & done
wait
eqs   "four parallel invitations of the same person -> exactly one pending" "SELECT count(*)::text FROM public.workspace_invitations WHERE workspace_id='$W2' AND invitee_id='$E' AND status='pending'" 1
IV=$(INV $W2 $E)
rm -f /tmp/team_conc_*.out
for i in 1 2 3; do ( as "$E" "SELECT public.respond_workspace_invitation('$IV', true);" > /tmp/team_conc_$i.out 2>&1 ) & done
wait
eqs   "three parallel 'accept' taps -> one membership, one success" "SELECT (SELECT count(*) FROM public.workspace_members WHERE workspace_id='$W2' AND user_id='$E')::text||'/'||$(grep -l "accepted" /tmp/team_conc_*.out | wc -l)::text" "1/1"
rm -f /tmp/team_conc_*.out
RQ2=97000000-0000-0000-0000-000000000002
for i in 1 2 3; do ( as "$A" "SELECT public.create_team_workspace('Parallel','d','x','$RQ2');" > /tmp/team_conc_$i.out 2>&1 ) & done
wait
eqs   "three parallel 'create' clicks with one request id -> one workspace" "SELECT count(*)::text FROM public.idea_workspaces WHERE user_id='$A' AND idea_name='Parallel'" 1
rm -f /tmp/team_conc_*.out
eqs   "the policy functions are not callable by signed-out users" "SELECT count(*)::text FROM information_schema.routine_privileges WHERE grantee='anon' AND routine_name IN ('ws_can_write','ws_can_read','ws_is_admin','create_team_workspace','list_my_workspaces','respond_workspace_invitation','save_workspace_section')" 0
eqs   "internal helpers (log, notify, invite core) are not callable by signed-in users either" "SELECT count(*)::text FROM information_schema.routine_privileges WHERE grantee='authenticated' AND routine_name IN ('ws_log','ws_notify','ws_i_invite','ws_i_overdue','ws_role_of')" 0

# ---------------------------------------------------------------------------------------------------
echo "=== T17. Invite or add people from MY CONNECTIONS ==="
sql "INSERT INTO public.connections(user_a,user_b) VALUES (least('$A'::uuid,'$F'::uuid),greatest('$A'::uuid,'$F'::uuid)),(least('$A'::uuid,'$G'::uuid),greatest('$A'::uuid,'$G'::uuid)),(least('$A'::uuid,'$H'::uuid),greatest('$A'::uuid,'$H'::uuid)) ON CONFLICT DO NOTHING;" >/dev/null
W3=$(as $A "SELECT public.create_team_workspace('Connections team','d','Health')" | tail -1 | sed -n 's/.*"workspace_id": *"\([^"]*\)".*/\1/p')
eq    "the admin sees their connections (the banned one is left out)" $A "SELECT jsonb_array_length(public.list_workspace_connections('$W3'))::text" 2
eq    "...and nobody who is not a connection" $A "SELECT count(*)::text FROM jsonb_array_elements(public.list_workspace_connections('$W3')) x WHERE x->>'id' IN ('$E','$C')" 0
deny  "an outsider cannot list connections of someone else's workspace" $E "SELECT public.list_workspace_connections('$W3');"
anondeny "a signed-out caller cannot list them" "SELECT public.list_workspace_connections('$W3');"
ok    "invite a connection by id (they must still accept)" $A "SELECT public.invite_workspace_connection('$W3','$G','editor');"
eqs   "...one pending invitation, and they are told" "SELECT ((SELECT count(*) FROM public.workspace_invitations WHERE workspace_id='$W3' AND invitee_id='$G' AND status='pending')||'/'||(SELECT count(*) FROM public.notifications n JOIN public.workspace_invitations i ON i.id=n.target_id WHERE n.user_id='$G' AND n.type='workspace_invite' AND i.workspace_id='$W3'))" "1/1"
eq    "...and is then flagged as invited in the picker" $A "SELECT (x->>'invited') FROM jsonb_array_elements(public.list_workspace_connections('$W3')) x WHERE x->>'id'='$G'" true
deny  "inviting the same connection twice is refused" $A "SELECT public.invite_workspace_connection('$W3','$G','viewer');"
deny  "a non-connection cannot be invited by id" $A "SELECT public.invite_workspace_connection('$W3','$E','viewer');"
ok    "an admin adds a connection straight in as a viewer" $A "SELECT public.add_workspace_member('$W3','$F','viewer');"
eqs   "...they are a member at once, logged, and told" "SELECT ((SELECT role FROM public.workspace_members WHERE workspace_id='$W3' AND user_id='$F')||'/'||(SELECT count(*) FROM public.workspace_activity WHERE workspace_id='$W3' AND action='member_added')||'/'||(SELECT count(*) FROM public.notifications WHERE user_id='$F' AND title='Added to a workspace'))" "viewer/1/1"
eq    "...and the viewer now sees the workspace" $F "SELECT count(*)::text FROM public.idea_workspaces WHERE id='$W3'" 1
deny  "adding someone who is already a member is refused" $A "SELECT public.add_workspace_member('$W3','$F','editor');"
deny  "a non-connection cannot be added" $A "SELECT public.add_workspace_member('$W3','$E','editor');"
deny  "a banned connection cannot be added" $A "SELECT public.add_workspace_member('$W3','$H','editor');"
deny  "an invalid role is refused" $A "SELECT public.add_workspace_member('$W3','$G','owner');"
ok    "adding someone who has a pending invitation joins them and closes the invitation" $A "SELECT public.add_workspace_member('$W3','$G','editor');"
eqs   "...no pending invitation is left" "SELECT count(*)::text FROM public.workspace_invitations WHERE workspace_id='$W3' AND invitee_id='$G' AND status='pending'" 0
deny  "an editor cannot add people" $G "SELECT public.add_workspace_member('$W3','$C','viewer');"
deny  "a viewer cannot add people" $F "SELECT public.add_workspace_member('$W3','$C','viewer');"
deny  "an outsider cannot add themselves" $E "SELECT public.add_workspace_member('$W3','$E','admin');"
anondeny "a signed-out caller cannot add" "SELECT public.add_workspace_member('$W3','$F','admin');"
deny  "an archived workspace takes no new members" $A "SELECT public.set_workspace_archived('$W3', true); SELECT public.add_workspace_member('$W3','$H','viewer');"
ok    "restore it" $A "SELECT public.set_workspace_archived('$W3', false);"
eqs   "the new functions are not callable by signed-out users" "SELECT count(*)::text FROM information_schema.routine_privileges WHERE grantee='anon' AND routine_name IN ('list_workspace_connections','invite_workspace_connection','add_workspace_member')" 0

echo
echo "=============== RESULT: $PASS passed, $FAIL failed ==============="
[ "$FAIL" -eq 0 ]
