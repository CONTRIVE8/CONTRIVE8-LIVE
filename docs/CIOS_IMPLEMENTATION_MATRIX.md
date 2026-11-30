# CIOS implementation matrix

Statuses: **IMPLEMENTED_AND_TESTED** (code + automated test that ran), **IMPLEMENTED_UNVERIFIED** (code written, not exercised against a live system), **PARTIALLY_IMPLEMENTED**, **NOT_IMPLEMENTED**, **SPECIFICATION_GAP** (the CIOS Final spec does not define it; see `CIOS_GAP_ANALYSIS.md`), **BLOCKED**.

Test commands: `npx vitest run src/lib/cios src/lib/questioning src/components/ai-hub` · `bash supabase/tests/messaging/run_cios_tests.sh` (needs local Postgres).

| Area | Status | Where | Verified by |
|---|---|---|---|
| Deterministic engine, typed node states, no missing→0 | IMPLEMENTED_AND_TESTED | `src/lib/cios/engine.ts` | `ciosEngine.test.ts`, `cios.test.ts` |
| Benchmark tables (market size, CAGR, investment growth, validation, revenue, growth, commitments, Seed customers) | IMPLEMENTED_AND_TESTED | `bands.ts` (`BENCHMARKS`) | boundary tests generated from the registry |
| Pain Severity | IMPLEMENTED_AND_TESTED | `engine.ts` | fixtures STRONG/WEAK |
| Problem dimension | SPECIFICATION_GAP (GAP-01/02) | `config.ts` | undefined by default; test-only config in fixtures |
| Market dimension | PARTIAL (size, CAGR, investment, validation done; search/community bands GAP-03/04) | `engine.ts` | tests |
| Feasibility, Differentiation (given novelty inputs), Traction (Seed), Team | IMPLEMENTED_AND_TESTED | `engine.ts` | fixtures |
| Traction for non-Seed stages | SPECIFICATION_GAP (GAP-05) | `bands.ts` | returns not_defined |
| Dimension statuses COMPLETE/PARTIAL/INCOMPLETE/UNSUPPORTED/FAILED | IMPLEMENTED_AND_TESTED | `engine.ts` | `ciosEngine.test.ts` |
| Investor framework (0.30/0.25/0.20/0.15/0.10), weights never redistributed | IMPLEMENTED_AND_TESTED | `frameworks.ts` | tests |
| Other four frameworks | SPECIFICATION_GAP (GAP-08); registered as inactive with reason | `frameworks.ts` | tests |
| Evidence quality | IMPLEMENTED_AND_TESTED | `evidence.ts` | tests |
| Completeness / confidence / modifier | IMPLEMENTED_AND_TESTED | `engine.ts` | tests |
| Consistency aggregation | IMPLEMENTED_AND_TESTED; no producer of analyses (GAP-07) | `consistency.ts` | tests |
| Reality Check + final score | IMPLEMENTED_AND_TESTED | `reality.ts`, `engine.ts` | hand-derived finals 63.00368 and 15.639045 |
| Versioning (formula, benchmark, policies) | IMPLEMENTED_AND_TESTED | `versions.ts` | tests |
| Mutation check | 5 mutants caught | — | run manually once; not in CI |
| Report UI (summary, 6 dimensions, market, evidence, reality, plan, reproducibility, steps) | IMPLEMENTED_AND_TESTED (jsdom) | `CiosReport.tsx` | `CiosReport.test.tsx` (6) |
| History, open, compare, framework list | IMPLEMENTED_UNVERIFIED | `CiosHistory.tsx`, `useCiosEvaluations.ts` | compare logic tested in `snapshot.test.ts`; panel not rendered in a test or real browser |
| Save snapshot after a run | IMPLEMENTED_UNVERIFIED | `AIChat.tsx` | not run against live Supabase |
| Re-evaluate from previous answers | NOT_IMPLEMENTED | — | history lets you reopen and compare; a one-click re-run is not built |
| `cios_evaluations` table, RLS, immutability, arithmetic checks | IMPLEMENTED_AND_TESTED (local Postgres) | `20261111100000_cios_evaluations.sql` | `run_cios_tests.sh` 46/0 |
| Authoritative CIOS context for all AI modules | IMPLEMENTED_AND_TESTED (pure part); IMPLEMENTED_UNVERIFIED (edge function end to end) | `_shared/ciosContext.ts`, `ai-chat/index.ts` | `ciosContext.test.ts` incl. static checks |
| Rate-limit bypass fix (module-key normalisation, per-user cap) | IMPLEMENTED_UNVERIFIED | `ai-chat/index.ts`, `_shared/auth.ts` | static test only; concurrent requests can still race the limiter |
| Pitch Studio kept separate from CIOS | IMPLEMENTED_AND_TESTED (prompt guidance) | `ciosContext.ts` | test |
| Framework selection in the question flow | NOT_IMPLEMENTED (only one framework is selectable) | — | — |
| Live/E2E, load, real-browser tests | NOT_IMPLEMENTED | — | could not be run in this environment |
