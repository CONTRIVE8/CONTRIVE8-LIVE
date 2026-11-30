# Mentor booking, availability, notifications and meetings

Workflow: **Mentor availability → Find Mentor → available slots → booking request → Mentors "Mentees Requests" → accept / reject / propose another time → confirmed session → audio or video meeting → completion.**

Almost all of the engine already existed (`20260925100000_mentor_platform.sql`). Migration `20261102100000_mentor_booking_completion.sql` fills the gaps; nothing was rebuilt.

## 1. Root cause of the disabled "Book a Session" button
`MentorProfile.tsx` and `MentorDirectory.tsx` disabled the button with `!m.bookable`. `bookable` was false for any mentor with **no weekly-hours rows** (and the slots function was also gated on the obsolete `direct_booking` flag). A mentor who had not yet saved hours therefore showed a grey button and one line of small print, and there was no dialog to explain it or to message them.

Fix: the button is always usable (except on your own card). The booking dialog asks the server for slots and the server now answers with a **reason** (`own`, `not_accepting`, `unavailable`, `no_hours`, `none_in_range`). The dialog shows that explanation and a **Message mentor** button that reuses the existing DM flow (no second chat). No fake slots are ever produced.

## 2. Status names
| Shown to people | Stored in `mentor_sessions.status` |
|---|---|
| Pending | `requested` |
| Confirmed | `confirmed` |
| Live now | `live` |
| Completed | `completed` |
| Rejected | `declined` |
| Cancelled | `cancelled` |
| No-show / Did not take place | `no_show` / `failed` |

A pending request is never shown or counted as confirmed, and has no meeting room.

## 3. Availability (mentor: Dashboard → Availability & Calendar, `/dashboard/mentor/availability`)
* Weekly hours per day, in the mentor's time zone (DST-safe), multiple ranges per day.
* Session lengths 15/30/45/60/90/120, formats video/audio, minimum notice, booking window, buffer, time zone, status.
* **Time off and extra hours** (`mentor_availability_overrides`, only reachable through `mentor_add_override`, `mentor_remove_override`, `mentor_list_overrides`): a whole day, a date range, a time range inside a day (a break), or one-off extra hours on a date. Past dates, duplicates, bad times and over 200 upcoming entries are refused.
* A week calendar of hours, time off, pending requests (amber) and confirmed sessions.
* Slots are **generated on demand**: weekly rules + extra hours − time off − confirmed/live sessions (plus buffer), clipped by notice and window. Editing hours or adding time off **never touches sessions already confirmed**; the add-time-off call reports how many agreed sessions fall inside it, for information.
* Only verified, active mentors can be booked. Unverified, suspended, blocked, own-profile and paused mentors return a reason and no slots.

## 4. Booking (student: Find Mentor → Book a Session)
Calendar of the month (only days with a free time are selectable), that day's times in the viewer's zone (mentor's zone shown too), length and format, optional topic (default "Mentoring session") and message, review summary (date/time, zone, length, format) and send. The server re-checks everything on submit: past, outside hours, time off, notice, window, booked, format, length, blocked, own profile, duplicates (same person + same time), 10 open requests per person. A conflict returns the person to the picker with fresh times and an explanation.

The request stores: id, mentor and mentee users, mentor profile id, UTC start/end, mentor time zone, duration, format, message, status, timestamps, decision (who/when/note), proposal fields, cancellation (who/when/reason) and the meeting room (created only when confirmed).

## 5. Mentor decisions
* **Accept**: atomic (advisory lock per mentor + exclusion constraint), creates the private room, notifies the student.
* **Reject** with an optional reason: notifies the student, releases the time.
* **Propose another time** (`mentor_propose_time`): for pending *and* confirmed sessions; nothing moves until the student answers. The student accepts (`mentor_respond_proposal`, availability is re-checked at that moment) or declines (a pending request is closed with the reason; a confirmed session keeps its original time).
* **Competing requests**: several students may ask for the same hour. Each card shows "N other requests for this time"; the mentor accepts one; the others then show "overlaps a confirmed session", cannot be accepted (database-enforced) and can be rejected with a reason or moved with a proposal.
* View the student's profile and message them (existing DM).

## 6. Concurrency
`pg_advisory_xact_lock('mentor-book:<mentor>')` serialises booking and decisions per mentor; `EXCLUDE USING gist` on `mentor_sessions` for `confirmed`/`live` is the last line of defence (also stops direct writes). Different durations are covered because the constraint compares time ranges. Verified with two simultaneous accept calls: exactly one succeeds.

## 7. Cancel / reschedule
Student may cancel up to 2 h before the start, mentor any time before it goes live; a live session cannot be cancelled from under the people in it. Actor, time and reason are stored, the other person is notified, the slot is released, history stays. A student's reschedule goes back to Pending (the mentor must agree); a mentor's change goes through "Propose another time". Cancelled sessions lose meeting access.

## 8. Notifications
Created by the database inside the same transaction as the change (never by the browser): new request, accepted, rejected (with reason), new time suggested, new time accepted/declined, cancelled, moved, reminders and "room open". `mentor_i_notify` ignores an identical notification sent within a minute, so retries do not duplicate. The app refetches booking screens when a `mentor*` notification arrives (Realtime) and every 60 s as a fallback. Bell → `/dashboard/session/:id`.

## 9. Audio/video meetings
Provider: **LiveKit** through the existing `mentor-meeting` Edge Function (token issued only after `mentor_meeting_join` accepts the caller). Unchanged by this work. Needs Supabase secrets:

```
supabase secrets set LIVEKIT_URL=wss://<project>.livekit.cloud LIVEKIT_API_KEY=... LIVEKIT_API_SECRET=...
supabase functions deploy mentor-meeting
```
Without them the function answers 503 and the room says video isn't configured. Rules enforced in SQL: only the two participants, status confirmed/live, from 10 min before to 15 min after, room name unguessable (`mentor-` + 64 hex), provider secrets never reach the browser. In the room: mute, camera on/off, audio-only join (also for video sessions), leave, device choice, permission and failure messages, reconnection events.

**Not verified here:** a real LiveKit call (no LiveKit credentials in this environment). Only the database rules and the UI logic are tested.

## 10. Tests
* `supabase/tests/messaging/run_booking_tests.sh` (173 checks) — no hours explained, weekly hours → slots, extra hours, breaks, holidays, validation, past/outside-hours/notice/window refusals, time zones (Asia/Kolkata), privacy, two students on one slot, **parallel accepts**, reject with reason, proposal flows (accept, decline, taken-in-the-meantime), editing hours leaves confirmed sessions alone, cancel/reschedule/history, notification dedupe, meeting access (participants only, window, cancelled), unauthorised users and signed-out visitors refused everywhere.
* `run_all.sh` applies the new migration (twice) and runs every earlier suite against it.
* Vitest: `SlotPicker`, `BookDialog`, `SessionActions`, `MentorCalendar`, `mentorBooking`, updated `MentorResultCard`.

## 11. Setup
1. Run `supabase/migrations/20261102100000_mentor_booking_completion.sql` in the SQL Editor (after the earlier pending migrations). Safe to re-run. Rollback notes are at the bottom of the file.
2. Set the LiveKit secrets and deploy `mentor-meeting` (section 9) if not already done.
3. Mentors save weekly hours in **Availability & Calendar**.

## 12. Known limits
* Mentors propose a new time with a date-time field (the server validates it); students pick from real slots.
* Reminders and "room open" notices are created when the person next loads their dashboard or sessions (`mentor_i_reminders` runs there, no scheduler involved). They are not pushed while the app is closed.
* Cancellation policy is fixed (students 2 h before); it is not configurable per mentor.
* Not tested in a real browser or a real LiveKit call in this environment.
