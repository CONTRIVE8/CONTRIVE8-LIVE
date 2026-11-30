import { describe, it, expect } from "vitest";
import { unwrap, cac, ltv, grossMargin, unitEconomics, priceChangeScenario, compareScenarios, planRoadmap } from "./finance";

describe("finance", () => {
  it("spec examples: CAC 300, GM 60%, LTV 3600, ratio 12", () => {
    expect(unwrap(cac({ marketingCost: 20000, salesCost: 10000, newCustomers: 100 })).cac).toBe(300);
    expect(unwrap(grossMargin({ revenue: 100000, cogs: 40000 })).marginPercent).toBe(60);
    expect(unwrap(ltv({ monthlyRevenuePerCustomer: 500, grossMarginPercent: 60, lifetimeMonths: 12 })).ltv).toBe(3600);
    const u = unwrap(unitEconomics({ marketingCost: 20000, salesCost: 10000, newCustomers: 100, monthlyRevenuePerCustomer: 500, grossMarginPercent: 60, lifetimeMonths: 12 }));
    expect(u.result.ratio).toBe(12);
    expect(u.result.paybackMonths).toBe(1);
  });
  it("refuses missing or invalid inputs instead of guessing", () => {
    expect(cac({ marketingCost: 1, salesCost: 1 }).ok).toBe(false);
    expect(cac({ marketingCost: 1, salesCost: 1, newCustomers: 0 }).ok).toBe(false);
    expect(cac({ marketingCost: -1, salesCost: 1, newCustomers: 1 }).ok).toBe(false);
    expect(grossMargin({ revenue: 0, cogs: 0 }).ok).toBe(false);
    expect(ltv({ monthlyRevenuePerCustomer: 1, grossMarginPercent: 150, lifetimeMonths: 1 }).ok).toBe(false);
    expect(unitEconomics({}).ok).toBe(false);
  });
  it("spec scenario: Rs 500, 100 customers, +10% price, 10% leave -> 50,000 vs 49,500", () => {
    const r = unwrap(priceChangeScenario({ price: 500, customers: 100, priceChangePercent: 10, customerLossPercent: 10 }));
    expect(r.scenarios.map((s) => s.revenue)).toEqual([50000, 49500]);
    expect(r.best).toBe("Current");
    expect(r.assumption).toMatch(/10% of customers leave/);
  });
  it("profit is ranked only when every scenario has a unit cost", () => {
    const r = compareScenarios({ label: "A", price: 10, customers: 10 }, [{ label: "B", price: 20, customers: 4, unitCost: 5 }]);
    expect(unwrap(r).bestByProfit).toBeNull();
    const r2 = compareScenarios({ label: "A", price: 10, customers: 10, unitCost: 5 }, [{ label: "B", price: 20, customers: 4, unitCost: 5 }]);
    expect(unwrap(r2).bestByProfit).toBe("B");
    expect(priceChangeScenario({ price: 1, customers: 1, priceChangePercent: 5, customerLossPercent: 120 }).ok).toBe(false);
  });
});

describe("roadmap planner", () => {
  const t = (id: string, days: number, dependsOn: string[] = []) => ({ id, title: id, days, dependsOn });
  it("orders by dependency and finds the critical path", () => {
    const r = unwrap(planRoadmap([t("launch", 1, ["test"]), t("test", 5, ["build"]), t("build", 20, ["reqs"]), t("reqs", 3, ["interviews"]), t("interviews", 7), t("docs", 2, ["build"])]));
    expect(r.order.map((x) => x.id)[0]).toBe("interviews");
    expect(r.totalDays).toBe(36);
    expect(r.criticalPath).toEqual(["interviews", "reqs", "build", "test", "launch"]);
    expect(r.order.find((x) => x.id === "docs")?.critical).toBe(false);
  });
  it("rejects loops, unknown dependencies and bad durations", () => {
    expect(planRoadmap([t("a", 1, ["b"]), t("b", 1, ["a"])])).toMatchObject({ ok: false });
    expect(planRoadmap([t("a", 1, ["zzz"])])).toMatchObject({ ok: false });
    expect(planRoadmap([t("a", -1)])).toMatchObject({ ok: false });
    expect(planRoadmap([t("a", 1), t("a", 1)])).toMatchObject({ ok: false });
  });
});
