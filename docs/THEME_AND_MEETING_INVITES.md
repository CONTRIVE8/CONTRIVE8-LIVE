# Dark-by-default theme, invitation answer fix, in-room invitation approval

## 1. Dark mode is the default
* One theme system (next-themes), now `defaultTheme="dark"`, `enableSystem={false}`, same storage key `contrivers-theme`. The operating system and the time of day are never read.
* `public/theme-init.js` (loaded first in `index.html`, which also starts with `class="dark"`) sets the class before anything is drawn: no flash of light. Anything other than a stored "light" (nothing, "system", a broken value) becomes dark.
* Guests: the choice lives in this browser. Signed in: `appearance_settings.theme` (existing table). `AppearanceSync` (now mounted once in `App.tsx`, so it also covers the landing, auth and admin pages) does one read after sign-in and one write per change; moving between pages costs nothing.
  * saved light/dark -> applied after sign-in; nothing saved -> the theme this browser shows (dark on a fresh one) is saved once; later toggles are saved.
* Old saved "system" reads as dark, and the "System" tile in Settings → Appearance is gone (it contradicted "do not follow the OS").
* Toggles keep their place and icons (moon in dark, sun in light) and gained a tooltip and `aria-pressed`.
* Migration `20261125100000_dark_theme_default.sql`: new rows default to dark; saved "system" becomes dark; saved light/dark untouched.
* Known limit: a user whose settings row was created by changing something else (for example the accent) before this change holds "light" in that row, because that was the old default. It cannot be told apart from a deliberate choice, so it is kept (they can switch with the toggle).

## 2. "You can only answer your own invitation"
Root cause: the session page's Accept invite / Decline buttons called `mentor_session_manage` with **no person id** (`NULL`). The server compared it to the signed-in person with `IS DISTINCT FROM`; NULL differs from every id, so the rightful invitee was refused. The alert buttons sent the id, which is why only some paths failed.
Fix (migration `20261125110000_meeting_invitation_answer_fix.sql` + `SessionActions.tsx`): the page now sends the signed-in id, and the server treats a missing id as "me" for accept/decline. An id belonging to someone else is still refused, and nothing is compared with the host or inviter.
Kept as designed: one answer per invitation (a replay finds nothing), expiry when the meeting is over, capacity checked on accept, places reserved by open invitations, the host notified once. Pending invitations reserve a place (so a full meeting cannot be over-subscribed); declined and cancelled ones do not.

## 3. Approving invitation requests inside the meeting
The People panel already had a pending section; it now shows compact cards: who asked (picture, name), who for (name and @username), when ("Requested 3 min ago"), a count badge (also on the People tab while it is closed), **Approve / Decline** that disable while processing, and the messages "Invitation approved. <name> can now join the session." / "Invitation declined." Only the host sees the controls; the server refuses everyone else.
A declined request is kept as `declined` (history); it cannot be approved afterwards. Approval gives the person an invitation that is pre-admitted; they accept it to enter the same meeting.
Realtime: the host is notified through the existing notifications channel (toast with Approve / Decline) and the room re-reads every 45 s and after a reconnect as a fallback.
