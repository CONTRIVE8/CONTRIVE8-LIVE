# Admin cleanup: Jobs, Startups and Investor matching retired

## What was removed from the admin
- Sidebar: Startups, Jobs, and the separate "User Dashboard" and "Notifications" links. Overview is the first entry and the landing page.
- Pages deleted: `StartupManagement.tsx`, `JobManagement.tsx`. `/admin/startups` and `/admin/jobs` now redirect to `/admin`.
- Overview: Startups and Active jobs tiles. Six supported tiles remain, plus the two "needs attention" cards.
- Platform Analytics: New startups / New jobs tiles, their chart lines and the "Startups by stage" card. New users and New ideas remain; Last 7/30/90 days and the date range work as before (365-day cap).
- Success Tracker: rebuilt on members and ideas only (joined, shared an idea, ideas created / published / with votes) with two shares that are hidden when they cannot be computed.
- Match Engine: Investor card, weights, recompute button and stored investor rows (hidden from the counts and the Top matches list). Mentor and idea matching are unchanged.
- API / hooks: `setStartupVerified`, `setStartupFeatured`, `setJobActive`, `deleteJob` and their hooks. The Startups tab in a person's content viewer. Investor / recruiter rows in the user drawer. Retired groups in the activity-log filter.
- Edge functions: `match-engine` no longer has an investor branch (returns 400 for unknown types); `admin-intelligence` no longer counts startups.

## Database (`20261103100000_admin_retire_jobs_startups_investors.sql`)
- Drops only the four admin-only RPCs: `admin_set_startup_verified`, `admin_set_startup_featured`, `admin_set_job_active`, `admin_delete_job`.
- Redefines `admin_overview`, `admin_analytics`, `admin_success_funnel`, `admin_update_ai_settings` (ignores an `investor` key) and `admin_delete_content` (no `startup` kind). Same admin checks, audit logging and grants.
- **No table, row, column or trigger is dropped or changed**: `jobs`, `startups`, `investors`, `match_scores` (including old investor rows) and the stored investor weights stay as they are.
- Rollback: re-run those function definitions from `20260926100000_admin_platform.sql`.

## Intentionally kept
- The `startup` / `investor` account roles (existing users have them) and the historical audit-log labels, so old entries still read correctly.
- The dormant user-facing Startups / Jobs / Investor pages and the `investor-matcher` edge function: they are not admin features and are outside this task.

## Deploy
1. Run the migration in the Supabase SQL Editor.
2. `supabase functions deploy match-engine` and `supabase functions deploy admin-intelligence`.
3. Deploy the frontend.
