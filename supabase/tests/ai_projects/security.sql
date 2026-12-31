-- Run only on a disposable development/test database with the migration applied.
-- All fixtures are rolled back; use RLS's authenticated and anon database roles.
begin;
insert into auth.users(id, email) values
 ('00000000-0000-4000-8000-000000000001','project-test-a@example.invalid'),
 ('00000000-0000-4000-8000-000000000002','project-test-b@example.invalid');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
insert into public.ai_projects(id,user_id,name) values
 ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001','Private A'),
 ('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000001','Private A2');
insert into public.ai_conversations(id, user_id, module_type, title, project_id) values
 ('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000001','general','A chat','00000000-0000-4000-8000-000000000011'),
 ('00000000-0000-4000-8000-000000000022','00000000-0000-4000-8000-000000000001','mentor','Legacy mentor chat',null);
insert into public.conversation_messages(conversation_id,role,content) values
 ('00000000-0000-4000-8000-000000000021','user','Private conversation');
do $$
begin
  if (select count(*) from public.ai_projects) <> 2 then raise exception 'Owner could not list projects'; end if;
  update public.ai_projects set name='Renamed' where id='00000000-0000-4000-8000-000000000011';
  if (select name from public.ai_projects where id='00000000-0000-4000-8000-000000000011') <> 'Renamed' then raise exception 'Rename failed'; end if;
  begin
    update public.ai_conversations set is_shared=true where id='00000000-0000-4000-8000-000000000021';
    raise exception 'Private project sharing was allowed';
  exception when check_violation then null; end;
  begin
    update public.ai_conversations set project_id='00000000-0000-4000-8000-000000000011' where id='00000000-0000-4000-8000-000000000022';
    raise exception 'Legacy startup chat could be attached';
  exception when check_violation then null; end;
  begin
    update public.ai_projects set user_id='00000000-0000-4000-8000-000000000002' where id='00000000-0000-4000-8000-000000000011';
    raise exception 'Project ownership reassignment was allowed';
  exception when insufficient_privilege then null; end;
  update public.ai_conversations set project_id='00000000-0000-4000-8000-000000000012' where id='00000000-0000-4000-8000-000000000021';
  if (select project_id from public.ai_conversations where id='00000000-0000-4000-8000-000000000021') <> '00000000-0000-4000-8000-000000000012' then raise exception 'Move failed'; end if;
end $$;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
insert into public.ai_projects(id,user_id,name) values ('00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000002','Private B');
do $$
declare n integer;
begin
  if exists(select 1 from public.ai_projects where user_id='00000000-0000-4000-8000-000000000001') then raise exception 'Project leaked'; end if;
  if exists(select 1 from public.ai_conversations where id='00000000-0000-4000-8000-000000000021') then raise exception 'Chat leaked'; end if;
  if exists(select 1 from public.conversation_messages where conversation_id='00000000-0000-4000-8000-000000000021') then raise exception 'Message leaked'; end if;
  update public.ai_projects set name='Stolen' where id='00000000-0000-4000-8000-000000000011';
  get diagnostics n = row_count; if n <> 0 then raise exception 'Cross-account rename'; end if;
  delete from public.ai_projects where id='00000000-0000-4000-8000-000000000011';
  get diagnostics n = row_count; if n <> 0 then raise exception 'Cross-account delete'; end if;
  begin
    insert into public.ai_conversations(user_id,module_type,project_id) values ('00000000-0000-4000-8000-000000000002','general','00000000-0000-4000-8000-000000000011');
    raise exception 'Cross-account project attachment allowed';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.ai_projects(user_id,name) values ('00000000-0000-4000-8000-000000000001','Spoof');
    raise exception 'Owner spoof allowed';
  exception when insufficient_privilege then null; end;
end $$;

set local role anon;
do $$
begin
  begin
    perform id from public.ai_projects;
    raise exception 'Anonymous project read allowed';
  exception when insufficient_privilege then null; end;
  if exists(select 1 from public.ai_conversations where id='00000000-0000-4000-8000-000000000021') then raise exception 'Anonymous chat leak'; end if;
  if exists(select 1 from public.conversation_messages where conversation_id='00000000-0000-4000-8000-000000000021') then raise exception 'Anonymous message leak'; end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
delete from public.ai_projects where id='00000000-0000-4000-8000-000000000012';
do $$
begin
  if not exists(select 1 from public.ai_conversations where id='00000000-0000-4000-8000-000000000021' and project_id is null) then raise exception 'Project deletion destroyed chat'; end if;
  if not exists(select 1 from public.conversation_messages where conversation_id='00000000-0000-4000-8000-000000000021') then raise exception 'Project deletion destroyed message'; end if;
  if not exists(select 1 from public.ai_conversations where id='00000000-0000-4000-8000-000000000022') then raise exception 'Legacy conversation lost'; end if;
end $$;
rollback;
