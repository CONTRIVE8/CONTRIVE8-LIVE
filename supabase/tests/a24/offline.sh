#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/../../.."
export SUPABASE_URL=https://pvtjbwhwehujmywfgtjj.supabase.co
export SUPABASE_SERVICE_ROLE_KEY=offline-placeholder HACKRADAR_CRON_SECRET=offline-only
deno check --cached-only $(grep -l geminiFetch supabase/functions/*/index.ts)
deno test --cached-only --allow-env=SUPABASE_URL supabase/functions/_shared/*_test.ts
deno test --cached-only --allow-read=supabase/functions --allow-env=SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY,HACKRADAR_CRON_SECRET,ALLOWED_ORIGINS,ALLOW_LOCALHOST_CORS supabase/tests/a24/handlers_test.ts
