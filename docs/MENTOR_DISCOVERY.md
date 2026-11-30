# Mentor discovery and mentoring (CONTRIVE8)

## What students and mentors see
- **Find Mentor** (`/dashboard/mentors`): search by name, @username, domain, expertise or skill; filters for domain, experience and "has open time slots". Only approved, unbanned mentors appear (enforced in `mentor_directory`).
- **Stories & Experiences** (`/dashboard/mentors/stories`, detail at `/dashboard/mentors/stories/:id`): published by approved mentors; like, comment, share link. Learnings stays at `/dashboard/learning`.
- **Booking**: the student picks a real open slot and writes an objective. This always creates a request (`requested`). Only the mentor approving it makes it `confirmed` (the old auto-confirm / direct-booking switches are ignored).
- **Mentor menu** (12 modules): Dashboard, Profile, Home, SeedShorts, Search, Messages, Mentees Requests, Sessions, Feedback, My Learning Content, Find Mentor, Learnings.

## Safety rules, enforced in the database
- Two approvals can never overlap: advisory lock per mentor plus the `mentor_sessions_no_overlap` exclusion constraint.
- Pending/rejected applicants have no mentor role; every mentor function checks the role. Role and status are only ever set by `admin_review_mentor_application`.
- Admins (not banned, not the applicant) get one `mentor_application` notification per application, with a link to `/admin/approvals?open=<id>`.
- Story counters (likes/comments) are maintained by triggers; the browser can't write them. Only a verified mentor can write their own stories.

## Meeting provider
Uses the existing LiveKit setup (`mentor-meeting` edge function). Required secrets (already set): `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`. Join is allowed only to the two people in the session, from 10 minutes before the start to 15 minutes after the end. No meeting URLs are stored or sent to anyone else.

## Applying the migration
Paste `supabase/migrations/20261021100000_mentor_discovery_simplification.sql` into the Supabase SQL editor (safe to run twice). Rollback notes are at the bottom of that file.

## Known limits
- Edits to a mentor's descriptive profile take effect immediately; the verified status itself can't be edited by the mentor. There is no separate "re-approval" queue for profile edits.
- A session is marked completed by the existing meeting-end mechanism (host ends the meeting, or the server reconciles it), not by a manual button.
