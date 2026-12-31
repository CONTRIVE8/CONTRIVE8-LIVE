-- Read-only assertions, including the null-identity case. Run as migration owner without a user JWT.
DO $test$
DECLARE
  accept_fn regprocedure := 'public.accept_connection_request(uuid)';
  writer regprocedure := 'public.record_group_event(uuid,text,uuid,jsonb)';
BEGIN
  IF has_function_privilege('anon',accept_fn,'EXECUTE') OR
     NOT has_function_privilege('authenticated',accept_fn,'EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected acceptance privileges';
  END IF;
  IF has_function_privilege('anon',writer,'EXECUTE') OR
     has_function_privilege('authenticated',writer,'EXECUTE') THEN
    RAISE EXCEPTION 'Direct group event writes allowed';
  END IF;
  IF 4 <> (SELECT count(*) FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND
     p.proname IN ('log_conversation_changed','log_participant_added','log_participant_removed','log_participant_changed')
     AND p.prosecdef AND has_function_privilege(p.proowner,writer,'EXECUTE')) THEN
    RAISE EXCEPTION 'Missing authorized audit trigger path';
  END IF;
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Run without an end-user session'; END IF;
  BEGIN
    PERFORM public.accept_connection_request(NULL);
    RAISE EXCEPTION 'Missing identity accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF 3 <> (SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename IN
       ('connections','connection_requests','group_events') AND rowsecurity) THEN
    RAISE EXCEPTION 'RLS required';
  END IF;
END;
$test$;
