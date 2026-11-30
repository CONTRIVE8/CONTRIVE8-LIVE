import { describe, expect, it } from "vitest";
import { diffConfig, sameConfig, shares, validateDraft } from "./matchUi";
import type { MatchConfig } from "./adminApi";

const base: MatchConfig = { mentor: { skill: 50, domain: 30, experience: 20, availability: 0 }, idea: { similarity_threshold: 75 } };
const withMentor = (o: Partial<MatchConfig["mentor"]>): MatchConfig => ({ ...base, mentor: { ...base.mentor, ...o } });

describe("validateDraft", () => {
  it("accepts the defaults", () => expect(validateDraft(base)).toEqual({}));
  it.each([[-1], [101], [Number.NaN], [Infinity], [12.5]])("rejects a weight of %s", (v) => expect(validateDraft(withMentor({ skill: v })).skill).toBeTruthy());
  it("rejects all-zero weights", () => expect(validateDraft(withMentor({ skill: 0, domain: 0, experience: 0, availability: 0 })).total).toBeTruthy());
  it("rejects an out-of-range threshold", () => expect(validateDraft({ ...base, idea: { similarity_threshold: 120 } }).threshold).toBeTruthy());
});
describe("comparison helpers", () => {
  it("weights are shown as shares of their total", () => expect(shares(withMentor({ availability: 100 }))).toEqual({ skill: 25, domain: 15, experience: 10, availability: 50 }));
  it("diffConfig lists only what changed", () => {
    expect(diffConfig(base, withMentor({ skill: 70 }))).toEqual([{ label: "Skills", from: 50, to: 70 }]);
    expect(diffConfig(base, base)).toEqual([]);
    expect(sameConfig(base, withMentor({}))).toBe(true);
  });
});
