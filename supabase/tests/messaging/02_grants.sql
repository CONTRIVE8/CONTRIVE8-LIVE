-- Test convenience: give signed-in users access to the tables created by the stand-ins and migrations.
-- profile_private and follows are EXCLUDED: its migration sets deliberately narrow privileges (nothing for anon,
-- column-level write access for authenticated), and re-granting here would hide a mistake there.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('profile_private', 'follows', 'talents', 'subscriptions', 'hackathon_events', 'hackradar_job_log', 'hackradar_digest_log', 'hackathon_alerts', 'hackathon_team_members', 'hackathon_team_applications', 'hackathon_team_invites', 'hackathon_teams') LOOP
    EXECUTE format('GRANT ALL ON public.%I TO authenticated', t.tablename);
    EXECUTE format('GRANT SELECT ON public.%I TO anon', t.tablename);
  END LOOP;
END $$;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO anon;

-- The deletion helper is for the service role only; the blanket grant above must not hide that.
DO $$ BEGIN
  IF to_regprocedure('public.prepare_account_deletion(uuid)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.prepare_account_deletion(uuid) FROM authenticated, anon, PUBLIC;
  END IF;
END $$;

-- HackRadar: the job functions are for the scheduler / service role only, and the team + event + alert tables are written
-- through functions. The blanket grant above must not hide that.
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['recalculate_hackathon_popularity()','refresh_hackathon_lifecycle()','send_hackathon_deadline_alerts()',
      'send_hackradar_weekly_digest()','hackradar_maintenance()','invoke_hackradar_ingest()','mark_source_missing(text,text[])',
      'join_team_internal(uuid,uuid,text)','hackradar_notify(uuid,text,text,uuid,uuid)'] LOOP
    IF to_regprocedure('public.' || f) IS NOT NULL THEN EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM authenticated, anon, PUBLIC', f); END IF;
  END LOOP;
  IF to_regclass('public.hackathon_events') IS NOT NULL THEN
    REVOKE ALL ON public.hackathon_events FROM authenticated, anon; GRANT SELECT ON public.hackathon_events TO authenticated;
    REVOKE ALL ON public.hackradar_job_log FROM authenticated, anon; GRANT SELECT ON public.hackradar_job_log TO authenticated;
    REVOKE ALL ON public.hackradar_digest_log FROM authenticated, anon;
    REVOKE ALL ON public.hackathon_alerts FROM authenticated, anon; GRANT SELECT ON public.hackathon_alerts TO authenticated;
    REVOKE ALL ON public.hackathon_team_members FROM authenticated, anon; GRANT SELECT ON public.hackathon_team_members TO authenticated, anon;
    REVOKE ALL ON public.hackathon_team_applications FROM authenticated, anon; GRANT SELECT ON public.hackathon_team_applications TO authenticated;
    REVOKE ALL ON public.hackathon_team_invites FROM authenticated, anon; GRANT SELECT ON public.hackathon_team_invites TO authenticated;
    REVOKE ALL ON public.hackathon_teams FROM authenticated, anon; GRANT SELECT, DELETE ON public.hackathon_teams TO authenticated; GRANT SELECT ON public.hackathon_teams TO anon;
    GRANT UPDATE (name, pitch, description, looking_for, required_skills, max_size, is_open) ON public.hackathon_teams TO authenticated;
  END IF;
END $$;

-- The blanket grant above must not hide the Learning internals: only the server's own functions may call these.
DO $$
DECLARE f text;
BEGIN
  FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname IN ('learning_mark_completed','learning_issue_certificate','learning_log','learning_recompute_container',
                 'learning_refresh_parents','learning_card','learning_attempt_paper','learning_is_correct')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated, anon, PUBLIC', f);
  END LOOP;
END $$;
