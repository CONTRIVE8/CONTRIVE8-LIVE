import { founderPortfolio } from "../cios/pilotEvidence";
import { founderProfiles } from "../cios/frameworks";
import { frequency, demandProfiles, type PilotInputs } from "../cios/pilot";
import { TASK_SPECS } from "./specs";
import { hasValue, visibleFields } from "./engine";
import type { AnswerMap, FieldSpec, TaskSpec, TaskType } from "./types";
import type { CiosInputs } from "../cios/engine";

export const pilotModes = ["Quick Check", "Standard", "Advanced"] as const;
export type PilotMode = (typeof pilotModes)[number];
export const pilotRequest = (mode: PilotMode) => "CIOS 2.0 pilot · " + mode;
export const modeFor = (request: string) => pilotModes.find((m) => pilotRequest(m) === request);
const choice = (id: string, label: string, step: string, values: string[], required = false): FieldSpec => ({
  id,
  label,
  step,
  kind: "single",
  required,
  allowOther: false,
  options: values.map((id) => ({ id, label: id.replace(/([A-Z])/g, " $1").replace(/_/g, " ") })),
});
const text = (id: string, label: string, step = "basics"): FieldSpec => ({ id, label, step, kind: "text" });
const selected = (a: AnswerMap, id: string) => a[id]?.optionIds?.[0];
const pre = (a: AnswerMap) => ["idea", "prototype"].includes(selected(a, "stage") ?? "");
const groups = {
  search: ["volumePercentile", "growthPercentile", "recent", "previous", "commercial", "total", "mean", "deviation"],
  community: ["problems", "reviewed", "requests", "unresolved", "assessable", "contributorPercentile"],
  adoption: [
    "interviewed",
    "pilots",
    "completedTasks",
    "attemptedTasks",
    "registered",
    "active",
    "paying",
    "activated",
    "eligible",
    "retained",
    "starting",
    "lost",
    "trialUsers",
    "newPaying",
    "previousMRR",
    "currentMRR",
  ],
};
const hints: Record<string, string> = {
  recent: "Mean search volume in the latest three months",
  previous: "Mean search volume in the same months last year",
  commercial: "Searches showing purchase intent",
  total: "All relevant searches",
  mean: "Mean monthly search volume",
  deviation: "Standard deviation of monthly volume",
  problems: "Discussions reporting this problem",
  reviewed: "Relevant discussions reviewed",
  requests: "Requests for a solution",
  assessable: "Cases with a known outcome",
  eligible: "Eligible new users",
  starting: "Customers at the start of the period",
  newPaying: "New paying customers from trials",
  lost: "Starting customers lost",
};
export function pilotSpec(mode: PilotMode): TaskSpec {
  const base = TASK_SPECS.cios_evaluation;
  const fields: FieldSpec[] = [
    {
      ...choice("framework", "What decision are you making?", "basics", [], true),
      options: founderProfiles.map((f) => ({ id: f.id, label: f.name, hint: f.purpose })),
    },
    choice("stage", "Where are you today?", "basics", ["idea", "prototype", "mvp", "pre_seed", "seed", "growth"], true),
    text("problemStory", "What happened the last time someone faced this problem?"),
    text("customer", "Who chooses your solution?"),
    text("beneficiary", "Who benefits from it?"),
    text("payer", "Who pays for it?"),
    {
      ...text("proof", "What have you observed so far?"),
      why: "Separate direct observations from assumptions. You can skip anything unknown.",
    },
  ];
  if (mode === "Quick Check") {
    fields.forEach((field, i) => {
      field.step = "quick" + i;
    });
    return {
      ...base,
      title: pilotRequest(mode),
      fields,
      steps: fields.map((f, i) => ({ id: f.step, title: "Question " + (i + 1) })),
    };
  }
  {
    for (const f of base.fields) {
      if (["seedStage", "relevantCompetitors", "uniqueAdvantage", "teamExperience", "teamTrack"].includes(f.id)) continue;
      fields.push(
        f.step === "traction"
          ? { ...f, visible: (a) => selected(a, "stage") === "seed" && selected(a, "framework") !== "idea_validation" }
          : f,
      );
    }
    fields.push(
      choice("distinctLosses", "Are money, time and productivity losses separate?", "problem", ["yes", "no"]),
      choice("frequency", "How often does it happen?", "problem", Object.keys(frequency)),
      {
        ...choice("criticality", "How critical is the affected work?", "problem", []),
        options: [
          "Minor inconvenience",
          "Operational difficulty",
          "Meaningful disruption",
          "Critical workflow affected",
          "Essential operations stop",
        ].map((label, i) => ({ id: String((i + 1) * 20), label })),
      },
      text("marketBasis", "Describe the acquisition channel, segment and annual horizon", "market"),
      choice("profile", "Select the demand profile before entering signals", "market", Object.keys(demandProfiles), true),
      { id: "reachable", kind: "number", label: "Reachable prospects", integer: true, min: 0, step: "market" },
      { id: "conversionPercent", kind: "percent", label: "Expected conversion (%)", min: 0, max: 100, step: "market" },
      text("comparisonBasis", "Which comparable alternatives did customers actually use? Cite the source.", "diff"),
      text("complexity", "Which technical risks are unresolved?", "feasibility"),
      text("operationalDependencies", "Which operational dependencies remain?", "feasibility"),
      text("regulatoryDependencies", "Which approvals are required?", "feasibility"),
      text("delivery", "What has the team shipped, and who tested it?", "team"),
      ...founderProfiles.map((f, i) => ({
        ...text(
          "criterion" + i,
          [
            "How do customers work around this today?",
            "Which prototype task can judges test before the deadline?",
            "What is the next milestone and who owns it?",
          ][i],
          "problem",
        ),
        why: f.purpose + " Include " + f.requiredInputs.join(" and ") + ".",
        visible: (a: AnswerMap) => selected(a, "framework") === f.id,
      })),
    );
    for (const [group, keys] of Object.entries(groups)) {
      if (group !== "adoption")
        fields.push(text(group + "Reference", "Name the matched " + group + " peer group, region, dates and source", group));
      for (const key of keys)
        fields.push({
          id: key,
          step: group,
          kind: "number",
          min: 0,
          max: key.endsWith("Percentile") ? 100 : undefined,
          integer: !/Percentile|MRR|mean|deviation|recent|previous/.test(key),
          evidence: true,
          label: hints[key] ?? key.replace(/([A-Z][a-z])/g, " $1"),
          visible: (a) => group !== "adoption" || !pre(a) || keys.indexOf(key) < 4,
        });
    }

    fields.push(
      choice("scope", "Do geography, dates, customer segment, market definition and units match?", "reality", [
        "matched",
        "different",
        "unknown",
      ]),
      { id: "rangeLow", label: "Documented lower estimate (Rs)", kind: "number", min: 0, step: "reality" },
      { id: "rangeHigh", label: "Documented upper estimate (Rs)", kind: "number", min: 0, step: "reality" },
      text("portfolio", "Evidence records", "review"),
      text("experiments", "Which experiments have you completed and what changed?", "review"),
    );
    if (mode === "Advanced")
      fields.push(
        text("assumptions", "Document financial assumptions and dates", "review"),
        text("mentorQuestions", "Which claims need mentor review?", "review"),
      );
  }
  const order = [
    "basics",
    "problem",
    "market",
    "search",
    "community",
    "adoption",
    "feasibility",
    "diff",
    "traction",
    "team",
    "reality",
    "review",
  ];
  const steps = order
    .filter((step) => fields.some((f) => f.step === step))
    .map((id) => base.steps.find((s) => s.id === id) ?? { id, title: id[0].toUpperCase() + id.slice(1) });
  return { ...base, title: pilotRequest(mode), fields, steps };
}
export function taskSpec(type: TaskType, request: string) {
  const mode = modeFor(request);
  return type === "cios_evaluation" && mode ? pilotSpec(mode) : TASK_SPECS[type];
}
export function pilotAnswers(spec: TaskSpec, raw: AnswerMap): CiosInputs {
  const a = Object.fromEntries(
    visibleFields(spec, raw, {})
      .filter((f) => hasValue(raw[f.id]) && raw[f.id].source === "user")
      .map((f) => [f.id, raw[f.id]]),
  );
  const group = (name: keyof typeof groups) => Object.fromEntries(groups[name].map((k) => [k, a[k]?.number]));
  const portfolio = founderPortfolio(a.portfolio?.portfolio);
  portfolio.scope = selected(a, "scope") as typeof portfolio.scope;
  portfolio.experiments = a.experiments?.text;
  if (a.rangeLow && a.rangeHigh) portfolio.range = [a.rangeLow.number!, a.rangeHigh.number!];
  const pilot: PilotInputs = {
    mode: modeFor(spec.title),
    portfolio,
    criticality: a.criticality ? Number(selected(a, "criticality")) : undefined,
    frequency: selected(a, "frequency") as PilotInputs["frequency"],
    profile: selected(a, "profile") as PilotInputs["profile"],
    distinctLosses: selected(a, "distinctLosses") === "yes",
    marketBasis: a.marketBasis?.text,
    reachable: a.reachable?.number,
    conversionPercent: a.conversionPercent?.number,
    comparisonBasis: a.comparisonBasis?.text,
    complexity: a.complexity?.text,
    operationalDependencies: a.operationalDependencies?.text,
    regulatoryDependencies: a.regulatoryDependencies?.text,
    search: { ...group("search"), peerReference: a.searchReference?.text },
    community: { ...group("community"), peerReference: a.communityReference?.text },
    adoption: group("adoption"),
    validationEvidence: a.validationEvidence?.text?.split(","),
    tractionEvidence: a.tractionEvidence?.text?.split(","),
  };
  if (portfolio.items.length) {
    pilot.validationEvidence = portfolio.items.filter((i) => i.provenance !== "AI-inferred" && i.dimension === "market").map((i) => i.id);
    pilot.tractionEvidence = portfolio.items.filter((i) => i.provenance !== "AI-inferred" && i.dimension === "traction").map((i) => i.id);
  }
  return { pilot, stage: selected(a, "stage"), framework: selected(a, "framework") };
}

// Only verbatim, non-numeric excerpts may be suggested. Never let model output become a score or a review.
export function extractSuggestions(raw: string, story: string, answers: AnswerMap) {
  const out: Record<string, string> = {};
  try {
    const obj = JSON.parse(
      raw
        .trim()
        .replace(/^\x60{3}(json)?/, "")
        .replace(/\x60{3}$/, ""),
    );
    for (const key of ["customer", "payer", "beneficiary"]) {
      const value = obj?.[key];
      if (!hasValue(answers[key]) && typeof value === "string" && value.trim() && value.length <= 200 && story.includes(value))
        out[key] = value;
    }
  } catch {
    return out;
  }
  return out;
}
