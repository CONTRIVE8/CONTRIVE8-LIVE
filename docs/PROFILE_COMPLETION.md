# Profile Completion Gate

Everyone signed in must have the five basics before using the app. Each is worth 20%.

| Required | Rule |
|---|---|
| Full name | at least 2 letters |
| @Username | the existing username rule (3-30 chars, `a-z 0-9 . _`); uniqueness is enforced by the database |
| Headline / role | at least 3 letters, not a placeholder such as "n/a" or "test" |
| Profile photo | an https address that is not a default / generated / placeholder / `.svg` image **and still loads** |
| Skills | at least 3 different skills (case-insensitive) |

Bio, education, experience, portfolio, links, interests and location stay optional and are never looked at.

## How it works
- `src/lib/profileCompletion.ts` holds the rules (single source of truth). `public.profile_completion()` is the database twin (own row only).
- `AuthContext` exposes `isProfileReady`: true once the profile **and** role for the signed-in account have loaded. The guard never decides before that, so a refresh cannot flash the app or the gate.
- `ProtectedRoute` is the gate. Order: loading -> signed out (`/auth`) -> no profile (retry/sign-out screen) -> role onboarding -> admin redirects -> **incomplete profile -> `/complete-profile`** (remembering where you were headed in `location.state.from`).
- It decides from the profile row loaded from the database for this account, never from localStorage/sessionStorage, so it cannot be bypassed by editing browser storage or typing a URL.
- Admins are exempt. `/onboarding` (role pick) still comes first. A complete profile visiting `/complete-profile` is sent on.
- `/complete-profile` (`src/pages/CompleteProfile.tsx`) edits through the existing `updateProfile`, username check, avatar uploader and skills rules. There is no Skip; "Sign out" is the only other exit.
- When the last item is saved the guard re-evaluates immediately and sends you to where you were going (or your dashboard). No re-login.
- A photo uploaded through CONTRIVE8 is trusted at once; a provider photo (e.g. Google) is probed first (`src/lib/imageProbe.ts`) because those links expire.

## Existing users
Nothing is changed in the database. Anyone already missing a basic is sent to the screen the next time they open a protected page, and the screen only asks for what is missing.

## Tests
`profileCompletion.test.ts` (rules), `AuthContext.ready.test.tsx` (readiness race), `ProtectedRoute.gate.test.tsx` (the ten scenarios, loops, admin, storage tampering), `CompleteProfile.test.tsx` (screen), and `PC1-PC13` in `supabase/tests/messaging/run_tests.sh`.
