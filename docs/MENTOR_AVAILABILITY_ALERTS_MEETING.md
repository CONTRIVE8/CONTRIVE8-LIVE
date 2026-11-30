# Mentor availability, request alerts and the meeting room

Three changes to the mentoring system. All of them extend what was already there; nothing was rebuilt and no second system was added.

Migration: `supabase/migrations/20261119100000_mentor_availability_and_request_alerts.sql` (idempotent, non-destructive, safe to run twice).
Database tests: `supabase/tests/messaging/run_mentor_alerts_tests.sh` (71 checks).

---

## 1. Persistent availability status

**Audit result.** Nothing in the database (no cron job, trigger or function) and nothing in the app ever reset a mentor's status on a schedule, on login or on a refresh. The status only ever changed when a mentor saved it. What made it fragile:

* it travelled with the big "Save settings" button, so a stale form could overwrite it;
* there was a third, confusing "Busy (still bookable)" value.

**Now**

| | |
|---|---|
| Statuses | `available` and `unavailable`. Existing `busy` rows become `available` (they were already bookable). |
| Where stored | The existing column `mentors.availability`. No new table. `availability_updated_at` records the last change. |
| How it changes | Only through `mentor_set_availability_status(_status)`, an explicit act by that mentor. The direct column write is revoked, so no settings save can carry a stale value. |
| Enforcement | Booking (`mentor_book_session`), slot lists, and guidance/mentorship requests (`mentor_create_request`) all refuse while `unavailable`. These are database functions, so a direct API call cannot get around it. |
| Weekly hours | Unchanged and independent. A request needs **both** an Available status **and** a free slot inside the weekly hours (plus notice, buffers, time off, overlap checks and time zones, all unchanged). |
| Accepted sessions | Untouched by Unavailable. They stay visible and joinable. |

**UI.** One card, "Availability status", with the text *"Your availability stays active until you change it. You don't need to update it every day."* and two choices, Available and Unavailable. It saves the moment you choose and shows *"Your availability status has been updated successfully."* It appears on the mentor profile editor, Availability & Calendar and the mentor Dashboard. The status also shows on the Find Mentor cards, the public mentor profile and the booking flow (which says why nothing can be booked).

## 2. Real-time mentor session request alerts

**Reused:** the existing `notifications` table, its Realtime publication, the bell, the row-level security and the update guard. No second notification table or realtime system.

| Piece | How it works |
|---|---|
| Creating the alert | A database trigger on `mentor_sessions` (status `requested`) writes one `mentor_session_request_received` notification for that mentor, in the same transaction as the booking. It cannot be missed and cannot be forged by a browser. |
| Content | Student name, avatar, username, start time, length, format, request id, and the message "*[Student] has requested a N-minute mentoring session with you.*" The structured parts are in the new `data` column. |
| No duplicates | A unique key `(user_id, dedupe_key)`; the key is `mentor_request:<request id>`. Two requests from the same student are two requests and two alerts; one request can never alert twice. The old plain "Session request" alert was removed from `mentor_book_session` so there is exactly one. |
| Who receives it | Only the selected mentor: the row's `user_id` is the mentor and row-level security limits reads to the owner. The browser subscribes with `user_id=eq.<own id>`. |
| Sidebar badge | `mentor_request_badge()` returns real counts: `pending_unread` (requests still waiting whose alert has not been opened; this is the number on **Mentees Requests**) and `pending` (all requests still waiting). Alerts for requests that were answered or withdrawn are not counted. |
| Opening | Opening Mentees Requests calls `mentor_mark_requests_seen()`; opening one alert from a link marks that request. The request itself stays **pending**. History is never deleted. |
| Toast and link | A toast "New mentoring request / [name] has requested a 15-minute mentoring session with you." with **View Request**, which opens `/dashboard/mentor/requests?request=<id>` and highlights that request. The bell shows the same alert and its count; the bell's link goes to the same place. |
| Staying correct | One channel per mentor, removed on unmount; the badge is re-read from the database on every (re)connect, when the browser comes back online, on focus, and once a minute as a safety net. Alerts that arrive while the mentor is offline are simply in the table when they return. A duplicate event never toasts twice. |
| Lifecycle | Accept, reject, student cancel/withdraw, mentor propose and student reply already notified the other side (unchanged). Withdrawn and answered requests drop out of the pending count; their alerts stay in history. |

**Preferences.** In-app alerts are always on and do not depend on browser permission. The project has no browser-push or email-notification infrastructure for mentoring, so there is no setting for those yet; nothing pretends to send them.

## 3. Meeting room: speaker-focused, Google Meet style

Same LiveKit room, same server function, same token, same chat, same host actions. No second video SDK.

* **Speaker view is the default for everyone.** The other person fills the whole stage (video `object-cover`, dark background, name and microphone as a small overlay). You are a 16:9 floating tile at bottom-right (224px from `md`, 256px from `lg`, smaller on phones), with border and shadow, above the video and above the toolbar.
* **Self view:** drag it and it snaps to the nearest corner; click it (or **Pin**) to put yourself in front and the other person in the small tile; **Expand** makes it larger; **Move** steps it through the corners for keyboard users; **Unpin** returns to automatic focus. Camera off shows an avatar.
* **Remote states:** camera on; camera off (large avatar and "*Sara's camera is off*"); left ("*Sara left the meeting… may have lost their connection*"); reconnecting (only when LiveKit itself reports the link to that person, or to us, as lost); waiting for others. No guesses.
* **More than two people:** the main area follows a shared screen, then whoever **LiveKit** reports as speaking; the rest are small tiles along the top; **grid view** (9 per page) is one click away in *More options* and speaker view returns the same way. There is no simulated active-speaker logic.
* **Header:** one slim row: CONTRIVE8 mark, title, date and times, length, Video/Audio, mentor and mentee, countdown, connection, number of people, and an options menu (information, layout, full screen, copy session link).
* **Toolbar** (floating, centred, over the video): mic, camera, share screen, reactions, people, chat (unread count), meeting information, invite, device settings, more options, **Leave** (red) and, for hosts only, **End for everyone** (still asks first). On phones the less common actions move into *More options*.
* **Panels** open on the right and narrow the video only as much as needed; on phones they cover the screen. Participants (role, host badge, mic, camera, LiveKit's connection quality), Chat (timestamps, unread), Details, and **Settings**: pick microphone, speaker and camera (switches the real tracks), a live **microphone level test**, a **camera preview**, and mirror / hide-self-view options. Tests and previews open a short-lived stream and always close it.
* **Reactions:** sent over the same LiveKit connection (data channel, topic `reaction`); only six fixed emoji are accepted, one per person per 0.8 s.
* A bug fixed on the way: a participant whose camera was switched off could show a frozen or black frame instead of an avatar.

## Deploy

1. Run the migration (SQL editor) after the earlier ones.
2. Deploy the front end. No edge-function change is needed for these three pieces.

## What was and was not verified

Verified by running: the database script (71 checks, including recipient isolation, idempotence, unavailable rejecting direct calls, accepted sessions surviving), lint, type-check baseline, unit and component tests, the production build. Not verifiable in this environment: a live two-browser LiveKit call and real Supabase Realtime delivery; those need a real project (see the checklist in the delivery note).

## Addendum: plan the whole week once

The Weekly hours editor (Profile page and Availability & Calendar page, one shared component `WeeklyScheduleEditor`) now shows all seven days, Monday first.
Each day has its own switch and up to four time ranges. "Copy to all days", "Weekdays 09:00–17:00", "Every day 09:00–17:00" and "Clear week" are shortcuts, and "Save week" stores everything in one go
through the existing `mentor_save_availability` (no schema change). The hours repeat every week until the mentor edits them; nothing resets. A mentor who previously had only one range (for example only Monday)
was bookable on that weekday only, which looked like a daily reset: switch on the other days and save once.
The Available/Unavailable status stays a separate setting. Database checks (section H of `run_mentor_alerts_tests.sh`) confirm a seven-day week yields bookable slots on every day.
