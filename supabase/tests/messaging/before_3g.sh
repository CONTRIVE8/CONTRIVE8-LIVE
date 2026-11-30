#!/bin/bash
# Resolve paths relative to this file, and pick the psql command to use.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"   # e.g. PSQL="psql -h localhost -U postgres" (set PGPASSWORD if needed)
DB="${TEST_DB:-msgtest}"
# Demonstrate the storage hole BEFORE migration 3G is applied.
A=aaaaaaaa-0000-0000-0000-000000000001; B=bbbbbbbb-0000-0000-0000-000000000002; C=cccccccc-0000-0000-0000-000000000003
CONV=11111111-0000-0000-0000-000000000001
sql() { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
as()  { $PSQL -d "$DB" -At -v ON_ERROR_STOP=1 -c "SET ROLE authenticated; SET request.jwt.claim.sub='$1'; $2" 2>&1 | grep -v "^SET$"; }
sql "INSERT INTO auth.users VALUES ('$A'),('$B'),('$C'); INSERT INTO public.profiles(id,full_name) VALUES ('$A','Alice'),('$B','Bob'),('$C','Carol');
     INSERT INTO conversations(id,created_by) VALUES ('$CONV','$A');
     INSERT INTO conversation_participants(conversation_id,user_id) VALUES ('$CONV','$A'),('$CONV','$B');" >/dev/null
as $A "INSERT INTO storage.objects(bucket_id,name) VALUES ('attachments','$CONV/$A/secret.pdf');" >/dev/null
echo "BEFORE 3G  - C (not in the conversation) can read A's private file : $(as $C "SELECT count(*) FROM storage.objects WHERE name LIKE '%secret.pdf';" | tail -1) row(s) visible"
echo "BEFORE 3G  - C can write a file INTO A's folder                     : $(as $C "INSERT INTO storage.objects(bucket_id,name) VALUES ('attachments','$CONV/$A/planted.exe') RETURNING 'allowed';" | head -1)"
sql "TRUNCATE storage.objects; TRUNCATE conversations CASCADE; TRUNCATE auth.users CASCADE;" >/dev/null
