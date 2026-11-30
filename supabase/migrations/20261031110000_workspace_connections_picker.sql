-- Team workspaces: pick people from MY CONNECTIONS to invite (they accept/decline) or - for admins - add straight in.
-- Additive and safe to re-run. Needs 20261031100000_collaborative_workspaces.sql.

-- my connections that can still be invited / added to this workspace
CREATE OR REPLACE FUNCTION public.list_workspace_connections(_ws uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE = '28000'; END IF;
  IF public.ws_role_of(_ws, uid) IS NULL THEN RAISE EXCEPTION 'Workspace not found' USING ERRCODE = 'P0002'; END IF;
  IF NOT public.ws_is_admin(_ws) AND NOT coalesce((SELECT (settings ->> 'editors_can_invite')::boolean FROM public.idea_workspaces WHERE id = _ws), false) THEN
    RAISE EXCEPTION 'Only a workspace admin can invite people' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', p.id, 'full_name', p.full_name, 'username', p.username, 'avatar_url', p.avatar_url,
            'headline', p.headline, 'invited', EXISTS (SELECT 1 FROM public.workspace_invitations i WHERE i.workspace_id = _ws AND i.invitee_id = p.id AND i.status = 'pending'))
          ORDER BY p.full_name), '[]'::jsonb)
    FROM public.connections c
    JOIN public.profiles p ON p.id = CASE WHEN c.user_a = uid THEN c.user_b ELSE c.user_a END
    WHERE (c.user_a = uid OR c.user_b = uid)
      AND NOT coalesce(p.is_banned, false)
      AND NOT EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id = _ws AND m.user_id = p.id));
END $$;
REVOKE ALL ON FUNCTION public.list_workspace_connections(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_workspace_connections(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.ws_is_connection(_a uuid, _b uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.connections WHERE user_a = least(_a, _b) AND user_b = greatest(_a, _b))
$$;
REVOKE ALL ON FUNCTION public.ws_is_connection(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- invite a connection by id (the person accepts or declines)
CREATE OR REPLACE FUNCTION public.invite_workspace_connection(_ws uuid, _user uuid, _role text DEFAULT 'editor') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.ws_need_user(); ident text;
BEGIN
  IF _user IS NULL OR NOT public.ws_is_connection(uid, _user) THEN RAISE EXCEPTION 'You can only pick people from your connections' USING ERRCODE = '42501'; END IF;
  SELECT lower(username) INTO ident FROM public.profiles WHERE id = _user;
  IF ident IS NULL THEN RAISE EXCEPTION 'That person has no username yet and cannot be invited' USING ERRCODE = '22023'; END IF;
  RETURN public.ws_i_invite(_ws, ident, _role);       -- same checks as every other invitation
END $$;
REVOKE ALL ON FUNCTION public.invite_workspace_connection(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invite_workspace_connection(uuid, uuid, text) TO authenticated;

-- admin adds a connection straight into the team (no waiting); the person is notified and can leave any time
CREATE OR REPLACE FUNCTION public.add_workspace_member(_ws uuid, _user uuid, _role text DEFAULT 'editor') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.ws_need_user(); w public.idea_workspaces;
BEGIN
  SELECT * INTO w FROM public.idea_workspaces WHERE id = _ws;
  IF NOT FOUND OR NOT coalesce(public.ws_role_of(_ws, uid) = 'admin', false) THEN RAISE EXCEPTION 'Only a workspace admin can add members' USING ERRCODE = '42501'; END IF;
  IF w.archived_at IS NOT NULL THEN RAISE EXCEPTION 'Restore the workspace before adding people' USING ERRCODE = '55000'; END IF;
  IF _role IS NULL OR _role NOT IN ('admin', 'editor', 'viewer') THEN RAISE EXCEPTION 'Choose a role: admin, editor or viewer' USING ERRCODE = '22023'; END IF;
  IF _user IS NULL OR _user = uid OR NOT public.ws_is_connection(uid, _user) THEN RAISE EXCEPTION 'You can only add people from your connections' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = _user AND coalesce(is_banned, false)) THEN RAISE EXCEPTION 'That person cannot be added' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('wsinv:' || _ws::text || _user::text, 0));
  IF public.ws_role_of(_ws, _user) IS NOT NULL THEN RAISE EXCEPTION 'That person is already a member' USING ERRCODE = '23505'; END IF;
  IF (SELECT count(*) FROM public.workspace_members WHERE workspace_id = _ws) + (SELECT count(*) FROM public.workspace_invitations WHERE workspace_id = _ws AND status = 'pending') >= 50 THEN
    RAISE EXCEPTION 'A workspace can have up to 50 members and pending invitations' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.workspace_members (workspace_id, user_id, role, added_by) VALUES (_ws, _user, _role, uid);
  UPDATE public.workspace_invitations SET status = 'cancelled', responded_at = now() WHERE workspace_id = _ws AND invitee_id = _user AND status = 'pending';
  PERFORM public.ws_log(_ws, 'member_added', 'member', _user, 'Added ' || public.ws_person(_user) || ' as ' || _role, jsonb_build_object('user', _user, 'role', _role));
  PERFORM public.ws_notify(_user, uid, 'workspace_activity', 'Added to a workspace',
    public.ws_person(uid) || ' added you to "' || w.idea_name || '" as ' || _role, 'workspace', _ws);
  RETURN jsonb_build_object('user_id', _user, 'name', public.ws_person(_user), 'role', _role);
END $$;
REVOKE ALL ON FUNCTION public.add_workspace_member(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_workspace_member(uuid, uuid, text) TO authenticated;
