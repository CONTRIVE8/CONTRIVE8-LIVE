# Ideas Hub & My Ideas - what changed and how to apply it

## Apply (in this order)
1. Run `supabase/migrations/20261028100000_ideas_hub_my_ideas.sql` in the Supabase SQL Editor (after the earlier pending migrations). It is idempotent and keeps all data.
2. Deploy the AI function: `supabase functions deploy idea-generator` (it now requires sign-in and enforces the hourly allowance; until it is redeployed the old open version keeps running).
3. Deploy the frontend (push to GitHub -> Vercel).

## What the migration does
- Counters (`upvotes_count`, `downvotes_count`, `votes_count`, `likes_count`, `comments_count`) are recounted from the real rows by triggers and backfilled once. The old trigger that could raise the upvote count on a downvote is replaced.
- Clients can no longer write counters, `user_id`, `is_ai_generated`, `created_at` or `admin_hidden`; `idea_votes` can only be changed through `set_idea_vote`; ideas are posted through `publish_idea` / `share_workspace_to_hub`; "liked your idea" notifications are created by the database.
- Workspace progress / stage / health are calculated in the database (`workspace_progress_calc`) and refreshed by triggers. Health is NULL (shown as "Not enough activity yet") until there is data.
- `start_workspace_from_idea` (one workspace per person per idea), `share_workspace_to_hub`, `search_ideas`, `ideas_hub_facets`, `get_hub_idea`, `report_idea` (+ admin review via the existing Reports queue), `workspace_deletion_summary` / `delete_idea_workspace`, `claim_idea_ai_call`.
- RLS stays on everywhere; published ideas remain readable; owners can still read their own drafts.

## Rollback / recovery
The migration only adds columns, tables, functions and triggers and tightens privileges; it deletes no rows. To go back: deploy the previous frontend, then (optional) drop the new objects - the old screens do not need them. The old direct-write permissions are intentionally not restored (that was the security hole). Counters can be rebuilt at any time with `SELECT public.idea_sync_counts(id) FROM public.ideas;` and progress with `SELECT public.workspace_recompute(id) FROM public.idea_workspaces;`.

## Ideas that earlier versions auto-published
Older builds generated and posted AI ideas on every visit. They are still in the database. To review them (nothing is deleted automatically):

```sql
SELECT i.id, i.title, i.domain, i.created_at, p.full_name AS posted_under
FROM public.ideas i LEFT JOIN public.profiles p ON p.id = i.user_id
WHERE i.is_ai_generated ORDER BY i.created_at DESC;
-- to hide (not delete) them from the Hub:
-- UPDATE public.ideas SET is_published = false WHERE is_ai_generated AND id IN (...);
```

## Tests
- Database: `bash supabase/tests/messaging/run_all.sh` (then `run_ideas_tests.sh`) - 275 checks for the Ideas migration.
- Frontend: `npx vitest run` - new files: `lib/ideasHub.test.ts`, `hooks/useIdeaAi.test.tsx`, `hooks/useIdeasHub.test.tsx`, `pages/dashboard/IdeasHub.test.tsx`, `pages/dashboard/MyIdeas.test.tsx`.
