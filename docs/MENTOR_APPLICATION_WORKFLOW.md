# Mentor application → admin review → approval (and suspension)

Migration: `supabase/migrations/20261029100000_mentor_application_workflow.sql` (additive, safe to re-run).

## The flow

1. **Choose "Mentor"** in onboarding (or "Become a mentor" in Find Mentor) → `/dashboard/mentors/apply`. Logged-out visitors are sent to sign in and returned here (the route guard keeps the address). The account stays an everyday account. Choosing Mentor never grants a mentor role.
2. **Five-step form**: basic information, professional background (several experience / education / certification entries), mentorship profile, evidence (links + private document uploads), review & declaration. Each step is validated; the draft is kept in this browser (cleared only after the database confirms); a confirmation dialog comes before the send.
3. **Submit** calls `submit_mentor_application(payload)`: it validates everything again, requires the declaration, refuses a second open application (returns the existing one), serialises double clicks, and only accepts documents the person uploaded to their own folder.
4. **Admins are notified** (trigger → `mentor_i_notify_admins_application`): title *New Mentor Application*, *"A new mentor application from X is awaiting review."*, submission date, link to `/admin/approvals/<id>`. One per admin per application; recipients come from `user_roles` inside the database (banned admins and the applicant are skipped); a retried submit re-sends a lost one exactly once.
5. **Admin → Mentor Approvals**: searchable queue (name, expertise, organization, status tabs, paging) from `admin_list_mentor_applications`; the full record page from `admin_get_mentor_application` (every field, "Not provided" for gaps, documents via short-lived signed links, account details, existing profile, private notes, review history).
6. **Decisions** (each one transaction, each checks the caller): approve, reject (reason required, private notes separate), suspend (reason required; hides the mentor, removes the role and flag, cancels upcoming sessions and tells participants), reinstate.
7. **Applicant** sees Pending / Approved / Not approved (with the reason, and the form again with the earlier answers) / Suspended on the same page, and is notified in-app.

## Statuses

`pending` → `approved` | `rejected`; `approved` ⇄ `suspended`. A rejected person may apply again (new application; the old one is kept). A suspended person cannot re-apply; an admin reinstates them. Find Mentor, booking, meetings, stories and resources already key off `mentors.is_verified`, which approval sets and suspension clears.

## Security rules

- Applicants: create/read their own application only; no UPDATE/DELETE on applications (so no self-approval, no reviewer/status edits); cannot read other people's applications, history or private notes.
- Admin queue, full record, decisions, suspend/reinstate: SECURITY DEFINER functions that check `has_role(admin)` themselves; students and signed-out callers are refused. An admin cannot review their own application.
- Private notes and review history live in tables with admin-only SELECT and no client writes.
- Documents: private bucket `mentor-application-docs`, 10 MB, PDF/PNG/JPEG/WebP/Word/PowerPoint; upload only into your own folder (and only while you may apply); read by the owner and admins; a file referenced by a submitted application cannot be deleted by the owner.
- The public mentor profile shows only `mentors.profile_details` (copied from the application on approval): never the professional email, documents, private notes or review history.
- No service-role key in the browser; no `USING (true)`; RLS stays on everywhere.

## Notes

- Direct INSERT into `mentor_applications` is still allowed by the existing policy (pending only, own id, validated lengths) so older clients and tests keep working; the app always uses the function. A direct insert produces a thin application that an admin sees with "Not provided" fields, and gets the same admin notification.
- Email notification is not wired (no email provider is configured in this project); decisions never depend on it.
- Video/audio rooms use the existing `mentor-meeting` function and need `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` as Supabase secrets. Not exercised here.

## Rollback

Drop the functions added by the migration, the two history/notes tables, the three `mentor application docs` storage policies and the bucket (after emptying it), and re-create the three-argument `admin_review_mentor_application` from `20260925100000`. The new columns can stay.
