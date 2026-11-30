# Email & phone privacy: verification status

This records what has and has **not** been verified for the contact-privacy change (Phase 1b). Keep it
up to date when you complete a pending item.

## What changed

- `profiles.email` and `profiles.phone` were readable by everyone. They were moved to a protected table,
  `public.profile_private`, and dropped from `profiles` (after every value was copied **and verified**).
- `profile_private`: logged-out visitors get nothing; a signed-in user can read **only their own row** and
  write **only `phone`**; the email is always the real sign-in email (set by a trigger, never by the client);
  admins can read (not write) via the existing `admin` role; nobody can delete rows.
- Signup (`handle_new_user`) now stores the email in `profile_private`. Username handling and the default
  `student` role are unchanged.
- App code: search no longer matches on email; Connections, Mentors, Talents, Search and Messages no longer
  fetch other people's email; admin screens read emails through `src/lib/adminContacts.ts`.
- Migration: `supabase/migrations/20260922050000_protect_contact_info.sql` (safe to re-run; rollback notes in
  its header).

## Status

| Area | Status | How it was checked |
|---|---|---|
| Database rules, simulated as each role (logged-out, other user, owner, admin) | **Verified** (on a replica built from the migrations, not on the live database) | 693 database tests: direct table access as each role, privilege matrix, signup trigger, migration on legacy data, refusal to drop on mismatch |
| Application code | **Verified** | Repository scan tests (no email/phone selected, searched, written or logged outside the approved files), auth-context tests, admin-lookup tests, `tsc`, production build, 556 frontend tests |
| **Live API, logged-out** (public key only) | **Verified** (run by the project owner) | `node scripts/verify-contact-privacy.mjs`: the `email`/`phone` columns no longer exist (`42703`), searching by email is refused, `profile_private` refuses logged-out requests (`401 / 42501`). One sub-check was inconclusive (a logged-out visitor sees no profile rows, so there was nothing to inspect; the missing columns are the real proof) |
| **Live, signed-in user** | **PENDING. Not performed** | See below |
| Login, signup, password reset, email change against real Supabase Auth | **PENDING. Not performed** | Covered only by tests of the pieces |
| Admin screens in a browser (admin sees emails; non-admin does not) | **PENDING. Not performed** | |
| App screens after deploy (Search, Mentors, Talents, Connections, Messages, profile editor phone) | **PENDING. Not performed** | |

## Pending: authenticated verification

Not done, by decision: this project does **not** keep a dedicated test account or password. Nothing in the
application, the build, the tests or `package.json` depends on one, and no credential is stored anywhere in
the repository.

What remains unconfirmed on the **live** database:

1. a signed-in (non-admin) user can read their own contact record and **only** that one;
2. asking for another user's contact record by id returns nothing;
3. profile rows read by a signed-in user contain no email or phone field;
4. a client write to the `email` column is refused (the database tests prove this on the replica);
5. the login / signup / password-reset / email-change flows and the admin screens behave correctly.

Risk while these are pending: the signed-in view is proven on the replica, not on the live database. The
repository tests cannot detect a policy or grant added later through the Supabase dashboard (outside the
migrations) or a platform default that differs from the replica. The privilege model itself is declarative
(`REVOKE`/`GRANT`/row-level security) and is exactly what the migration sets.

### How to complete it later (none of this needs a stored credential)

- **By hand, in the browser:** sign in as yourself and as an admin, and click through login, signup, password
  reset, Settings (email shown), the profile editor (phone saves), Search, Mentors, Talents, Connections, and
  Admin > User Management.
- **With the script, optionally:** `node scripts/verify-contact-privacy.mjs --email <an account you already own>`
  asks for the password with hidden input and sends it only to Supabase's sign-in endpoint. Add `--try-write` for
  one extra check that attempts (and expects to be refused) a write to your own email column. Read-only otherwise;
  it prints no email, phone, token or password.
- **Or** use a throwaway account created for the check and deleted afterwards.

Rules for anyone doing this: never commit a credential, never put a password in an env file or in
`VERIFY_PASSWORD` on a shared machine, never paste output that contains personal data.

## Follow retired (Phase 4)

CONTRIVE8 is connections-only. There is no Follow, Unfollow, Followers or Following.

- **App:** the unused `FollowButton`, `UserCard` and `useFollow` were removed (Search and Talents never rendered a Follow
  button in this code; Talents uses `ConnectButton`). SeedShorts **Subscribe** is a different feature and was left alone.
  Old `follow` notifications stay in the database but are never shown in the bell or counted.
- **Database** (`20260922070000_retire_follows.sql`): the `follows` table is kept (no row deleted) but closed. No one can
  create new follows through the API, the follow graph is no longer public (you see only rows you are part of), and you can
  still delete your own rows. Before this, a logged-out visitor could read who follows whom and any signed-in user could
  create follows directly through the API, outside any screen.
- **Guard:** `src/lib/connectionOnly.test.ts` fails, naming the file and line, if a Follow button, hook, query, label,
  notification text or route ever returns.
- **Status:** database rules and app code verified in the test environment (742 database tests). Live: run
  `node scripts/verify-contact-privacy.mjs`; it now also checks that a logged-out visitor is refused on `follows`.
  Signed-in verification of this change is **pending**, like the rest (see above).
- **Open question:** `subscriptions` (SeedShorts creator subscriptions) is still publicly readable, so anyone can see who
  subscribes to whom. Left unchanged until you decide whether Subscribe should stay as it is.

## Mutual connections (`list_mutual_connections`)

- **What it returns:** people who are an *accepted* connection of both the signed-in viewer and the profile owner, with
  `total_count`. Pending, declined and cancelled requests are never counted (they are not rows of `connections`), and the
  viewer and the owner are never listed as "mutual" with themselves.
- **Privacy:** `SECURITY DEFINER` (a user can read only their own `connections` rows, so a definer function is needed), but it
  applies the **same gate as `list_connections`**: it returns nothing unless the viewer may see the owner's content
  (`can_view_profile_content`), it excludes banned users, and it returns only `id, full_name, username, avatar_url,
  headline`. No email or phone. It cannot reveal more than the owner's own Connections list already does.
- **Access:** signed-in users only (`EXECUTE` revoked from `anon`/`PUBLIC`); a logged-out call is refused.
- **RLS:** unchanged. The policies on `connections` and `connection_requests` were not touched, and tests confirm a user
  still cannot read a connection between two other people.
- **Efficiency:** one query using the existing indexes; paged (max 100 per call); the browser never downloads whole
  connection lists to intersect them.
- **Status:** database rules verified on the replica (63 tests, with real accounts, the real request/accept flow, removal,
  private profiles, banned users, paging and a 150-connection scale case). Live signed-in verification of this function is
  **pending**, like the rest.

## Other known items (not changed by this work)

- Users can edit sensitive flags on their own profile row (`is_verified`, `is_mentor`, `is_banned`): the profile
  update policy has no column guard. Separate fix recommended.
- Settings has a "Display your email on your profile" toggle that only sets local state and does nothing.
- Treat emails and phone numbers as having been exposed before the migration ran (they were readable with the
  public key); there is no way to know whether anyone read them.
- `supabase/migrations/20260921010000_add_mentions.sql` had never taken effect on the live database; the
  later migration `20260922040000_network_and_notification_channels.sql` creates the `mentions` table if missing.

## Re-running the public-key check

```
node scripts/verify-contact-privacy.mjs
```

Needs no account. It finds your project URL and **public** key in `src/integrations/supabase/client.ts` (or a
`.env` file) and refuses to run with a service-role key. Expected: `ALL CHECKS PASSED`.
