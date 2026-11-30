-- =====================================================================================================
-- CONTRIVER AI: saved task state for the adaptive questioning engine
--
-- When CONTRIVER AI needs more information it keeps a "task": the original request, the answers so far,
-- and the result. That lets someone close the tab and resume without answering everything again.
--
--  * Private to the person who owns it (row level security). Another person's startup data is never reachable:
--    a task can only point at a workspace and a conversation that the same person owns.
--  * Answers stay inside the task. Nothing here writes to a startup record, so a typed answer never becomes a
--    permanent startup fact unless the person saves it through an existing save flow.
--  * Safe to run more than once. Nothing is dropped or deleted.
-- Rollback: DROP TABLE public.ai_tasks;   (this only removes saved question state, not chats or startups)
-- =====================================================================================================

CREATE TABLE IF NOT EXISTS public.ai_tasks (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL,
  conversation_id  uuid REFERENCES public.ai_conversations(id) ON DELETE CASCADE,
  workspace_id     uuid REFERENCES public.idea_workspaces(id) ON DELETE CASCADE,
  module_type      text NOT NULL CHECK (char_length(module_type) BETWEEN 1 AND 40),
  task_type        text NOT NULL CHECK (task_type IN ('idea_validation','idea_discovery','cios_evaluation','market_sizing','unit_economics','pricing_scenario','strategy_plan','roadmap','pitch_support')),
  original_request text NOT NULL DEFAULT '' CHECK (char_length(original_request) <= 8000),
  answers          jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(answers) = 'object' AND octet_length(answers::text) <= 200000),
  status           text NOT NULL DEFAULT 'collecting' CHECK (status IN ('collecting','running','done','failed','cancelled')),
  result           jsonb CHECK (result IS NULL OR octet_length(result::text) <= 400000),
  error            text CHECK (error IS NULL OR char_length(error) <= 2000),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_tasks_user_conv_idx ON public.ai_tasks (user_id, conversation_id, created_at);
CREATE INDEX IF NOT EXISTS ai_tasks_workspace_idx ON public.ai_tasks (workspace_id, task_type, created_at DESC) WHERE workspace_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.ai_tasks_touch() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  IF TG_OP = 'UPDATE' THEN
    -- who owns it, and what it is attached to, never changes
    NEW.user_id := OLD.user_id; NEW.conversation_id := OLD.conversation_id; NEW.workspace_id := OLD.workspace_id;
    NEW.task_type := OLD.task_type; NEW.module_type := OLD.module_type; NEW.created_at := OLD.created_at;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ai_tasks_touch ON public.ai_tasks;
CREATE TRIGGER ai_tasks_touch BEFORE INSERT OR UPDATE ON public.ai_tasks FOR EACH ROW EXECUTE FUNCTION public.ai_tasks_touch();

ALTER TABLE public.ai_tasks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users read own ai tasks" ON public.ai_tasks;
DROP POLICY IF EXISTS "Users create own ai tasks" ON public.ai_tasks;
DROP POLICY IF EXISTS "Users update own ai tasks" ON public.ai_tasks;
DROP POLICY IF EXISTS "Users delete own ai tasks" ON public.ai_tasks;

CREATE POLICY "Users read own ai tasks" ON public.ai_tasks FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "Users create own ai tasks" ON public.ai_tasks FOR INSERT TO authenticated WITH CHECK (
  user_id = auth.uid()
  AND (workspace_id IS NULL OR EXISTS (SELECT 1 FROM public.idea_workspaces w WHERE w.id = workspace_id AND w.user_id = auth.uid()))
  AND (conversation_id IS NULL OR EXISTS (SELECT 1 FROM public.ai_conversations c WHERE c.id = conversation_id AND c.user_id = auth.uid()))
);
CREATE POLICY "Users update own ai tasks" ON public.ai_tasks FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "Users delete own ai tasks" ON public.ai_tasks FOR DELETE TO authenticated USING (user_id = auth.uid());

REVOKE ALL ON public.ai_tasks FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_tasks TO authenticated;
GRANT ALL ON public.ai_tasks TO service_role;
