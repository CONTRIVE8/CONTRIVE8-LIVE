// Deterministic Strategy & Execution calculations. The LLM explains these results; it never produces the numbers.
// Every function validates its inputs and returns { ok:false, error } rather than a guessed value.

export type Fail = { ok: false; error: string };
export type Calc<T> = ({ ok: true } & T) | Fail;
/** Type guard that also works when the project compiles without strictNullChecks. */
export function failed<T>(r: Calc<T>): r is Fail { return r.ok === false; }
export function unwrap<T>(r: Calc<T>): T { if (failed(r)) throw new Error(r.error); return r as T; }
const num = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const round2 = (n: number) => Math.round(n * 100) / 100;

export function cac(input: { marketingCost?: number; salesCost?: number; newCustomers?: number }): Calc<{ cac: number; formula: string }> {
  const { marketingCost: m, salesCost: s, newCustomers: n } = input;
  if (!num(m) || !num(s) || !num(n)) return { ok: false, error: "Marketing cost, sales cost and new customers are all needed." };
  if (m < 0 || s < 0) return { ok: false, error: "Costs cannot be negative." };
  if (n <= 0) return { ok: false, error: "New customers must be above 0 to calculate CAC." };
  return { ok: true, cac: round2((m + s) / n), formula: "CAC = (Sales + Marketing cost) / New customers" };
}

export function grossMargin(input: { revenue?: number; cogs?: number }): Calc<{ marginPercent: number; formula: string }> {
  const { revenue: r, cogs: c } = input;
  if (!num(r) || !num(c)) return { ok: false, error: "Revenue and cost of goods sold are both needed." };
  if (r <= 0) return { ok: false, error: "Revenue must be above 0." };
  if (c < 0) return { ok: false, error: "Cost of goods sold cannot be negative." };
  return { ok: true, marginPercent: round2(((r - c) / r) * 100), formula: "Gross margin = (Revenue - COGS) / Revenue x 100" };
}

export function ltv(input: { monthlyRevenuePerCustomer?: number; grossMarginPercent?: number; lifetimeMonths?: number }): Calc<{ ltv: number; formula: string }> {
  const { monthlyRevenuePerCustomer: a, grossMarginPercent: g, lifetimeMonths: l } = input;
  if (!num(a) || !num(g) || !num(l)) return { ok: false, error: "Monthly revenue per customer, gross margin and customer lifetime are all needed." };
  if (a < 0 || l < 0) return { ok: false, error: "Revenue and lifetime cannot be negative." };
  if (g < -100 || g > 100) return { ok: false, error: "Gross margin must be between -100% and 100%." };
  return { ok: true, ltv: round2(a * (g / 100) * l), formula: "LTV = Monthly revenue per customer x Gross margin x Lifetime (months)" };
}

export interface UnitEconomics { cac: number; ltv: number; ratio: number | null; marginPercent: number | null; paybackMonths: number | null; assumptions: string[] }
export function unitEconomics(input: { marketingCost?: number; salesCost?: number; newCustomers?: number; monthlyRevenuePerCustomer?: number; grossMarginPercent?: number; lifetimeMonths?: number }): Calc<{ result: UnitEconomics }> {
  const c = cac(input); if (failed(c)) return c;
  const l = ltv(input); if (failed(l)) return l;
  const monthlyProfit = (input.monthlyRevenuePerCustomer as number) * ((input.grossMarginPercent as number) / 100);
  return {
    ok: true,
    result: {
      cac: c.cac, ltv: l.ltv, ratio: c.cac > 0 ? round2(l.ltv / c.cac) : null, marginPercent: input.grossMarginPercent as number,
      paybackMonths: monthlyProfit > 0 ? round2(c.cac / monthlyProfit) : null,
      assumptions: ["Customer lifetime and margin are founder estimates unless backed by retention and cost data", "A high LTV:CAC is not proof of a healthy business; operating expenses and retention quality still matter"],
    },
  };
}

export interface ScenarioInput { label: string; price: number; customers: number; unitCost?: number }
export interface ScenarioResult extends ScenarioInput { revenue: number; profit: number | null }
/** Baseline versus alternatives, e.g. a price rise with an assumed loss of customers. The assumption is part of the output. */
export function compareScenarios(base: ScenarioInput, alternatives: ScenarioInput[]): Calc<{ scenarios: ScenarioResult[]; best: string; bestByProfit: string | null }> {
  const all = [base, ...alternatives];
  for (const s of all) {
    if (!num(s.price) || !num(s.customers) || s.price < 0 || s.customers < 0) return { ok: false, error: `Scenario "${s.label}" needs a non-negative price and customer count.` };
    if (s.unitCost != null && (!num(s.unitCost) || s.unitCost < 0)) return { ok: false, error: `Scenario "${s.label}" has an invalid unit cost.` };
  }
  const scenarios = all.map((s) => ({ ...s, revenue: round2(s.price * s.customers), profit: s.unitCost != null ? round2((s.price - s.unitCost) * s.customers) : null }));
  const best = scenarios.reduce((a, b) => (b.revenue > a.revenue ? b : a)).label;
  const withProfit = scenarios.filter((s) => s.profit != null);
  const bestByProfit = withProfit.length === scenarios.length ? withProfit.reduce((a, b) => ((b.profit as number) > (a.profit as number) ? b : a)).label : null;
  return { ok: true, scenarios, best, bestByProfit };
}

/** A price change with an assumed percentage of customers lost. */
export function priceChangeScenario(input: { price?: number; customers?: number; priceChangePercent?: number; customerLossPercent?: number; unitCost?: number }): Calc<{ scenarios: ScenarioResult[]; best: string; bestByProfit: string | null; assumption: string }> {
  const { price: p, customers: c, priceChangePercent: pc, customerLossPercent: cl } = input;
  if (!num(p) || !num(c) || !num(pc) || !num(cl)) return { ok: false, error: "Current price, customers, the price change and the assumed customer loss are all needed." };
  if (cl < 0 || cl > 100) return { ok: false, error: "Customer loss must be between 0% and 100%." };
  if (pc <= -100) return { ok: false, error: "A price cannot fall by 100% or more." };
  const r = compareScenarios(
    { label: "Current", price: p, customers: c, unitCost: input.unitCost },
    [{ label: `Price ${pc >= 0 ? "+" : ""}${pc}%`, price: round2(p * (1 + pc / 100)), customers: round2(c * (1 - cl / 100)), unitCost: input.unitCost }],
  );
  if (failed(r)) return r;
  return { ...r, assumption: `Assumes ${cl}% of customers leave after a ${pc}% price change. This is a projection to test with real willingness-to-pay data, not a forecast.` };
}

// ---------------- Dependency-aware roadmap ----------------
export interface RoadmapTask { id: string; title: string; days: number; dependsOn: string[] }
export interface ScheduledTask extends RoadmapTask { start: number; finish: number; critical: boolean }
export function planRoadmap(tasks: RoadmapTask[]): Calc<{ order: ScheduledTask[]; totalDays: number; criticalPath: string[] }> {
  const byId = new Map<string, RoadmapTask>();
  for (const t of tasks) {
    if (!t.id || byId.has(t.id)) return { ok: false, error: `Task id "${t.id}" is empty or repeated.` };
    if (!num(t.days) || t.days < 0) return { ok: false, error: `Task "${t.title}" needs a duration of 0 or more days.` };
    byId.set(t.id, t);
  }
  for (const t of tasks) for (const d of t.dependsOn) if (!byId.has(d)) return { ok: false, error: `Task "${t.title}" depends on an unknown task "${d}".` };
  const state = new Map<string, 0 | 1 | 2>(); const sorted: RoadmapTask[] = [];
  const visit = (id: string, trail: string[]): string | null => {
    if (state.get(id) === 2) return null;
    if (state.get(id) === 1) return [...trail, id].join(" -> ");
    state.set(id, 1);
    for (const d of byId.get(id)!.dependsOn) { const c = visit(d, [...trail, id]); if (c) return c; }
    state.set(id, 2); sorted.push(byId.get(id)!); return null;
  };
  for (const t of tasks) { const cycle = visit(t.id, []); if (cycle) return { ok: false, error: `These tasks depend on each other in a loop: ${cycle}` }; }
  const start = new Map<string, number>(); const finish = new Map<string, number>();
  for (const t of sorted) { const s = Math.max(0, ...t.dependsOn.map((d) => finish.get(d) as number)); start.set(t.id, s); finish.set(t.id, s + t.days); }
  const total = Math.max(0, ...[...finish.values()]);
  // walk back from a task that ends at `total`, always through the dependency that finishes exactly when this one starts
  const critical = new Set<string>(); const path: string[] = [];
  let cur = sorted.find((t) => finish.get(t.id) === total && t.days >= 0);
  while (cur) {
    critical.add(cur.id); path.unshift(cur.id);
    const s = start.get(cur.id) as number;
    cur = cur.dependsOn.map((d) => byId.get(d) as RoadmapTask).find((d) => finish.get(d.id) === s);
  }
  return { ok: true, totalDays: total, criticalPath: path, order: sorted.map((t) => ({ ...t, start: start.get(t.id) as number, finish: finish.get(t.id) as number, critical: critical.has(t.id) })) };
}

export function cashPosition(cash?:number,inflows?:number,outflows?:number){
 const net=num(inflows)&&num(outflows)&&inflows>=0&&outflows>=0?outflows-inflows:null;
 const months=net!=null&&net>0&&num(cash)&&cash>=0?cash/net:null;
 return {burn:net!=null&&num(round2(net))?round2(net):null,runway:months!=null&&num(round2(months))?round2(months):null};
}
