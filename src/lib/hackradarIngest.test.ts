/**
 * HackRadar ingestion: classification priority, AI failure handling, and who may trigger a run.
 * Imports the same pure module the edge function uses.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  deriveThemes, deriveStatus, enrich, needsAi, parseAiResult, classifyWithAI, decideAccess, safeEqual,
  CANONICAL_THEMES, type FetchLike, type ListingLike, type AiResult,
} from "../../supabase/functions/hackradar-ingest/classify";

const base = (o: Partial<ListingLike> = {}): ListingLike => ({
  title: "Campus Build Sprint", description: "A weekend event", external_url: "https://devfolio.co/x",
  start_date: "2099-01-01T00:00:00Z", end_date: "2099-01-03T00:00:00Z", status: "upcoming", ...o,
});
const ai = (o: Partial<AiResult> = {}): AiResult => ({
  themes: ["Cloud"], difficulty: "advanced", is_beginner_friendly: false, is_student_only: true, allows_solo: false, eligibility: ["students"], ...o,
});

describe("keyword fallback", () => {
  it("matches whole words only: 'ai' is not found inside 'campaign', 'ml' not inside 'html'", () => {
    expect(deriveThemes("a campaign about html pages")).not.toContain("AI");
    expect(deriveThemes("a campaign about html pages")).not.toContain("Machine Learning");
  });
  it("still finds real themes", () => {
    expect(deriveThemes("Build with AI and LLM agents")).toContain("AI");
    expect(deriveThemes("deep learning and computer vision")).toContain("Machine Learning");
    expect(deriveThemes("smart contract on ethereum")).toContain("Blockchain");
    expect(deriveThemes("Flutter and Android apps")).toContain("Mobile Development");
  });
  it("uses the exact names of the Discover filter chips", () => {
    for (const chip of ["AI", "Machine Learning", "Web Development", "Cybersecurity", "Blockchain", "Open Innovation", "AR/VR", "Mobile Development", "Design", "FinTech", "HealthTech", "ClimateTech"])
      expect(CANONICAL_THEMES).toContain(chip);
  });
  it("derives status from dates", () => {
    const now = Date.parse("2030-06-15T00:00:00Z");
    expect(deriveStatus("2030-07-01", "2030-07-03", now)).toBe("upcoming");
    expect(deriveStatus("2030-06-01", "2030-07-03", now)).toBe("live");
    expect(deriveStatus("2030-05-01", "2030-05-03", now)).toBe("completed");
  });
});

describe("priority: source > AI > keywords", () => {
  it("keeps what the source stated and also maps it onto the filter names", () => {
    const r = enrich(base({ themes: ["Machine Learning/AI", "Social Good"] }), ai({ themes: ["Cloud"] }));
    expect(r.themes).toContain("Machine Learning/AI");
    expect(r.themes).toContain("Social Good");
    expect(r.themes).toContain("Machine Learning");
    expect(r.themes).toContain("AI");
    expect(r.themes).not.toContain("Cloud");              // the AI did not override the source's themes
  });
  it("AI fills themes the source left empty, before the keyword rules", () => {
    const r = enrich(base({ title: "Blockchain build-a-thon" }), ai({ themes: ["Cloud"] }));
    expect(r.themes).toEqual(["Cloud"]);
  });
  it("a source value beats the AI for every flag", () => {
    const r = enrich(base({ difficulty: "beginner", is_student_only: false, allows_solo: true, is_beginner_friendly: true, eligibility: ["everyone"] }), ai());
    expect([r.difficulty, r.is_student_only, r.allows_solo, r.is_beginner_friendly, r.eligibility]).toEqual(["beginner", false, true, true, ["everyone"]]);
  });
  it("the AI beats the keywords when the source is silent", () => {
    const r = enrich(base({ description: "for students and beginners" }), ai({ difficulty: "advanced", is_student_only: false, is_beginner_friendly: false }));
    expect([r.difficulty, r.is_student_only, r.is_beginner_friendly]).toEqual(["advanced", false, false]);
  });
  it("with no AI answer the keyword rules still produce a complete listing", () => {
    const r = enrich(base({ title: "AI hackathon for beginners", description: "open to students" }), null);
    expect(r.themes).toContain("AI");
    expect(r.is_beginner_friendly).toBe(true);
    expect(r.eligibility).toContain("students");
    expect(r.registration_url).toBe("https://devfolio.co/x");
    expect(r.team_size_max).toBe(4);
  });
  it("never invents a registration URL: it is the stored one, or the listing's own page", () => {
    expect(enrich(base({ registration_url: "https://unstop.com/real" })).registration_url).toBe("https://unstop.com/real");
    expect(enrich(base()).registration_url).toBe("https://devfolio.co/x");
  });
  it("only asks the AI when the source left something out", () => {
    expect(needsAi(base())).toBe(true);
    expect(needsAi(base({ themes: ["AI"], difficulty: "all", eligibility: ["everyone"], is_beginner_friendly: false, is_student_only: false, allows_solo: true }))).toBe(false);
  });
});

describe("AI answers are validated, never trusted", () => {
  it("drops themes outside the vocabulary and values of the wrong type", () => {
    const r = parseAiResult({ themes: ["ai", "Underwater Basket Weaving", 5], difficulty: "impossible", is_student_only: "yes", allows_solo: true, eligibility: ["students", "aliens"] });
    expect(r).toEqual({ themes: ["AI"], difficulty: null, is_beginner_friendly: null, is_student_only: null, allows_solo: true, eligibility: ["students"] });
  });
  it("returns null for junk so the keyword fallback runs", () => {
    expect(parseAiResult(null)).toBeNull();
    expect(parseAiResult("hi")).toBeNull();
    expect(parseAiResult({ themes: ["nope"], difficulty: "x" })).toBeNull();
  });
});

describe("AI call failures are surfaced to the caller (so ingestion can fall back and count them)", () => {
  const okFetch = (args: unknown) => vi.fn(async (..._args: Parameters<FetchLike>) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { tool_calls: [{ function: { arguments: JSON.stringify(args) } }] } }] }), text: async () => "" }));
  it("returns a parsed result and sends the tool without credentials or a model override", async () => {
    const f = okFetch({ themes: ["Cloud"], difficulty: "beginner" });
    const r = await classifyWithAI({ title: "t" }, f);
    expect(r.themes).toEqual(["Cloud"]);
    const [init] = f.mock.calls[0];
    expect(init).not.toHaveProperty("headers");
    expect(JSON.parse(init.body)).not.toHaveProperty("model");
    expect(JSON.parse(init.body).tools[0].function.name).toBe("classify_hackathon");
  });
  it("throws on an HTTP error", async () => {
    const f = vi.fn(async () => ({ ok: false, status: 429, json: async () => ({}), text: async () => "slow down" }));
    await expect(classifyWithAI({ title: "t" }, f)).rejects.toThrow(/429/);
  });
  it("throws on an unusable answer", async () => {
    await expect(classifyWithAI({ title: "t" }, okFetch({ themes: ["nope"] }))).rejects.toThrow(/nothing usable/);
    const bad = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ choices: [] }), text: async () => "" }));
    await expect(classifyWithAI({ title: "t" }, bad)).rejects.toThrow();
  });
  it("gives up on a hung request", async () => {
    const hang = vi.fn((init: Parameters<FetchLike>[0]) => new Promise<never>((_res, rej) => init.signal.addEventListener("abort", () => rej(new Error("aborted")))));
    await expect(classifyWithAI({ title: "t" }, hang, 20)).rejects.toThrow(/aborted/);
  });
});

describe("who may trigger ingestion", () => {
  it("the scheduler with the right secret", () => {
    expect(decideAccess({ cronSecret: "s", headerSecret: "s", bearer: null })).toEqual({ allowed: true, via: "cron" });
  });
  it("wrong or missing secret and no login: refused", () => {
    expect(decideAccess({ cronSecret: "s", headerSecret: "nope", bearer: null })).toMatchObject({ allowed: false, status: 401 });
    expect(decideAccess({ cronSecret: "s", headerSecret: null, bearer: null })).toMatchObject({ allowed: false, status: 401 });
  });
  it("REGRESSION: an unset server secret no longer means 'open to everyone'", () => {
    expect(decideAccess({ cronSecret: undefined, headerSecret: null, bearer: null })).toMatchObject({ allowed: false, status: 401 });
    expect(decideAccess({ cronSecret: undefined, headerSecret: "anything", bearer: null })).toMatchObject({ allowed: false, status: 401 });
    expect(decideAccess({ cronSecret: "", headerSecret: "", bearer: null })).toMatchObject({ allowed: false });
  });
  it("a signed-in caller is NOT trusted by itself: the function must still check they are an admin", () => {
    expect(decideAccess({ cronSecret: "s", headerSecret: null, bearer: "jwt" })).toEqual({ allowed: "check-admin" });
    expect(decideAccess({ cronSecret: undefined, headerSecret: null, bearer: "jwt" })).toEqual({ allowed: "check-admin" });
  });
  it("constant-time compare", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("", "")).toBe(true);
  });
});

describe("the edge function itself", () => {
  const src = readFileSync("supabase/functions/hackradar-ingest/index.ts", "utf8");
  it("uses decideAccess and verifies the admin role server-side", () => {
    expect(src).toMatch(/decideAccess\(/);
    expect(src).toMatch(/rpc\("has_role"/);
    expect(src).toMatch(/auth\.getUser\(bearer/);
  });
  it("the old 'skip the check if no secret is set' line is gone", () => {
    expect(src).not.toMatch(/if \(cronSecret && providedSecret/);
    expect(src).not.toMatch(/HACKRADAR_ENABLED/);
  });
  it("each source is isolated: its own try/catch, a timeout and a catch around the Promise.all member", () => {
    expect(src).toMatch(/withTimeout\(adapter\(\)/);
    expect(src).toMatch(/runSource\(admin, s, \{ trigger, triggeredBy \}\)\.catch/);
  });
  it("stale marking happens only after a successful fetch, and the AI call is wrapped so it can't fail the run", () => {
    expect(src.indexOf("mark_source_missing")).toBeGreaterThan(src.indexOf("await withTimeout(adapter()"));
    expect(src).toMatch(/classifyWithAI\([\s\S]{0,200}geminiFetch\(request.ctx, init\)[\s\S]{0,50}finally[\s\S]{0,60}finishRequest\(request.ctx[\s\S]{0,150}catch \(e\)[\s\S]{0,80}aiFailed\+\+/);
  });
  it("never ships a service key to the browser: the key is only read from the environment", () => {
    expect(src).toMatch(/Deno\.env\.get\("SUPABASE_SERVICE_ROLE_KEY"\)/);
  });
});

import { absoluteUrl } from "../../supabase/functions/hackradar-ingest/classify";
describe("links from sources", () => {
  it("completes relative paths with the source's own host", () => {
    expect(absoluteUrl("hackathons/x-1", "unstop")).toBe("https://unstop.com/hackathons/x-1");
    expect(absoluteUrl("/h/y", "devfolio")).toBe("https://devfolio.co/h/y");
    expect(absoluteUrl("//devpost.com/z", "devpost")).toBe("https://devpost.com/z");
  });
  it("keeps real http(s) links and refuses everything unsafe or unguessable", () => {
    expect(absoluteUrl("https://a.b/c", "unstop")).toBe("https://a.b/c");
    expect(absoluteUrl("javascript:alert(1)", "unstop")).toBeNull();
    expect(absoluteUrl("data:text/html,x", "unstop")).toBeNull();
    expect(absoluteUrl("x/y", "mystery")).toBeNull();
    expect(absoluteUrl("", "unstop")).toBeNull();
    expect(absoluteUrl(null, "unstop")).toBeNull();
  });
});
