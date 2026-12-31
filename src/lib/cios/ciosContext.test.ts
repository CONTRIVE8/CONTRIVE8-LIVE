// The server-built CIOS context for the AI modules, plus static checks on the ai-chat Edge Function (which cannot be run here).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildCiosContext, ciosContextPrompt, CURRENT_CIOS_FORMULA_VERSION, MODULE_CIOS_GUIDANCE, STALE_AFTER_DAYS, type CiosEvalRow } from "../../../supabase/functions/_shared/ciosContext";
import { CIOS_FORMULA_VERSION } from "./versions";
import { evaluateCios } from "./engine";
import { STRONG, TEST_ONLY_PROBLEM_CONFIG } from "./fixtures";

const T0 = Date.parse("2026-10-30T00:00:00Z");
const rowFrom = (result: ReturnType<typeof evaluateCios>, over: Partial<CiosEvalRow> = {}): CiosEvalRow => ({
  id: "e1", workspace_id: "w1", framework_id: "investor", framework_version: "investor-v1", formula_version: CIOS_FORMULA_VERSION, benchmark_version: "cios-spec-v1",
  status: result.status, framework_score: result.framework.score, confidence_score: result.confidence.score, confidence_modifier: result.confidence.modifier,
  reality_penalty: result.reality.penalty, final_score: result.final, created_at: "2026-10-20T00:00:00Z", result, ...over,
});

describe("server CIOS context", () => {
  it("the server's formula version matches the engine's (they are kept in two places)", () => { expect(CURRENT_CIOS_FORMULA_VERSION).toBe(CIOS_FORMULA_VERSION); });
  it("summarises a complete evaluation without inventing anything", () => {
    const r = evaluateCios({ ...STRONG, analyses: STRONG.analyses }, TEST_ONLY_PROBLEM_CONFIG);
    const c = buildCiosContext(rowFrom(r), { now: T0 });
    expect(c.status).toBe("COMPLETE"); expect(c.finalScore).toBeCloseTo(63.00368, 4); expect(c.weakest).toBe("feasibility"); expect(c.strongest).toBe("team");
    expect(c.dimensions.problem).toEqual({ score: 79.8, status: "COMPLETE" }); expect(c.stale).toBe(false);
    expect(JSON.stringify(c).length).toBeLessThan(4000);
  });
  it("an unsupported evaluation has no final score and says why; undefined dimensions stay null, not 0", () => {
    const r = evaluateCios(STRONG);
    const c = buildCiosContext(rowFrom(r, { final_score: null }), { now: T0 });
    expect(c.status).toBe("UNSUPPORTED"); expect(c.finalScore).toBeNull(); expect(c.dimensions.problem.score).toBeNull(); expect(c.dimensions.problem.status).toBe("UNSUPPORTED");
    expect(c.blockers.length).toBeGreaterThan(0);
    const text = ciosContextPrompt(c, "mentor");
    expect(text).toMatch(/Final score: not calculated \(a final score does not exist/); expect(text).toMatch(/problem: not calculated \(UNSUPPORTED\)/);
  });
  it("is marked stale when the startup changed later, the formula changed, or it is old", () => {
    const r = evaluateCios(STRONG, TEST_ONLY_PROBLEM_CONFIG);
    expect(buildCiosContext(rowFrom(r), { now: T0, workspaceUpdatedAt: "2026-10-25T00:00:00Z" }).staleReasons[0]).toMatch(/changed after/);
    expect(buildCiosContext(rowFrom(r, { formula_version: "cios-formula-v1" }), { now: T0 }).staleReasons[0]).toMatch(/older formula/);
    expect(buildCiosContext(rowFrom(r, { created_at: "2026-01-01T00:00:00Z" }), { now: T0 }).staleReasons[0]).toMatch(new RegExp(`${STALE_AFTER_DAYS} days`));
    expect(buildCiosContext(rowFrom(r), { now: T0, workspaceUpdatedAt: "2026-10-01T00:00:00Z" }).stale).toBe(false);
    const prompt = ciosContextPrompt(buildCiosContext(rowFrom(r), { now: T0, workspaceUpdatedAt: "2026-10-25T00:00:00Z" }), "mentor");
    expect(prompt).toMatch(/MAY NOT BE CURRENT/);
  });
  it("with no saved evaluation the model is told not to state a score", () => {
    expect(ciosContextPrompt(null, "mentor")).toMatch(/none\. Do not state or guess any CIOS score/);
  });
  it("tolerates a malformed stored result", () => {
    const c = buildCiosContext({ ...rowFrom(evaluateCios({})), result: "garbage" as unknown, status: "INCOMPLETE" }, { now: T0 });
    expect(c.dimensions.market).toEqual({ score: null, status: "UNKNOWN" }); expect(c.blockers).toEqual([]);
    expect(() => ciosContextPrompt(c, "nope")).not.toThrow();
  });
  it("every module has guidance, and Pitch Studio's score stays separate", () => {
    for (const m of ["mentor", "explorer", "ideas", "strategy", "market", "pitch_feedback"]) expect(MODULE_CIOS_GUIDANCE[m]).toBeTruthy();
    expect(MODULE_CIOS_GUIDANCE.pitch_feedback).toMatch(/never added to or averaged with the CIOS score/);
    expect(MODULE_CIOS_GUIDANCE.explorer).toMatch(/does not validate/);
    expect(MODULE_CIOS_GUIDANCE.strategy).toMatch(/Do not invent financial figures/);
  });
});

describe("ai-chat Edge Function (static checks; the function itself was not run)", () => {
  const src = readFileSync("supabase/functions/ai-chat/index.ts", "utf8");
  it("normalises the client-supplied module name before rate limiting, using an own-property check", () => {
    expect(src).toMatch(/Object\.prototype\.hasOwnProperty\.call\(MODULE_PROMPTS, moduleType\)/);
    // the limiter is now the database-backed one: the total ("ai-chat") and the normalised module both must have room
    expect(src).toMatch(/const quotaModule = general \? "mentor" : moduleKey/);
    expect(src).toMatch(/beginRequest\(admin, \{ feature: "ai-chat", also: \[`ai-chat:\$\{quotaModule\}`\]/);
    expect(src).not.toMatch(/ai-chat:\$\{moduleType\}/);
  });
  it("reads the CIOS evaluation from the database after the workspace membership check, not from the request", () => {
    const iCheck = src.indexOf("you are not a member of this workspace"); const iCios = src.indexOf('from("cios_evaluations")');
    expect(iCheck).toBeGreaterThan(0); expect(iCios).toBeGreaterThan(iCheck);
    expect(src).toMatch(/q\.eq\("workspace_id", workspaceId\)/); expect(src).toMatch(/eq\("user_id", userId\)\.is\("workspace_id", null\)/);
    expect(src).toMatch(/basePrompt \+ contextBlock \+ ciosBlock \+ pitchBlock \+ taskBlock/);
  });
  it("does not log or return the service key, and keeps JWT auth", () => {
    expect(src).toMatch(/requireUser\(req\)/);
    const shared = readFileSync("supabase/functions/_shared/ciosContext.ts", "utf8");
    expect(shared).not.toMatch(/SERVICE_ROLE|Deno\.env/);
  });
});
