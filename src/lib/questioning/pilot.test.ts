import { it, expect } from "vitest";
import { pilotFrameworks, validateFramework, founderProfiles } from "../cios/frameworks";
import { evaluateCios } from "../cios/engine";
import { pilotSpec, pilotAnswers } from "./pilot";
import { visibleFields } from "./engine";
it("recalculates the five roadmap totals, skipping omitted dimensions", () => {
  const scores = { problem: 82, market: 74, feasibility: 65, differentiation: 54, traction: 48, team: 76 };
  expect(founderProfiles).toHaveLength(3);
  pilotFrameworks.forEach((f, i) => {
    expect(validateFramework(f)).toEqual([]);
    const r = evaluateCios({ framework: f.id }, { pilot: true, approvedDecisionIds: [] });
    expect(r.framework.contributions.reduce((s, c) => s + c.weight * scores[c.dimension], 0)).toBeCloseTo(
      [70.7, 66.8, 67.45, 69.1, 69.55][i],
    );
    expect(r.framework.contributions.every((c) => c.weight > 0)).toBe(true);
  });
});
it("asks seven quick questions, prunes inapplicable answers and separates advanced", () => {
  expect(pilotSpec("Quick Check").fields).toHaveLength(7);
  const s = pilotSpec("Standard");
  const a = { stage: { source: "user" as const, optionIds: ["idea"] }, activated: { source: "user" as const, number: 45 } };
  expect(pilotAnswers(s, a).pilot?.adoption?.activated).toBeUndefined();
  expect(visibleFields(s, a, {}).some((f) => f.id === "customers")).toBe(false);
  expect(pilotSpec("Advanced").fields.length).toBeGreaterThan(s.fields.length);
  expect(new Set(s.fields.map((f) => f.id)).size).toBe(s.fields.length);
});
import { runTask } from "./run";
import { extractSuggestions, pilotRequest } from "./pilot";
it("accepts only confirmed role excerpts and keeps the quick result preliminary", () => {
  expect(extractSuggestions('{"customer":"teams","payer":"fake","score":90}', "teams need help", {})).toEqual({
    customer: "teams",
  });
  expect(extractSuggestions("bad", "", {})).toEqual({});
  const result = runTask(
    "cios_evaluation",
    {
      framework: { source: "user", optionIds: ["idea_validation"] },
      stage: { source: "user", optionIds: ["idea"] },
      customers: { source: "request", number: 500 },
    },
    {},
    pilotRequest("Quick Check"),
  );
  expect(result.data).toMatchObject({ kind: "cios", result: { final: null, framework: { id: "idea_validation", score: null } } });
  expect(result.data.inputs).not.toHaveProperty("customers");
});
import { snapshotPayload, verifyReproducible, compareEvaluations, type EvalRecord } from "../cios/snapshot";
import type { CiosInputs, CiosResult } from "../cios/engine";
it("saves and replays an immutable pilot without an adjusted score and refuses cross-version comparisons", () => {
  const task = runTask("cios_evaluation", {}, {}, pilotRequest("Quick Check"));
  const inputs = task.data.inputs as CiosInputs,
    result = task.data.result as CiosResult;
  const row = snapshotPayload({
    inputs,
    result,
    userId: "u",
    workspaceId: null,
    taskId: "t",
    supersedesId: null,
  }) as unknown as EvalRecord;
  expect(row.final_score).toBeNull();
  expect(verifyReproducible(inputs, result).state).toBe("reproduced");
  expect(compareEvaluations(row, { ...row, framework_version: "future" }).comparable).toBe(false);
});
import { STRONG } from "../cios/fixtures";
import { reviewTerms } from "../cios/pilot";
import type { AnswerMap } from "./types";
import { mergeReview, type Observation, type ReviewRecord } from "../cios/pilotEvidence";
it("takes an MVP from founder measurements to a separately reviewed assessment", () => {
  const answers: AnswerMap = {};
  for (const [key, v] of Object.entries(STRONG)) if (typeof v === "number") answers[key] = { source: "user", number: v };
  for (const [key, number] of Object.entries({
    lossPerIncident: 100,
    incidentsPerYear: 20,
    hoursPerIncident: 3,
    timeIncidentsPerYear: 10,
    affectedUsers: 10,
    lostOutputPerUser: 500,
    reachable: 50000,
    conversionPercent: 20,
    volumePercentile: 60,
    growthPercentile: 60,
    previous: 40,
    recent: 50,
    commercial: 40,
    total: 100,
    mean: 10,
    deviation: 2,
    problems: 60,
    reviewed: 100,
    requests: 30,
    unresolved: 20,
    assessable: 50,
    contributorPercentile: 60,
    activated: 4,
    eligible: 10,
    retained: 3,
    starting: 5,
  }))
    answers[key] = { source: "user", number };
  for (const [key, id] of Object.entries({
    stage: "mvp",
    framework: "startup_execution",
    businessModel: "B2B SaaS",
    criticality: "80",
    frequency: "weekly",
    profile: "mvp",
    distinctLosses: "yes",
    teamTechnical: "strong",
    teamCompleteness: "most",
    defensibility: "tech",
    gapSpeed: "better",
  }))
    answers[key] = { source: "user", optionIds: [id] };
  for (const key of ["comparisonBasis", "marketBasis", "searchReference", "communityReference"])
    answers[key] = { source: "user", text: "matched sample" };
  const items: Observation[] = (["market", "traction", "problem", "team", "differentiation"] as const).map((d) => ({
    id: d,
    dimension: d,
    claim: d,
    origin: d,
    segment: "test",
    date: "2026-01-01",
    kind: "Document",
    record: "test record",
    provenance: "Self-reported",
    stance: "supports",
  }));
  answers.portfolio = { source: "user", text: "Five records", portfolio: { items } };
  const task = runTask("cios_evaluation", answers, {}, pilotRequest("Standard"));
  const inputs = task.data.inputs as CiosInputs;
  const rating = { score: 75, evidenceId: "market", reviewer: "mentor", rationale: "documented" };
  const reviewRecord: ReviewRecord = {
    created_at: "2026-01-01",
    reviewer_id: "mentor",
    payload: {
      items: items.map((i) => ({
        ...i,
        weight: 1,
        quality: { verification: 70, freshness: 80, directness: 90, credibility: 70, relevance: 90 },
      })),
      ratings: Object.fromEntries(
        Object.keys(reviewTerms).map((k) => [
          k,
          {
            ...rating,
            evidenceId:
              k === "stageTraction"
                ? "traction"
                : ["domain", "delivery", "availability"].includes(k)
                  ? "team"
                  : ["outcome", "switching"].includes(k)
                    ? "differentiation"
                    : ["timeSensitivity", "escalation"].includes(k)
                      ? "problem"
                      : "market",
          },
        ]),
      ),
      agreement: rating,
      consistency: rating,
    },
  };
  expect(mergeReview(inputs.pilot.portfolio, reviewRecord).items).toHaveLength(5);
  const result = evaluateCios(inputs, { pilot: true, approvedDecisionIds: [], reviewRecord });
  expect(result.framework.missing).toEqual([]);
  expect(result.framework.score).toBeGreaterThan(0);
  expect(result.confidence.score).toBeGreaterThan(0);
  expect(result.final).toBeNull();
});

for(const mode of ["Quick Check","Standard","Advanced"] as const) {
  it("keeps "+mode+" narrative and evidence out of the explanation context",()=>{
    const raw:AnswerMap={framework:{source:"user",optionIds:["idea_validation"]},stage:{source:"user",optionIds:["idea"]},
      problemStory:{source:"user",text:"private narrative"},proof:{source:"user",text:"private interview"}};
    const restored=JSON.parse(JSON.stringify(raw));
    const task=runTask("cios_evaluation",restored,{},pilotRequest(mode));
    expect(task.ok).toBe(true);
    expect(JSON.stringify(task.llmContext)).not.toContain("private");
    expect(task.data).toMatchObject({inputs:{pilot:{mode}},result:{framework:{score:null},confidence:{score:null}}});
  });
}
