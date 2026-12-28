-- Additive pilot extension. Preserve immutable founder evaluations. Reviews are separate, append-only.
create function public.cios_can_review(evaluation uuid)
returns boolean language sql stable security invoker set search_path = ''
as $$
 select exists (
   select 1 from public.cios_evaluations e
   join public.mentors m on m.user_id = (select auth.uid()) and m.is_verified
   where e.id = evaluation and e.workspace_id is not null
     and e.user_id <> (select auth.uid())
     and e.formula_version = 'cios-2-pilot.1'
     and public.ws_can_read(e.workspace_id)
     and public.has_role((select auth.uid()), 'mentor'::public.app_role)
     and exists (select 1 from public.idea_workspaces w where w.id=e.workspace_id and w.user_id <> (select auth.uid()))
 );
$$;
revoke all on function public.cios_can_review(uuid) from public, anon;
grant execute on function public.cios_can_review(uuid) to authenticated;

create table public.cios_reviews (
 id uuid primary key default gen_random_uuid(),
 evaluation_id uuid not null references public.cios_evaluations(id) on delete cascade,
 reviewer_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 payload jsonb not null check (
   jsonb_typeof(payload)='object' and octet_length(payload::text)<=100000
   and payload ? 'items' and jsonb_typeof(payload->'items')='array'
   and jsonb_array_length(payload->'items') between 1 and 200
   and (not (payload ? 'ratings') or jsonb_typeof(payload->'ratings')='object')
 )
);
create index cios_reviews_evaluation_time on public.cios_reviews(evaluation_id,created_at desc);
create index cios_reviews_reviewer on public.cios_reviews(reviewer_id);
alter table public.cios_reviews enable row level security;
revoke all on public.cios_reviews from public,anon,authenticated;
grant select,insert(evaluation_id,payload) on public.cios_reviews to authenticated;
create policy cios_reviews_read on public.cios_reviews for select to authenticated
 using (
   (select auth.uid()) is not null and exists (
     select 1 from public.cios_evaluations e
     where e.id = cios_reviews.evaluation_id
       and e.formula_version = 'cios-2-pilot.1'
       and e.workspace_id is not null
       and public.ws_can_read(e.workspace_id)
       and (e.user_id = (select auth.uid()) or reviewer_id = (select auth.uid()) or public.ws_can_write(e.workspace_id))
   )
 );
create policy cios_reviews_submit on public.cios_reviews for insert to authenticated
 with check (reviewer_id=(select auth.uid()) and public.cios_can_review(evaluation_id));
