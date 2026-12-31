-- Private AI projects are not the collaborative startup workspaces. Existing
-- conversations, their contents and existing workspace relationships stay intact.
create table public.ai_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);
alter table public.ai_projects enable row level security;
revoke all on public.ai_projects from public, anon, authenticated;
grant select, insert, delete on public.ai_projects to authenticated;
grant update (name) on public.ai_projects to authenticated;
grant select, insert, update, delete on public.ai_projects to service_role;
create policy "Read own AI projects" on public.ai_projects for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Create own AI projects" on public.ai_projects for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Rename own AI projects" on public.ai_projects for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Delete own AI projects" on public.ai_projects for delete to authenticated
  using ((select auth.uid()) = user_id);

create index ai_projects_owner_idx on public.ai_projects (user_id, created_at desc, id);
alter table public.ai_conversations
  add column project_id uuid,
  add constraint ai_conversations_private_project_owner_fk
    foreign key (project_id, user_id) references public.ai_projects (id, user_id)
    on delete set null (project_id),
  add constraint ai_conversations_private_project_scope_check
    check (project_id is null or
      (workspace_id is null and module_type = 'general' and not is_shared and share_slug is null));
create index ai_conversations_owner_project_idx
  on public.ai_conversations(user_id, project_id, is_pinned desc, updated_at desc, id);

-- No SECURITY DEFINER is needed. The column grants prohibit changing ownership.
-- A deleted project unlinks its conversations rather than deleting history.
create function public.touch_ai_project() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.touch_ai_project() from public, anon, authenticated;
create trigger ai_project_updated before update on public.ai_projects
  for each row execute function public.touch_ai_project();
