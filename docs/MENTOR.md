# Mentor platform

Everything on the Mentor pages comes from the database. There is no mock data in the browser code
(`src/lib/mentorNoMock.test.ts` fails the build if a mock import, a `demo_` id or a secret appears).

## Three separate things

| Thing | Table / status | Created by |
|---|---|---|
| Guidance request (a question) | `mentor_requests` kind `guidance`: pending → responded / declined / closed / withdrawn | any signed-in non-blocked user, to any verified mentor, many at once |
| Mentorship (ongoing) | `mentorships`: active / ended | mentor accepts a `mentorship` request, or a mentor-initiated schedule |
| Session (booking) | `mentor_sessions`: requested → confirmed → live → completed (or declined / cancelled / no_show / expired) | student books a slot, or mentor schedules |

Answering one never creates another.

## Dashboard formulas (RPC `mentor_dashboard`)

- Active mentees = active `mentorships` rows.
- Upcoming = confirmed/live sessions starting from now. Completed = status `completed`.
- Rating = average of **visible** reviews only (hidden reviews are excluded by trigger); "No reviews yet" when none.
- Hours mentored = sum of `ended_at - started_at` of completed sessions.
- People helped = distinct accepted participants of completed sessions + people whose guidance request was answered.
- Lessons published / learners reached / completions = real rows from Learning content you created.
- **Needs attention** (rules, each with a shown reason):
  1. an active mentee with no session for `followup_days` (default 14, range 3–90) and nothing booked;
  2. a booking request waiting more than 1 day;
  3. a request waiting more than 3 days;
  4. a completed session without feedback.

## Setup

1. Apply `supabase/migrations/20260925100000_mentor_platform.sql` (SQL editor or `supabase db push`). It is additive; it backfills the `mentor` role for already-verified mentors and never drops data. RLS stays on; browser table grants are revoked and everything goes through allow-listed RPCs.
2. Meetings (LiveKit). Credentials stay on the server:
   ```
   supabase functions deploy mentor-meeting
   supabase secrets set LIVEKIT_URL=wss://<project>.livekit.cloud LIVEKIT_API_KEY=... LIVEKIT_API_SECRET=...
   ```
   Without them the room shows "Video is not configured" and nothing else breaks.
3. `npm install` (adds `livekit-client`), then regenerate types: `npx supabase gen types typescript --project-id hgbuphpufacjkcjquupd > src/integrations/supabase/types.ts`.
4. Reconciliation (expiry, reminders, no-shows) runs lazily, per user, when their mentor pages load (`mentor_i_reconcile`). There is no background job.

## Honest limitations

- The LiveKit path (token signing, browser room) is unit-tested for token format only; it has **not** been run against a real LiveKit server.
- Attendance is recorded from join/leave calls to the app, not LiveKit webhooks. A browser crash is not seen until the session is reconciled.
- A mentor block stops requests/bookings; the Messages feature does not enforce it.
- Reminders and rating updates are lazy because there is no background job.
- File uploads have no progress bar. AI suggestions are not offered.
- Learning content by mentors uses the existing Learning Studio and moderation; mentor status is `profiles.is_mentor`, set by the approval RPC.

## Session lengths and the meeting room (migration 20261110100000)

- A mentor ticks the lengths they offer (15 / 30 / 45 / 60 / 90 / 120 min) and picks a **default length** under Mentor → Profile or Availability. The longest ticked length is their maximum. Buffer, minimum notice, weekly hours and time off / extra hours are the same settings as before.
- The student's booking form shows only those lengths (one length = selected automatically), starts on the default, lists times for the chosen length, and the review shows start, **expected end**, time zone, format, topic and status "Pending".
- The server never trusts the browser: `mentor_book_session` re-checks the length, the hours, the buffer, the notice period and overlaps, serialises requests per mentor (advisory lock) and an exclusion constraint stops two confirmed sessions overlapping. Changing settings later never rewrites an existing request or session.
- The meeting room is a full-screen portal (`components/mentor/MeetingRoom.tsx` + `components/mentor/meeting/*`). Time left comes from the stored `starts_at` / `ends_at`. Cues: 5 minutes, 1 minute, and "time is up". The room is never closed automatically; the existing policy stays: it can be entered until 15 minutes after the scheduled end, and sessions nobody closed are settled from attendance later. There is no extension feature.
