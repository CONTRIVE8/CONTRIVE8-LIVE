-- Admin two-step verification switch (database side). Run in the Supabase SQL editor.
-- TURN OFF (current state; do this now):
update public.security_settings set value = 'false'::jsonb, updated_at = now() where key = 'admin_mfa_enforced';
-- TURN ON later (after re-enabling the gate in AdminLayout.tsx and enrolling your own admin account first):
-- update public.security_settings set value = 'true'::jsonb, updated_at = now() where key = 'admin_mfa_enforced';
