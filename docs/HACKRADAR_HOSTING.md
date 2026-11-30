# HackRadar: hosting a hackathon

The Organizer Portal (migrations `20261027100000`, `20261027110000`) already existed. Migration `20261107100000_hackathon_hosting_completion.sql` completes it. Nothing was rebuilt and no table was dropped.

## The flow

1. Dashboard → HackRadar → **Host a Hackathon** (`/dashboard/organizer`).
2. **Organizer profile.** Save it at any time, even half-filled. It shows *Incomplete*, *Ready to submit events* or *Verified*. It must be complete only when an event is submitted. There is no approval step before the event form.
3. **Hackathon form.** Save draft, Preview, Edit, Submit. Drafts can be resumed.
4. **Submit.** The database validates everything again (`hackathon_submission_problems`, `organizer_profile_problems`), moves it to `pending_review`, and notifies every admin once. A second submit while in review is refused. Nothing is public.
5. **Admin** (Hackathon Management → Organizer submissions): *Start review* (→ `under_review`, assigned to that admin), then **Approve & publish**, **Request changes** (message + sections), **Reject** (reason required), later **Suspend** (reason required) and **Restore**.
6. Approved events appear on HackRadar. Rejected or suspended events never do.

## Statuses

`draft → pending_review → under_review → approved | changes_requested | rejected`; `approved → unpublished` (shown as *Suspended*) `→ approved` (restore).
Changes requested, rejected: the organizer edits and resubmits (history is kept, the version counter increases).

## Editing a published event

Any content edit of an approved/suspended event makes a **new draft**; the live listing keeps showing the approved version until an admin approves the new one (re-review). The browser can never write status, reviewer, published listing or version (trigger `hackathon_submission_guard`). The live registration controls may **shorten or close** registration but never extend it past the approved deadline (`approved_registration_deadline`): extending needs a new review.

## Prior verification never approves anything

Every submission is reviewed by an admin, whether or not the organizer was verified before. Verification is a separate, optional badge.

## Who sees what

| Data | Organizer | Admin | Public |
|---|---|---|---|
| Decision messages, requested sections | yes | yes | no |
| Internal admin notes, version snapshots | no | yes | no |
| Supporting document (PDF) | owner | admins | no (private bucket, signed link, 5 min) |
| Review history table | via `organizer_submission_history` only | via `admin_get_hackathon_submission` | no |

`hackathon_review_history` is append-only (a trigger rejects UPDATE/DELETE even for the database owner). Admin decisions are also written to `admin_audit_log`.

## Notifications

In-app notifications are persistent (`notifications`, type `hackradar`). They are also queued in `email_outbox` for target type `organizer_event` (category *general*). Queuing is not delivery: the existing `email-dispatch` function sends them, honours the admin email switches and member preferences, and records failures. The UI never says an email was sent.

## What the checks cover

Chronology (registration open < close ≤ event end, results after the end), timezone, online instructions for online/hybrid events, judging criteria, prize pool vs listed prizes (only when both are plain amounts), internships/jobs must be described, http(s)-only links (a bad link shows no button on the public page).

## Reviewer flags

Computed from real data and shown as *Things to check*, never as a verdict: unverified organizer, incomplete profile, account < 7 days old, free email used by a company/college/NGO, no website or social page, start within 7 days, prize pool not itemised, job/internship claims, earlier rejected or suspended events.

## Tests

* Database: `supabase/tests/messaging/run_hackathon_hosting_tests.sh` (116 checks), wired into `run_all.sh` with the portal migrations applied twice.
* Frontend: `organizerRules.test.ts`, `OrganizerProfileForm.test.tsx`, `SubmissionForm.test.tsx`, `organizerScreens.test.tsx`.

## Known limits

* Email delivery depends on the `email-dispatch` function and its cron secret.
* The online-instructions field is shown on the public event page (not hidden behind registration).
* Storage buckets and Realtime were not exercised against a live Supabase project.

## Organizers: list, details, removal

* Admin → Hackathon Management → **Organizers** is a plain list (no verification queue). Click one for their details, events and private document.
* **Delete organizer** (admin, reason required, audited, the person is told) and **Delete my organizer profile** (organizer, from HackRadar → My Hosted Hackathons → Organizer profile) both refuse while an event is live. Events waiting for review go back to drafts; drafts, past events, applications and history are kept. A new profile can be created later.
* Verification happens with the first hackathon's review (tick "Also verify" on approve).
