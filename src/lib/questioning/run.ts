// Turns collected answers into engine inputs, runs the deterministic engine, and builds the context the LLM is allowed to explain.
import { evaluateCios, type CiosInputs, type CiosResult, type EvidenceSourceId } from "@/lib/cios/engine";
import { failed, priceChangeScenario, unitEconomics } from "@/lib/strategy/finance";
import { describeAnswer, hasValue, numberOf, withKnownAnswers, visibleFields, chosenIds } from "./engine";
import { taskSpec,modeFor,pilotAnswers } from "./pilot";
import type { AnswerMap, TaskContext, TaskSpec, TaskType } from "./types";

const CRORE = 1e7;

// ---------------- intent routing ----------------
const rules: { module: string; type: TaskType; re: RegExp }[] = [
  { module: "strategy", type: "unit_economics", re: /\b(cac|ltv|unit economics|gross margin|payback|customer acquisition cost|lifetime value)\b/i },
  { module: "strategy", type: "pricing_scenario", re: /\b(pricing (scenario|change|test)|raise (my |the )?price|price (increase|rise|hike|cut)|change (my |the )?price|what if i (raise|lower|cut))\b/i },
  { module: "strategy", type: "roadmap", re: /\b(roadmap|milestones?|launch plan|90[- ]day|30[- ]day plan)\b/i },
  { module: "strategy", type: "strategy_plan", re: /\b(gtm|go[- ]to[- ]market|business model|growth (plan|strategy)|strategy|monetiz)/i },
  { module: "market", type: "cios_evaluation", re: /\b(cios|evaluate my startup|score my startup|rate my startup|investor[- ]readiness|assess my startup|startup score)\b/i },
  { module: "market", type: "market_sizing", re: /\b(tam|sam|som|market siz|cagr|market analysis|analy[sz]e (the |my )?market)/i },
  { module: "ideas", type: "idea_validation", re: /\b(validate|stress[- ]?test|analy[sz]e my idea|weakness(es)? (of|in) my idea|help me validate)\b/i },
  { module: "ideas", type: "idea_discovery", re: /\b(generate|brainstorm|suggest|find|give me)\b.*\bideas?\b|\bideas? (for|in|about)\b/i },
  { module: "explorer", type: "idea_validation", re: /./ },
  { module: "pitch_feedback", type: "pitch_support", re: /./ },
];

/** Which structured task (if any) a message starts in the current module. Plain questions return null and are answered by chat directly. */
export function routeIntent(moduleKey: string, text: string): TaskType | null {
  const t = text.trim();
  if (t.length < 3) return null;
  const hit = rules.find((r) => r.module === moduleKey && r.re.test(t));
  return hit?.type ?? null;
}

/** Another module's task that the message looks like; the UI asks before switching. */
export function suggestHandoff(currentModule: string, text: string): { module: string; type: TaskType } | null {
  for (const r of rules) {
    if (r.module === currentModule || r.re.source === ".") continue;
    if (r.re.test(text)) return { module: r.module, type: r.type };
  }
  return null;
}

// ---------------- CIOS ----------------
const CIOS_NUMBER_FIELDS = [
  "lossPerIncident", "incidentsPerYear", "hoursPerIncident", "timeIncidentsPerYear", "affectedUsers", "lostOutputPerUser",
  "frustrationSurvey", "frustrationReview", "frustrationInterview", "potentialCustomers", "serviceableCustomers", "obtainableCustomers", "revenuePerCustomer",
  "marketStartValue", "marketEndValue", "marketYears", "investmentPast", "investmentCurrent", "relevantCompetitors",
  "availableTech", "requiredTech", "estimatedHours", "maxHours", "estimatedCost", "maxBudget", "availableTalent", "requiredTalent",
  "sameCoreCompetitors", "totalCompetitors", "customers", "annualRevenue", "growthPercent", "commitments",
] as const;

export function buildCiosInputs(spec: TaskSpec, rawAnswers: AnswerMap, ctx: TaskContext): CiosInputs {
  const answers = withKnownAnswers(spec, rawAnswers, ctx);
  const vis = visibleFields(spec, answers, ctx);
  const inp: Record<string, unknown> = {};
  for (const k of CIOS_NUMBER_FIELDS) { const v = numberOf(answers, k); if (v != null) inp[k] = v; }
  const first = (id: string) => chosenIds(answers, id)[0];
  const model = first("businessModel");
  if (model && model !== "__other") inp.businessModel = model;
  if (first("seedStage")) inp.isSeedStage = first("seedStage") === "yes";
  const gaps = ["gapPrice", "gapSpeed", "gapFeatures"].map(first).filter(Boolean);
  if (gaps.length) inp.gapRatings = gaps;
  const def = chosenIds(answers, "defensibility");
  if (def.length) inp.defensibility = def.includes("none") ? [] : def;
  if (first("uniqueAdvantage")) inp.uniqueAdvantage = first("uniqueAdvantage");
  if (first("teamExperience")) inp.teamExperience = first("teamExperience");
  if (first("teamTechnical")) inp.teamTechnical = first("teamTechnical");
  if (first("teamTrack")) inp.teamTrack = first("teamTrack");
  if (first("teamCompleteness")) inp.teamCompleteness = first("teamCompleteness");
  const claimed = numberOf(answers, "claimedMarket"); const supported = numberOf(answers, "supportedMarket");
  // A claim with no evidence-supported value is kept (as "insufficient evidence", no penalty) so the screen can say it was not assessed.
  if (claimed != null) inp.realityClaims = [{ label: "Market size", claimed, evidenceSupported: supported ?? null }];
  // Evidence: every number the founder gave carries a source. Anything not marked otherwise is a founder claim (quality 50), never "verified".
  inp.evidence = vis.filter((f) => f.evidence && hasValue(answers[f.id])).map((f) => ({ field: f.id, source: (answers[f.id].evidence ?? "founder_claim") as EvidenceSourceId }));
  const inputFields = vis.filter((f) => f.step !== "reality" && f.step !== "basics");
  inp.requiredFields = inputFields.map((f) => f.id);
  // Values the system took from the request text do not count as "genuinely provided".
  inp.filledFields = inputFields.filter((f) => hasValue(answers[f.id]) && answers[f.id].source !== "request").map((f) => f.id);
  return inp as CiosInputs;
}

export function weakestDimension(r: CiosResult): string | null {
  const entries = Object.entries(r.dimensions).filter(([, v]) => v != null) as [string, number][];
  return entries.length ? entries.sort((a, b) => a[1] - b[1])[0][0] : null;
}

// ---------------- running a task ----------------
export interface TaskRun {
  ok: boolean; error?: string;
  /** structured, shown as a card */
  data: Record<string, unknown> | null;
  /** what the LLM may explain: computed results and the provenance of every input */
  llmContext: Record<string, unknown>;
  /** one readable line saved as the user's message */
  userSummary: string;
  /** which answers are founder claims rather than evidence */
  assumptions: string[];
}

export function summarizeAnswers(spec: TaskSpec, answers: AnswerMap, ctx: TaskContext): { label: string; value: string; source: string }[] {
  const all = withKnownAnswers(spec, answers, ctx);
  return visibleFields(spec, all, ctx).filter((f) => hasValue(all[f.id])).map((f) => ({ label: f.label, value: describeAnswer(f, all[f.id], ctx, all), source: all[f.id].source === "saved" ? "saved startup record" : all[f.id].source === "request" ? "your message" : all[f.id].evidence ? `you (${all[f.id].evidence?.replace(/_/g, " ")})` : "you" }));
}

export function runTask(type: TaskType, rawAnswers: AnswerMap, ctx: TaskContext, request = "", engine: typeof evaluateCios = evaluateCios): TaskRun {
  const spec = taskSpec(type,request);
  const mode=type==="cios_evaluation"?modeFor(request):undefined;
  const answers = withKnownAnswers(spec, rawAnswers, ctx, request);
  const provided = summarizeAnswers(spec, rawAnswers, ctx);
  const skipped = visibleFields(spec, answers, ctx).filter((f) => !hasValue(answers[f.id])).map((f) => f.label);
  const assumptions: string[] = ["Every number is the founder's own unless an evidence source is shown next to it."];
  const base = { providedAnswers: provided, unanswered: skipped };

  if (spec.engine === "cios" || spec.engine === "market") {
    const confirmed=mode?Object.fromEntries(visibleFields(spec,answers,ctx).filter(f=>answers[f.id]?.source==="user" && hasValue(answers[f.id])).map(f=>[f.id,answers[f.id]])):answers;
    const ciosInputs = buildCiosInputs(spec, confirmed, ctx);
    if(mode) Object.assign(ciosInputs,pilotAnswers(spec,confirmed));
    let res: CiosResult;
    try { res = mode?engine(ciosInputs,{pilot:true,approvedDecisionIds:[]}):engine(ciosInputs); }
    catch (e) { return { ok: false, error: `The CIOS calculation failed: ${e instanceof Error ? e.message : "unknown error"}. Your answers are saved; nothing was recorded as a completed evaluation.`, data: null, llmContext: {}, userSummary: "Evaluate my startup with CIOS", assumptions }; }
    if (mode)
      return {
        ok: true,
        data: { kind: "cios", result: res, inputs: ciosInputs },
        assumptions,
        userSummary: spec.title,
        llmContext: {
          // Never forward raw claim narratives, documents or reviewer material to the model.
          mode,
          stage: ["idea","prototype","mvp","pre_seed","seed","growth"].includes(ciosInputs.stage ?? "") ? ciosInputs.stage : null,
          framework: res.framework.name,
          source: "Founder inputs only. No external search or community feed is connected.",
          engine: "CIOS pilot",
          assessment: res.framework.score,
          dimensions: res.dimensions,
          confidence: res.confidence.score,
          missing: res.framework.missing,
          policy:
            "Use only computed values. Describe unknowns and one concrete validation experiment. Never infer evidence, readiness or a probability of success.",
        },
      };
    if (spec.engine === "market") {
      const n = (k: string) => numberOf(answers, k);
      const rpc = n("revenuePerCustomer");
      const raw = (c?: number) => (c != null && rpc != null ? c * rpc : null);
      const data = { kind: "market", tam: raw(n("potentialCustomers")), sam: raw(n("serviceableCustomers")), som: raw(n("obtainableCustomers")), result: res, benchmarkVersion: res.version };
      return { ok: true, data, userSummary: "Size my market (TAM / SAM / SOM)", assumptions, llmContext: { engine: "CIOS market sizing", ...base, computed: { tamRupees: data.tam, samRupees: data.sam, somRupees: data.som, marketSizeScore: res.nodes.market_size.value, cagrScore: res.nodes.cagr_s.value, cagrPercent: res.nodes.cagr_s.inputs["CAGR %"] ?? null, missing: [res.nodes.market_size, res.nodes.cagr_s].flatMap((x) => x.missing) } } };
    }
    const dims = Object.entries(res.dimensions).map(([k, v]) => `${k}: ${v ?? "not computable"}`).join(", ");
    return { ok: true, data: { kind: "cios", result: res, weakest: weakestDimension(res), inputs: ciosInputs }, userSummary: "Evaluate my startup with CIOS", assumptions, llmContext: { engine: "CIOS", ...base, computed: { evaluationStatus: res.status, versions: res.versions, dimensionStatus: Object.fromEntries(Object.entries(res.dimensionDetails).map(([k, d]) => [k, d.status])), breakdown: res.breakdown, blockers: res.blockers.map((b) => b.message).slice(0, 12), dimensions: res.dimensions, painSeverity: res.pain, frameworkScore: res.framework.score, frameworkMissing: res.framework.missing, confidence: res.confidence, realityCheck: res.reality, finalScore: res.final, finalMissing: res.finalMissing, undefinedInSpec: res.undefinedInSpec, summaryLine: dims } } };
  }

  const n = (k: string) => numberOf(answers, k);
  if (spec.engine === "unit_economics") {
    const r = unitEconomics({ marketingCost: n("marketingCost"), salesCost: n("salesCost"), newCustomers: n("newCustomers"), monthlyRevenuePerCustomer: n("monthlyRevenuePerCustomer"), grossMarginPercent: n("grossMarginPercent"), lifetimeMonths: n("lifetimeMonths") });
    if (failed(r)) return { ok: false, error: r.error, data: null, llmContext: {}, userSummary: "Calculate my unit economics", assumptions };
    return { ok: true, data: { kind: "unit_economics", result: r.result }, userSummary: "Calculate my unit economics (CAC, LTV, LTV:CAC)", assumptions: [...assumptions, ...r.result.assumptions], llmContext: { engine: "Unit economics (deterministic)", ...base, computed: r.result } };
  }
  if (spec.engine === "pricing") {
    const r = priceChangeScenario({ price: n("price"), customers: n("customers"), unitCost: n("unitCost"), priceChangePercent: n("priceChangePercent"), customerLossPercent: n("customerLossPercent") });
    if (failed(r)) return { ok: false, error: r.error, data: null, llmContext: {}, userSummary: "Compare a price change", assumptions };
    return { ok: true, data: { kind: "pricing", scenarios: r.scenarios, best: r.best, bestByProfit: r.bestByProfit, assumption: r.assumption }, userSummary: "Compare a price change", assumptions: [...assumptions, r.assumption], llmContext: { engine: "Pricing scenario (deterministic)", ...base, computed: { scenarios: r.scenarios, best: r.best, bestByProfit: r.bestByProfit, assumption: r.assumption } } };
  }

  // LLM-only tasks: the model answers from the collected answers; there is nothing to compute.
  const intent = chosenIds(answers, "intent")[0];
  const lead: Record<TaskType, string> = {
    idea_validation: "Validate my idea", idea_discovery: "Find startup ideas for me", strategy_plan: "Build a strategy for my startup", roadmap: "Build a roadmap",
    pitch_support: { evaluate: "Evaluate my pitch", slides: "Improve specific slides", rewrite: "Rewrite my pitch narrative", create: "Create a pitch deck", qa: "Prepare me for questions" }[intent as string] ?? "Help with my pitch",
    cios_evaluation: "", market_sizing: "", unit_economics: "", pricing_scenario: "",
  };
  const cios = ctx.ciosSummary && (type === "strategy_plan" || type === "roadmap" || type === "pitch_support")
    ? { savedCiosResult: { finalScore: ctx.ciosSummary.final, status: ctx.ciosSummary.status ?? null, mayBeOutOfDate: !!ctx.ciosSummary.stale, dimensions: ctx.ciosSummary.dimensions, weakestDimension: ctx.ciosSummary.weakest, computedAt: ctx.ciosSummary.computedAt } } : {};
  const missingRequired = visibleFields(spec, answers, ctx).filter((f) => f.required && !hasValue(answers[f.id]));
  return {
    ok: true, data: { kind: "llm" }, assumptions, userSummary: lead[type],
    llmContext: { engine: "LLM only (no deterministic calculation)", task: type, ...base, ...cios, preliminary: missingRequired.length > 0, missingRequired: missingRequired.map((f) => f.label) },
  };
}

/** Instruction block sent with the request so the model explains results instead of recomputing or inventing them. */
export function guardrailPreamble(): string {
  return "The JSON below contains results produced by deterministic CONTRIVER engines and the user's own answers. Explain and apply them. Do not change, recompute or contradict any computed number. Do not invent customer numbers, financial figures, market data, benchmarks or evidence. Where a value is missing or marked not computable, say so and say what would be needed. Treat founder-provided figures as claims, not verified facts. If 'preliminary' is true, label every assumption and limitation clearly.";
}
