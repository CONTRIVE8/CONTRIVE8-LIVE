// Things the CIOS Final specification names but does not define. Nothing here is guessed: a result that depends on one is reported as
// "not defined" and the gap id is attached, so the user (and the docs) can see exactly what decision is still needed.
// Resolving a gap means an approved decision with data (see config.ts), a version bump, tests and an entry in the decisions doc.
export interface SpecGap { id: string; title: string; affects: string; needs: string }

export const SPEC_GAPS: readonly SpecGap[] = [
  { id: "GAP-01", title: "Problem dimension formula (only Pain Severity is defined; Frequency and Urgency have no formula and the spec's worked Problem = 77 cannot be derived)", affects: "Problem, and so every framework that weights it (Investor)", needs: "Formula and weights that combine Pain Severity, Frequency and Urgency" },
  { id: "GAP-02", title: "Score bands for Financial, Time and Productivity impact (the spec says 'defined benchmark bands' but lists none)", affects: "Pain Severity, Problem", needs: "Band tables in Rs per year, hours per year and Rs of lost output" },
  { id: "GAP-03", title: "Score bands for Search Volume and Search Growth (and a data source)", affects: "Search Signal, Demand Signal, Market", needs: "Band tables and an approved data source" },
  { id: "GAP-04", title: "Score bands for Reddit, GitHub and Stack Overflow signals (and data sources)", affects: "Community Signal, Demand Signal, Market", needs: "Band tables and approved data sources" },
  { id: "GAP-05", title: "Customer benchmark tables for stages other than Seed, and a score for fewer than 10 customers", affects: "Customers, Traction", needs: "One table per stage; a rule for counts below the first column" },
  { id: "GAP-06", title: "Novelty fallback and confidence penalty when fewer than 3 competitors were analysed", affects: "Novelty, Differentiation, Confidence", needs: "A fallback score and a penalty in confidence points" },
  { id: "GAP-07", title: "How the independent analyses behind Consistency are produced (the aggregation rule is decided in consistency-v1, but nothing in the product yet runs the analyses)", affects: "Confidence, Final score", needs: "A producer of at least 3 independent analyses with verdicts" },
  { id: "GAP-08", title: "Criteria and weights for frameworks other than Investor (Idea Validation, Hackathon, Startup Execution, Market Opportunity)", affects: "Framework score", needs: "Approved criteria, weights and required inputs per framework" },
  { id: "GAP-09", title: "How several Reality Check items combine into one penalty", affects: "Final score", needs: "Combination rule (reality-v1 applies the largest single penalty)" },
  { id: "GAP-10", title: "Worked examples that disagree with the spec's own tables (TAM Rs 100 Cr scored 80 vs the 100-500 band = 90; Differentiation example uses gap 75 and advantage 80 where its own sections give 70 and 100)", affects: "Market Size, Differentiation tests", needs: "Confirmation that the tables win over the examples (applied in decision D-03)" },
  { id: "GAP-11", title: "Behaviour for undefined denominators (CAGR start value 0, investment growth from 0)", affects: "CAGR, Investment Growth", needs: "A rule; today the node is reported as invalid, not scored" },
  { id: "GAP-12", title: "Definition of a 'relevant' competitor and of a 'verified' commitment", affects: "Market Validation, Commitments", needs: "A definition the product can check or ask about" },
];

export const GAP_BY_ID: Record<string, SpecGap> = Object.fromEntries(SPEC_GAPS.map((g) => [g.id, g]));
