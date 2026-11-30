# Live meeting invitations and capacity

## Why "This session is full (1 people besides the mentor)" appeared
Each session copies its size limit from the mentor's `max_group_size`. That column defaulted to **1** and no screen let a mentor change it. The original mentee already uses that one place, so every invitation was refused by the (correct) capacity check. The check was not the bug; the limit was.

## What changed (migration `20261120100000_meeting_invitations_and_capacity.sql`, safe to run twice)
- **Capacity is configurable.** New mentors default to 4 attendees besides the mentor; the hard maximum stays 12 (the platform limit). Mentors still on the old, never-changeable default of 1 are raised to 4, and so are their upcoming sessions. A mentor sets their default under Profile > Sessions ("Attendees per session"), and can change one meeting's limit from the People panel (never below the people already accepted or holding an invitation). The mentor is never counted.
- **Per-person answers.** `mentor_session_invite` now answers for each person: `invited`, `requested` (waiting for the mentor), `already_in`, `already_pending`, `full`, `unavailable`. One full or duplicate person no longer cancels the whole call. Errors remain for no permission and for a meeting that has ended.
- **Who may invite** (one setting, three modes, extending the existing `allow_invites` switch with `allow_invite_requests`): only the mentor / attendees ask the mentor to approve (default) / attendees invite directly. Capacity and security checks apply in every mode. The mentor changes it in the People panel.
- **Approve / Reject / Withdraw** by the host. An approved guest is pre-admitted (no waiting room). The person who asked is told either way.
- **Expiry.** An invitation cannot be accepted once the meeting is over (status finished, or more than 15 minutes past its end). Invitations cannot be sent into an ended meeting.
- **Alerts** use the existing notifications table (`type = 'mentor_session'`, details in `data`, one per invitation cycle via `dedupe_key`): the invitation (inviter with photo, meeting, mentor, time), the host's approval request (who asked, whom), and approved/rejected notices. A small component shows a toast with Accept / Decline (or Approve / Reject) and View, and refreshes on reconnect.
- Bug fixed on the way: declining an invitation recorded and announced "declineed".

## Safety properties (checked in `supabase/tests/messaging/run_meeting_invites_tests.sh`, 99 checks)
- Every invite / accept / approve first locks the session row, so two people racing for the last place are serialised: exactly one wins (tested with two simultaneous database sessions).
- One invitation can be answered once; one person has one row per meeting; a removed person cannot rejoin until invited again; joining twice creates no duplicate.
- Joining uses the existing meeting join and the same room. An invitee gets a credential only when accepted (and admitted, if the waiting room is on). The host's credentials never reach the browser.
- Only the mentor can change capacity or the invite mode; only a host can approve, reject, remove or end; removing one person leaves the meeting running for everyone else.

## Deploy
1. Run the migration in the Supabase SQL Editor (after `20261119100000`).
2. Deploy the front end. No edge function changes.

## Not verifiable here
A live call with several browsers on LiveKit, and real Supabase Realtime delivery of the invitation toast, could not be run in this environment. The database rules, the join function, and the UI components are tested; run the manual checklist with three accounts (mentor, mentee, a third user).
