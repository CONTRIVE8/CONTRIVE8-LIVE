# CONTRIVE8 profile project: final verification report

This is the closing report for the profile, messaging, security and integration work (Phases 1 to 6). It says what was
built, how it was checked, what the checks found, and what is still open. It is written to be re-checked: every number
below can be reproduced with the commands in "How to re-verify".

## 1. What was delivered

| Phase | Scope | Status |
|---|---|---|
| 1. Data and security foundation | Visibility, connection functions, achievements, private analytics, database tests | Built and tested |
| 1b. Email and phone lockdown | Contact details moved to a protected table, admin-only lookup, search no longer matches email | Built and tested. Live check (public key) passed. Signed-in live verification **pending** |
| 2. Unified profile page | One page for owner and visitor: header, real metrics, tabs, connect flow, edit, share, report | Built and tested |
| 3. Remaining tabs | Skills, Talent card, Achievements (inside About, per the final tab list); Saved was already built | Built and tested |
| 4. Integration | Old profile routes replaced; Talents link to the real profile; every profile link uses one helper | Built and tested |
| (extra) Connections only | Follow retired: dead code removed, `follows` table closed (no data deleted) | Built and tested |
| 5. Polish | Mobile pass, accessibility, side column ("Profile strength" for the owner, "Mutual connections" for visitors), contrast fix | Built and tested |
| 6. Verification | Regression sweep, defects found and fixed, this report, one-command re-check | Done (this document) |
| (later) Mutual connections + Profile strength toggle | LinkedIn-style "Ana, Ben and 26 other mutual connections" under the Connections count with a full-list dialog, computed in the database; an owner-only header icon that opens and closes the Profile strength panel (remembered per account) | Built and tested; real-Chrome checked |

Deliberately **not** built: a Profile Views card (removed by decision), anything Follow-related, a Projects tab, and
"People you may know" (it needs a new database function). The right-hand cards were never defined in the original plan;
the two cards above are a conservative interpretation and are easy to remove.

## 2. How it was verified

| Check | Result |
|---|---|
| Database security suite (real Postgres 16, migrations applied twice) | **805 of 805** |
| Frontend tests | **955 pass** (53 files), identical on repeated runs |
| TypeScript | 0 errors |
| Production build | passes |
| ESLint, files created or changed by these phases | 0 errors, 1 warning (a long-standing fast-refresh warning in `ui/sidebar.tsx`) |
| ESLint, whole project | 184 errors and 25 warnings in older code, almost all `no-explicit-any`; none in files created by these phases |
| Real Chrome: layout of **19 pages at 360, 768 and 1366 px**, original layout vs now | **12 broken combinations before, 0 now**; nothing got worse |
| Real Chrome: keyboard and focus (tab bar, dialogs) | 17 of 17 |
| Real Chrome: profile side column at 7 widths (360 to 1536 px), 3 situations | No overflow; beside the content from 1280 px, stacked below; absent when there is nothing to show; every tap target 44 px |
| Real Chrome: axe accessibility, owner and visitor, dark and light themes | Clean in all 8 runs (390 and 1366 px) |

"Broken" means: the page column wider than the screen, the page scrolling sideways, or the top-bar icons pushed off-screen.

Tests were also checked for **sensitivity**: for each important fix, the fix was undone on purpose and a test failed
(more than 60 such undo-tests across the phases). Tests are written against the real hooks and components, with a
fake database, so they run without any account or credentials.

## 3. Defects the verification itself found (and fixed)

1. **Pages wider than the phone.** The shared main column could not shrink below its widest content, so on a 360 px
   phone the profile was 789 px wide and HackRadar 1,310 px; at tablet width the top-bar icons fell off-screen and
   HackRadar still overflowed by 216 px on a 1366 px desktop. Fixed once, in the shared layout (`min-w-0`); 12 broken
   page-width combinations became 0.
2. **Tab bars stretching the page.** The shared `TabsList` (used app-wide) and a Home dashboard grid had the same flaw;
   both fixed, and centring of short tab lists was preserved.
3. **Dialogs dropped keyboard focus** to the top of the page when closed (focus now returns to the opener, for every
   dialog in the app).
4. **Unnamed icon buttons** (Search, Sign out, post Like / Share / Save / Options), a nested second `<main>`,
   mismatched stat-button labels, 16 px close buttons.
5. **Brand colour contrast** in the dark theme (white on the primary button was 4.41:1, text on cards 4.02:1); fixed
   with two shades. The light theme already passed. A test now computes these ratios from the stylesheet.
6. Smaller layout problems: long names clipped, the post composer squeezed, the profile tab bar not keyboard-operable.

## 4. Security status

Verified: the database rules for contact details, the follow table, achievements and the existing messaging/profile
policies, as each role (logged-out, other user, owner, admin) on a replica built from the migrations; the logged-out
view of your **live** project (email and phone not reachable, search by email refused, `profile_private` and `follows`
refused) via `node scripts/verify-contact-privacy.mjs`.

**Not verified (pending by decision):** what a *signed-in* user can and cannot see on the live database, and the
login / sign-up / password-reset / email-change flows against real Supabase Auth. See `docs/security-verification.md`.

## 5. Open items and decisions

- **Talents table:** salary expectations and resume links are readable by everyone through the API. The profile never
  reads them, but the table is open. Decision needed: restrict them to the owner (and admins) or leave them public.
- **SeedShorts Subscribe:** a creator-subscription feature; its `subscriptions` list is publicly readable.
- **Profile flags:** users can edit `is_verified`, `is_mentor` and `is_banned` on their own profile row (no column guard).
- **HackRadar:** ingestion can be started by anyone if its secret is not set (and the admin button cannot send the
  secret); no schedule is defined in the repository; alerts and digests are stored but never sent; "Trending" has no
  real score; "Apply Now" never links to the organizer's real page. Details are in the HackRadar document.
- **Settings:** the "Display your email on your profile" switch does nothing.
- **Code health:** the 184 lint errors above; 51 responsive grids elsewhere in the app have no explicit single column
  (the same trap as the Home grid; none overflows today).
- **Blocking:** there is no block feature in the schema, so "don't count blocked users" has nothing to refer to yet. When blocking is added, `list_mutual_connections` must exclude blocked people.
- **Treat past contact data as exposed:** email and phone were readable with the public key before Phase 1b.

## 6. Limits of this verification

- The browser checks used your real layout and pages against **fake, sparse data**, in a headless browser. They are not a
  substitute for opening the live site on a real phone.
- The sandbox the work was built in is a copy; if your repository differs, the guard tests
  (`contactPrivacy`, `connectionOnly`, `profileLinks`, `mobileA11yGuards`) will name the exact file and line.
- Database migrations were applied and tested on a replica. Whether each one has been run on your live database is
  something only you can confirm.

## 7. How to re-verify

```
node scripts/verify-all.mjs                 type-check, all tests, production build, live privacy check
node scripts/verify-all.mjs --skip-live     the same, without contacting Supabase
```

The database suite needs a Postgres 16 and is documented in `supabase/tests/messaging/README.md`.
