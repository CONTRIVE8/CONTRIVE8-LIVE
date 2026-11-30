-- =====================================================================================================================
-- Collaborative Team Workspaces
--
-- One workspace, many people.  A workspace keeps a single row in idea_workspaces and ONE set of child rows (tasks, details, notes, ...).
-- Who may see or change them is decided by workspace_members (admin | editor | viewer) - in the database, on every table, not in the UI.
--
--   1. Structures        members, invitations, activity log, task assignees + comments, deletion log, version columns
--   2. Access helpers    ws_role / ws_can_read / ws_can_write / ws_is_admin  (SECURITY DEFINER, used by every policy)
--   3. Policies          idea_workspaces and every workspace table: owner-only  ->  member-aware by role
--   4. Storage           idea-documents bucket: members read / editors upload, a removed member loses the files at once
--   5. Conflict checks   per-row version counters; a stale write fails loudly (SQLSTATE 40001) instead of overwriting silently
--   6. Activity + notes  audit trail written by triggers and RPCs only; notifications through the existing bell
--   7. RPCs              create / invite / respond / cancel / role / remove / leave / transfer / archive / restore / delete / lists
--   8. Realtime          the tables are published so every member's screen follows the others
--
-- Additive and idempotent: existing workspaces become single-member workspaces owned (and administered) by their creator.
-- Rollback notes are at the end of the file.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------
-- 0. Notification kinds used here
-- ---------------------------------------------------------------------------------------------------
DO $$
DECLARE c record; def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['workspace_invite', 'workspace_task', 'workspace_activity'] LOOP
    FOR c IN SELECT conname, pg_get_constraintdef(oid) AS d FROM pg_constraint
             WHERE conrelid = 'public.notifications'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ~ '\mtype\M'
               AND pg_get_constraintdef(oid) NOT ILIKE '%''' || t || '''%'
    LOOP
      def := replace(c.d, 'ARRAY[', 'ARRAY[''' || t || '''::text, ');
      IF def = c.d THEN def := regexp_replace(c.d, '\(([^()]*)\)\)$', '(\1, ''' || t || '''))'); END IF;
      EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I', c.conname);
      EXECUTE format('ALTER TABLE public.notifications ADD CONSTRAINT %I %s', c.conname, def);
    END LOOP;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 1. Structures
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE public.idea_workspaces ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE public.idea_workspaces ADD COLUMN IF NOT EXISTS archived_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.idea_workspaces ADD COLUMN IF NOT EXISTS settings jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.idea_workspaces ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE public.idea_workspaces ADD COLUMN IF NOT EXISTS updated_by uuid;
ALTER TABLE public.idea_workspaces ADD COLUMN IF NOT EXISTS client_request_id uuid;      -- makes "create" idempotent: a double click or a retry returns the first workspace
CREATE UNIQUE INDEX IF NOT EXISTS uq_idea_workspaces_request ON public.idea_workspaces (user_id, client_request_id) WHERE client_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_idea_workspaces_archived ON public.idea_workspaces (archived_at) WHERE archived_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.workspace_members (
  workspace_id uuid NOT NULL REFERENCES public.idea_workspaces(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role         text NOT NULL CHECK (role IN ('admin', 'editor', 'viewer')),
  added_by     uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)                                        -- one membership per person per workspace, by construction
);
CREATE INDEX IF NOT EXISTS idx_workspace_members_user ON public.workspace_members (user_id);

CREATE TABLE IF NOT EXISTS public.workspace_invitations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.idea_workspaces(id) ON DELETE CASCADE,
  invitee_id   uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  invited_by   uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  role         text NOT NULL DEFAULT 'editor' CHECK (role IN ('admin', 'editor', 'viewer')),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz
);
-- at most ONE pending invitation per person per workspace
CREATE UNIQUE INDEX IF NOT EXISTS uq_workspace_invitation_pending ON public.workspace_invitations (workspace_id, invitee_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_workspace_invitations_invitee ON public.workspace_invitations (invitee_id, status);
CREATE INDEX IF NOT EXISTS idx_workspace_invitations_ws ON public.workspace_invitations (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.workspace_activity (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.idea_workspaces(id) ON DELETE CASCADE,
  actor_id     uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  action       text NOT NULL,
  entity_type  text,
  entity_id    uuid,
  summary      text,
  meta         jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_workspace_activity_ws ON public.workspace_activity (workspace_id, created_at DESC);

-- what was deleted, by whom, and which uploaded files the deleter is still allowed to clean up (the workspace itself is gone by then)
CREATE TABLE IF NOT EXISTS public.workspace_deletion_log (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL,
  name          text,
  owner_id      uuid,
  deleted_by    uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  member_count  integer NOT NULL DEFAULT 1,
  counts        jsonb NOT NULL DEFAULT '{}'::jsonb,
  storage_paths text[] NOT NULL DEFAULT '{}',
  deleted_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.idea_task_assignees (
  task_id      uuid NOT NULL REFERENCES public.idea_tasks(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES public.idea_workspaces(id) ON DELETE CASCADE,
  assigned_by  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (task_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_task_assignees_user ON public.idea_task_assignees (user_id, workspace_id);
CREATE INDEX IF NOT EXISTS idx_task_assignees_ws ON public.idea_task_assignees (workspace_id);

CREATE TABLE IF NOT EXISTS public.idea_task_comments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id      uuid NOT NULL REFERENCES public.idea_tasks(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES public.idea_workspaces(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  body         text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_task_comments_task ON public.idea_task_comments (task_id, created_at);

-- tasks: who finished it, when; a retry-safe key; a version for conflict checks
ALTER TABLE public.idea_tasks ADD COLUMN IF NOT EXISTS completed_at timestamptz;
ALTER TABLE public.idea_tasks ADD COLUMN IF NOT EXISTS completed_by uuid;
ALTER TABLE public.idea_tasks ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE public.idea_tasks ADD COLUMN IF NOT EXISTS updated_by uuid;
ALTER TABLE public.idea_tasks ADD COLUMN IF NOT EXISTS client_request_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS uq_idea_tasks_request ON public.idea_tasks (workspace_id, client_request_id) WHERE client_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_idea_tasks_ws ON public.idea_tasks (workspace_id, status);
UPDATE public.idea_tasks SET completed_at = coalesce(updated_at, created_at) WHERE status = 'done' AND completed_at IS NULL;
DO $$ BEGIN
  ALTER TABLE public.idea_tasks ADD CONSTRAINT idea_tasks_status_chk CHECK (status IN ('todo', 'in_progress', 'done')) NOT VALID;   -- new and changed rows only
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE public.idea_details ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE public.idea_details ADD COLUMN IF NOT EXISTS updated_by uuid;
ALTER TABLE public.pitch_decks  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE public.pitch_decks  ADD COLUMN IF NOT EXISTS updated_by uuid;
ALTER TABLE public.idea_notes   ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE public.idea_notes   ADD COLUMN IF NOT EXISTS updated_by uuid;
-- existing notes stay private to their author; an author may share one with the team
ALTER TABLE public.idea_notes   ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'private';
DO $$ BEGIN
  ALTER TABLE public.idea_notes ADD CONSTRAINT idea_notes_visibility_chk CHECK (visibility IN ('private', 'shared'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE public.idea_documents ADD COLUMN IF NOT EXISTS storage_path text;          -- the object path inside the private bucket (links are signed on demand)

-- every existing workspace: its creator is the owner AND an admin member
INSERT INTO public.workspace_members (workspace_id, user_id, role, added_by)
SELECT w.id, w.user_id, 'admin', w.user_id FROM public.idea_workspaces w
WHERE EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = w.user_id)
ON CONFLICT (workspace_id, user_id) DO NOTHING;

-- ---------------------------------------------------------------------------------------------------
-- 2. Access helpers.  Every policy and every RPC asks these; nothing else decides who may do what.
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ws_role_of(_ws uuid, _uid uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN coalesce((SELECT p.is_banned FROM public.profiles p WHERE p.id = _uid), false) THEN NULL
    ELSE coalesce(
      (SELECT m.role FROM public.workspace_members m WHERE m.workspace_id = _ws AND m.user_id = _uid),
      (SELECT 'admin'::text FROM public.idea_workspaces w WHERE w.id = _ws AND w.user_id = _uid)) END
$$;
REVOKE ALL ON FUNCTION public.ws_role_of(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ws_role(_ws uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT public.ws_role_of(_ws, auth.uid()) $$;
CREATE OR REPLACE FUNCTION public.ws_can_read(_ws uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT public.ws_role_of(_ws, auth.uid()) IS NOT NULL $$;
CREATE OR REPLACE FUNCTION public.ws_is_admin(_ws uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT coalesce(public.ws_role_of(_ws, auth.uid()) = 'admin', false) $$;
-- editors and admins, and only while the workspace is not archived
CREATE OR REPLACE FUNCTION public.ws_can_write(_ws uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(public.ws_role_of(_ws, auth.uid()) IN ('admin', 'editor'), false)
     AND NOT EXISTS (SELECT 1 FROM public.idea_workspaces w WHERE w.id = _ws AND w.archived_at IS NOT NULL)
$$;
-- admin-only actions that also need an active (not archived) workspace
CREATE OR REPLACE FUNCTION public.ws_admin_active(_ws uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.ws_is_admin(_ws) AND NOT EXISTS (SELECT 1 FROM public.idea_workspaces w WHERE w.id = _ws AND w.archived_at IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION public.ws_role(uuid), public.ws_can_read(uuid), public.ws_is_admin(uuid), public.ws_can_write(uuid), public.ws_admin_active(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ws_role(uuid), public.ws_can_read(uuid), public.ws_is_admin(uuid), public.ws_can_write(uuid), public.ws_admin_active(uuid) TO authenticated;

-- the workspace id inside a storage path  "<uploader>/<workspace>/<file>"  (NULL for anything else)
CREATE OR REPLACE FUNCTION public.ws_path_workspace(_name text) RETURNS uuid
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN (string_to_array(_name, '/'))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              THEN ((string_to_array(_name, '/'))[2])::uuid END
$$;
GRANT EXECUTE ON FUNCTION public.ws_path_workspace(text) TO authenticated, anon;

-- ---------------------------------------------------------------------------------------------------
-- 3. Activity log + notifications (internal: clients can never call these)
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ws_log(_ws uuid, _action text, _etype text, _eid uuid, _summary text,
                                         _meta jsonb DEFAULT '{}'::jsonb, _coalesce boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); hit uuid;
BEGIN
  IF _ws IS NULL OR NOT EXISTS (SELECT 1 FROM public.idea_workspaces WHERE id = _ws) THEN RETURN; END IF;   -- skipped while a workspace is being deleted
  IF _coalesce THEN        -- the same person saving the same thing again within two minutes is one entry, not twenty
    SELECT a.id INTO hit FROM public.workspace_activity a
    WHERE a.workspace_id = _ws AND a.actor_id IS NOT DISTINCT FROM uid AND a.action = _action
      AND a.entity_id IS NOT DISTINCT FROM _eid AND a.created_at > now() - interval '2 minutes'
    ORDER BY a.created_at DESC LIMIT 1;
    IF hit IS NOT NULL THEN
      UPDATE public.workspace_activity SET created_at = now(), summary = _summary, meta = _meta WHERE id = hit;
      RETURN;
    END IF;
  END IF;
  INSERT INTO public.workspace_activity (workspace_id, actor_id, action, entity_type, entity_id, summary, meta)
  VALUES (_ws, uid, _action, _etype, _eid, left(_summary, 300), coalesce(_meta, '{}'::jsonb));
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'workspace activity not recorded: %', SQLERRM;      -- the audit trail never blocks the work itself
END $$;
REVOKE ALL ON FUNCTION public.ws_log(uuid, text, text, uuid, text, jsonb, boolean) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ws_notify(_to uuid, _actor uuid, _type text, _title text, _msg text,
                                            _target_type text, _target_id uuid, _snippet text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _to IS NULL OR _to IS NOT DISTINCT FROM _actor THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _to AND coalesce(p.is_banned, false)) THEN RETURN; END IF;
  -- the same unread message is never delivered twice
  IF EXISTS (SELECT 1 FROM public.notifications n
             WHERE n.user_id = _to AND n.type = _type AND n.title = _title AND n.message IS NOT DISTINCT FROM _msg
               AND n.target_id IS NOT DISTINCT FROM _target_id AND NOT coalesce(n.is_read, false) AND n.created_at > now() - interval '1 hour') THEN
    RETURN;
  END IF;
  INSERT INTO public.notifications (user_id, actor_id, type, title, message, snippet, target_type, target_id)
  VALUES (_to, _actor, _type, left(_title, 120), left(_msg, 300), _snippet, _target_type, _target_id);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'workspace notification failed: %', SQLERRM;
END $$;
REVOKE ALL ON FUNCTION public.ws_notify(uuid, uuid, text, text, text, text, uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ws_person(_uid uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(p.username), ''), 'A member') FROM public.profiles p WHERE p.id = _uid
$$;
REVOKE ALL ON FUNCTION public.ws_person(uuid) FROM PUBLIC, anon, authenticated;

-- the audit trail is append-only for everyone but the definer functions above
REVOKE ALL ON public.workspace_activity FROM anon, authenticated;
GRANT SELECT ON public.workspace_activity TO authenticated;
CREATE OR REPLACE FUNCTION public.ws_activity_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN RAISE EXCEPTION 'The activity history cannot be changed' USING ERRCODE = '42501'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_ws_activity_immutable ON public.workspace_activity;
CREATE TRIGGER trg_ws_activity_immutable BEFORE UPDATE OR DELETE ON public.workspace_activity FOR EACH ROW EXECUTE FUNCTION public.ws_activity_immutable();

-- ---------------------------------------------------------------------------------------------------
-- 4. Membership / invitation / log tables: readable by the people they concern, writable only through the RPCs below
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_deletion_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.idea_task_assignees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.idea_task_comments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.workspace_members, public.workspace_invitations, public.workspace_deletion_log FROM anon, authenticated;
REVOKE ALL ON public.idea_task_assignees, public.idea_task_comments FROM anon, authenticated;
GRANT SELECT ON public.workspace_members, public.workspace_invitations, public.workspace_deletion_log TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.idea_task_assignees TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.idea_task_comments TO authenticated;

DROP POLICY IF EXISTS "members read members" ON public.workspace_members;
CREATE POLICY "members read members" ON public.workspace_members FOR SELECT TO authenticated USING (public.ws_can_read(workspace_id));
DROP POLICY IF EXISTS "invitee or admin reads invitations" ON public.workspace_invitations;
CREATE POLICY "invitee or admin reads invitations" ON public.workspace_invitations FOR SELECT TO authenticated
  USING (invitee_id = auth.uid() OR public.ws_is_admin(workspace_id));
DROP POLICY IF EXISTS "members read activity" ON public.workspace_activity;
CREATE POLICY "members read activity" ON public.workspace_activity FOR SELECT TO authenticated USING (public.ws_can_read(workspace_id));
DROP POLICY IF EXISTS "deleter reads own deletion log" ON public.workspace_deletion_log;
CREATE POLICY "deleter reads own deletion log" ON public.workspace_deletion_log FOR SELECT TO authenticated
  USING (deleted_by = auth.uid() OR coalesce(public.has_role(auth.uid(), 'admin'), false));

DROP POLICY IF EXISTS "members read assignees" ON public.idea_task_assignees;
CREATE POLICY "members read assignees" ON public.idea_task_assignees FOR SELECT TO authenticated USING (public.ws_can_read(workspace_id));
DROP POLICY IF EXISTS "writers assign" ON public.idea_task_assignees;
CREATE POLICY "writers assign" ON public.idea_task_assignees FOR INSERT TO authenticated
  WITH CHECK (public.ws_can_write(workspace_id) AND assigned_by = auth.uid());
DROP POLICY IF EXISTS "writers unassign" ON public.idea_task_assignees;
CREATE POLICY "writers unassign" ON public.idea_task_assignees FOR DELETE TO authenticated USING (public.ws_can_write(workspace_id));
DROP POLICY IF EXISTS "members read task comments" ON public.idea_task_comments;
CREATE POLICY "members read task comments" ON public.idea_task_comments FOR SELECT TO authenticated USING (public.ws_can_read(workspace_id));
DROP POLICY IF EXISTS "writers comment" ON public.idea_task_comments;
CREATE POLICY "writers comment" ON public.idea_task_comments FOR INSERT TO authenticated
  WITH CHECK (public.ws_can_write(workspace_id) AND user_id = auth.uid());
DROP POLICY IF EXISTS "author or admin removes comment" ON public.idea_task_comments;
CREATE POLICY "author or admin removes comment" ON public.idea_task_comments FOR DELETE TO authenticated
  USING (public.ws_can_read(workspace_id) AND (user_id = auth.uid() OR public.ws_is_admin(workspace_id)));

-- an assignee must be a member of the same workspace; workspace_id always comes from the task, never from the client
CREATE OR REPLACE FUNCTION public.ws_assignee_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.idea_tasks;
BEGIN
  SELECT * INTO t FROM public.idea_tasks WHERE id = NEW.task_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Task not found' USING ERRCODE = 'P0002'; END IF;
  NEW.workspace_id := t.workspace_id;
  IF public.ws_role_of(t.workspace_id, NEW.user_id) IS NULL THEN
    RAISE EXCEPTION 'Tasks can only be assigned to members of this workspace' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.ws_assignee_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_ws_assignee_guard ON public.idea_task_assignees;
CREATE TRIGGER trg_ws_assignee_guard BEFORE INSERT ON public.idea_task_assignees FOR EACH ROW EXECUTE FUNCTION public.ws_assignee_guard();

CREATE OR REPLACE FUNCTION public.ws_comment_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE wid uuid;
BEGIN
  SELECT workspace_id INTO wid FROM public.idea_tasks WHERE id = NEW.task_id;
  IF wid IS NULL THEN RAISE EXCEPTION 'Task not found' USING ERRCODE = 'P0002'; END IF;
  NEW.workspace_id := wid;
  NEW.body := btrim(NEW.body);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.ws_comment_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_ws_comment_guard ON public.idea_task_comments;
CREATE TRIGGER trg_ws_comment_guard BEFORE INSERT ON public.idea_task_comments FOR EACH ROW EXECUTE FUNCTION public.ws_comment_guard();

-- ---------------------------------------------------------------------------------------------------
-- 5. Policies on the workspace itself and on every workspace table
-- ---------------------------------------------------------------------------------------------------
-- idea_workspaces: members read; the creator inserts; admins edit name/description/domain/settings; deleting only goes through delete_idea_workspace()
DROP POLICY IF EXISTS "Users can manage own workspaces" ON public.idea_workspaces;
DROP POLICY IF EXISTS "members read workspaces" ON public.idea_workspaces;
DROP POLICY IF EXISTS "creator inserts workspace" ON public.idea_workspaces;
DROP POLICY IF EXISTS "admins edit workspace" ON public.idea_workspaces;
CREATE POLICY "members read workspaces" ON public.idea_workspaces FOR SELECT TO authenticated USING (public.ws_can_read(id));
CREATE POLICY "creator inserts workspace" ON public.idea_workspaces FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY "admins edit workspace" ON public.idea_workspaces FOR UPDATE TO authenticated
  USING (public.ws_admin_active(id)) WITH CHECK (public.ws_is_admin(id));
REVOKE DELETE ON public.idea_workspaces FROM anon, authenticated;
REVOKE INSERT, UPDATE ON public.idea_workspaces FROM anon, authenticated;
GRANT INSERT (user_id, idea_name, one_liner, domain, client_request_id) ON public.idea_workspaces TO authenticated;
GRANT UPDATE (idea_name, one_liner, domain, settings, version) ON public.idea_workspaces TO authenticated;

-- every other workspace table: all old (owner-only) policies are replaced by role-aware ones
DO $$
DECLARE t text; p record;
BEGIN
  FOREACH t IN ARRAY ARRAY['idea_details', 'idea_tasks', 'idea_documents', 'idea_feedback', 'idea_validations', 'idea_notes',
                           'pitch_decks', 'pitch_shares', 'idea_versions', 'risk_analysis'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = t LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', p.policyname, t);
    END LOOP;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- helper to keep the statements below short: platform admins keep their read access for support
-- details: any member reads; editors/admins write
CREATE POLICY "members read" ON public.idea_details FOR SELECT TO authenticated USING (public.ws_can_read(workspace_id));
CREATE POLICY "writers insert" ON public.idea_details FOR INSERT TO authenticated WITH CHECK (public.ws_can_write(workspace_id));
CREATE POLICY "writers update" ON public.idea_details FOR UPDATE TO authenticated USING (public.ws_can_write(workspace_id)) WITH CHECK (public.ws_can_write(workspace_id));
CREATE POLICY "writers delete" ON public.idea_details FOR DELETE TO authenticated USING (public.ws_can_write(workspace_id));

-- tasks
CREATE POLICY "members read" ON public.idea_tasks FOR SELECT TO authenticated USING (public.ws_can_read(workspace_id));
CREATE POLICY "writers insert" ON public.idea_tasks FOR INSERT TO authenticated WITH CHECK (public.ws_can_write(workspace_id) AND user_id = auth.uid());
CREATE POLICY "writers update" ON public.idea_tasks FOR UPDATE TO authenticated USING (public.ws_can_write(workspace_id)) WITH CHECK (public.ws_can_write(workspace_id));
CREATE POLICY "writers delete" ON public.idea_tasks FOR DELETE TO authenticated USING (public.ws_can_write(workspace_id));

-- documents: editors add; the uploader or an admin removes
CREATE POLICY "members read" ON public.idea_documents FOR SELECT TO authenticated USING (public.ws_can_read(workspace_id));
CREATE POLICY "writers insert" ON public.idea_documents FOR INSERT TO authenticated WITH CHECK (public.ws_can_write(workspace_id) AND user_id = auth.uid());
CREATE POLICY "uploader or admin deletes" ON public.idea_documents FOR DELETE TO authenticated
  USING (public.ws_can_write(workspace_id) AND (user_id = auth.uid() OR public.ws_is_admin(workspace_id)));

-- feedback: members read (it used to be readable by every signed-in user); editors write; author or admin removes
CREATE POLICY "members read" ON public.idea_feedback FOR SELECT TO authenticated USING (public.ws_can_read(workspace_id));
CREATE POLICY "writers insert" ON public.idea_feedback FOR INSERT TO authenticated WITH CHECK (public.ws_can_write(workspace_id) AND user_id = auth.uid());
CREATE POLICY "author or admin deletes" ON public.idea_feedback FOR DELETE TO authenticated
  USING (public.ws_can_read(workspace_id) AND (user_id = auth.uid() OR public.ws_is_admin(workspace_id)));

-- validations, versions and risk analysis (the evolution timeline): members read; editors add their own run
CREATE POLICY "members read" ON public.idea_validations FOR SELECT TO authenticated USING (public.ws_can_read(workspace_id));
CREATE POLICY "writers insert" ON public.idea_validations FOR INSERT TO authenticated WITH CHECK (public.ws_can_write(workspace_id) AND user_id = auth.uid());
CREATE POLICY "author updates" ON public.idea_validations FOR UPDATE TO authenticated USING (public.ws_can_write(workspace_id) AND user_id = auth.uid()) WITH CHECK (public.ws_can_write(workspace_id) AND user_id = auth.uid());
CREATE POLICY "author or admin deletes" ON public.idea_validations FOR DELETE TO authenticated USING (public.ws_can_write(workspace_id) AND (user_id = auth.uid() OR public.ws_is_admin(workspace_id)));
CREATE POLICY "platform admin reads" ON public.idea_validations FOR SELECT TO authenticated USING (coalesce(public.has_role(auth.uid(), 'admin'), false));

CREATE POLICY "members read" ON public.idea_versions FOR SELECT TO authenticated USING (public.ws_can_read(workspace_id));
CREATE POLICY "writers insert" ON public.idea_versions FOR INSERT TO authenticated WITH CHECK (public.ws_can_write(workspace_id) AND user_id = auth.uid());
CREATE POLICY "author updates" ON public.idea_versions FOR UPDATE TO authenticated USING (public.ws_can_write(workspace_id) AND user_id = auth.uid()) WITH CHECK (public.ws_can_write(workspace_id) AND user_id = auth.uid());
CREATE POLICY "author or admin deletes" ON public.idea_versions FOR DELETE TO authenticated USING (public.ws_can_write(workspace_id) AND (user_id = auth.uid() OR public.ws_is_admin(workspace_id)));
CREATE POLICY "platform admin reads" ON public.idea_versions FOR SELECT TO authenticated USING (coalesce(public.has_role(auth.uid(), 'admin'), false));

CREATE POLICY "members read" ON public.risk_analysis FOR SELECT TO authenticated USING (public.ws_can_read(workspace_id));
CREATE POLICY "writers insert" ON public.risk_analysis FOR INSERT TO authenticated WITH CHECK (public.ws_can_write(workspace_id) AND user_id = auth.uid());
CREATE POLICY "author updates" ON public.risk_analysis FOR UPDATE TO authenticated USING (public.ws_can_write(workspace_id) AND user_id = auth.uid()) WITH CHECK (public.ws_can_write(workspace_id) AND user_id = auth.uid());
CREATE POLICY "author or admin deletes" ON public.risk_analysis FOR DELETE TO authenticated USING (public.ws_can_write(workspace_id) AND (user_id = auth.uid() OR public.ws_is_admin(workspace_id)));

-- pitch decks are shared work; SENDING one to an investor is an outward act, so only admins do it
CREATE POLICY "members read" ON public.pitch_decks FOR SELECT TO authenticated USING (public.ws_can_read(workspace_id));
CREATE POLICY "writers insert" ON public.pitch_decks FOR INSERT TO authenticated WITH CHECK (public.ws_can_write(workspace_id) AND user_id = auth.uid());
CREATE POLICY "writers update" ON public.pitch_decks FOR UPDATE TO authenticated USING (public.ws_can_write(workspace_id)) WITH CHECK (public.ws_can_write(workspace_id));
CREATE POLICY "author or admin deletes" ON public.pitch_decks FOR DELETE TO authenticated USING (public.ws_can_write(workspace_id) AND (user_id = auth.uid() OR public.ws_is_admin(workspace_id)));
CREATE POLICY "members read" ON public.pitch_shares FOR SELECT TO authenticated USING (public.ws_can_read(workspace_id));
CREATE POLICY "admins send" ON public.pitch_shares FOR INSERT TO authenticated WITH CHECK (public.ws_admin_active(workspace_id) AND user_id = auth.uid());
CREATE POLICY "admins update" ON public.pitch_shares FOR UPDATE TO authenticated USING (public.ws_admin_active(workspace_id)) WITH CHECK (public.ws_admin_active(workspace_id));
CREATE POLICY "admins delete" ON public.pitch_shares FOR DELETE TO authenticated USING (public.ws_admin_active(workspace_id));

-- notes: PRIVATE ones belong to their author alone; SHARED ones are team content
CREATE POLICY "read own or shared" ON public.idea_notes FOR SELECT TO authenticated
  USING (public.ws_can_read(workspace_id) AND (user_id = auth.uid() OR visibility = 'shared'));
CREATE POLICY "create own" ON public.idea_notes FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.ws_can_read(workspace_id) AND (visibility = 'private' OR public.ws_can_write(workspace_id)));
CREATE POLICY "edit own or shared" ON public.idea_notes FOR UPDATE TO authenticated
  USING (public.ws_can_read(workspace_id) AND ((user_id = auth.uid() AND (visibility = 'private' OR public.ws_can_write(workspace_id)))
                                              OR (visibility = 'shared' AND public.ws_can_write(workspace_id))))
  WITH CHECK (public.ws_can_read(workspace_id) AND (visibility = 'private' OR public.ws_can_write(workspace_id)));
CREATE POLICY "author or admin deletes" ON public.idea_notes FOR DELETE TO authenticated
  USING (public.ws_can_read(workspace_id) AND (user_id = auth.uid() OR (visibility = 'shared' AND public.ws_is_admin(workspace_id))));

-- pitch deck source files
DO $$
BEGIN
  IF to_regclass('public.pitch_deck_sources') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users can manage own pitch deck sources" ON public.pitch_deck_sources;
    DROP POLICY IF EXISTS "members read deck sources" ON public.pitch_deck_sources;
    DROP POLICY IF EXISTS "writers add deck sources" ON public.pitch_deck_sources;
    DROP POLICY IF EXISTS "writers remove deck sources" ON public.pitch_deck_sources;
    CREATE POLICY "members read deck sources" ON public.pitch_deck_sources FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.pitch_decks d WHERE d.id = pitch_deck_id AND public.ws_can_read(d.workspace_id)));
    CREATE POLICY "writers add deck sources" ON public.pitch_deck_sources FOR INSERT TO authenticated
      WITH CHECK (user_id = auth.uid() AND EXISTS (SELECT 1 FROM public.pitch_decks d WHERE d.id = pitch_deck_id AND public.ws_can_write(d.workspace_id)));
    CREATE POLICY "writers remove deck sources" ON public.pitch_deck_sources FOR DELETE TO authenticated
      USING (EXISTS (SELECT 1 FROM public.pitch_decks d WHERE d.id = pitch_deck_id AND public.ws_can_write(d.workspace_id)));
  END IF;
END $$;

-- the restrictive "own workspace only" guards from the Ideas Hub migration said "the workspace is MINE"; they now say "I may WRITE here".
-- (idea_notes / pitch_shares keep their stricter rules above, which already contain the same check)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['idea_tasks', 'idea_documents', 'idea_validations', 'idea_notes', 'pitch_decks', 'pitch_shares', 'idea_details',
                           'idea_feedback', 'idea_versions', 'risk_analysis'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('DROP POLICY IF EXISTS "own workspace only (insert)" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "own workspace only (update)" ON public.%I', t);
    IF t = 'idea_notes' THEN
      EXECUTE format('CREATE POLICY "own workspace only (insert)" ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.ws_can_read(workspace_id))', t);
      EXECUTE format('CREATE POLICY "own workspace only (update)" ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (true) WITH CHECK (public.ws_can_read(workspace_id))', t);
    ELSE
      EXECUTE format('CREATE POLICY "own workspace only (insert)" ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.ws_can_write(workspace_id))', t);
      EXECUTE format('CREATE POLICY "own workspace only (update)" ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (true) WITH CHECK (public.ws_can_write(workspace_id))', t);
    END IF;
  END LOOP;
END $$;

-- AI Mentor conversations stay each member's own, but only exist inside a workspace the person can still read
DO $$
BEGIN
  IF to_regclass('public.ai_conversations') IS NOT NULL THEN
    DROP POLICY IF EXISTS "workspace chats need membership (insert)" ON public.ai_conversations;
    DROP POLICY IF EXISTS "workspace chats need membership (update)" ON public.ai_conversations;
    DROP POLICY IF EXISTS "workspace chats need membership (select)" ON public.ai_conversations;
    CREATE POLICY "workspace chats need membership (insert)" ON public.ai_conversations AS RESTRICTIVE FOR INSERT TO authenticated
      WITH CHECK (workspace_id IS NULL OR public.ws_can_read(workspace_id));
    CREATE POLICY "workspace chats need membership (update)" ON public.ai_conversations AS RESTRICTIVE FOR UPDATE TO authenticated
      USING (true) WITH CHECK (workspace_id IS NULL OR public.ws_can_read(workspace_id));
    CREATE POLICY "workspace chats need membership (select)" ON public.ai_conversations AS RESTRICTIVE FOR SELECT TO authenticated
      USING (workspace_id IS NULL OR public.ws_can_read(workspace_id) OR is_shared);
  END IF;
  IF to_regclass('public.ai_tasks') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users create own ai tasks" ON public.ai_tasks;
    CREATE POLICY "Users create own ai tasks" ON public.ai_tasks FOR INSERT TO authenticated
      WITH CHECK (user_id = auth.uid() AND (workspace_id IS NULL OR public.ws_can_write(workspace_id)));
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 6. Storage: the idea-documents bucket follows membership (path = <uploader>/<workspace>/<file>)
-- ---------------------------------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('storage.objects') IS NOT NULL AND EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'foldername' AND pronamespace = 'storage'::regnamespace) THEN
    DROP POLICY IF EXISTS "Users can upload idea documents" ON storage.objects;
    DROP POLICY IF EXISTS "Users can view own idea documents" ON storage.objects;
    DROP POLICY IF EXISTS "Users can delete own idea documents" ON storage.objects;
    DROP POLICY IF EXISTS "workspace members read idea documents" ON storage.objects;
    DROP POLICY IF EXISTS "workspace editors upload idea documents" ON storage.objects;
    DROP POLICY IF EXISTS "workspace editors remove idea documents" ON storage.objects;
    CREATE POLICY "workspace members read idea documents" ON storage.objects FOR SELECT TO authenticated
      USING (bucket_id = 'idea-documents' AND (public.ws_can_read(public.ws_path_workspace(name))
        OR EXISTS (SELECT 1 FROM public.workspace_deletion_log l WHERE l.deleted_by = auth.uid() AND storage.objects.name = ANY (l.storage_paths))));   -- the deleter sees what is left to clear
    CREATE POLICY "workspace editors upload idea documents" ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (bucket_id = 'idea-documents' AND (storage.foldername(name))[1] = auth.uid()::text AND public.ws_can_write(public.ws_path_workspace(name)));
    -- the uploader or a workspace admin removes a file; after a workspace is deleted its deleter may clear the leftovers listed in the deletion log
    CREATE POLICY "workspace editors remove idea documents" ON storage.objects FOR DELETE TO authenticated
      USING (bucket_id = 'idea-documents' AND (
        (public.ws_can_write(public.ws_path_workspace(name)) AND ((storage.foldername(name))[1] = auth.uid()::text OR public.ws_is_admin(public.ws_path_workspace(name))))
        OR EXISTS (SELECT 1 FROM public.workspace_deletion_log l WHERE l.deleted_by = auth.uid() AND storage.objects.name = ANY (l.storage_paths))));
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 7. Conflict protection.  A write that carries the version it was based on fails if someone changed the row since (SQLSTATE 40001).
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ws_version_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.version IS DISTINCT FROM OLD.version THEN
    RAISE EXCEPTION 'This was changed by someone else while you were editing. Reload to see the latest version.' USING ERRCODE = '40001';
  END IF;
  NEW.version := OLD.version + 1;
  IF auth.uid() IS NOT NULL THEN NEW.updated_by := auth.uid(); END IF;
  RETURN NEW;
END $$;

-- rows must stay in their workspace and keep their author
CREATE OR REPLACE FUNCTION public.ws_lock_identity() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.workspace_id IS DISTINCT FROM OLD.workspace_id THEN RAISE EXCEPTION 'A record cannot be moved to another workspace' USING ERRCODE = '42501'; END IF;
  IF (to_jsonb(NEW) ->> 'user_id') IS DISTINCT FROM (to_jsonb(OLD) ->> 'user_id') THEN RAISE EXCEPTION 'The author of a record cannot be changed' USING ERRCODE = '42501'; END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['idea_details', 'idea_tasks', 'idea_notes', 'pitch_decks'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS aa_ws_lock_identity ON public.%I', t);
    EXECUTE format('CREATE TRIGGER aa_ws_lock_identity BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.ws_lock_identity()', t);
    EXECUTE format('DROP TRIGGER IF EXISTS ab_ws_version_guard ON public.%I', t);
    EXECUTE format('CREATE TRIGGER ab_ws_version_guard BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.ws_version_guard()', t);
  END LOOP;
END $$;

-- the workspace row: only a change of name / description / domain / settings counts as an edit (progress recalculation must not trip a form)
CREATE OR REPLACE FUNCTION public.ws_workspace_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE k text; clean jsonb := '{}'::jsonb;
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id AND current_user IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'Ownership changes only through a transfer' USING ERRCODE = '42501';
  END IF;
  IF NEW.settings IS DISTINCT FROM OLD.settings THEN
    IF jsonb_typeof(NEW.settings) <> 'object' THEN RAISE EXCEPTION 'Invalid settings' USING ERRCODE = '22023'; END IF;
    FOR k IN SELECT jsonb_object_keys(NEW.settings) LOOP
      IF k = 'editors_can_invite' AND jsonb_typeof(NEW.settings -> k) = 'boolean' THEN clean := clean || jsonb_build_object(k, NEW.settings -> k); END IF;
    END LOOP;
    NEW.settings := clean;                               -- unknown keys are dropped, not stored
  END IF;
  IF (NEW.idea_name, NEW.one_liner, NEW.domain, NEW.settings) IS NOT DISTINCT FROM (OLD.idea_name, OLD.one_liner, OLD.domain, OLD.settings) THEN
    NEW.version := OLD.version;                          -- an internal update (progress, stage, archive) is not an edit
    RETURN NEW;
  END IF;
  IF btrim(coalesce(NEW.idea_name, '')) = '' OR char_length(NEW.idea_name) > 120 THEN RAISE EXCEPTION 'A workspace needs a name of up to 120 characters' USING ERRCODE = '23514'; END IF;
  IF NEW.one_liner IS NOT NULL AND char_length(NEW.one_liner) > 600 THEN RAISE EXCEPTION 'The description is limited to 600 characters' USING ERRCODE = '23514'; END IF;
  IF NEW.version IS DISTINCT FROM OLD.version THEN
    RAISE EXCEPTION 'This was changed by someone else while you were editing. Reload to see the latest version.' USING ERRCODE = '40001';
  END IF;
  NEW.version := OLD.version + 1;
  IF auth.uid() IS NOT NULL THEN NEW.updated_by := auth.uid(); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ab_ws_workspace_guard ON public.idea_workspaces;
CREATE TRIGGER ab_ws_workspace_guard BEFORE UPDATE ON public.idea_workspaces FOR EACH ROW EXECUTE FUNCTION public.ws_workspace_guard();

-- note visibility belongs to the author
CREATE OR REPLACE FUNCTION public.ws_note_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.visibility IS DISTINCT FROM OLD.visibility AND OLD.user_id IS DISTINCT FROM auth.uid() AND current_user IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'Only the author can change who sees a note' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ac_ws_note_guard ON public.idea_notes;
CREATE TRIGGER ac_ws_note_guard BEFORE UPDATE ON public.idea_notes FOR EACH ROW EXECUTE FUNCTION public.ws_note_guard();

-- tasks: completion bookkeeping
CREATE OR REPLACE FUNCTION public.ws_task_before() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'done' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'done') THEN
    NEW.completed_at := now(); NEW.completed_by := auth.uid();
  ELSIF NEW.status <> 'done' THEN
    NEW.completed_at := NULL; NEW.completed_by := NULL;
  END IF;
  NEW.title := btrim(NEW.title);
  IF NEW.title = '' OR char_length(NEW.title) > 200 THEN RAISE EXCEPTION 'A task needs a title of up to 200 characters' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ad_ws_task_before ON public.idea_tasks;
CREATE TRIGGER ad_ws_task_before BEFORE INSERT OR UPDATE ON public.idea_tasks FOR EACH ROW EXECUTE FUNCTION public.ws_task_before();

-- ---------------------------------------------------------------------------------------------------
-- 8. Activity + notifications written by the data itself (so no client can forget or fake them)
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ws_workspace_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.workspace_members (workspace_id, user_id, role, added_by)
    VALUES (NEW.id, NEW.user_id, 'admin', NEW.user_id) ON CONFLICT (workspace_id, user_id) DO NOTHING;
    PERFORM public.ws_log(NEW.id, 'workspace_created', 'workspace', NEW.id, 'Created the workspace "' || NEW.idea_name || '"');
  ELSIF (NEW.idea_name, NEW.one_liner, NEW.domain, NEW.settings) IS DISTINCT FROM (OLD.idea_name, OLD.one_liner, OLD.domain, OLD.settings) THEN
    PERFORM public.ws_log(NEW.id, 'workspace_updated', 'workspace', NEW.id, 'Updated the workspace details',
      jsonb_build_object('renamed_from', CASE WHEN NEW.idea_name <> OLD.idea_name THEN OLD.idea_name END), true);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ws_workspace_events() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_ws_workspace_events ON public.idea_workspaces;
CREATE TRIGGER trg_ws_workspace_events AFTER INSERT OR UPDATE ON public.idea_workspaces FOR EACH ROW EXECUTE FUNCTION public.ws_workspace_events();

CREATE OR REPLACE FUNCTION public.ws_task_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); who text; wname text; r record; important boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.ws_log(OLD.workspace_id, 'task_deleted', 'task', OLD.id, 'Deleted the task "' || OLD.title || '"');
    RETURN NULL;
  END IF;
  SELECT idea_name INTO wname FROM public.idea_workspaces WHERE id = NEW.workspace_id;
  who := public.ws_person(uid);
  IF TG_OP = 'INSERT' THEN
    PERFORM public.ws_log(NEW.workspace_id, 'task_created', 'task', NEW.id, 'Created the task "' || NEW.title || '"');
    RETURN NULL;
  END IF;
  IF OLD.status IS DISTINCT FROM 'done' AND NEW.status = 'done' THEN
    PERFORM public.ws_log(NEW.workspace_id, 'task_completed', 'task', NEW.id, 'Completed the task "' || NEW.title || '"');
    FOR r IN SELECT DISTINCT x.u FROM (SELECT NEW.user_id AS u UNION SELECT a.user_id FROM public.idea_task_assignees a WHERE a.task_id = NEW.id) x LOOP
      PERFORM public.ws_notify(r.u, uid, 'workspace_task', 'Task completed', who || ' completed "' || NEW.title || '" in ' || coalesce(wname, 'your workspace'), 'workspace_tasks', NEW.workspace_id);
    END LOOP;
  ELSIF OLD.status = 'done' AND NEW.status <> 'done' THEN
    PERFORM public.ws_log(NEW.workspace_id, 'task_reopened', 'task', NEW.id, 'Reopened the task "' || NEW.title || '"');
  ELSIF (NEW.title, NEW.description, NEW.priority, NEW.status, NEW.due_date) IS DISTINCT FROM (OLD.title, OLD.description, OLD.priority, OLD.status, OLD.due_date) THEN
    PERFORM public.ws_log(NEW.workspace_id, 'task_updated', 'task', NEW.id, 'Updated the task "' || NEW.title || '"', '{}'::jsonb, true);
    important := (NEW.title, NEW.priority, NEW.due_date) IS DISTINCT FROM (OLD.title, OLD.priority, OLD.due_date);
    IF important THEN
      FOR r IN SELECT a.user_id AS u FROM public.idea_task_assignees a WHERE a.task_id = NEW.id LOOP
        PERFORM public.ws_notify(r.u, uid, 'workspace_task', 'Task updated', who || ' updated "' || NEW.title || '" in ' || coalesce(wname, 'your workspace'), 'workspace_tasks', NEW.workspace_id);
      END LOOP;
    END IF;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ws_task_events() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_ws_task_events ON public.idea_tasks;
CREATE TRIGGER trg_ws_task_events AFTER INSERT OR UPDATE OR DELETE ON public.idea_tasks FOR EACH ROW EXECUTE FUNCTION public.ws_task_events();

CREATE OR REPLACE FUNCTION public.ws_assignee_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.idea_tasks; wname text; uid uuid := auth.uid();
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO t FROM public.idea_tasks WHERE id = NEW.task_id;
    SELECT idea_name INTO wname FROM public.idea_workspaces WHERE id = NEW.workspace_id;
    PERFORM public.ws_log(NEW.workspace_id, 'task_assigned', 'task', NEW.task_id,
      'Assigned "' || coalesce(t.title, 'a task') || '" to ' || public.ws_person(NEW.user_id), jsonb_build_object('assignee', NEW.user_id));
    PERFORM public.ws_notify(NEW.user_id, uid, 'workspace_task', 'Task assigned to you',
      public.ws_person(uid) || ' assigned you "' || coalesce(t.title, 'a task') || '" in ' || coalesce(wname, 'a workspace'), 'workspace_tasks', NEW.workspace_id);
  ELSE
    SELECT title INTO wname FROM public.idea_tasks WHERE id = OLD.task_id;
    IF wname IS NOT NULL THEN
      PERFORM public.ws_log(OLD.workspace_id, 'task_unassigned', 'task', OLD.task_id, 'Unassigned ' || public.ws_person(OLD.user_id) || ' from "' || wname || '"', jsonb_build_object('assignee', OLD.user_id));
    END IF;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ws_assignee_events() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_ws_assignee_events ON public.idea_task_assignees;
CREATE TRIGGER trg_ws_assignee_events AFTER INSERT OR DELETE ON public.idea_task_assignees FOR EACH ROW EXECUTE FUNCTION public.ws_assignee_events();

CREATE OR REPLACE FUNCTION public.ws_comment_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.idea_tasks; r record; wname text; uid uuid := auth.uid();
BEGIN
  SELECT * INTO t FROM public.idea_tasks WHERE id = NEW.task_id;
  SELECT idea_name INTO wname FROM public.idea_workspaces WHERE id = NEW.workspace_id;
  PERFORM public.ws_log(NEW.workspace_id, 'task_commented', 'task', NEW.task_id, 'Commented on "' || coalesce(t.title, 'a task') || '"', '{}'::jsonb, true);
  FOR r IN SELECT DISTINCT x.u FROM (SELECT t.user_id AS u UNION SELECT a.user_id FROM public.idea_task_assignees a WHERE a.task_id = NEW.task_id) x LOOP
    PERFORM public.ws_notify(r.u, uid, 'workspace_task', 'New comment on a task', public.ws_person(uid) || ' commented on "' || coalesce(t.title, 'a task') || '" in ' || coalesce(wname, 'a workspace'), 'workspace_tasks', NEW.workspace_id);
  END LOOP;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ws_comment_events() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_ws_comment_events ON public.idea_task_comments;
CREATE TRIGGER trg_ws_comment_events AFTER INSERT ON public.idea_task_comments FOR EACH ROW EXECUTE FUNCTION public.ws_comment_events();

-- the other shared sections
CREATE OR REPLACE FUNCTION public.ws_section_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE rec jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END); ws uuid := (rec ->> 'workspace_id')::uuid; eid uuid := (rec ->> 'id')::uuid;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'idea_details' THEN
      PERFORM public.ws_log(ws, 'section_updated', 'section', eid, 'Updated "' || replace(initcap(replace(rec ->> 'section', '_', ' ')), '"', '') || '"', jsonb_build_object('section', rec ->> 'section'), true);
    WHEN 'idea_documents' THEN
      IF TG_OP = 'INSERT' THEN PERFORM public.ws_log(ws, 'document_added', 'document', eid, 'Added the document "' || (rec ->> 'name') || '"');
      ELSE PERFORM public.ws_log(ws, 'document_removed', 'document', eid, 'Removed the document "' || (rec ->> 'name') || '"'); END IF;
    WHEN 'idea_feedback' THEN
      PERFORM public.ws_log(ws, 'feedback_added', 'feedback', eid, 'Added feedback');
    WHEN 'pitch_decks' THEN
      IF TG_OP = 'INSERT' THEN PERFORM public.ws_log(ws, 'pitch_deck_created', 'pitch_deck', eid, 'Created the pitch deck "' || (rec ->> 'title') || '"');
      ELSE PERFORM public.ws_log(ws, 'pitch_deck_updated', 'pitch_deck', eid, 'Edited the pitch deck "' || (rec ->> 'title') || '"', '{}'::jsonb, true); END IF;
    WHEN 'idea_validations' THEN
      PERFORM public.ws_log(ws, 'validation_run', 'validation', eid, 'Ran a validation (score ' || coalesce(rec ->> 'overall_score', '?') || ')');
    WHEN 'idea_notes' THEN
      IF rec ->> 'visibility' = 'shared' THEN
        IF TG_OP = 'INSERT' OR (to_jsonb(OLD) ->> 'visibility') IS DISTINCT FROM 'shared' THEN
          PERFORM public.ws_log(ws, 'note_shared', 'note', eid, 'Shared the note "' || left(coalesce(rec ->> 'title', 'Untitled'), 80) || '"', '{}'::jsonb, true);
        ELSE
          PERFORM public.ws_log(ws, 'note_updated', 'note', eid, 'Edited the shared note "' || left(coalesce(rec ->> 'title', 'Untitled'), 80) || '"', '{}'::jsonb, true);
        END IF;
      END IF;
    WHEN 'pitch_shares' THEN
      PERFORM public.ws_log(ws, 'pitch_shared', 'pitch_share', eid, 'Sent the pitch deck to an investor');
    ELSE NULL;
  END CASE;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ws_section_events() FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  DROP TRIGGER IF EXISTS trg_ws_section_events ON public.idea_details;
  CREATE TRIGGER trg_ws_section_events AFTER INSERT OR UPDATE ON public.idea_details FOR EACH ROW EXECUTE FUNCTION public.ws_section_events();
  DROP TRIGGER IF EXISTS trg_ws_section_events ON public.idea_documents;
  CREATE TRIGGER trg_ws_section_events AFTER INSERT OR DELETE ON public.idea_documents FOR EACH ROW EXECUTE FUNCTION public.ws_section_events();
  DROP TRIGGER IF EXISTS trg_ws_section_events ON public.idea_feedback;
  CREATE TRIGGER trg_ws_section_events AFTER INSERT ON public.idea_feedback FOR EACH ROW EXECUTE FUNCTION public.ws_section_events();
  DROP TRIGGER IF EXISTS trg_ws_section_events ON public.pitch_decks;
  CREATE TRIGGER trg_ws_section_events AFTER INSERT OR UPDATE ON public.pitch_decks FOR EACH ROW EXECUTE FUNCTION public.ws_section_events();
  DROP TRIGGER IF EXISTS trg_ws_section_events ON public.idea_validations;
  CREATE TRIGGER trg_ws_section_events AFTER INSERT ON public.idea_validations FOR EACH ROW EXECUTE FUNCTION public.ws_section_events();
  DROP TRIGGER IF EXISTS trg_ws_section_events ON public.idea_notes;
  CREATE TRIGGER trg_ws_section_events AFTER INSERT OR UPDATE ON public.idea_notes FOR EACH ROW EXECUTE FUNCTION public.ws_section_events();
  DROP TRIGGER IF EXISTS trg_ws_section_events ON public.pitch_shares;
  CREATE TRIGGER trg_ws_section_events AFTER INSERT ON public.pitch_shares FOR EACH ROW EXECUTE FUNCTION public.ws_section_events();
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 9. RPCs
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ws_need_user() RETURNS uuid
LANGUAGE plpgsql STABLE AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '28000'; END IF;
  IF coalesce((SELECT is_banned FROM public.profiles WHERE id = uid), false) THEN RAISE EXCEPTION 'This account cannot do that' USING ERRCODE = '42501'; END IF;
  RETURN uid;
END $$;
REVOKE ALL ON FUNCTION public.ws_need_user() FROM PUBLIC, anon, authenticated;

-- invite one person (internal: shared by invite_workspace_member and create_team_workspace)
CREATE OR REPLACE FUNCTION public.ws_i_invite(_ws uuid, _identifier text, _role text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.ws_need_user(); my text; w public.idea_workspaces; ident text := lower(btrim(coalesce(_identifier, ''))); target uuid; inv uuid; wname text;
BEGIN
  SELECT * INTO w FROM public.idea_workspaces WHERE id = _ws;
  my := public.ws_role_of(_ws, uid);
  IF NOT FOUND OR my IS NULL THEN RAISE EXCEPTION 'Workspace not found' USING ERRCODE = 'P0002'; END IF;
  IF w.archived_at IS NOT NULL THEN RAISE EXCEPTION 'Restore the workspace before inviting people' USING ERRCODE = '55000'; END IF;
  IF NOT (my = 'admin' OR (my = 'editor' AND coalesce((w.settings ->> 'editors_can_invite')::boolean, false))) THEN
    RAISE EXCEPTION 'Only a workspace admin can invite people' USING ERRCODE = '42501';
  END IF;
  IF _role NOT IN ('admin', 'editor', 'viewer') THEN RAISE EXCEPTION 'Choose a role: admin, editor or viewer' USING ERRCODE = '22023'; END IF;
  IF _role = 'admin' AND my <> 'admin' THEN RAISE EXCEPTION 'Only an admin can invite another admin' USING ERRCODE = '42501'; END IF;
  IF ident = '' THEN RAISE EXCEPTION 'Enter a username or email' USING ERRCODE = '22023'; END IF;
  IF left(ident, 1) = '@' THEN ident := substr(ident, 2); END IF;

  IF position('@' IN ident) > 0 THEN
    SELECT u.id INTO target FROM auth.users u JOIN public.profiles p ON p.id = u.id WHERE lower(u.email) = ident AND NOT coalesce(p.is_banned, false) LIMIT 1;
  ELSE
    SELECT p.id INTO target FROM public.profiles p WHERE lower(p.username) = ident AND NOT coalesce(p.is_banned, false) LIMIT 1;
  END IF;
  IF target IS NULL THEN RAISE EXCEPTION 'No CONTRIVER member matches that username or email' USING ERRCODE = 'P0002'; END IF;
  IF target = uid THEN RAISE EXCEPTION 'You are already in this workspace' USING ERRCODE = '23505'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('wsinv:' || _ws::text || target::text, 0));
  IF public.ws_role_of(_ws, target) IS NOT NULL THEN RAISE EXCEPTION 'That person is already a member' USING ERRCODE = '23505'; END IF;
  IF EXISTS (SELECT 1 FROM public.workspace_invitations WHERE workspace_id = _ws AND invitee_id = target AND status = 'pending') THEN
    RAISE EXCEPTION 'That person already has a pending invitation' USING ERRCODE = '23505';
  END IF;
  IF (SELECT count(*) FROM public.workspace_members WHERE workspace_id = _ws) + (SELECT count(*) FROM public.workspace_invitations WHERE workspace_id = _ws AND status = 'pending') >= 50 THEN
    RAISE EXCEPTION 'A workspace can have up to 50 members and pending invitations' USING ERRCODE = '54000';
  END IF;

  INSERT INTO public.workspace_invitations (workspace_id, invitee_id, invited_by, role) VALUES (_ws, target, uid, _role) RETURNING id INTO inv;
  PERFORM public.ws_log(_ws, 'member_invited', 'invitation', inv, 'Invited ' || public.ws_person(target) || ' as ' || _role, jsonb_build_object('invitee', target, 'role', _role));
  wname := w.idea_name;
  PERFORM public.ws_notify(target, uid, 'workspace_invite', 'Workspace invitation',
    public.ws_person(uid) || ' invited you to join "' || wname || '" as ' || _role, 'workspace_invite', inv);
  RETURN jsonb_build_object('invitation_id', inv, 'invitee_id', target, 'invitee_name', public.ws_person(target), 'role', _role);
END $$;
REVOKE ALL ON FUNCTION public.ws_i_invite(uuid, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.invite_workspace_member(_ws uuid, _identifier text, _role text DEFAULT 'editor') RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$ SELECT public.ws_i_invite(_ws, _identifier, _role) $$;
REVOKE ALL ON FUNCTION public.invite_workspace_member(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invite_workspace_member(uuid, text, text) TO authenticated;

-- create a workspace (once) and optionally invite people in the same step; a repeated request returns the first workspace
CREATE OR REPLACE FUNCTION public.create_team_workspace(_name text, _description text, _domain text, _request_id uuid DEFAULT NULL,
                                                         _invites jsonb DEFAULT '[]'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.ws_need_user(); ws uuid; created boolean := true; item jsonb; results jsonb := '[]'::jsonb; res jsonb;
BEGIN
  IF btrim(coalesce(_name, '')) = '' OR char_length(btrim(_name)) > 120 THEN RAISE EXCEPTION 'A workspace needs a name of up to 120 characters' USING ERRCODE = '22023'; END IF;
  IF btrim(coalesce(_domain, '')) = '' THEN RAISE EXCEPTION 'Choose a domain' USING ERRCODE = '22023'; END IF;
  IF char_length(coalesce(_description, '')) > 600 THEN RAISE EXCEPTION 'The description is limited to 600 characters' USING ERRCODE = '22023'; END IF;
  IF _request_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('wscreate:' || uid::text || _request_id::text, 0));
    SELECT id INTO ws FROM public.idea_workspaces WHERE user_id = uid AND client_request_id = _request_id;
    IF ws IS NOT NULL THEN created := false; END IF;
  END IF;
  IF ws IS NULL THEN
    INSERT INTO public.idea_workspaces (user_id, idea_name, one_liner, domain, client_request_id)
    VALUES (uid, btrim(_name), nullif(btrim(coalesce(_description, '')), ''), btrim(_domain), _request_id) RETURNING id INTO ws;
  END IF;
  IF created AND jsonb_typeof(coalesce(_invites, '[]'::jsonb)) = 'array' THEN
    FOR item IN SELECT * FROM jsonb_array_elements(_invites) LOOP
      BEGIN
        res := public.ws_i_invite(ws, item ->> 'identifier', coalesce(nullif(item ->> 'role', ''), 'editor'));
        results := results || jsonb_build_array(jsonb_build_object('identifier', item ->> 'identifier', 'ok', true, 'invitation_id', res ->> 'invitation_id'));
      EXCEPTION WHEN OTHERS THEN
        results := results || jsonb_build_array(jsonb_build_object('identifier', item ->> 'identifier', 'ok', false, 'error', SQLERRM));
      END;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('workspace_id', ws, 'created', created, 'invites', results);
END $$;
REVOKE ALL ON FUNCTION public.create_team_workspace(text, text, text, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_team_workspace(text, text, text, uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.respond_workspace_invitation(_inv uuid, _accept boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.ws_need_user(); i public.workspace_invitations; wname text;
BEGIN
  SELECT * INTO i FROM public.workspace_invitations WHERE id = _inv AND invitee_id = uid FOR UPDATE;      -- only the invited person can answer
  IF NOT FOUND THEN RAISE EXCEPTION 'Invitation not found' USING ERRCODE = 'P0002'; END IF;
  IF i.status <> 'pending' THEN RAISE EXCEPTION 'This invitation is no longer available' USING ERRCODE = '55000'; END IF;
  SELECT idea_name INTO wname FROM public.idea_workspaces WHERE id = i.workspace_id;
  IF _accept THEN
    INSERT INTO public.workspace_members (workspace_id, user_id, role, added_by) VALUES (i.workspace_id, uid, i.role, i.invited_by)
    ON CONFLICT (workspace_id, user_id) DO NOTHING;
    UPDATE public.workspace_invitations SET status = 'accepted', responded_at = now() WHERE id = _inv;
    PERFORM public.ws_log(i.workspace_id, 'invitation_accepted', 'member', uid, public.ws_person(uid) || ' joined as ' || i.role, jsonb_build_object('role', i.role));
    PERFORM public.ws_notify(i.invited_by, uid, 'workspace_activity', 'Invitation accepted', public.ws_person(uid) || ' joined "' || wname || '"', 'workspace', i.workspace_id);
  ELSE
    UPDATE public.workspace_invitations SET status = 'declined', responded_at = now() WHERE id = _inv;
    PERFORM public.ws_log(i.workspace_id, 'invitation_declined', 'invitation', _inv, public.ws_person(uid) || ' declined the invitation');
    PERFORM public.ws_notify(i.invited_by, uid, 'workspace_activity', 'Invitation declined', public.ws_person(uid) || ' declined to join "' || wname || '"', 'workspace_members', i.workspace_id);
  END IF;
  RETURN jsonb_build_object('workspace_id', i.workspace_id, 'status', CASE WHEN _accept THEN 'accepted' ELSE 'declined' END);
END $$;
REVOKE ALL ON FUNCTION public.respond_workspace_invitation(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.respond_workspace_invitation(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_workspace_invitation(_inv uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.ws_need_user(); i public.workspace_invitations;
BEGIN
  SELECT * INTO i FROM public.workspace_invitations WHERE id = _inv FOR UPDATE;
  IF NOT FOUND OR NOT (coalesce(public.ws_role_of(i.workspace_id, uid) = 'admin', false) OR (i.invited_by = uid AND public.ws_role_of(i.workspace_id, uid) IS NOT NULL)) THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.status <> 'pending' THEN RAISE EXCEPTION 'This invitation is no longer pending' USING ERRCODE = '55000'; END IF;
  UPDATE public.workspace_invitations SET status = 'cancelled', responded_at = now() WHERE id = _inv;
  PERFORM public.ws_log(i.workspace_id, 'invitation_cancelled', 'invitation', _inv, 'Cancelled the invitation for ' || public.ws_person(i.invitee_id));
  RETURN jsonb_build_object('status', 'cancelled');
END $$;
REVOKE ALL ON FUNCTION public.cancel_workspace_invitation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_workspace_invitation(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_workspace_member_role(_ws uuid, _user uuid, _role text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.ws_need_user(); w public.idea_workspaces; cur text;
BEGIN
  SELECT * INTO w FROM public.idea_workspaces WHERE id = _ws FOR NO KEY UPDATE;
  IF NOT FOUND OR public.ws_role_of(_ws, uid) IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Only a workspace admin can change roles' USING ERRCODE = '42501'; END IF;
  IF _role NOT IN ('admin', 'editor', 'viewer') THEN RAISE EXCEPTION 'Choose a role: admin, editor or viewer' USING ERRCODE = '22023'; END IF;
  IF _user = w.user_id THEN RAISE EXCEPTION 'The owner is always an admin. Transfer ownership first.' USING ERRCODE = '42501'; END IF;
  SELECT role INTO cur FROM public.workspace_members WHERE workspace_id = _ws AND user_id = _user FOR UPDATE;
  IF cur IS NULL THEN RAISE EXCEPTION 'That person is not a member' USING ERRCODE = 'P0002'; END IF;
  IF cur = _role THEN RETURN jsonb_build_object('role', cur, 'changed', false); END IF;
  UPDATE public.workspace_members SET role = _role, updated_at = now() WHERE workspace_id = _ws AND user_id = _user;
  PERFORM public.ws_log(_ws, 'role_changed', 'member', _user, public.ws_person(_user) || ' is now ' || _role, jsonb_build_object('from', cur, 'to', _role));
  PERFORM public.ws_notify(_user, uid, 'workspace_activity', 'Your role changed', 'You are now ' || (CASE WHEN _role = 'admin' THEN 'an admin' ELSE 'an ' || _role END) || ' in "' || w.idea_name || '"', 'workspace', _ws);
  RETURN jsonb_build_object('role', _role, 'changed', true);
END $$;
REVOKE ALL ON FUNCTION public.set_workspace_member_role(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_workspace_member_role(uuid, uuid, text) TO authenticated;

-- an admin removes someone, or a member leaves (_user = themselves). Their work stays; only their access and their assignments go.
CREATE OR REPLACE FUNCTION public.remove_workspace_member(_ws uuid, _user uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.ws_need_user(); w public.idea_workspaces; self boolean;
BEGIN
  SELECT * INTO w FROM public.idea_workspaces WHERE id = _ws FOR NO KEY UPDATE;
  IF NOT FOUND OR public.ws_role_of(_ws, uid) IS NULL THEN RAISE EXCEPTION 'Workspace not found' USING ERRCODE = 'P0002'; END IF;
  self := (_user = uid);
  IF NOT self AND public.ws_role_of(_ws, uid) <> 'admin' THEN RAISE EXCEPTION 'Only a workspace admin can remove members' USING ERRCODE = '42501'; END IF;
  IF _user = w.user_id THEN RAISE EXCEPTION 'The owner cannot be removed. Transfer ownership first.' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.workspace_members WHERE workspace_id = _ws AND user_id = _user) THEN RAISE EXCEPTION 'That person is not a member' USING ERRCODE = 'P0002'; END IF;
  DELETE FROM public.idea_task_assignees WHERE workspace_id = _ws AND user_id = _user;
  DELETE FROM public.workspace_members WHERE workspace_id = _ws AND user_id = _user;
  PERFORM public.ws_log(_ws, CASE WHEN self THEN 'member_left' ELSE 'member_removed' END, 'member', _user,
    CASE WHEN self THEN public.ws_person(_user) || ' left the workspace' ELSE 'Removed ' || public.ws_person(_user) END);
  IF self THEN
    PERFORM public.ws_notify(w.user_id, uid, 'workspace_activity', 'A member left', public.ws_person(uid) || ' left "' || w.idea_name || '"', 'workspace_members', _ws);
  ELSE
    PERFORM public.ws_notify(_user, uid, 'workspace_activity', 'Removed from a workspace', 'You were removed from "' || w.idea_name || '"', NULL, NULL);
  END IF;
  RETURN jsonb_build_object('removed', true);
END $$;
REVOKE ALL ON FUNCTION public.remove_workspace_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_workspace_member(uuid, uuid) TO authenticated;

-- the owner hands the workspace to another member; the owner must type the workspace name to confirm
CREATE OR REPLACE FUNCTION public.transfer_workspace_ownership(_ws uuid, _new_owner uuid, _confirm_name text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.ws_need_user(); w public.idea_workspaces;
BEGIN
  SELECT * INTO w FROM public.idea_workspaces WHERE id = _ws FOR NO KEY UPDATE;
  IF NOT FOUND OR w.user_id <> uid THEN RAISE EXCEPTION 'Only the workspace owner can transfer ownership' USING ERRCODE = '42501'; END IF;
  IF _new_owner = uid THEN RAISE EXCEPTION 'You already own this workspace' USING ERRCODE = '22023'; END IF;
  IF btrim(coalesce(_confirm_name, '')) <> btrim(w.idea_name) THEN RAISE EXCEPTION 'Type the workspace name exactly to confirm the transfer' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.workspace_members m JOIN public.profiles p ON p.id = m.user_id
                 WHERE m.workspace_id = _ws AND m.user_id = _new_owner AND NOT coalesce(p.is_banned, false)) THEN
    RAISE EXCEPTION 'Ownership can only be transferred to a current member' USING ERRCODE = '22023';
  END IF;
  BEGIN
    UPDATE public.idea_workspaces SET user_id = _new_owner WHERE id = _ws;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'That member already has a workspace for the same Ideas Hub idea' USING ERRCODE = '23505';
  END;
  UPDATE public.workspace_members SET role = 'admin', updated_at = now() WHERE workspace_id = _ws AND user_id IN (_new_owner, uid);
  PERFORM public.ws_log(_ws, 'ownership_transferred', 'member', _new_owner, 'Transferred ownership to ' || public.ws_person(_new_owner), jsonb_build_object('from', uid, 'to', _new_owner));
  PERFORM public.ws_notify(_new_owner, uid, 'workspace_activity', 'You now own a workspace', public.ws_person(uid) || ' transferred "' || w.idea_name || '" to you', 'workspace', _ws);
  RETURN jsonb_build_object('owner_id', _new_owner);
END $$;
REVOKE ALL ON FUNCTION public.transfer_workspace_ownership(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_workspace_ownership(uuid, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_workspace_archived(_ws uuid, _archived boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.ws_need_user(); w public.idea_workspaces; r record;
BEGIN
  SELECT * INTO w FROM public.idea_workspaces WHERE id = _ws FOR NO KEY UPDATE;
  IF NOT FOUND OR NOT (coalesce(public.ws_role_of(_ws, uid) = 'admin', false) OR coalesce(public.has_role(uid, 'admin'), false)) THEN
    RAISE EXCEPTION 'Only a workspace admin can archive or restore it' USING ERRCODE = '42501';
  END IF;
  IF (w.archived_at IS NOT NULL) = _archived THEN RETURN jsonb_build_object('archived', _archived, 'changed', false); END IF;
  UPDATE public.idea_workspaces SET archived_at = CASE WHEN _archived THEN now() END, archived_by = CASE WHEN _archived THEN uid END WHERE id = _ws;
  PERFORM public.ws_log(_ws, CASE WHEN _archived THEN 'workspace_archived' ELSE 'workspace_restored' END, 'workspace', _ws,
    CASE WHEN _archived THEN 'Archived the workspace' ELSE 'Restored the workspace' END);
  FOR r IN SELECT user_id FROM public.workspace_members WHERE workspace_id = _ws LOOP
    PERFORM public.ws_notify(r.user_id, uid, 'workspace_activity', CASE WHEN _archived THEN 'Workspace archived' ELSE 'Workspace restored' END,
      '"' || w.idea_name || '" was ' || CASE WHEN _archived THEN 'archived. It is read-only until it is restored.' ELSE 'restored. You can edit it again.' END, 'workspace', _ws);
  END LOOP;
  RETURN jsonb_build_object('archived', _archived, 'changed', true);
END $$;
REVOKE ALL ON FUNCTION public.set_workspace_archived(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_workspace_archived(uuid, boolean) TO authenticated;

-- ---- progress screen refresh now works for every member
CREATE OR REPLACE FUNCTION public.refresh_workspace_progress(_ws uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.ws_can_read(_ws) THEN RAISE EXCEPTION 'Workspace not found' USING ERRCODE = 'P0002'; END IF;
  RETURN public.workspace_recompute(_ws);
END $$;

-- ---- deleting: owner (or a platform admin), with a typed confirmation when other people work there
CREATE OR REPLACE FUNCTION public.workspace_deletion_summary(_ws uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); w public.idea_workspaces; n_notes int := 0; n_private int := 0; n_chats int := 0; pub public.ideas; paths text[];
BEGIN
  SELECT * INTO w FROM public.idea_workspaces WHERE id = _ws;
  IF NOT FOUND OR uid IS NULL OR NOT (w.user_id = uid OR coalesce(public.has_role(uid, 'admin'), false)) THEN RAISE EXCEPTION 'Workspace not found' USING ERRCODE = 'P0002'; END IF;
  IF to_regclass('public.idea_notes') IS NOT NULL THEN
    SELECT count(*), count(*) FILTER (WHERE visibility = 'private' AND user_id <> w.user_id) INTO n_notes, n_private FROM public.idea_notes WHERE workspace_id = _ws;
  END IF;
  IF to_regclass('public.ai_conversations') IS NOT NULL THEN SELECT count(*) INTO n_chats FROM public.ai_conversations WHERE workspace_id = _ws; END IF;
  SELECT array_agg(coalesce(d.storage_path, d.file_url)) INTO paths FROM public.idea_documents d WHERE d.workspace_id = _ws;
  SELECT * INTO pub FROM public.ideas WHERE id = w.published_idea_id;
  RETURN jsonb_build_object(
    'name', w.idea_name,
    'tasks', (SELECT count(*) FROM public.idea_tasks WHERE workspace_id = _ws),
    'documents', (SELECT count(*) FROM public.idea_documents WHERE workspace_id = _ws),
    'notes', n_notes, 'private_notes_of_others', n_private,
    'pitch_decks', (SELECT count(*) FROM public.pitch_decks WHERE workspace_id = _ws),
    'pitch_shares', (SELECT count(*) FROM public.pitch_shares WHERE workspace_id = _ws),
    'feedback', (SELECT count(*) FROM public.idea_feedback WHERE workspace_id = _ws),
    'validations', (SELECT count(*) FROM public.idea_validations WHERE workspace_id = _ws),
    'members', (SELECT count(*) FROM public.workspace_members WHERE workspace_id = _ws),
    'pending_invitations', (SELECT count(*) FROM public.workspace_invitations WHERE workspace_id = _ws AND status = 'pending'),
    'ai_chats_kept', n_chats,
    'published_idea', CASE WHEN pub.id IS NULL THEN NULL ELSE jsonb_build_object('id', pub.id, 'title', pub.title, 'is_published', pub.is_published) END,
    'storage_prefix', w.user_id::text || '/' || _ws::text,
    'storage_paths', to_jsonb(coalesce(paths, ARRAY[]::text[])));
END $$;
REVOKE ALL ON FUNCTION public.workspace_deletion_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workspace_deletion_summary(uuid) TO authenticated;

DROP FUNCTION IF EXISTS public.delete_idea_workspace(uuid);
CREATE OR REPLACE FUNCTION public.delete_idea_workspace(_ws uuid, _confirm_name text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); summary jsonb; w public.idea_workspaces; r record; paths text[];
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '28000'; END IF;
  summary := public.workspace_deletion_summary(_ws);      -- also proves the caller may delete it
  SELECT * INTO w FROM public.idea_workspaces WHERE id = _ws FOR NO KEY UPDATE;
  IF (summary ->> 'members')::int > 1 AND btrim(coalesce(_confirm_name, '')) <> btrim(w.idea_name) THEN
    RAISE EXCEPTION 'Type the workspace name exactly to confirm deleting a team workspace' USING ERRCODE = '22023';
  END IF;
  SELECT array_agg(p) INTO paths FROM (SELECT x AS p FROM jsonb_array_elements_text(summary -> 'storage_paths') x) s;
  -- uploaded files are cleaned up by the deleter afterwards: keep the exact object paths (decoded) in the log
  paths := ARRAY(SELECT DISTINCT public.ws_object_path(p) FROM unnest(coalesce(paths, ARRAY[]::text[])) p WHERE public.ws_object_path(p) IS NOT NULL);
  INSERT INTO public.workspace_deletion_log (workspace_id, name, owner_id, deleted_by, member_count, counts, storage_paths)
  VALUES (_ws, w.idea_name, w.user_id, uid, (summary ->> 'members')::int, summary - 'storage_paths' - 'storage_prefix', paths);
  FOR r IN SELECT user_id FROM public.workspace_members WHERE workspace_id = _ws AND user_id <> uid LOOP
    PERFORM public.ws_notify(r.user_id, uid, 'workspace_activity', 'Workspace deleted', '"' || w.idea_name || '" was deleted by ' || public.ws_person(uid), NULL, NULL);
  END LOOP;
  DELETE FROM public.idea_workspaces WHERE id = _ws;       -- one statement = one transaction; members, invitations, activity, tasks, ... follow by foreign key
  RETURN summary;
END $$;
REVOKE ALL ON FUNCTION public.delete_idea_workspace(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_idea_workspace(uuid, text) TO authenticated;

-- "https://.../object/public/idea-documents/<path>"  or a bare path  ->  the object path (URL-decoded)
CREATE OR REPLACE FUNCTION public.ws_object_path(_p text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE raw text; m text[]; bytes bytea := ''::bytea;
BEGIN
  IF _p IS NULL THEN RETURN NULL; END IF;
  raw := coalesce(substring(_p from '/idea-documents/([^?]+)'), _p);
  IF raw ~ '^https?://' THEN RETURN NULL; END IF;
  FOR m IN SELECT regexp_matches(raw, '%([0-9A-Fa-f]{2})|(.)', 'g') LOOP
    IF m[1] IS NOT NULL THEN bytes := bytes || decode(m[1], 'hex'); ELSE bytes := bytes || convert_to(m[2], 'UTF8'); END IF;
  END LOOP;
  RETURN convert_from(bytes, 'UTF8');
EXCEPTION WHEN OTHERS THEN RETURN raw;
END $$;

-- ---- Section saves with a version check (details / strategy / ... one row per section)
CREATE OR REPLACE FUNCTION public.save_workspace_section(_ws uuid, _section text, _data jsonb, _expected_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.ws_need_user(); cur public.idea_details; saved public.idea_details;
BEGIN
  IF NOT public.ws_can_write(_ws) THEN RAISE EXCEPTION 'You can view this workspace but not edit it' USING ERRCODE = '42501'; END IF;
  IF btrim(coalesce(_section, '')) = '' OR char_length(_section) > 80 THEN RAISE EXCEPTION 'Invalid section' USING ERRCODE = '22023'; END IF;
  IF _data IS NULL OR jsonb_typeof(_data) <> 'object' OR pg_column_size(_data) > 200000 THEN RAISE EXCEPTION 'The section content is invalid or too large' USING ERRCODE = '22023'; END IF;
  SELECT * INTO cur FROM public.idea_details WHERE workspace_id = _ws AND section = _section FOR UPDATE;
  IF FOUND THEN
    IF _expected_version IS DISTINCT FROM cur.version THEN
      RAISE EXCEPTION 'Someone else saved this section first' USING ERRCODE = '40001';
    END IF;
    UPDATE public.idea_details SET data = _data, version = cur.version WHERE id = cur.id RETURNING * INTO saved;
  ELSE
    IF _expected_version IS NOT NULL AND _expected_version > 0 THEN RAISE EXCEPTION 'This section was removed. Reload to continue.' USING ERRCODE = '40001'; END IF;
    INSERT INTO public.idea_details (workspace_id, section, data, updated_by) VALUES (_ws, _section, _data, uid)
    ON CONFLICT (workspace_id, section) DO NOTHING RETURNING * INTO saved;
    IF saved.id IS NULL THEN RAISE EXCEPTION 'Someone else saved this section first' USING ERRCODE = '40001'; END IF;
  END IF;
  RETURN jsonb_build_object('id', saved.id, 'section', saved.section, 'data', saved.data, 'version', saved.version, 'updated_at', saved.updated_at, 'updated_by', saved.updated_by);
END $$;
REVOKE ALL ON FUNCTION public.save_workspace_section(uuid, text, jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_workspace_section(uuid, text, jsonb, integer) TO authenticated;

-- ---- Lists the screens read (people are returned with names and avatars; e-mail addresses are never part of any list)
CREATE OR REPLACE FUNCTION public.list_my_workspaces() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(x ORDER BY (x ->> 'last_activity_at') DESC), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'id', w.id, 'idea_name', w.idea_name, 'one_liner', w.one_liner, 'domain', w.domain, 'stage', w.stage,
      'progress_percent', w.progress_percent, 'health_score', w.health_score, 'updated_at', w.updated_at, 'created_at', w.created_at,
      'owner_id', w.user_id, 'owner_name', public.ws_person(w.user_id), 'archived_at', w.archived_at,
      'my_role', m.role, 'is_owner', w.user_id = auth.uid(),
      'member_count', (SELECT count(*) FROM public.workspace_members mm WHERE mm.workspace_id = w.id),
      'members', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name, 'username', p.username, 'avatar_url', p.avatar_url)), '[]'::jsonb)
                  FROM (SELECT mm.user_id FROM public.workspace_members mm WHERE mm.workspace_id = w.id ORDER BY mm.created_at LIMIT 4) q
                  JOIN public.profiles p ON p.id = q.user_id),
      'last_activity_at', greatest(w.updated_at, coalesce((SELECT max(a.created_at) FROM public.workspace_activity a WHERE a.workspace_id = w.id), w.updated_at)),
      'last_activity', (SELECT a.summary FROM public.workspace_activity a WHERE a.workspace_id = w.id ORDER BY a.created_at DESC LIMIT 1),
      'last_actor', (SELECT public.ws_person(a.actor_id) FROM public.workspace_activity a WHERE a.workspace_id = w.id ORDER BY a.created_at DESC LIMIT 1),
      'open_tasks', (SELECT count(*) FROM public.idea_tasks t WHERE t.workspace_id = w.id AND t.status <> 'done'),
      'my_open_tasks', (SELECT count(*) FROM public.idea_tasks t JOIN public.idea_task_assignees a ON a.task_id = t.id WHERE t.workspace_id = w.id AND a.user_id = auth.uid() AND t.status <> 'done'),
      'published_idea_id', w.published_idea_id, 'source_idea_id', w.source_idea_id,
      'progress_breakdown', w.progress_breakdown
    ) AS x
    FROM public.idea_workspaces w
    JOIN public.workspace_members m ON m.workspace_id = w.id AND m.user_id = auth.uid()
    WHERE auth.uid() IS NOT NULL AND public.ws_can_read(w.id)
  ) s
$$;
REVOKE ALL ON FUNCTION public.list_my_workspaces() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_workspaces() TO authenticated;

CREATE OR REPLACE FUNCTION public.list_my_workspace_invitations() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', i.id, 'workspace_id', i.workspace_id, 'workspace_name', w.idea_name, 'one_liner', w.one_liner, 'domain', w.domain, 'role', i.role,
    'invited_by', i.invited_by, 'invited_by_name', public.ws_person(i.invited_by), 'created_at', i.created_at,
    'member_count', (SELECT count(*) FROM public.workspace_members mm WHERE mm.workspace_id = w.id)) ORDER BY i.created_at DESC), '[]'::jsonb)
  FROM public.workspace_invitations i JOIN public.idea_workspaces w ON w.id = i.workspace_id
  WHERE auth.uid() IS NOT NULL AND i.invitee_id = auth.uid() AND i.status = 'pending'
$$;
REVOKE ALL ON FUNCTION public.list_my_workspace_invitations() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_workspace_invitations() TO authenticated;

CREATE OR REPLACE FUNCTION public.list_workspace_members(_ws uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.ws_can_read(_ws) THEN RAISE EXCEPTION 'Workspace not found' USING ERRCODE = 'P0002'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'user_id', m.user_id, 'role', m.role, 'is_owner', w.user_id = m.user_id, 'joined_at', m.created_at,
      'full_name', p.full_name, 'username', p.username, 'avatar_url', p.avatar_url,
      'added_by_name', public.ws_person(m.added_by),
      'open_tasks', (SELECT count(*) FROM public.idea_task_assignees a JOIN public.idea_tasks t ON t.id = a.task_id WHERE a.workspace_id = _ws AND a.user_id = m.user_id AND t.status <> 'done'),
      'done_tasks', (SELECT count(*) FROM public.idea_task_assignees a JOIN public.idea_tasks t ON t.id = a.task_id WHERE a.workspace_id = _ws AND a.user_id = m.user_id AND t.status = 'done'),
      'last_active', (SELECT max(a.created_at) FROM public.workspace_activity a WHERE a.workspace_id = _ws AND a.actor_id = m.user_id))
      ORDER BY (w.user_id = m.user_id) DESC, (m.role = 'admin') DESC, m.created_at), '[]'::jsonb)
    FROM public.workspace_members m JOIN public.idea_workspaces w ON w.id = m.workspace_id JOIN public.profiles p ON p.id = m.user_id WHERE m.workspace_id = _ws);
END $$;
REVOKE ALL ON FUNCTION public.list_workspace_members(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_workspace_members(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_workspace_invitations(_ws uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.ws_is_admin(_ws) THEN RAISE EXCEPTION 'Only a workspace admin can see invitations' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id, 'invitee_id', i.invitee_id, 'full_name', p.full_name, 'username', p.username, 'avatar_url', p.avatar_url, 'role', i.role,
      'status', i.status, 'created_at', i.created_at, 'responded_at', i.responded_at, 'invited_by_name', public.ws_person(i.invited_by))
      ORDER BY (i.status = 'pending') DESC, i.created_at DESC), '[]'::jsonb)
    FROM (SELECT * FROM public.workspace_invitations WHERE workspace_id = _ws ORDER BY (status = 'pending') DESC, created_at DESC LIMIT 60) i
    JOIN public.profiles p ON p.id = i.invitee_id);
END $$;
REVOKE ALL ON FUNCTION public.list_workspace_invitations(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_workspace_invitations(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_workspace_activity(_ws uuid, _limit integer DEFAULT 50, _before timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.ws_can_read(_ws) THEN RAISE EXCEPTION 'Workspace not found' USING ERRCODE = 'P0002'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'action', a.action, 'entity_type', a.entity_type, 'entity_id', a.entity_id, 'summary', a.summary, 'meta', a.meta,
      'created_at', a.created_at, 'actor_id', a.actor_id, 'actor_name', public.ws_person(a.actor_id), 'actor_avatar', p.avatar_url) ORDER BY a.created_at DESC), '[]'::jsonb)
    FROM (SELECT * FROM public.workspace_activity WHERE workspace_id = _ws AND (_before IS NULL OR created_at < _before)
          ORDER BY created_at DESC LIMIT least(greatest(coalesce(_limit, 50), 1), 200)) a
    LEFT JOIN public.profiles p ON p.id = a.actor_id);
END $$;
REVOKE ALL ON FUNCTION public.list_workspace_activity(uuid, integer, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_workspace_activity(uuid, integer, timestamptz) TO authenticated;

-- type-ahead for the invite box (name / username only)
CREATE OR REPLACE FUNCTION public.search_invitable_users(_ws uuid, _q text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE q text := lower(btrim(coalesce(_q, '')));
BEGIN
  IF NOT public.ws_is_admin(_ws) AND NOT coalesce((SELECT (settings ->> 'editors_can_invite')::boolean FROM public.idea_workspaces WHERE id = _ws), false) THEN
    RAISE EXCEPTION 'Only a workspace admin can invite people' USING ERRCODE = '42501';
  END IF;
  IF public.ws_role_of(_ws, auth.uid()) IS NULL OR char_length(q) < 2 THEN RETURN '[]'::jsonb; END IF;
  IF left(q, 1) = '@' THEN q := substr(q, 2); END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name, 'username', p.username, 'avatar_url', p.avatar_url)), '[]'::jsonb)
    FROM (SELECT * FROM public.profiles p WHERE NOT coalesce(p.is_banned, false) AND p.id <> auth.uid()
            AND (lower(p.username) LIKE q || '%' OR lower(p.full_name) LIKE '%' || q || '%')
            AND NOT EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id = _ws AND m.user_id = p.id)
            AND NOT EXISTS (SELECT 1 FROM public.workspace_invitations i WHERE i.workspace_id = _ws AND i.invitee_id = p.id AND i.status = 'pending')
          ORDER BY (lower(p.username) = q) DESC, p.full_name LIMIT 8) p);
END $$;
REVOKE ALL ON FUNCTION public.search_invitable_users(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_invitable_users(uuid, text) TO authenticated;

-- ---- overdue reminders: each person is told once per overdue task (their own tasks only)
CREATE OR REPLACE FUNCTION public.ws_i_overdue(_only uuid DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; made integer := 0; key text;
BEGIN
  FOR r IN
    SELECT t.id AS task_id, t.title, t.workspace_id, t.due_date, w.idea_name, a.user_id
    FROM public.idea_tasks t
    JOIN public.idea_workspaces w ON w.id = t.workspace_id AND w.archived_at IS NULL
    JOIN public.idea_task_assignees a ON a.task_id = t.id
    WHERE t.status <> 'done' AND t.due_date IS NOT NULL AND t.due_date < now() AND (_only IS NULL OR a.user_id = _only)
  LOOP
    key := r.task_id::text || ':' || to_char(r.due_date AT TIME ZONE 'UTC', 'YYYYMMDD');
    IF NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = r.user_id AND n.type = 'workspace_task' AND n.snippet = key) THEN
      PERFORM public.ws_notify(r.user_id, NULL, 'workspace_task', 'Task overdue', '"' || r.title || '" in ' || r.idea_name || ' is past its deadline', 'workspace_tasks', r.workspace_id, key);
      made := made + 1;
    END IF;
  END LOOP;
  RETURN made;
END $$;
REVOKE ALL ON FUNCTION public.ws_i_overdue(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.notify_my_overdue_tasks() RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$ SELECT CASE WHEN auth.uid() IS NULL THEN 0 ELSE public.ws_i_overdue(auth.uid()) END $$;
REVOKE ALL ON FUNCTION public.notify_my_overdue_tasks() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.notify_my_overdue_tasks() TO authenticated;

-- a daily sweep for everyone, when the database has pg_cron (otherwise each person's own sweep above still runs when they open My Ideas)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'workspace-overdue-sweep';
    PERFORM cron.schedule('workspace-overdue-sweep', '15 6 * * *', 'SELECT public.ws_i_overdue(NULL)');
  END IF;
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pg_cron schedule skipped: %', SQLERRM;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 10. Realtime: every member's screen follows the others (Supabase evaluates each subscriber's own row-level security)
-- ---------------------------------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY ARRAY['idea_workspaces', 'idea_details', 'idea_tasks', 'idea_task_assignees', 'idea_task_comments', 'idea_documents', 'idea_feedback',
                             'idea_notes', 'idea_validations', 'idea_versions', 'pitch_decks', 'workspace_members', 'workspace_invitations', 'workspace_activity'] LOOP
      IF to_regclass('public.' || t) IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      END IF;
      IF to_regclass('public.' || t) IS NOT NULL THEN EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', t); END IF;   -- removals carry the workspace id, so the right screens refresh
    END LOOP;
  END IF;
END $$;

-- the old per-owner progress refresh and share function keep working for the owner; recompute everything once so figures are current
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id FROM public.idea_workspaces LOOP PERFORM public.workspace_recompute(r.id); END LOOP;
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'recompute skipped: %', SQLERRM;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- Rollback notes (manual, data-preserving):
--   * restore the owner-only policies by re-running 20260401041737 / 20261028100000 policy sections, then
--     DROP TABLE workspace_members, workspace_invitations, workspace_activity, workspace_deletion_log, idea_task_assignees, idea_task_comments;
--   * the added columns (version, updated_by, visibility, archived_at, settings, client_request_id, storage_path, completed_*) are harmless to keep.
-- ---------------------------------------------------------------------------------------------------
