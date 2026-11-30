-- Stand-ins for the Ideas Hub / My Ideas tables the new migration relies on (definitions copied from the real migrations).
-- The ORIGINAL buggy vote trigger is included on purpose: the tests prove the migration supersedes it and repairs data it corrupted.
ALTER TABLE public.idea_workspaces ADD COLUMN IF NOT EXISTS progress_percent integer NOT NULL DEFAULT 0;
ALTER TABLE public.idea_workspaces ADD COLUMN IF NOT EXISTS health_score integer DEFAULT 0;
ALTER TABLE public.idea_workspaces ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();
ALTER TABLE public.idea_workspaces ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();
ALTER TABLE public.idea_workspaces ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own workspaces" ON public.idea_workspaces;
CREATE POLICY "Users can manage own workspaces" ON public.idea_workspaces FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP TRIGGER IF EXISTS update_idea_workspaces_updated_at ON public.idea_workspaces;
CREATE TRIGGER update_idea_workspaces_updated_at BEFORE UPDATE ON public.idea_workspaces FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP POLICY IF EXISTS "Users can update their ideas" ON public.ideas;
DROP POLICY IF EXISTS "Users can delete their ideas" ON public.ideas;
CREATE POLICY "Users can update their ideas" ON public.ideas FOR UPDATE USING (auth.uid() = user_id);
CREATE POLICY "Users can delete their ideas" ON public.ideas FOR DELETE USING (auth.uid() = user_id);
DROP TRIGGER IF EXISTS update_ideas_updated_at ON public.ideas;
CREATE TRIGGER update_ideas_updated_at BEFORE UPDATE ON public.ideas FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE IF NOT EXISTS public.idea_votes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idea_id uuid NOT NULL REFERENCES public.ideas(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  vote_type text NOT NULL CHECK (vote_type IN ('up', 'down')),
  created_at timestamptz DEFAULT now(),
  UNIQUE(idea_id, user_id)
);
ALTER TABLE public.idea_votes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can view idea votes" ON public.idea_votes FOR SELECT USING (true);
CREATE POLICY "Authenticated users can vote" ON public.idea_votes FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can remove their vote" ON public.idea_votes FOR DELETE USING (auth.uid() = user_id);
CREATE OR REPLACE FUNCTION public.update_idea_votes_count() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN UPDATE public.ideas SET votes_count = votes_count + 1 WHERE id = NEW.idea_id;
  ELSIF TG_OP = 'DELETE' THEN UPDATE public.ideas SET votes_count = GREATEST(votes_count - 1, 0) WHERE id = OLD.idea_id; END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER update_idea_votes_count_trigger AFTER INSERT OR DELETE ON public.idea_votes FOR EACH ROW EXECUTE FUNCTION public.update_idea_votes_count();

CREATE TABLE IF NOT EXISTS public.idea_details (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid REFERENCES public.idea_workspaces(id) ON DELETE CASCADE NOT NULL,
  section text NOT NULL, data jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), UNIQUE(workspace_id, section));
ALTER TABLE public.idea_details ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can manage own idea details" ON public.idea_details FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.idea_workspaces w WHERE w.id = idea_details.workspace_id AND w.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.idea_workspaces w WHERE w.id = idea_details.workspace_id AND w.user_id = auth.uid()));
CREATE TABLE IF NOT EXISTS public.idea_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid REFERENCES public.idea_workspaces(id) ON DELETE CASCADE NOT NULL, user_id uuid NOT NULL,
  title text NOT NULL, description text, priority text NOT NULL DEFAULT 'medium', status text NOT NULL DEFAULT 'todo', due_date timestamptz,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
ALTER TABLE public.idea_tasks ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can manage own idea tasks" ON public.idea_tasks FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE TABLE IF NOT EXISTS public.idea_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid REFERENCES public.idea_workspaces(id) ON DELETE CASCADE NOT NULL, user_id uuid NOT NULL,
  name text NOT NULL, file_url text NOT NULL, file_type text, file_size integer, created_at timestamptz DEFAULT now());
ALTER TABLE public.idea_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can manage own idea documents" ON public.idea_documents FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE TABLE IF NOT EXISTS public.idea_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid REFERENCES public.idea_workspaces(id) ON DELETE CASCADE NOT NULL, user_id uuid NOT NULL,
  content text NOT NULL, feedback_type text NOT NULL DEFAULT 'comment', created_at timestamptz DEFAULT now());
ALTER TABLE public.idea_feedback ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can create feedback" ON public.idea_feedback FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Anyone can view feedback" ON public.idea_feedback FOR SELECT TO authenticated USING (true);
CREATE TABLE IF NOT EXISTS public.idea_validations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid REFERENCES public.idea_workspaces(id) ON DELETE CASCADE NOT NULL, user_id uuid NOT NULL,
  overall_score integer NOT NULL DEFAULT 0, breakdown jsonb NOT NULL DEFAULT '{}', suggestions jsonb DEFAULT '[]', created_at timestamptz DEFAULT now());
ALTER TABLE public.idea_validations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can manage own validations" ON public.idea_validations FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE TABLE IF NOT EXISTS public.idea_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, user_id uuid NOT NULL,
  title text NOT NULL DEFAULT 'Untitled note', content text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.idea_notes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own notes" ON public.idea_notes FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE TABLE IF NOT EXISTS public.pitch_decks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid REFERENCES public.idea_workspaces(id) ON DELETE CASCADE NOT NULL, user_id uuid NOT NULL,
  title text NOT NULL DEFAULT 'Untitled Pitch Deck', slides jsonb NOT NULL DEFAULT '[]', created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
ALTER TABLE public.pitch_decks ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can manage own pitch decks" ON public.pitch_decks FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE TABLE IF NOT EXISTS public.pitch_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, investor_id uuid,
  workspace_id uuid REFERENCES public.idea_workspaces(id) ON DELETE CASCADE NOT NULL,
  message text, status text NOT NULL DEFAULT 'sent', created_at timestamptz DEFAULT now());
ALTER TABLE public.pitch_shares ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can manage own pitch shares" ON public.pitch_shares FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['idea_votes','idea_details','idea_tasks','idea_documents','idea_feedback','idea_validations','idea_notes','pitch_decks','pitch_shares'] LOOP
    EXECUTE format('GRANT ALL ON public.%I TO authenticated', t); EXECUTE format('GRANT SELECT ON public.%I TO anon', t);
  END LOOP; END $$;

-- evolution timeline tables and deck sources (definitions copied from the real migrations)
CREATE TABLE IF NOT EXISTS public.idea_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, user_id uuid NOT NULL, version integer NOT NULL DEFAULT 1,
  idea_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb, score integer NOT NULL DEFAULT 0, confidence integer NOT NULL DEFAULT 0, risk text NOT NULL DEFAULT 'medium',
  breakdown jsonb NOT NULL DEFAULT '{}'::jsonb, diff_from_prev jsonb DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.idea_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users manage own idea versions" ON public.idea_versions FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE TABLE IF NOT EXISTS public.risk_analysis (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, version_id uuid, user_id uuid NOT NULL,
  risk_level text NOT NULL DEFAULT 'medium', rule_flags jsonb NOT NULL DEFAULT '[]'::jsonb, ai_risks jsonb NOT NULL DEFAULT '[]'::jsonb, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.risk_analysis ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users manage own risk" ON public.risk_analysis FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE TABLE IF NOT EXISTS public.pitch_deck_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), pitch_deck_id uuid REFERENCES public.pitch_decks(id) ON DELETE CASCADE NOT NULL, user_id uuid NOT NULL,
  file_name text NOT NULL, file_url text NOT NULL, extracted_text text, created_at timestamptz DEFAULT now());
ALTER TABLE public.pitch_deck_sources ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can manage own pitch deck sources" ON public.pitch_deck_sources FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
GRANT ALL ON public.idea_versions, public.risk_analysis, public.pitch_deck_sources TO authenticated;

-- policies the real database has on these tables (the test harness had left RLS off / the admin policy out)
DROP POLICY IF EXISTS "Admins can view all workspaces" ON public.idea_workspaces;
CREATE POLICY "Admins can view all workspaces" ON public.idea_workspaces FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
ALTER TABLE public.ai_conversations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users manage own conversations" ON public.ai_conversations;
DROP POLICY IF EXISTS "Public can view shared conversations" ON public.ai_conversations;
CREATE POLICY "Users manage own conversations" ON public.ai_conversations FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Public can view shared conversations" ON public.ai_conversations FOR SELECT TO anon, authenticated USING (is_shared = true);
GRANT ALL ON public.ai_conversations TO authenticated;
