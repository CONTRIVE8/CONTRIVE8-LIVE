#!/bin/bash
# Resolve paths relative to this file, and pick the psql command to use.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIG="$(cd "$DIR/../../migrations" && pwd)"
PSQL="${PSQL:-psql}"   # e.g. PSQL="psql -h localhost -U postgres" (set PGPASSWORD if needed)
DB="${TEST_DB:-msgtest}"
set -e
bash "$DIR/rebuild.sh"
echo; echo "---- the storage hole BEFORE migration 3G ----"
bash "$DIR/before_3g.sh"
P="$PSQL -v ON_ERROR_STOP=1 -q -d $DB"
echo; echo "---- applying 3G, 3H and group info (each twice, to prove they are safe to re-run) ----"
for f in 20260921090000_message_attachments 20260921100000_read_receipts_and_pagination 20260921110000_group_info_and_settings 20260922010000_profile_foundation 20260922020000_profile_repairs 20260922030000_notification_types 20260922040000_network_and_notification_channels 20260922050000_protect_contact_info 20260922060000_achievements_limits 20260922070000_retire_follows 20260922080000_mutual_connections 20260922090000_profile_completion 20260922100000_reposts_and_share 20260922110000_settings_and_privacy 20260922120000_production_hardening 20260922130000_restore_hackradar_access 20260923100000_hackradar_complete 20260923110000_hackradar_url_repair 20260924100000_learning_platform 20260925100000_mentor_platform 20260926100000_admin_platform; do
  for pass in 1 2; do echo "== $f (pass $pass)"; $P -f "$MIG/$f.sql" 2>&1 | grep -iv "notice\|^$" || true; done
done
# the AI hub tables the ai_tasks migration points at are added only now, so earlier migrations never see these stand-ins
$P -f "$DIR/00h_ai_stubs.sql" 2>&1 | grep -iv "notice\|^$" || true
for pass in 1 2; do echo "== 20260927100000_ai_tasks (pass $pass)"; $P -f "$MIG/20260927100000_ai_tasks.sql" 2>&1 | grep -iv "notice\|^$" || true; done
$P -f "$DIR/02_grants.sql"
# the harness grants everything to everyone; production does not. Re-apply the mentor migration so ITS revokes are what the tests see.
$P -f "$MIG/20260925100000_mentor_platform.sql" 2>&1 | grep -iv "notice\|^$" || true
$P -f "$MIG/20260926100000_admin_platform.sql" 2>&1 | grep -iv "notice\|^$" || true
$P -f "$MIG/20260927100000_ai_tasks.sql" 2>&1 | grep -iv "notice\|^$" || true
# mentor discovery / simplification (applied before the mentor tests so they describe what production will do); twice, to prove it is safe to re-run
for pass in 1 2; do echo "== 20261021100000_mentor_discovery_simplification (pass $pass)"; $P -f "$MIG/20261021100000_mentor_discovery_simplification.sql" 2>&1 | grep -iv "notice\|^$" || true; done
# platform feedback (applied last because it also redefines admin_pending_counts); twice, to prove it is safe to re-run
for pass in 1 2; do echo "== 20260928100000_platform_feedback (pass $pass)"; $P -f "$MIG/20260928100000_platform_feedback.sql" 2>&1 | grep -iv "notice\|^$" || true; done
echo
# profile input validation (trigger + stricter profile_completion) is applied before the suites so they run against what production will have
for pass in 1 2; do echo "== 20261101100000_profile_input_validation (pass $pass)"; $P -f "$MIG/20261101100000_profile_input_validation.sql" 2>&1 | grep -iv "notice\|^$" || true; done
# retire jobs / startups / investor matching from the admin API (no data dropped); twice, to prove it is safe to re-run
for pass in 1 2; do echo "== 20261103100000_admin_retire_jobs_startups_investors (pass $pass)"; $P -f "$MIG/20261103100000_admin_retire_jobs_startups_investors.sql" 2>&1 | grep -iv "notice\|^$" || true; done
# mentor booking completion (date exceptions, proposals, slot reasons, notification dedupe); twice, to prove it is safe to re-run
for pass in 1 2; do echo "== 20261102100000_mentor_booking_completion (pass $pass)"; $P -f "$MIG/20261102100000_mentor_booking_completion.sql" 2>&1 | grep -iv "notice\|^$" || true; done
bash "$DIR/run_tests.sh"
# some older tests re-run earlier migrations (which restore the old notification policy); production runs them in date order, so re-apply ours last
$P -f "$MIG/20260928100000_platform_feedback.sql" 2>&1 | grep -iv "notice\|^$" || true
# rebrand migration (CONTRIVER -> CONTRIVE8 text inside functions); twice, to prove it is safe to re-run
for pass in 1 2; do echo "== 20261020100000_rebrand_contrive8_text (pass $pass)"; $P -f "$MIG/20261020100000_rebrand_contrive8_text.sql" 2>&1 | grep -iv "^$" || true; done
bash "$DIR/run_feedback_tests.sh"
$P -f "$MIG/20261021100000_mentor_discovery_simplification.sql" 2>&1 | grep -iv "notice\|^$" || true
# mentor application workflow (full application, validated submit, suspend / reinstate, admin review); twice, to prove it is safe to re-run
for pass in 1 2; do echo "== 20261029100000_mentor_application_workflow (pass $pass)"; $P -f "$MIG/20261029100000_mentor_application_workflow.sql" 2>&1 | grep -iv "notice\|^$" || true; done
bash "$DIR/run_mentor_tests.sh"
bash "$DIR/run_mentor_apply_tests.sh"
# learning studio upgrade (creator check, my-content visibility, admin full view); twice, to prove it is safe to re-run
for pass in 1 2; do echo "== 20261022100000_learning_studio_upgrade (pass $pass)"; $P -f "$MIG/20261022100000_learning_studio_upgrade.sql" 2>&1 | grep -iv "notice\|^$" || true; done
bash "$DIR/run_studio_tests.sh"
# learning moderation (reports, dismiss / request changes / hide / reject / restore, history, permissions); twice, to prove it is safe to re-run
for pass in 1 2; do echo "== 20261104100000_learning_moderation (pass $pass)"; $P -f "$MIG/20261104100000_learning_moderation.sql" 2>&1 | grep -iv "notice\|^$" || true; done
bash "$DIR/run_moderation_tests.sh"
# auth recovery, Idea Explorer history and the hackathon date repair
bash "$DIR/run_batch_tests.sh"
# one direct conversation per pair (merge of old duplicates, get-or-create, concurrency, access); works on a copy of the database
bash "$DIR/run_dm_tests.sh"
# Ideas Hub / My Ideas, then collaborative team workspaces (members, invitations, roles, tasks, conflicts, activity, archive, transfer, delete); each works on a copy of the database
bash "$DIR/run_ideas_tests.sh"
bash "$DIR/run_team_tests.sh"
# profile input validation (names, headlines, skills, usernames, completion %); works on a copy of the database
bash "$DIR/run_profile_tests.sh"
# mentor booking end to end (availability, slots, requests, decisions, proposals, cancellation, meetings, concurrency); works on a copy of the database
$P -f "$MIG/20261102100000_mentor_booking_completion.sql" 2>&1 | grep -iv "notice\|^$" || true
bash "$DIR/run_booking_tests.sh"
# admin improvements (Ideas Hub switch, maintenance enforcement, email settings + queue, admin step-up, hackathon / talent lists + bulk, CSV export pages, content moderation).
# Applied LAST on purpose: it retires the old one-call admin grant, which the older admin suite (above) still exercises. Twice, to prove it is safe to re-run.
for pass in 1 2; do echo "== 20261105100000_admin_improvements (pass $pass)"; $P -f "$MIG/20261105100000_admin_improvements.sql" 2>&1 | grep -iv "notice\|^$" || true; done
bash "$DIR/run_admin_improvements_tests.sh"
for pass in 1 2; do echo "== 20261106100000_realtime_monitor_match_engine (pass $pass)"; $P -f "$MIG/20261106100000_realtime_monitor_match_engine.sql" 2>&1 | grep -iv "notice\|^$" || true; done
bash "$DIR/run_monitor_match_tests.sh"
# regression: the learning moderation suite touches tables the new migration put triggers / policies on (learning, reports, notifications), so it must still pass against the final schema.
# (The studio suite is not repeated here: it describes the schema BEFORE learning moderation existed and is meant to run in the order above.)
bash "$DIR/run_moderation_tests.sh"
# HackRadar hosting workflow: the Organizer Portal migrations (they were not part of this run before) and the completion migration; each twice, to prove it is safe to re-run
for f in 20261027100000_organizer_portal 20261027110000_organizer_required_fields 20261107100000_hackathon_hosting_completion 20261107110000_verify_organizer_with_event 20261107120000_organizer_profile_removal; do
  for pass in 1 2; do echo "== $f (pass $pass)"; $P -f "$MIG/$f.sql" 2>&1 | grep -iv "notice\|^$" || true; done
done
bash "$DIR/run_hackathon_hosting_tests.sh"
# HackRadar Find Teammates (validated posts, automatic closure, skill matching, search / paging, responses, alerts, link privacy, capacity + registration races); twice, to prove it is safe to re-run
for pass in 1 2; do echo "== 20261108100000_find_teammates_completion (pass $pass)"; $P -f "$MIG/20261108100000_find_teammates_completion.sql" 2>&1 | grep -iv "notice\|^$" || true; done
bash "$DIR/run_find_teammates_tests.sh"
for pass in 1 2; do echo "== 20261109100000_home_shorts_feeds (pass $pass)"; $P -f "$MIG/20261109100000_home_shorts_feeds.sql" 2>&1 | grep -iv "notice\|^$" || true; done
bash "$DIR/run_feed_tests.sh"
for pass in 1 2; do echo "== 20261110100000_mentor_default_duration (pass $pass)"; $P -f "$MIG/20261110100000_mentor_default_duration.sql" 2>&1 | grep -iv "notice\|^$" || true; done
bash "$DIR/run_duration_tests.sh"
# persistent mentor availability + request alerts (applies its own migration twice on a copy)
bash "$DIR/run_mentor_alerts_tests.sh"
# live meeting invitations + configurable capacity (applies its own migration twice on a copy)
bash "$DIR/run_meeting_invites_tests.sh"
# CIOS evaluation history (immutable snapshots; needs the workspace helpers, so it builds its own copy of the team database and applies the migration twice there)
bash "$DIR/run_cios_tests.sh"
# maintenance mode on collaborative workspaces + the migration on a database that has the Ideas Hub and team-workspace migrations (works on a copy of the team template)
bash "$DIR/run_admin_workspace_maintenance_tests.sh"
# rate limiting + AI usage monitoring (atomic limits, telemetry, cost, admin access, retention)
bash "$DIR/run_ratelimit_tests.sh"
# Pitch Studio: rubrics, dependency gating, private inputs and evaluations, immutability
bash "$DIR/run_pitch_studio_tests.sh"
bash "$DIR/run_message_unread_tests.sh"
bash "$DIR/run_security_hardening_tests.sh"
bash "$DIR/run_admin_mfa_tests.sh"
bash "$DIR/run_ai_spend_tests.sh"
bash "$DIR/run_upload_tests.sh"
bash "$DIR/run_meeting_answer_tests.sh"
# Mentor Stories & Experiences platform (publishing rules, feed freshness + pagination, likes, comments, replies, notifications, shares, moderation); works on a copy
bash "$DIR/run_stories_tests.sh"
