-- Idea Explorer history: every SUCCESSFUL exploration (input + the stored AI result) so it can be reopened later with no new AI call.
-- Independent of My Ideas (idea_workspaces) and Saved Ideas: deleting a history row touches nothing else.
-- No suitable table existed (checked: idea_workspaces / idea_evolution / saved_posts are different things).
CREATE TABLE IF NOT EXISTS public.idea_explorations (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  original_input   text NOT NULL,
  title            text NOT NULL,
  analysis         jsonb NOT NULL,          -- the structured result exactly as the idea-explorer function returned it
  exploration_type text,                    -- the quick-question focus that was used, if any
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT idea_explorations_input_len  CHECK (char_length(original_input) BETWEEN 1 AND 5000),
  CONSTRAINT idea_explorations_title_len  CHECK (char_length(title) BETWEEN 1 AND 200),
  CONSTRAINT idea_explorations_type_len   CHECK (exploration_type IS NULL OR char_length(exploration_type) <= 200),
  CONSTRAINT idea_explorations_analysis_shape CHECK (jsonb_typeof(analysis) = 'object' AND pg_column_size(analysis) <= 200000)
);

CREATE INDEX IF NOT EXISTS idea_explorations_user_created_idx ON public.idea_explorations (user_id, created_at DESC);

ALTER TABLE public.idea_explorations ENABLE ROW LEVEL SECURITY;

-- Own rows only. The owner comes from auth.uid(), never from the client: an insert for someone else is rejected by WITH CHECK.
DROP POLICY IF EXISTS "Users read own explorations" ON public.idea_explorations;
CREATE POLICY "Users read own explorations" ON public.idea_explorations FOR SELECT TO authenticated USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Users add own explorations" ON public.idea_explorations;
CREATE POLICY "Users add own explorations" ON public.idea_explorations FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "Users delete own explorations" ON public.idea_explorations;
CREATE POLICY "Users delete own explorations" ON public.idea_explorations FOR DELETE TO authenticated USING (user_id = auth.uid());
-- No UPDATE policy: a stored result is never edited, so "exactly as originally generated" holds.

REVOKE ALL ON public.idea_explorations FROM PUBLIC, anon;
GRANT SELECT, INSERT, DELETE ON public.idea_explorations TO authenticated;
