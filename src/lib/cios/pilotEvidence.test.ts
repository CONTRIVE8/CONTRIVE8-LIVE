import { it, expect } from "vitest";
import { checkScope, reviewPortfolio, type Observation, type Portfolio } from "./pilotEvidence";
const i: Observation = {
  id: "one",
  dimension: "market",
  claim: "sales",
  origin: "invoice",
  segment: "SaaS",
  date: "2026-01-01",
  kind: "Payment",
  record: "record",
  provenance: "Self-reported",
  reviewer: "reviewer",
  stance: "supports",
  quality: { credibility: 80, relevance: 80, freshness: 80, verification: 80, directness: 80 },
  weight: 2,
};
const rating = { score: 80, reviewer: "reviewer", evidenceId: "one", rationale: "observed" };
const p: Portfolio = {
  items: [i, { ...i, id: "two", origin: "bank" }],
  agreement: rating,
  consistency: rating,
  readiness: { ...rating, decision: "Review" },
};
it("groups independent origins and separates confidence from readiness", () => {
  const calc = (items: Observation[]) => reviewPortfolio({ ...p, items }, 100, ["market"]);
  expect(calc(p.items)).toMatchObject({ confidence: 86, quality: 80, readiness: "Review" });
  expect(calc([...p.items, { ...i, id: "three", origin: " INVOICE " }])).toMatchObject({ confidence: 86, duplicates: ["three"] });
  expect(calc([i, { ...i, id: "two", origin: "bot", provenance: "AI-inferred" }]).confidence).toBeNull();
  expect(calc([i, { ...i, id: "two", stance: "contradicts" }]).confidence).toBeNull();
  expect(calc([{ ...i, weight: undefined }]).quality).toBeNull();
  expect(calc([{ ...i, quality: { verification: 50 } }]).quality).toBeNull();
});
it("classifies scope and uncertainty without deducting points", () => {
  expect(checkScope("matched", 1, 1)).toBe("Supported");
  expect(checkScope("matched", 1, 2, false, [1, 3])).toBe("Plausible range");
  expect(checkScope("matched", 2, 0)).toBe("Review required");
  expect(checkScope("different", 2, 1)).toBe("Incomparable");
  expect(checkScope("matched", 1, 1, true)).toBe("Conflicting evidence");
  expect(checkScope("matched", 1)).toBe("Unverified");
});
import { founderPortfolio, mergeReview } from "./pilotEvidence";
it("strips founder-supplied verification and binds authenticated reviewer identity to existing evidence", () => {
  const clean = founderPortfolio(p);
  expect(clean.items[0].quality).toBeUndefined();
  expect(clean.readiness).toBeUndefined();
  const review = mergeReview(clean, {
    payload: { ...p, ratings: { discovery: rating, domain: { ...rating, evidenceId: "absent" } } },
    reviewer_id: "mentor",
    created_at: "2026-01-01",
  });
  expect(review.ratings.discovery?.reviewer).toBe("mentor");
  expect(review.ratings.domain).toBeUndefined();
  expect(reviewPortfolio(review, 100, ["market"]).confidence).toBe(86);
});

it("a document with two source names is not independent agreement",()=>{
 const items=p.items.map(item=>({...item,documentId:"one-document"}));
 const review=reviewPortfolio({...p,items},100,["market"]);
 expect(review.duplicates).toEqual(["two"]);
 expect(review.agreement).toBeNull();
 expect(review.confidence).toBeNull();
});
