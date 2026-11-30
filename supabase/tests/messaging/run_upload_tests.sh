#!/bin/bash
# Secure uploads (migration 20261124100000): name rules, extension allow-list, size / MIME, rate limit, audit log, private buckets.
# People: A admin, B student, C mentor. Everything runs in a throw-away copy of the test database.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"; BASE="${TEST_DB:-msgtest}"; DB="${BASE}_upl"
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB TEMPLATE ${BASE}" 2>&1 | grep -v NOTICE
A=97000000-0000-0000-0000-00000000000a; B=97000000-0000-0000-0000-00000000000b; C=97000000-0000-0000-0000-00000000000c
PASS=0; FAIL=0
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
svc() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE service_role; $1" 2>&1 | grep -v "^SET$"; }
pass() { echo "PASS  $1"; PASS=$((PASS+1)); }
fail() { echo "FAIL  $1"; FAIL=$((FAIL+1)); }
eqs() { local out; out=$(sql "$2" | tail -1); [ "$out" = "$3" ] && pass "$1 (=$out)" || fail "$1  expected '$3' got '$out'"; }
eqa() { local out; out=$(as "$2" "$3" | tail -1); [ "$out" = "$4" ] && pass "$1 (=$out)" || fail "$1  expected '$4' got '$out'"; }
denya() { local out; out=$(as "$2" "$3"); echo "$out" | grep -qi "$4" && pass "$1  (blocked: $4)" || fail "$1  expected '$4' -> $out"; }
okas() { local out; out=$(as "$2" "$3"); echo "$out" | grep -qi "error" && fail "$1 -> $out" || pass "$1"; }
INS() { echo "INSERT INTO storage.objects(bucket_id,name,owner) VALUES ('$1','$2','$3')"; }

$PSQL -d postgres -q -c "ALTER ROLE service_role BYPASSRLS" 2>&1 | grep -v NOTICE
sql "ALTER TABLE storage.objects ADD COLUMN IF NOT EXISTS metadata jsonb; GRANT USAGE ON SCHEMA storage TO service_role; GRANT ALL ON storage.objects TO service_role;
 INSERT INTO storage.buckets(id,name,public) VALUES ('talent-resumes','talent-resumes',true),('mentor-application-docs','mentor-application-docs',false),('hackathon-banners','hackathon-banners',true),('learning-media','learning-media',false),('idea-documents','idea-documents',false),('mentor-resources','mentor-resources',false) ON CONFLICT (id) DO NOTHING;
 CREATE POLICY t_all ON storage.objects FOR ALL TO authenticated USING (true) WITH CHECK (true);
 TRUNCATE public.user_roles; TRUNCATE auth.users CASCADE;
 INSERT INTO auth.users(id,email) VALUES ('$A','a@x.io'),('$B','b@x.io'),('$C','c@x.io');
 INSERT INTO public.profiles(id,full_name,username) VALUES ('$A','Ann Admin','annadmin'),('$B','Bob','bobstudent'),('$C','Cy','cymentor');
 INSERT INTO public.user_roles(user_id,role) VALUES ('$A','admin'),('$B','student'),('$C','mentor');" >/dev/null
for n in 1 2; do echo "== migration 20261124100000 (pass $n, must be safe to repeat)"; $PSQL -d "$DB" -v ON_ERROR_STOP=1 -q -f "$MIG/20261124100000_secure_uploads.sql" 2>&1 | grep -iv "notice\|^$"; done

echo "=== 1. the name rules ==="
for good in "u/resume.pdf" "u/ws/17_my_file.docx" "a/b/c.png" "u/.emptyFolderPlaceholder" "u/photo.JPG" "u/my.report.v2.pdf"; do eqs "accepted: $good" "SELECT coalesce(upload_name_problem('$good'),'ok')" ok; done
eqs "path traversal"            "SELECT upload_name_problem('u/../../etc/passwd')" path_traversal
eqs "dot segment"               "SELECT upload_name_problem('u/./x.pdf')" path_traversal
eqs "hidden file"               "SELECT upload_name_problem('u/.htaccess')" path_traversal
eqs "encoded traversal"         "SELECT upload_name_problem('u/%2e%2e/x.pdf')" path_traversal
eqs "backslash"                 "SELECT upload_name_problem('u\\x.pdf')" bad_characters
eqs "control character"         "SELECT upload_name_problem('u/x' || chr(1) || '.pdf')" bad_characters
eqs "absolute path"             "SELECT upload_name_problem('/etc/x.pdf')" bad_path
eqs "double slash"              "SELECT upload_name_problem('u//x.pdf')" bad_path
eqs "double extension"          "SELECT upload_name_problem('u/invoice.php.pdf')" double_extension
eqs "double extension (exe)"    "SELECT upload_name_problem('u/cv.exe.pdf')" double_extension
eqs "executable"                "SELECT upload_name_problem('u/setup.exe')" blocked_extension
eqs "html"                      "SELECT upload_name_problem('u/page.html')" blocked_extension
eqs "svg (script carrier)"      "SELECT upload_name_problem('u/logo.svg')" blocked_extension
eqs "macro document"            "SELECT upload_name_problem('u/budget.xlsm')" blocked_extension
eqs "too long"                  "SELECT upload_name_problem(repeat('a',301))" bad_length
eqs "too deep"                  "SELECT upload_name_problem('a/b/c/d/e/f/g/h/i/x.pdf')" too_deep

echo "=== 2. the guard on storage.objects ==="
okas "B uploads a pdf resume into their own folder" $B "$(INS talent-resumes $B/resume.pdf $B)"
denya "a resume that is not a pdf is refused" $B "$(INS talent-resumes $B/resume.docx $B)" "upload_rejected:extension_not_allowed"
denya "path traversal is refused" $B "$(INS talent-resumes $B/../$A/resume.pdf $B)" "upload_rejected:path_traversal"
denya "double extension is refused" $B "$(INS talent-resumes $B/cv.php.pdf $B)" "upload_rejected:double_extension"
denya "an executable is refused in a bucket with no allow-list" $B "$(INS attachments x/$B/run.exe $B)" "upload_rejected:blocked_extension"
okas "a normal attachment in an unlisted-extension bucket still works" $B "$(INS attachments x/$B/photo.png $B)"
denya "banner: only images" $B "$(INS hackathon-banners $B/b.pdf $B)" "upload_rejected:extension_not_allowed"
okas "banner png accepted" $B "$(INS hackathon-banners $B/b.png $B)"
okas "mentor application docx accepted" $C "$(INS mentor-application-docs $C/1-cv.docx $C)"
denya "mentor application: .doc is not part of the existing list" $C "$(INS mentor-application-docs $C/1-cv.doc $C)" "extension_not_allowed"
okas "learning media mp4 accepted" $C "$(INS learning-media $C/c/x.mp4 $C)"
okas "learning media mov accepted (existing format preserved)" $C "$(INS learning-media $C/c/x.mov $C)"
okas "dashboard folder placeholder is allowed" $C "$(INS learning-media $C/c/.emptyFolderPlaceholder $C)"

echo "=== 3. size and declared type, when the storage API provides them ==="
denya "oversized file refused" $B "INSERT INTO storage.objects(bucket_id,name,owner,metadata) VALUES ('talent-resumes','$B/big.pdf','$B','{\"size\": 99999999, \"mimetype\":\"application/pdf\"}')" "upload_rejected:too_large"
denya "empty file refused" $B "INSERT INTO storage.objects(bucket_id,name,owner,metadata) VALUES ('talent-resumes','$B/zero.pdf','$B','{\"size\": 0, \"mimetype\":\"application/pdf\"}')" "upload_rejected:empty_file"
denya "declared MIME outside the list refused" $B "INSERT INTO storage.objects(bucket_id,name,owner,metadata) VALUES ('talent-resumes','$B/x.pdf','$B','{\"size\": 100, \"mimetype\":\"text/html\"}')" "upload_rejected:mime_not_allowed"
okas "a normal pdf with metadata is accepted" $B "INSERT INTO storage.objects(bucket_id,name,owner,metadata) VALUES ('talent-resumes','$B/ok2.pdf','$B','{\"size\": 100, \"mimetype\":\"application/pdf\"}')"
denya "renaming an object to a blocked name is refused" $B "UPDATE storage.objects SET name='$B/resume.php' WHERE name='$B/resume.pdf'" "upload_rejected"
denya "a second step that reveals an oversized file is refused" $B "UPDATE storage.objects SET metadata='{\"size\": 999999999}' WHERE name='$B/ok2.pdf'" "upload_rejected:too_large"

echo "=== 4. upload rate limit ==="
sql "UPDATE upload_policies SET uploads_per_hour=3 WHERE bucket_id='idea-documents'" >/dev/null
sql "DELETE FROM upload_audit WHERE user_id='$C'" >/dev/null
for i in 1 2 3; do okas "C upload $i of 3" $C "$(INS idea-documents $C/w/$i.pdf $C)"; done
denya "the 4th within the hour is refused" $C "$(INS idea-documents $C/w/4.pdf $C)" "upload_rejected:rate_limited"
okas "another person is not affected" $B "$(INS idea-documents $B/w/1.pdf $B)"
out=$(svc "INSERT INTO storage.objects(bucket_id,name) VALUES ('idea-documents','$C/w/5.pdf')"); echo "$out" | grep -qi error && fail "the backend (service role) is not rate limited -> $out" || pass "the backend (service role) is not rate limited"

echo "=== 5. audit log ==="
eqs "uploads are recorded" "SELECT count(*) >= 5 FROM upload_audit WHERE action='upload'" t
eqs "the audit row names the person" "SELECT count(*) FROM upload_audit WHERE action='upload' AND user_id='$C'" 3
eqa "a person can log their own download" $B "SELECT upload_audit_log('download','talent-resumes','$B/resume.pdf'); SELECT count(*) FROM upload_audit WHERE action='download' AND user_id='$B'" 0
eqs "…and it is recorded against them" "SELECT count(*) FROM upload_audit WHERE action='download' AND user_id='$B'" 1
denya "an unsupported action is refused" $B "SELECT upload_audit_log('delete','talent-resumes','x')" "unsupported action"
denya "an unknown bucket is refused" $B "SELECT upload_audit_log('download','nope','x')" "unknown bucket"
eqa "an admin can read the audit log through RLS" $A "SELECT count(*) > 0 FROM upload_audit" t
eqa "a student reading as authenticated sees zero rows (RLS)" $B "SELECT count(*) FROM upload_audit" 0
denya "a student cannot write the audit log" $B "INSERT INTO upload_audit(bucket_id,action) VALUES ('x','upload')" "permission denied"
denya "a student cannot call the internal writer" $B "SELECT upload_audit_write(NULL,'b','n','upload',NULL,NULL)" "permission denied"
as $B "UPDATE upload_policies SET enabled=false" >/dev/null
eqs "policies untouched by the student" "SELECT count(*) FROM upload_policies WHERE enabled" 16
okas "an admin can tune a policy" $A "UPDATE upload_policies SET uploads_per_hour=50 WHERE bucket_id='talent-resumes'"
eqs "…and it took effect" "SELECT uploads_per_hour FROM upload_policies WHERE bucket_id='talent-resumes'" 50
sql "DELETE FROM storage.objects WHERE name='$B/resume.pdf'" >/dev/null
eqs "deleting a sensitive object is recorded" "SELECT count(*) FROM upload_audit WHERE action='delete' AND object_name='$B/resume.pdf'" 1

echo "=== 6. sensitive buckets are private ==="
eqs "talent-resumes is private after the migration" "SELECT public FROM storage.buckets WHERE id='talent-resumes'" f
eqs "public buckets that are meant to be public stay public" "SELECT public FROM storage.buckets WHERE id='hackathon-banners'" t
echo; echo "passed: $PASS  failed: $FAIL"; [ $FAIL -eq 0 ]
