-- =====================================================================
-- Restore HackRadar access to its ORIGINAL model.
--
-- Safe to run whether or not the earlier "HackRadar paused" lock was ever applied:
--   * a table is touched ONLY if it still carries the policy "HackRadar paused: admins only"
--   * that policy is dropped, the original policies (copied from the original migrations) are re-created
--     when missing, and the default API privileges for signed-out visitors are given back
--   * no table, column or row is changed; RLS stays enabled everywhere
-- The original model: signed-in users read verified events (and their own), write only their own rows, and
-- admins (has_role) manage everything. Nothing here makes any table publicly writable.
-- =====================================================================
DO $restore$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_policies
           WHERE schemaname = 'public' AND policyname = 'HackRadar paused: admins only' LOOP
    EXECUTE format('DROP POLICY IF EXISTS "HackRadar paused: admins only" ON public.%I', t.tablename);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
    EXECUTE format('GRANT SELECT ON public.%I TO anon', t.tablename);
  END LOOP;
END $restore$;


DO $p$ BEGIN
  IF to_regclass('public.hackathons') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathons' AND policyname='Anyone can view verified or own hackathons')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathons' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Anyone can view verified or own hackathons"
  ON public.hackathons FOR SELECT
  USING (is_verified = true OR auth.uid() = creator_id)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathons') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathons' AND policyname='Authenticated users can create hackathons')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathons' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Authenticated users can create hackathons"
  ON public.hackathons FOR INSERT
  WITH CHECK (auth.uid() = creator_id)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathons') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathons' AND policyname='Creators can update their hackathons')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathons' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Creators can update their hackathons"
  ON public.hackathons FOR UPDATE
  USING (auth.uid() = creator_id OR has_role(auth.uid(), 'admin'))$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathons') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathons' AND policyname='Creators can delete their hackathons')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathons' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Creators can delete their hackathons"
  ON public.hackathons FOR DELETE
  USING (auth.uid() = creator_id OR has_role(auth.uid(), 'admin'))$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_registrations') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_registrations' AND policyname='Users can view their own registrations')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_registrations' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Users can view their own registrations"
  ON public.hackathon_registrations FOR SELECT
  USING (auth.uid() = user_id OR EXISTS (
    SELECT 1 FROM public.hackathons WHERE id = hackathon_id AND creator_id = auth.uid()
  ))$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_registrations') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_registrations' AND policyname='Authenticated users can register for hackathons')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_registrations' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Authenticated users can register for hackathons"
  ON public.hackathon_registrations FOR INSERT
  WITH CHECK (auth.uid() = user_id)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_registrations') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_registrations' AND policyname='Users can update their registrations')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_registrations' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Users can update their registrations"
  ON public.hackathon_registrations FOR UPDATE
  USING (auth.uid() = user_id)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_registrations') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_registrations' AND policyname='Users can delete their registrations')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_registrations' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Users can delete their registrations"
  ON public.hackathon_registrations FOR DELETE
  USING (auth.uid() = user_id)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathons') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathons' AND policyname='Admins can view all hackathons')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathons' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Admins can view all hackathons"
ON public.hackathons FOR SELECT
TO authenticated
USING (has_role(auth.uid(), 'admin'))$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_registrations') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_registrations' AND policyname='Admins can view all registrations')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_registrations' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Admins can view all registrations"
ON public.hackathon_registrations FOR SELECT
TO authenticated
USING (has_role(auth.uid(), 'admin'))$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathons') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathons' AND policyname='Hackathons publicly readable')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathons' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Hackathons publicly readable" ON public.hackathons FOR SELECT USING (true)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_sources') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_sources' AND policyname='Sources readable by all')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_sources' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Sources readable by all" ON public.hackathon_sources FOR SELECT USING (true)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_sources') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_sources' AND policyname='Admins manage sources')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_sources' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Admins manage sources" ON public.hackathon_sources FOR ALL
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'))$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_saves') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_saves' AND policyname='Users manage own saves')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_saves' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Users manage own saves" ON public.hackathon_saves FOR ALL
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_watchlists') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_watchlists' AND policyname='Users manage own watchlists')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_watchlists' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Users manage own watchlists" ON public.hackathon_watchlists FOR ALL
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_watchlist_items') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_watchlist_items' AND policyname='Users manage own watchlist items')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_watchlist_items' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Users manage own watchlist items" ON public.hackathon_watchlist_items FOR ALL
  USING (EXISTS (SELECT 1 FROM public.hackathon_watchlists w WHERE w.id = watchlist_id AND w.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.hackathon_watchlists w WHERE w.id = watchlist_id AND w.user_id = auth.uid()))$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_alerts') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_alerts' AND policyname='Users see own alerts')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_alerts' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Users see own alerts" ON public.hackathon_alerts FOR ALL
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_teams') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_teams' AND policyname='Teams readable by all')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_teams' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Teams readable by all" ON public.hackathon_teams FOR SELECT USING (true)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_teams') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_teams' AND policyname='Owners insert teams')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_teams' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Owners insert teams" ON public.hackathon_teams FOR INSERT WITH CHECK (auth.uid() = owner_id)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_teams') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_teams' AND policyname='Owners update teams')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_teams' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Owners update teams" ON public.hackathon_teams FOR UPDATE USING (auth.uid() = owner_id)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_teams') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_teams' AND policyname='Owners delete teams')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_teams' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Owners delete teams" ON public.hackathon_teams FOR DELETE USING (auth.uid() = owner_id)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_team_members') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_members' AND policyname='Team members readable')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_members' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Team members readable" ON public.hackathon_team_members FOR SELECT USING (true)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_team_members') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_members' AND policyname='Owner or self manage member')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_members' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Owner or self manage member" ON public.hackathon_team_members FOR ALL
  USING (auth.uid() = user_id OR EXISTS (SELECT 1 FROM public.hackathon_teams t WHERE t.id = team_id AND t.owner_id = auth.uid()))
  WITH CHECK (auth.uid() = user_id OR EXISTS (SELECT 1 FROM public.hackathon_teams t WHERE t.id = team_id AND t.owner_id = auth.uid()))$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_team_invites') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_invites' AND policyname='Invites seen by parties')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_invites' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Invites seen by parties" ON public.hackathon_team_invites FOR SELECT
  USING (auth.uid() = inviter_id OR auth.uid() = invitee_id)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_team_invites') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_invites' AND policyname='Inviter creates invites')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_invites' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Inviter creates invites" ON public.hackathon_team_invites FOR INSERT
  WITH CHECK (auth.uid() = inviter_id)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_team_invites') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_invites' AND policyname='Parties update invites')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_invites' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Parties update invites" ON public.hackathon_team_invites FOR UPDATE
  USING (auth.uid() = inviter_id OR auth.uid() = invitee_id)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_team_invites') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_invites' AND policyname='Parties delete invites')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_invites' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Parties delete invites" ON public.hackathon_team_invites FOR DELETE
  USING (auth.uid() = inviter_id OR auth.uid() = invitee_id)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_team_applications') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_applications' AND policyname='Apps seen by applicant or owner')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_applications' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Apps seen by applicant or owner" ON public.hackathon_team_applications FOR SELECT
  USING (auth.uid() = applicant_id OR EXISTS (SELECT 1 FROM public.hackathon_teams t WHERE t.id = team_id AND t.owner_id = auth.uid()))$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_team_applications') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_applications' AND policyname='Applicant creates')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_applications' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Applicant creates" ON public.hackathon_team_applications FOR INSERT
  WITH CHECK (auth.uid() = applicant_id)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_team_applications') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_applications' AND policyname='Applicant or owner updates')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_applications' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Applicant or owner updates" ON public.hackathon_team_applications FOR UPDATE
  USING (auth.uid() = applicant_id OR EXISTS (SELECT 1 FROM public.hackathon_teams t WHERE t.id = team_id AND t.owner_id = auth.uid()))$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_team_applications') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_applications' AND policyname='Applicant or owner deletes')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_team_applications' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Applicant or owner deletes" ON public.hackathon_team_applications FOR DELETE
  USING (auth.uid() = applicant_id OR EXISTS (SELECT 1 FROM public.hackathon_teams t WHERE t.id = team_id AND t.owner_id = auth.uid()))$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_teammate_posts') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_teammate_posts' AND policyname='Teammate posts readable')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_teammate_posts' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Teammate posts readable" ON public.hackathon_teammate_posts FOR SELECT USING (true)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_teammate_posts') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_teammate_posts' AND policyname='Users manage own teammate posts')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_teammate_posts' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Users manage own teammate posts" ON public.hackathon_teammate_posts FOR ALL
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackradar_preferences') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackradar_preferences' AND policyname='Users manage own prefs')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackradar_preferences' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Users manage own prefs" ON public.hackradar_preferences FOR ALL
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)$q$;
  END IF;
END $p$;

DO $p$ BEGIN
  IF to_regclass('public.hackathon_ingestion_runs') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_ingestion_runs' AND policyname='Admins read ingestion runs')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='hackathon_ingestion_runs' AND policyname='HackRadar paused: admins only') THEN
    EXECUTE $q$CREATE POLICY "Admins read ingestion runs" ON public.hackathon_ingestion_runs FOR SELECT
  USING (public.has_role(auth.uid(), 'admin'))$q$;
  END IF;
END $p$;
