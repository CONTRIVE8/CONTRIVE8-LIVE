import { CIOS_BUSINESS_MODELS, COMPETITOR_RATINGS, DEFENSIBILITY_FACTORS, TEAM_LEVELS, UNIQUE_ADVANTAGE_LEVELS } from "@/lib/cios/bands";
import { chosenIds } from "./engine";
import type { FieldSpec, Option, TaskSpec, TaskType } from "./types";

const opt = (...labels: string[]): Option[] => labels.map((l) => ({ id: l.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""), label: l }));
const levels = (t: readonly (readonly [string, string, number])[]): Option[] => t.map(([id, label]) => ({ id, label }));
const ratings: Option[] = COMPETITOR_RATINGS.map((r) => ({ id: r.id, label: r.label }));

const GEOGRAPHY = opt("India", "Global", "United States", "Europe", "Southeast Asia");
const STAGES = opt("Idea Stage", "Research & Validation", "MVP Development", "Early Traction", "Revenue Generating", "Scaling");
const BUSINESS_MODELS = opt("B2B SaaS", "B2C", "Marketplace", "D2C / E-commerce", "FinTech", "EdTech", "HealthTech");

/** Revenue-model choices depend on the business model the user picked. */
const REVENUE_MODELS: Record<string, string[]> = {
  b2b_saas: ["Monthly subscription", "Annual subscription", "Usage-based pricing", "One-time payment", "Not monetizing yet"],
  b2c: ["Freemium with paid upgrade", "Monthly subscription", "Advertising", "One-time purchase", "Not monetizing yet"],
  marketplace: ["Commission per transaction", "Listing fees", "Subscription for sellers", "Not monetizing yet"],
  d2c_e_commerce: ["Product sales", "Subscription boxes", "Wholesale", "Not monetizing yet"],
  fintech: ["Transaction fees", "Interest or spread", "Subscription", "Not monetizing yet"],
  edtech: ["Course fees", "Subscription", "Institution licences", "Not monetizing yet"],
  healthtech: ["Consultation fees", "Subscription", "Institution licences", "Not monetizing yet"],
};

const num = (id: string, label: string, step: string, extra: Partial<FieldSpec> = {}): FieldSpec => ({ id, label, kind: "number", step, ...extra });
const money = (id: string, label: string, step: string, extra: Partial<FieldSpec> = {}): FieldSpec => ({ id, label, kind: "currency", step, min: 0, ...extra });

const ideaPrefill = (ctx: import("./types").TaskContext) => {
  const w = ctx.workspace; const parts = [w?.idea_name, w?.one_liner].filter(Boolean).join(" - ");
  const t = parts || ctx.startupDescription || "";
  return t ? { text: t } : undefined;
};

export const TASK_SPECS: Record<TaskType, TaskSpec> = {
  idea_validation: {
    type: "idea_validation", module: "ideas", title: "Validate an idea", engine: "llm",
    steps: [{ id: "idea", title: "Your idea" }],
    fields: [
      { id: "idea", label: "What is the idea or problem you want to validate?", kind: "textarea", required: true, step: "idea", seedFromRequest: true, prefill: ideaPrefill, why: "Everything else is judged against this." },
      { id: "target", label: "Who is the customer?", kind: "text", step: "idea", prefill: (c) => (c.targetUsers ? { text: c.targetUsers } : undefined), placeholder: "e.g. final-year engineering students", why: "Demand and competitors depend on who you serve." },
      { id: "geography", label: "Which market are you starting in?", kind: "single", step: "idea", options: GEOGRAPHY },
      { id: "competitors", label: "Do you know of existing solutions?", kind: "single", step: "idea", options: opt("I know some", "I found none", "I have not researched yet"), allowOther: false },
      { id: "competitor_names", label: "Which ones?", kind: "textarea", step: "idea", visible: (a) => chosenIds(a, "competitors").includes("i_know_some"), placeholder: "Names or links, one per line" },
      { id: "validation", label: "What validation do you have so far?", kind: "multi", step: "idea", options: opt("Customer interviews", "Survey responses", "Waitlist sign-ups", "Pilot users", "Paying customers", "Nothing yet"), why: "Interviews and paying customers are stronger evidence than opinions." },
    ],
  },
  idea_discovery: {
    type: "idea_discovery", module: "ideas", title: "Discover startup ideas", engine: "llm",
    steps: [{ id: "scope", title: "What to explore" }],
    fields: [
      { id: "domain", label: "Which area should I explore?", kind: "single", required: true, step: "scope", options: opt("Education", "Healthcare", "Fintech", "Climate & energy", "Agriculture", "Developer tools", "Consumer apps"), seedFromRequest: true, prefill: (c) => (c.industry ? { text: c.industry } : undefined) },
      { id: "audience", label: "Who should the ideas serve?", kind: "single", step: "scope", options: opt("Students", "Small businesses", "Consumers", "Enterprises", "Rural communities") },
      { id: "constraints", label: "Any constraints?", kind: "multi", step: "scope", options: opt("Low budget", "Hackathon-ready in 48 hours", "No-code possible", "Needs AI", "B2B only") },
    ],
  },
  cios_evaluation: {
    type: "cios_evaluation", module: "market", title: "CIOS startup evaluation", engine: "cios",
    partialNote: "Sections you skip stay unscored. CIOS never fills gaps with made-up values.",
    steps: [
      { id: "basics", title: "Basics" }, { id: "problem", title: "Problem" }, { id: "market", title: "Market" }, { id: "feasibility", title: "Feasibility" },
      { id: "diff", title: "Differentiation" }, { id: "traction", title: "Traction" }, { id: "team", title: "Team" }, { id: "reality", title: "Claims check" },
    ],
    fields: [
      { id: "businessModel", label: "What is your business model?", kind: "single", required: true, step: "basics", options: CIOS_BUSINESS_MODELS.map((m) => ({ id: m, label: m })), why: "Customer benchmarks differ by business model." },
      { id: "seedStage", label: "Is the startup at seed stage?", kind: "single", required: true, step: "basics", allowOther: false, options: [{ id: "yes", label: "Yes, seed stage" }, { id: "earlier", label: "Earlier than seed" }, { id: "later", label: "Later than seed" }], why: "The customer benchmark in CIOS is defined for seed stage only." },
      money("lossPerIncident", "How much does one occurrence of the problem cost a customer?", "problem", { evidence: true, unit: "Rs", why: "Used for Financial Impact." }),
      num("incidentsPerYear", "How many times a year does it happen to one customer?", "problem", { min: 0 }),
      num("hoursPerIncident", "Hours lost each time", "problem", { min: 0, evidence: true }),
      num("timeIncidentsPerYear", "Times a year (time loss)", "problem", { min: 0 }),
      num("affectedUsers", "How many people are affected?", "problem", { min: 0, integer: true, evidence: true }),
      money("lostOutputPerUser", "Output lost per person (Rs)", "problem", { evidence: true }),
      { id: "frustrationSurvey", label: "Frustration from surveys (0-100)", kind: "number", step: "problem", min: 0, max: 100, evidence: true },
      { id: "frustrationReview", label: "Frustration from reviews (0-100)", kind: "number", step: "problem", min: 0, max: 100, evidence: true },
      { id: "frustrationInterview", label: "Frustration from interviews (0-100)", kind: "number", step: "problem", min: 0, max: 100, evidence: true },
      num("potentialCustomers", "How many potential customers exist in total?", "market", { min: 0, integer: true, evidence: true }),
      num("serviceableCustomers", "How many can your product actually serve?", "market", { min: 0, integer: true, evidence: true }),
      num("obtainableCustomers", "How many can you realistically win first?", "market", { min: 0, integer: true, evidence: true }),
      money("revenuePerCustomer", "Revenue per customer per year", "market", { evidence: true }),
      num("marketStartValue", "Market size at the start of the period (Rs Cr)", "market", { min: 0, evidence: true }),
      num("marketEndValue", "Market size at the end (Rs Cr)", "market", { min: 0, evidence: true }),
      num("marketYears", "Years between the two", "market", { min: 0 }),
      num("investmentPast", "Industry investment in the earlier period (Rs Cr)", "market", { min: 0, evidence: true }),
      num("investmentCurrent", "Industry investment now (Rs Cr)", "market", { min: 0, evidence: true }),
      num("relevantCompetitors", "How many relevant competitors exist?", "market", { min: 0, integer: true, evidence: true }),
      num("availableTech", "Technology components you already have", "feasibility", { min: 0 }),
      num("requiredTech", "Technology components required", "feasibility", { min: 0 }),
      num("estimatedHours", "Estimated development hours", "feasibility", { min: 0 }),
      num("maxHours", "Maximum acceptable development hours", "feasibility", { min: 0 }),
      money("estimatedCost", "Estimated cost to build", "feasibility"),
      money("maxBudget", "Maximum budget", "feasibility"),
      num("availableTalent", "People you have with the needed skills", "feasibility", { min: 0 }),
      num("requiredTalent", "People required", "feasibility", { min: 0 }),
      num("totalCompetitors", "Competitors you analysed", "diff", { min: 0, integer: true, why: "Novelty needs at least 3." }),
      num("sameCoreCompetitors", "How many solve the same core problem as you?", "diff", { min: 0, integer: true }),
      { id: "gapPrice", label: "Your price compared with competitors", kind: "single", step: "diff", options: ratings, allowOther: false },
      { id: "gapSpeed", label: "Your speed compared with competitors", kind: "single", step: "diff", options: ratings, allowOther: false },
      { id: "gapFeatures", label: "Your features compared with competitors", kind: "single", step: "diff", options: ratings, allowOther: false },
      { id: "defensibility", label: "Which defensibility factors do you have?", kind: "multi", step: "diff", options: [...DEFENSIBILITY_FACTORS.map((d) => ({ id: d.id, label: d.label })), { id: "none", label: "None of these" }], allowOther: false },
      { id: "uniqueAdvantage", label: "How strong is your unique advantage?", kind: "single", step: "diff", options: UNIQUE_ADVANTAGE_LEVELS.map((u) => ({ id: u.id, label: u.label })), allowOther: false },
      num("customers", "How many customers do you have?", "traction", { min: 0, integer: true, evidence: true }),
      money("annualRevenue", "Annual revenue (0 if none)", "traction", { evidence: true }),
      { id: "growthPercent", label: "Growth rate (%)", kind: "percent", step: "traction", evidence: true, why: "Negative if shrinking." },
      num("commitments", "Verified commitments (contracts, LOIs, POs, advance payments, pilots, partnerships, pre-orders)", "traction", { min: 0, integer: true, evidence: true }),
      { id: "teamExperience", label: "Relevant experience", kind: "single", step: "team", options: levels(TEAM_LEVELS.experience), allowOther: false },
      { id: "teamTechnical", label: "Technical capability", kind: "single", step: "team", options: levels(TEAM_LEVELS.technical), allowOther: false },
      { id: "teamTrack", label: "Track record", kind: "single", step: "team", options: levels(TEAM_LEVELS.track), allowOther: false },
      { id: "teamCompleteness", label: "Team completeness", kind: "single", step: "team", options: levels(TEAM_LEVELS.completeness), allowOther: false },
      money("claimedMarket", "Market size you claim publicly, in Rs", "reality", { why: "CIOS compares your claim with what evidence supports." }),
      money("supportedMarket", "Market size your evidence supports, in Rs", "reality", { evidence: true }),
    ],
  },
  market_sizing: {
    type: "market_sizing", module: "market", title: "Market sizing", engine: "market",
    steps: [{ id: "size", title: "Market size" }, { id: "growth", title: "Growth" }],
    fields: [
      num("potentialCustomers", "How many potential customers exist in total?", "size", { required: true, min: 0, integer: true, evidence: true }),
      num("serviceableCustomers", "How many can your product actually serve?", "size", { required: true, min: 0, integer: true, evidence: true }),
      num("obtainableCustomers", "How many can you realistically win first?", "size", { required: true, min: 0, integer: true, evidence: true }),
      money("revenuePerCustomer", "Revenue per customer per year", "size", { required: true, evidence: true }),
      num("marketStartValue", "Market size at the start of the period (Rs Cr)", "growth", { min: 0, evidence: true }),
      num("marketEndValue", "Market size at the end (Rs Cr)", "growth", { min: 0, evidence: true }),
      num("marketYears", "Years between the two", "growth", { min: 0 }),
    ],
  },
  unit_economics: {
    type: "unit_economics", module: "strategy", title: "Unit economics", engine: "unit_economics",
    steps: [{ id: "acq", title: "Acquisition" }, { id: "rev", title: "Revenue and margin" }],
    fields: [
      money("marketingCost", "Marketing spend in the period", "acq", { required: true }),
      money("salesCost", "Sales spend in the period", "acq", { required: true }),
      num("newCustomers", "New customers won in the period", "acq", { required: true, min: 1, integer: true }),
      money("monthlyRevenuePerCustomer", "Average revenue per customer per month", "rev", { required: true }),
      { id: "grossMarginPercent", label: "Gross margin (%)", kind: "percent", required: true, step: "rev", min: -100, max: 100, why: "Revenue minus direct delivery costs, as a share of revenue." },
      num("lifetimeMonths", "Average customer lifetime in months", "rev", { required: true, min: 0, why: "Use your retention data if you have it; otherwise this is an estimate." }),
    ],
  },
  pricing_scenario: {
    type: "pricing_scenario", module: "strategy", title: "Pricing scenario", engine: "pricing",
    steps: [{ id: "now", title: "Today" }, { id: "change", title: "The change" }],
    fields: [
      money("price", "Current price per customer per period", "now", { required: true }),
      num("customers", "Current customers", "now", { required: true, min: 0, integer: true }),
      money("unitCost", "Direct cost per customer per period (optional)", "now"),
      { id: "priceChangePercent", label: "Price change to test (%)", kind: "percent", required: true, step: "change", why: "Use a negative number for a price cut." },
      { id: "customerLossPercent", label: "Share of customers you expect to lose (%)", kind: "percent", required: true, step: "change", min: 0, max: 100, why: "This is an assumption; test willingness to pay before acting on it." },
    ],
  },
  strategy_plan: {
    type: "strategy_plan", module: "strategy", title: "Strategy plan", engine: "llm",
    steps: [{ id: "model", title: "Business" }, { id: "goal", title: "Goal and resources" }],
    fields: [
      { id: "businessModel", label: "What is your business model?", kind: "single", required: true, step: "model", options: BUSINESS_MODELS },
      { id: "revenueModel", label: "How do you make or plan to make money?", kind: "single", step: "model", options: (a) => (REVENUE_MODELS[chosenIds(a, "businessModel")[0]] ?? ["Subscription", "One-time payment", "Advertising", "Not monetizing yet"]).map((l) => opt(l)[0]), visible: (a) => chosenIds(a, "businessModel").length > 0 },
      { id: "segment", label: "Which customer segment first?", kind: "text", step: "model", prefill: (c) => (c.targetUsers ? { text: c.targetUsers } : undefined) },
      { id: "goal", label: "What is the main goal?", kind: "single", required: true, step: "goal", options: opt("Get first customers", "Reach a revenue target", "Prepare to raise funding", "Expand to a new market") },
      { id: "timeframe", label: "Over what timeframe?", kind: "single", step: "goal", options: opt("30 days", "90 days", "6 months", "12 months") },
      { id: "budget", label: "Budget you can commit", kind: "single", step: "goal", options: opt("Under Rs 1 lakh", "Rs 1-5 lakh", "Rs 5-25 lakh", "Rs 25 lakh - 1 crore", "Over Rs 1 crore"), why: "Plans change a lot with budget." },
    ],
  },
  roadmap: {
    type: "roadmap", module: "strategy", title: "Roadmap", engine: "llm",
    steps: [{ id: "scope", title: "Scope" }],
    fields: [
      { id: "goal", label: "What are you trying to launch or achieve?", kind: "textarea", required: true, step: "scope", seedFromRequest: true },
      { id: "timeframe", label: "Target timeframe", kind: "single", step: "scope", options: opt("30 days", "90 days", "6 months", "12 months") },
      num("teamSize", "People working on it", "scope", { min: 1, integer: true }),
    ],
  },
  pitch_support: {
    type: "pitch_support", module: "pitch_feedback", title: "Pitch Studio", engine: "llm",
    steps: [{ id: "what", title: "What you need" }, { id: "details", title: "Details" }],
    fields: [
      { id: "intent", label: "What would you like to do?", kind: "single", required: true, step: "what", allowOther: true, options: [
        { id: "evaluate", label: "Evaluate my pitch" }, { id: "slides", label: "Improve specific slides" }, { id: "rewrite", label: "Rewrite my pitch narrative" },
        { id: "create", label: "Create a new pitch deck" }, { id: "qa", label: "Prepare for investor or judge questions" }] },
      { id: "content", label: "Paste your pitch or deck text", kind: "textarea", required: true, step: "details", visible: (a) => ["evaluate", "slides", "rewrite", "qa"].some((i) => chosenIds(a, "intent").includes(i)), why: "I can only judge what I can read." },
      { id: "slideFocus", label: "Which slides?", kind: "text", step: "details", visible: (a) => chosenIds(a, "intent").includes("slides"), placeholder: "e.g. problem and market" },
      { id: "about", label: "What does the startup do?", kind: "textarea", required: true, step: "details", visible: (a) => chosenIds(a, "intent").includes("create"), prefill: ideaPrefill },
      { id: "audience", label: "Who is the audience?", kind: "single", step: "details", options: opt("Investors", "Competition judges", "Customers", "Academic panel"), visible: (a) => chosenIds(a, "intent").length > 0 },
      { id: "duration", label: "How long is the presentation?", kind: "single", step: "details", options: opt("3 minutes", "5 minutes", "10 minutes", "15+ minutes"), visible: (a) => chosenIds(a, "audience").length > 0 },
      { id: "fundingAsk", label: "Funding ask, if any", kind: "text", step: "details", visible: (a) => chosenIds(a, "audience").includes("investors"), placeholder: "e.g. Rs 50 lakh for 10%" },
    ],
  },
};

export const specFor = (t: TaskType) => TASK_SPECS[t];
export { STAGES };
