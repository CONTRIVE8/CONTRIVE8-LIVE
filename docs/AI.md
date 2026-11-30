# CONTRIVER AI — redesign, CIOS, adaptive questioning

## Setup
1. `npm install` (adds react-markdown, remark-gfm, remark-math, rehype-katex).
2. Run `supabase/migrations/20260927100000_ai_tasks.sql` in the Supabase SQL editor (creates `ai_tasks`; rollback: `DROP TABLE public.ai_tasks;`).
3. Redeploy the edge function: `supabase functions deploy ai-chat --use-api`.
4. Regenerate `src/integrations/supabase/types.ts` (the app reads `ai_tasks` through an untyped cast until then). This also fixes the two stale `contactPrivacy.test.ts` checks, which already fail on the unregenerated types.

## Architecture
- `src/lib/cios` — deterministic CIOS engine built only from the supplied spec. Anything the spec doesn't define returns `null` with a reason; nothing is invented.
- `src/lib/strategy/finance.ts` — CAC, gross margin, LTV, LTV:CAC, payback, scenario/price comparison, dependency-aware roadmap planner (topological order, cycle detection, critical path).
- `src/lib/questioning` — one reusable adaptive questioning engine (specs, visibility, prefill from saved context, skip/edit/resume) and `runTask`, which calls the engines and hands the LLM only computed results.
- `ai_tasks` table — owner-only RLS, immutable ownership columns, cascade delete.
- UI: `AIHubLayout`, `AIWorkspaceSidebar`, `AIChat`, `Composer`, `QuestionCard`, `TaskResultCard`.

## Module mapping
Co-Founder (mentor) · Ideas & Validation · Startup Intelligence — CIOS (with Market Analysis) · Strategy & Execution · Pitch Studio. Existing stored module keys are unchanged, so old chat history is preserved. Pitch Studio (Student dashboard) is a separate layer on top of the CIOS core engine: CIOS-sourced criteria read the student's saved CIOS result; pitch-quality criteria are admin-configured. The two are labelled and versioned separately (docs/PITCH_STUDIO_EVALUATION.md).

## CIOS: not defined in the spec (final score stays "Not calculated" until supplied)
Problem/Pain formula · FI/TI/PI bands · search-interest and community bands · consistency-check generation · weights for non-investor frameworks · customer tables other than Seed · Pitch Studio benchmark criteria, weights and bands (supplied by the admin in AI Control → Pitch Studio benchmarks; see docs/PITCH_STUDIO_EVALUATION.md).

## Known limitations
- Roadmap planner is implemented and tested but has no UI yet.
- No "save answers to startup profile" flow; no attachment control.
- `ai-chat` edge function not exercised live; no real-browser visual/responsive check done.
- No automated tests for `AIChat` / `AIHubLayout` yet.


## CIOS integration (v2)
- Engine: `src/lib/cios` (formula `cios-formula-v2`). Specification gaps and decisions: `docs/CIOS_GAP_ANALYSIS.md`, `docs/CIOS_IMPLEMENTATION_DECISIONS.md`; status per area: `docs/CIOS_IMPLEMENTATION_MATRIX.md`.
- Each finished evaluation is saved as an immutable row in `cios_evaluations` (migration `20261111100000`). The Startup Intelligence panel (Market module landing) lists, opens and compares them.
- `ai-chat` loads the latest saved evaluation server-side and gives every module an authoritative, bounded summary with staleness flags.
- Setup: apply the migration, then `supabase functions deploy ai-chat`.

## Rate limiting and usage monitoring
Every AI edge function is limited and measured by the shared guard. See `docs/RATE_LIMITING_AND_AI_USAGE.md`.
