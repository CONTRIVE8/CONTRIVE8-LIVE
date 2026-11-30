# CONTRIVE8 incident response (short runbook)

Keep this next to the on-call phone. Each section is: **detect → contain → fix → record**.

## 0. First ten minutes, any incident
1. Write down the time and what you saw. Do not delete anything yet (logs and rows are evidence).
2. Decide the blast radius: one account, one feature, or the whole platform.
3. Contain first, investigate second (sections below).

## 1. AI cost spike or provider abuse
- **Stop everything:** Admin → AI Control → Capability Registry → switch **the whole AI system off** (requires a reason; it is the emergency stop and also covers newly added AI functions). Verified by `AICapabilityRegistry.test.tsx` and the registry tests.
- **Stop one module:** switch only that module off in the same screen.
- **Stop one person:** Admin → Advanced quotas → per-user override to 0, or suspend the account.
- **At the provider** (cannot be done from this codebase): set a monthly hard spending cap, a billing alert at 50 / 80 / 100 %, and rotate the API key if abuse is suspected. Lovable AI gateway: Workspace → Usage.
- Review `ai_usage_log` / `ai_requests` for the heaviest users in the last hour.

## 2. Suspected account takeover (an admin or a normal user)
- Supabase → Authentication → Users → the user → **Sign out user** (revokes refresh tokens), then reset the password.
- Admin: remove the admin role from Admin → Admin Access (needs MFA), and remove their authenticator: `delete from auth.mfa_factors where user_id = '<uuid>';` so a new one is enrolled.
- Read `public.security_events` for `mfa_failed` bursts and `admin_gate_blocked`.

## 3. Admin locked out (lost phone)
Another admin cannot reset it from the UI by design. In the Supabase SQL editor:
```sql
delete from auth.mfa_factors where user_id = '<admin uuid>';   -- they re-enrol on next sign-in
-- LAST RESORT only if NO admin can sign in at all (turn it back on right after):
update public.security_settings set value = 'false'::jsonb, updated_at = now() where key = 'admin_mfa_enforced';
```
Edge functions have their own switch: secret `ADMIN_MFA_REQUIRED=false` (remove it afterwards).

## 4. Leaked secret (key committed, pasted in chat, in a screenshot)
1. **Rotate first**: Supabase service-role key (Settings → API → regenerate JWT secret only if the *service role* leaked; the anon key is public by design), AI provider key, email-provider key, `EMAIL_DISPATCH_SECRET`, LiveKit key/secret, Turnstile secret.
2. Update the value in Supabase Edge Function secrets / Vercel env, redeploy (`supabase functions deploy <name>`; Vercel redeploy).
3. Search the repo and history: `gitleaks detect --redact` (never paste real values into tickets).
4. Do not rewrite Git history unless you understand the impact; rotating makes the old value useless.

## 5. Data exposure (a table readable by the wrong people)
1. Run `docs/security/verify_production.sql`.
2. Contain: `alter table public.<t> enable row level security;` (then add the policy that was missing) or `revoke all on public.<t> from anon;`. Never disable RLS to "fix" an app error.
3. Establish who accessed what: Supabase → Logs → API / Postgres logs; `security_events`.
4. If personal data of other people was exposed, follow the legal notification duties for your region (GDPR 72 h; India DPDP rules) and tell affected users.

## 6. Abusive content / harassment
Admin → Moderation (reports): hide the content, suspend the user, keep the report record.

## 7. Site down or defaced
- Vercel → Deployments → promote the last good deployment (instant rollback).
- If a bad **migration**: use the rollback block at the bottom of that migration file (the two security migrations have one).
- Status page `/status`; tell users what happened and when it is fixed.

## 8. After every incident
Write: what happened, timeline, root cause, what stopped it, what changes so it cannot repeat. Add a test where possible.
