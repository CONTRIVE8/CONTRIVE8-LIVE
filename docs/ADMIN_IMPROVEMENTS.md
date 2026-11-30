# Admin improvements: Ideas Hub switch, exports, admin access, activity log, bulk tools, moderation, email settings, maintenance

Migration: `supabase/migrations/20261105100000_admin_improvements.sql` (backward compatible; safe to run twice).
Edge functions changed/added: `idea-generator` (changed), `email-dispatch` (new). Config: `[functions.email-dispatch] verify_jwt = false` in `supabase/config.toml`.

## 1. Setup (in this order)

1. SQL Editor: paste and run the migration.
2. `supabase functions deploy idea-generator`
3. Email sending (optional until you have a provider; without it, emails stay queued and the admin screen says so):
   - `supabase secrets set RESEND_API_KEY=... EMAIL_FROM="CONTRIVE8 <no-reply@your-domain>" SITE_URL=https://n-contriver.vercel.app EMAIL_DISPATCH_SECRET=<long random string>`
   - `supabase functions deploy email-dispatch`
   - Schedule it every minute with pg_cron/pg_net or any external cron: `POST https://<project>.functions.supabase.co/email-dispatch` with header `x-dispatch-secret: <the secret>`. It returns 503 `{configured:false}` and claims nothing if a secret is missing.
4. Frontend: `npm run build` and deploy as usual.

## 2. Ideas Hub generator switch
Admin → AI Control → "Ideas Hub generator". Stored with the other AI module switches (`ideas_hub`, default on). Enforced in the `idea-generator` edge function **and** in the database claim function, so a direct RPC or an in-flight request is refused too. Members see "The AI ideas generator is temporarily unavailable. Please try again later." Other AI tools are unaffected. Changes are audit-logged.

## 3. CSV export
`admin_export_page(dataset, filters, after, limit)` - admin only, keyset paging (page ≤ 1000, cap 50,000 rows; larger asks must narrow filters). Datasets and what is **left out**:

| dataset | excluded |
|---|---|
| users | email, phone |
| activity_log | before/after payloads |
| reports | reporter identity |
| hackathons | - |
| talents | salary, resume, bio |
| learning | - |

The browser builds the file (`src/lib/csv.ts`): UTF-8 BOM, quoting, and formula-injection protection (cells starting `= + - @` tab/CR get a leading `'`). One audit row `export.<dataset>` per run records dataset, filters and row count, never the values.

## 4. Admin access
Admin → Admin Access. Grant / suspend / reinstate / revoke go through protected database functions that require: the target typed back, a reason ≥ 5 characters, and a **recent sign-in** (the `amr` timestamp in the token, < 5 minutes; the UI re-asks for the password). The last active admin cannot be suspended or removed. Other admins and the person are notified (`admin_security` notification). Refused privilege attempts are logged as failures.
Emergency recovery (database owner, SQL Editor only): `select admin_bootstrap_first_admin('their@email');` - also lifts a suspension.

## 5. Activity log
Critical events (privilege, settings, exports, moderation) are always written. Entries have `severity` (info/notice/critical) and `outcome` (success/failure). Duplicate rapid-fire low-priority rows are collapsed (`admin_i_log_once`). The log is append-only (immutable trigger). Indexes on created_at, action, severity. Retention: `admin_audit_prune()` (service role only) can remove only routine `info` rows older than a year; security, settings, export and moderation rows are never pruned.
Known limit: a generic admin RPC that fails authorization raises an error, and Postgres rolls back that attempt, so it cannot be logged. Privilege functions return `{ok:false}` instead, so those failures are logged.

## 6. Hackathons and Talents
Server-side search, combinable filters, whitelisted sort, page size 10/25/50. Bulk actions (hackathons: verify, remove verification, archive, restore - max 100; talents: feature, unfeature, delete - delete max 25) show a confirmation first and a per-record result afterwards; one bad record never blocks the rest. Talent delete needs a reason and the typed word DELETE (also checked on the server).

## 7. Moderation
Admin → Moderation for ideas, posts, comments, SeedShorts and stories. Hide / remove need a reason ≥ 5 characters; restore / dismiss / resolve ≥ 3. Hidden or removed content is invisible to everyone but admins (and the owner for "hidden") via RESTRICTIVE RLS policies; the original is kept, so every action can be reversed. Each action writes `content_moderation_log` (immutable) and an audit row, closes the related reports and notifies the owner. Reporter identity is never returned to admins. Report abuse limits: no reporting your own content, no duplicate report, 20 reports/day, description ≤ 1000 characters, content must be visible to the reporter.

## 8. Email settings (what each switch controls)

| switch | emails |
|---|---|
| All email (master) | everything below; off stops all categories |
| General | admin notices and broadcasts |
| Mentor | requests, decisions, reschedules, reminders, mentor application results |
| Learning | learning content decisions (changes requested, hidden, rejected, restored) |
| *Security* | **not switchable here**: password reset / email verification are sent by Supabase Auth; the app's own `admin_security` notices (admin access changes) use the `security` category, which ignores the category switches |

Marketing/promotional email does not exist in CONTRIVE8, so there is no switch for it. In-app notifications are independent of all of this.
Pipeline: notification → `email_enqueue` (the only way in; checks the switch, the member's own preference, a valid address, bans; de-duplicates by key) → `email_outbox` → `email-dispatch` claims a batch (`email_claim_batch`, which **re-checks the switches**: rows queued earlier for a category that has since been turned off are marked `suppressed` and never sent) → provider → `email_mark_result`. Failures retry after 1 min, 5 min, 30 min, then 2 h, and are marked `failed` after 5 attempts; a crashed sender's rows are released after 10 minutes. Logs hold counts and status codes only; never addresses, bodies or keys.

## 9. Maintenance mode
Platform Settings → Maintenance mode + message. Stored in `platform_settings`; read on every write by BEFORE triggers named `aa_maintenance_gate` (named so they run before any other trigger). Blocked while on: posts, shorts, comments, ideas, stories, learning content and questions, workspaces and their members/invitations/tasks/notes/documents, mentor requests, sessions and availability. Still allowed: reading everything, sign-in, password recovery, likes/progress, and everything an admin does.
Error contract: SQLSTATE `MT001`, `HINT = 'maintenance_mode'`, message = the admin's maintenance message (default "CONTRIVE8 is under maintenance. Please try again soon."). The frontend detects it by code/hint (`src/lib/maintenance.ts`) and shows "Under maintenance".
The database owner role (migrations, SQL Editor) is the only exemption besides admins. **The service role is not exempt**, so background jobs (edge functions using it) are also held back; turn maintenance off to resume them.

## 10. Not implemented / honest limits
- No email provider is connected until you set the secrets and schedule `email-dispatch`; marketing email is not supported.
- Step-up re-authentication relies on the token `amr` timestamp. It is tested in the database tests with simulated claims but **not verified against a live Supabase Auth session**. OAuth-only admins must sign in again before a privilege change.
- Learning "submit for review / approve" does not exist (learning content publishes directly and is moderated afterwards), so there are no tests for an approval flow.
- Edge functions could not be executed here (no Deno runtime); `email-dispatch` and the `idea-generator` change are reviewed but not run.
- Some older definer feed functions may need a moderation check beyond `get_public_post` / `get_public_short`; table-level RLS already hides moderated rows from ordinary reads.

## 11. Tests
- Database: `bash supabase/tests/messaging/run_all.sh` (includes `run_admin_improvements_tests.sh` and `run_admin_workspace_maintenance_tests.sh`).
- Frontend: `npx vitest run`; build: `npm run build`.
