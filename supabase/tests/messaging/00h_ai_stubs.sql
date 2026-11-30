-- Minimal stand-ins for the AI hub tables the ai_tasks migration points at (definitions copied from the real migrations).
CREATE TABLE IF NOT EXISTS public.idea_workspaces (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, idea_name text NOT NULL DEFAULT 'idea', one_liner text, domain text NOT NULL DEFAULT 'general', stage text NOT NULL DEFAULT 'idea');
CREATE TABLE IF NOT EXISTS public.ai_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, workspace_id uuid, module_type text NOT NULL, title text NOT NULL DEFAULT 'New chat',
  is_pinned boolean NOT NULL DEFAULT false, is_favorite boolean NOT NULL DEFAULT false, is_shared boolean NOT NULL DEFAULT false, share_slug text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
