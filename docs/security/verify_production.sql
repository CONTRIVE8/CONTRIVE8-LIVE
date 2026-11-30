-- Run in the Supabase SQL editor (production) AFTER applying migrations 20261122100000 and 20261122110000.
-- Read-only. Every row should say OK; anything else needs attention.

select 'RLS on reserved_usernames' as check, case when relrowsecurity then 'OK' else 'FIX: RLS is off' end as result
from pg_class where oid = 'public.reserved_usernames'::regclass
union all
select 'anon/authenticated privileges on reserved_usernames',
  case when exists (select 1 from information_schema.role_table_grants where table_schema='public' and table_name='reserved_usernames' and grantee in ('anon','authenticated'))
       then 'FIX: still granted' else 'OK' end
union all
select 'every public table has RLS enabled (tables listed below are missing it)',
  coalesce((select 'FIX: ' || string_agg(c.relname, ', ') from pg_class c join pg_namespace n on n.oid=c.relnamespace
            where n.nspname='public' and c.relkind='r' and not c.relrowsecurity), 'OK')
union all
select 'admin MFA switch', coalesce((select case when value = 'true'::jsonb then 'OK (enforced)' else 'WARNING: enforcement is OFF' end from public.security_settings where key='admin_mfa_enforced'), 'FIX: migration 20261122110000 not applied')
union all
select 'admins with no verified authenticator (must enrol at next sign-in)',
  coalesce((select count(*)::text || ' admin(s): ' || string_agg(u.email, ', ')
            from public.user_roles r join auth.users u on u.id = r.user_id
            where r.role = 'admin' and not exists (select 1 from auth.mfa_factors f where f.user_id = r.user_id and f.status = 'verified') having count(*) > 0), 'OK');

-- Who can use the API on each table (review anything unexpected for anon):
-- select table_name, string_agg(distinct privilege_type, ',') from information_schema.role_table_grants
--  where table_schema='public' and grantee='anon' group by 1 order by 1;

-- Recent security events:
-- select created_at, event_type, severity, user_id, details from public.security_events order by id desc limit 50;
