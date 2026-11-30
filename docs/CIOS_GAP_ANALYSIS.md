# CIOS gap analysis

**Confirmed** = observed in code/tests. **Unverified** = not exercised live.

## Specification gaps (confirmed; need your decision)
| Id | Gap | Effect today |
|---|---|---|
| GAP-01 | Problem formula: only Pain Severity defined; spec's worked Problem = 77 not derivable | Problem = not calculated, so **the Investor score cannot be computed** |
| GAP-02 | Impact (financial/time/productivity) bands not listed | Pain Severity needs supplied scores |
| GAP-03/04 | Search, Reddit, GitHub, Stack Overflow bands and sources | Demand signal incomplete |
| GAP-05 | Customer tables for non-Seed stages; <10 customers | Traction not defined outside Seed |
| GAP-06 | Novelty fallback/penalty for <3 competitors | Not defined |
| GAP-07 | Nothing produces the independent analyses consistency needs | Consistency null, confidence withheld |
| GAP-08 | Weights for 4 other frameworks | Inactive |
| GAP-09 | Combining reality penalties | Largest penalty used (decision D-06) |
| GAP-10 | Spec examples contradict its own tables | Tables win (D-03) |
| GAP-11, 12 | Zero denominators; "relevant competitor"/"verified commitment" | Reported invalid / founder-defined |

Consequence: with the spec as written, **no evaluation reaches a final score in production**. This is deliberate; the engine refuses to invent the missing pieces.

## Defects found in the existing code and fixed (confirmed)
- Missing data could display as a number; now typed states.
- Unknown evidence source scored as a number; now invalid.
- `ai-chat` rate-limit key came from an unvalidated module string (bypass); now normalised plus per-user cap.
- AI modules had no authoritative saved-evaluation context; now loaded server-side.

## Unverified
- `20261111100000_cios_evaluations.sql` against Supabase itself (tested on local Postgres with the same migrations).
- `ai-chat` deployed behaviour; History panel in a browser; save-on-run with real RLS.
- Pre-existing: 148 tsc errors and 3 failing tests (`contactPrivacy` ×2, `SlotPicker`) are unchanged and unrelated.
