# Secrets: detection, prevention, rotation

## Detection (what exists)
| Control | File | When it runs |
|---|---|---|
| Built-in scanner (no install needed) | `scripts/secret-scan.mjs` — `node scripts/secret-scan.mjs` (tree), `--staged`, `--history` | on demand, pre-commit, CI |
| Gitleaks | `.gitleaks.toml` | CI (`.github/workflows/security.yml`, full history, `fetch-depth: 0`) and pre-commit when installed |
| Pre-commit hook | `.githooks/pre-commit` | enable once per clone: `git config core.hooksPath .githooks` |
| Ignore rules | `.gitignore` (`.env`, `.env.*` except `.env.example`, keys, `.sentryclirc`) | always |
| Placeholders only | `.env.example` | reviewed by the scan |

## What was actually scanned
* **Current tree: scanned (1089 files) — no secrets found.** A planted dummy key is detected (positive control).
* **Git history: NOT scanned.** The copy supplied to me has no `.git` directory, so `node scripts/secret-scan.mjs --history` stops with `HISTORY SCAN NOT POSSIBLE`. **Do not treat the repository as history-clean.** Run it on your real clone:
```powershell
cd C:\Users\hp\Downloads\CONTRIVER-LIVE
node scripts/secret-scan.mjs --history
# stronger: gitleaks detect --source . --config .gitleaks.toml --redact --log-opts="--all"
```
The Supabase *anon* key and URL in the browser bundle are public by design and are allow-listed. The **service-role key, AI keys, SMTP, payment and JWT secrets must never be in the repo**; they live only in Supabase function secrets / Vercel server env.

## If a secret is found in history
1. **Rotate first** (see below). A removed secret in history is still compromised.
2. Find the provider and what it can do (service role = full database; AI key = spend; SMTP = spoofed mail; payment = refunds / data).
3. Check provider logs for use you did not make.
4. Remove it from current code; add the variable to `.env.example` as a placeholder.
5. History clean-up is optional after rotation and is **never done automatically**. If you decide to do it: agree a freeze window, make a mirror backup (`git clone --mirror`), use `git filter-repo --replace-text secrets.txt`, force-push, ask every collaborator to re-clone, and ask GitHub to purge cached views. Forks and clones keep the old data, which is why rotation is the real fix.

## Rotation procedures
| Secret | Where to rotate | Then update |
|---|---|---|
| Supabase service-role / JWT secret | Dashboard → Project Settings → API → regenerate JWT secret (invalidates all sessions and the anon key) | Vercel `VITE_SUPABASE_PUBLISHABLE_KEY`, redeploy; Supabase function secrets are refreshed automatically |
| Supabase DB password | Project Settings → Database → Reset password | any external connection strings |
| AI gateway / Gemini / OpenAI keys | provider console → revoke + create | `supabase secrets set NAME=…` then redeploy affected functions |
| SMTP / email provider | provider console | `supabase secrets set` |
| Sentry DSN / auth token | Sentry → Settings → Client Keys / Auth Tokens | Vercel `VITE_SENTRY_DSN`, `SENTRY_AUTH_TOKEN`; function secret `SENTRY_DSN` |
| Turnstile secret | Cloudflare dashboard | Supabase Auth → CAPTCHA secret |
| Payment gateway | provider dashboard (roll key) | server-side env only |
Rotate on a schedule (at least yearly) and immediately after anyone with access leaves.

## Environment variable management
* Browser (Vite) variables start with `VITE_` and are **public**. Never put a secret in a `VITE_` variable.
* Server secrets: `supabase secrets set …` (functions) and Vercel *non-public* env.
* Never paste real keys into chat, tickets or commits. The scanner redacts the values it prints.
