-- =====================================================================================================
-- CIOS evaluation history: one IMMUTABLE snapshot per completed Startup Intelligence evaluation.
--
-- Why a table of its own: a finished evaluation used to live only in ai_tasks.result, which the owner can overwrite, so an old result
-- could silently change. A snapshot keeps the answers' engine inputs, the full result and the formula / benchmark / framework versions that
-- produced it, and can never be edited. Re-evaluating after the startup changes adds a NEW row; the older one is untouched.
--
--  * The startup entity is the existing idea workspace (workspace_id); no second "startup profile" table is created.
--  * Readable by the owner and by members of the workspace (same helpers as the rest of the workspace); written only by the owner, and only
--    into a workspace they can edit. A client can never name another user as the owner.
--  * The columns that mirror the result are checked against each other (final = max(0, framework x modifier - penalty)), so a row whose own
--    numbers disagree is refused. The screen also re-runs the engine on the stored inputs and shows whether it reproduces the stored result.
--  * Retrying a finished task cannot add a second row for it (unique per task).
--  * Safe to run more than once. Nothing is dropped or deleted.
-- Rollback: DROP TABLE public.cios_evaluations;   (history only; chats, tasks and startups are untouched)
-- =====================================================================================================

CREATE TABLE IF NOT EXISTS public.cios_evaluations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL,
  workspace_id        uuid REFERENCES public.idea_workspaces(id) ON DELETE CASCADE,
  task_id             uuid REFERENCES public.ai_tasks(id) ON DELETE SET NULL,
  supersedes_id       uuid REFERENCES public.cios_evaluations(id) ON DELETE SET NULL,
  framework_id        text NOT NULL CHECK (char_length(framework_id) BETWEEN 1 AND 60),
  framework_version   text CHECK (framework_version IS NULL OR char_length(framework_version) <= 60),
  formula_version     text NOT NULL CHECK (char_length(formula_version) BETWEEN 1 AND 60),
  benchmark_version   text NOT NULL CHECK (char_length(benchmark_version) BETWEEN 1 AND 60),
  status              text NOT NULL CHECK (status IN ('COMPLETE','PARTIAL','INCOMPLETE','UNSUPPORTED','FAILED')),
  framework_score     numeric(10,6) CHECK (framework_score IS NULL OR framework_score BETWEEN 0 AND 100),
  confidence_score    numeric(10,6) CHECK (confidence_score IS NULL OR confidence_score BETWEEN 0 AND 100),
  confidence_modifier numeric(10,6) CHECK (confidence_modifier IS NULL OR confidence_modifier BETWEEN 0.7 AND 1),
  reality_penalty     numeric(6,2)  NOT NULL DEFAULT 0 CHECK (reality_penalty >= 0 AND reality_penalty <= 15),
  final_score         numeric(10,6) CHECK (final_score IS NULL OR final_score BETWEEN 0 AND 100),
  inputs              jsonb NOT NULL CHECK (jsonb_typeof(inputs) = 'object' AND octet_length(inputs::text) <= 200000),
  result              jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object' AND octet_length(result::text) <= 400000),
  created_at          timestamptz NOT NULL DEFAULT now(),
  -- a finished score exists exactly when the evaluation is COMPLETE, and it follows the CIOS final formula
  CONSTRAINT cios_final_matches_status CHECK ((status = 'COMPLETE') = (final_score IS NOT NULL)),
  CONSTRAINT cios_final_formula CHECK (
    final_score IS NULL
    OR (framework_score IS NOT NULL AND confidence_modifier IS NOT NULL
        AND abs(final_score - greatest(0, framework_score * confidence_modifier - reality_penalty)) < 0.0001)),
  CONSTRAINT cios_modifier_formula CHECK (
    confidence_score IS NULL OR confidence_modifier IS NULL
    OR abs(confidence_modifier - (0.7 + 0.3 * confidence_score / 100)) < 0.0001),
  -- the number stored in the column is the one inside the result
  CONSTRAINT cios_columns_match_result CHECK (
    (final_score IS NULL AND (result #>> '{breakdown,final}') IS NULL)
    OR (final_score IS NOT NULL AND abs((result #>> '{breakdown,final}')::numeric - final_score) < 0.0001))
);

CREATE INDEX IF NOT EXISTS cios_evaluations_user_idx ON public.cios_evaluations (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS cios_evaluations_workspace_idx ON public.cios_evaluations (workspace_id, created_at DESC) WHERE workspace_id IS NOT NULL;
-- retrying a finished task must not add a second history row
CREATE UNIQUE INDEX IF NOT EXISTS cios_evaluations_task_uniq ON public.cios_evaluations (user_id, task_id) WHERE task_id IS NOT NULL;

-- Snapshots never change. (Deleting your own history is still allowed below.)
CREATE OR REPLACE FUNCTION public.cios_evaluations_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- the only change the database itself makes: the task link is cleared when that task is deleted
    IF NEW.task_id IS NULL AND OLD.task_id IS NOT NULL
       AND (to_jsonb(NEW) - 'task_id') = (to_jsonb(OLD) - 'task_id') THEN RETURN NEW; END IF;
    -- likewise the supersedes link when the older evaluation is deleted
    IF NEW.supersedes_id IS NULL AND OLD.supersedes_id IS NOT NULL
       AND (to_jsonb(NEW) - 'supersedes_id') = (to_jsonb(OLD) - 'supersedes_id') THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'A saved CIOS evaluation cannot be changed. Run a new evaluation instead.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cios_evaluations_immutable ON public.cios_evaluations;
CREATE TRIGGER cios_evaluations_immutable BEFORE UPDATE ON public.cios_evaluations FOR EACH ROW EXECUTE FUNCTION public.cios_evaluations_immutable();

-- The task and the older evaluation a new row points at must belong to the same person.
CREATE OR REPLACE FUNCTION public.cios_evaluations_links_ok() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.task_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.ai_tasks t WHERE t.id = NEW.task_id AND t.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'That task is not yours.' USING ERRCODE = '42501';
  END IF;
  IF NEW.supersedes_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.cios_evaluations o WHERE o.id = NEW.supersedes_id AND o.user_id = NEW.user_id AND o.workspace_id IS NOT DISTINCT FROM NEW.workspace_id) THEN
    RAISE EXCEPTION 'An evaluation can only follow one of your own evaluations of the same startup.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.cios_evaluations_links_ok() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS cios_evaluations_links_ok ON public.cios_evaluations;
CREATE TRIGGER cios_evaluations_links_ok BEFORE INSERT ON public.cios_evaluations FOR EACH ROW EXECUTE FUNCTION public.cios_evaluations_links_ok();

ALTER TABLE public.cios_evaluations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Read own or workspace cios evaluations" ON public.cios_evaluations;
DROP POLICY IF EXISTS "Create own cios evaluations" ON public.cios_evaluations;
DROP POLICY IF EXISTS "Delete own cios evaluations" ON public.cios_evaluations;

CREATE POLICY "Read own or workspace cios evaluations" ON public.cios_evaluations FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR (workspace_id IS NOT NULL AND public.ws_can_read(workspace_id)));
CREATE POLICY "Create own cios evaluations" ON public.cios_evaluations FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND (workspace_id IS NULL OR public.ws_can_write(workspace_id)));
CREATE POLICY "Delete own cios evaluations" ON public.cios_evaluations FOR DELETE TO authenticated USING (user_id = auth.uid());
-- no UPDATE policy on purpose: with row level security on, nobody can update a row

REVOKE ALL ON public.cios_evaluations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.cios_evaluations TO authenticated;
GRANT ALL ON public.cios_evaluations TO service_role;
