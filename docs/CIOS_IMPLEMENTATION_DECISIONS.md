# CIOS implementation decisions

Active decisions (versioned; change only with a version bump, test and an entry here).

| Id | Decision |
|---|---|
| D-01 | `src/lib/cios/engine.ts` is the only place a score is calculated. The LLM explains results; it never overrides them. |
| D-02 | Full precision internally (rounded to 6 decimals); screens round for display. |
| D-03 | Where a spec table and a worked example disagree, the table wins (GAP-10). |
| D-04 | Band boundaries are lower-inclusive. |
| D-05 | Missing/invalid/undefined inputs are never 0. Dimension and evaluation statuses are typed. |
| D-06 | Reality penalty is a positive magnitude; no evidence-supported figure → no penalty; several claims → the largest (`reality-v1`). |
| D-07 | Consistency: independent = distinct method; failed analyses excluded; ≥3 successful analyses else null; agreeing = largest verdict group (`consistency-v1`). |
| D-08 | Evidence is "verified" only with a reference and date; otherwise claimed/unverified; unknown categories invalid (`evidence-v1`). |
| D-09 | Completeness counts required answers given (`completeness-v1`). |
| D-10 | Weights are never redistributed. Non-Investor frameworks stay inactive until approved. |
| D-11 | Persistence reuses `idea_workspaces` as the startup entity; `ai_tasks` holds in-progress answers; `cios_evaluations` holds immutable snapshots. |
| D-12 | Results are computed in the client and re-verified by recomputation; the edge function cannot import `src/`. Server-side recompute is a future hardening. |
| D-13 | Pitch Studio feedback is qualitative and never merged with CIOS. |
| D-14 | Customer benchmark needs a stage. |

## Proposals — NOT ACTIVE (need your approval)
Activation = approved data in `CiosConfig`, version bump, tests, entry above.
- **GAP-01:** Problem = Pain Severity only (simplest; ignores frequency/urgency). Alternative: you supply the Frequency/Urgency formulas.
- **GAP-02/03/04:** you supply band tables; nothing illustrative is proposed to avoid fabricated benchmarks.
- **GAP-05:** one table per stage from you; interim: Traction customers undefined outside Seed.
- **GAP-06:** fallback novelty = not calculated (current), or a fixed score + N-point penalty you choose.
- **GAP-07:** run ≥3 independent LLM analyses via ai-chat with distinct prompts/methods and record verdicts; cost and latency trade-off.
- **GAP-08:** criteria and weights per framework from you.
