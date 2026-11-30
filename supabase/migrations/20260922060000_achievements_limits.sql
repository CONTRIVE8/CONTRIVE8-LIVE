-- Achievements on a profile: sensible limits, enforced by the database (not just the form).
--   * at most 50 achievements per person (stops a profile being used to store unlimited data)
--   * an achievement can't be dated in the future
-- The table, its row-level security and the "title / link" checks already exist
-- (20260922010000_profile_foundation.sql). Safe to re-run.

CREATE OR REPLACE FUNCTION public.guard_profile_achievement()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.achieved_on IS NOT NULL AND NEW.achieved_on > current_date + 1 THEN
    RAISE EXCEPTION 'An achievement cannot be dated in the future' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' AND (SELECT count(*) FROM public.profile_achievements WHERE user_id = NEW.user_id) >= 50 THEN
    RAISE EXCEPTION 'You can list up to 50 achievements. Remove one to add another' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_achievement ON public.profile_achievements;
CREATE TRIGGER trg_guard_profile_achievement
  BEFORE INSERT OR UPDATE ON public.profile_achievements
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_achievement();
