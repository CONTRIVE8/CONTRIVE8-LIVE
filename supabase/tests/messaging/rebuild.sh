#!/bin/bash
# Resolve paths relative to this file, and pick the psql command to use.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"   # e.g. PSQL="psql -h localhost -U postgres" (set PGPASSWORD if needed)
DB="${TEST_DB:-msgtest}"
set -e
P="$PSQL -v ON_ERROR_STOP=1 -q -d $DB"
$PSQL -q -d postgres -c "DROP DATABASE IF EXISTS ${DB}_dm" -c "DROP DATABASE IF EXISTS ${DB}_dm_tpl" -c "DROP DATABASE IF EXISTS ${DB}_ideas" -c "DROP DATABASE IF EXISTS ${DB}_ideas_tpl" -c "DROP DATABASE IF EXISTS ${DB}_prof" -c "DROP DATABASE IF EXISTS ${DB}_book" -c "DROP DATABASE IF EXISTS ${DB}_team" -c "DROP DATABASE IF EXISTS ${DB}_team_tpl" -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB" 2>&1 | grep -v NOTICE || true
step() { echo "== $1"; $P -f "$2" 2>&1 | grep -iv "notice\|warning\|hint\|^$" || true; }
step "supabase stubs (auth.uid(), storage, roles)" "$DIR/00_stub.sql"
step "storage stub"                               "$DIR/00b_storage_stub.sql"
step "notifications + content_reports stubs"       "$DIR/00c_more_stubs.sql"
step "profile tables (copied from real migrations)" "$DIR/00d_profile_stubs.sql"
step "batch C stand-ins (talents, hackathons, subscriptions)" "$DIR/00e_batchc_stubs.sql"
step "mentor tables (original definitions)" "$DIR/00f_mentor_stubs.sql"
step "startups + jobs (original definitions/policies)" "$DIR/00g_admin_stubs.sql"
# HackRadar: load the REAL original migrations (not a stub), so policies/triggers are the ones in production.
echo "== real HackRadar schema (original migrations, applied once)"
{ sed -n 6,78p "$MIG/20260205124445_f620f32c-07ac-4e43-846e-d809d1b6c87c.sql"; } | $P -f - 2>&1 | grep -iv "notice\|^$" || true
for f in 20260308120117_241e4df4-b328-43d1-98a0-dfd4e1d4166f 20260701055114_b3be7554-4b1d-4db9-928e-f84d7f0455a8 \
         20260703015155_75eff53a-f382-458e-8656-767486ca09b6 20260703015516_25a466ec-61c4-42a9-a5cc-b94b47dd39e2 \
         20260704023610_9ad1b807-e1a8-4e72-b0f7-4a44e28a51d9; do $P -f "$MIG/$f.sql" 2>&1 | grep -iv "notice\|^$" || true; done
step "original messaging tables + policies"       "$DIR/01_base.sql"
for f in 20260921020000_add_group_messaging 20260921030000_fix_conversation_rls_recursion \
         20260921040000_fix_conversation_insert_returning 20260921050000_add_message_requests \
         20260921060000_add_message_reactions_and_replies 20260921070000_add_message_delete_and_fix_update_policy \
         20260921080000_message_forward_delete_unsend; do step "$f" "$MIG/$f.sql"; done
step "02_grants" "$DIR/02_grants.sql"
