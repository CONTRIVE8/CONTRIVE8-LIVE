import { useState } from "react";
import { cac, ltv, grossMargin, unitEconomics, cashPosition } from "@/lib/strategy/finance";
const labels = {
  marketingCost: "Marketing spend",
  salesCost: "Sales spend",
  newCustomers: "New customers",
  monthlyRevenuePerCustomer: "Monthly revenue per customer",
  lifetimeMonths: "Lifetime in months",
  revenue: "Revenue",
  cogs: "Cost of goods sold",
  cash: "Cash available",
  inflows: "Monthly cash inflows",
  outflows: "Monthly cash outflows",
};
export function CiosFinance() {
  const [inputs, setInputs] = useState<Partial<Record<keyof typeof labels, number>>>({});
  const [actual, setActual] = useState<Record<string, boolean>>({});
  const g = grossMargin(inputs),
    data = { ...inputs, grossMarginPercent: g.ok ? g.marginPercent : undefined };
  const c = Number.isSafeInteger(inputs.newCustomers) ? cac(data) : null,
    l = ltv(data),
    u = c?.ok ? unitEconomics(data) : null;
  const { burn, runway } = cashPosition(inputs.cash, inputs.inflows, inputs.outflows);
  return (
    <details className="rounded-lg border p-3 text-left text-sm">
      <summary>Optional business viability calculator</summary>
      <p className="my-2">
        Use rupees and matching periods. Mark recorded figures as actual. All other inputs are assumptions. These local
        calculations do not affect CIOS.
      </p>
      {Object.entries(labels).map(([k, label]) => (
        <div key={k} className="mb-2 flex items-end gap-2">
          <label className="min-w-0 flex-1">
            {label}
            <input
              className="block w-full rounded border bg-background p-2"
              type="number"
              min={0}
              step={k === "newCustomers" ? 1 : "any"}
              onChange={(e) => setInputs({ ...inputs, [k]: e.target.valueAsNumber })}
            />
          </label>
          <label>
            <input type="checkbox" checked={!!actual[k]} onChange={(e) => setActual({ ...actual, [k]: e.target.checked })} />{" "}
            Actual
          </label>
        </div>
      ))}
      {Object.entries({
        "Gross margin % · 100 × (revenue − costs) / revenue": g.ok ? g.marginPercent : null,
        "CAC · sales and marketing / new customers": c?.ok ? c.cac : null,
        "LTV · monthly revenue per customer × margin fraction × months": l.ok ? l.ltv : null,
        "LTV / CAC": u?.ok ? u.result.ratio : null,
        "Payback months · CAC / monthly gross profit per customer": u?.ok ? u.result.paybackMonths : null,
        "Net monthly burn · outflows − inflows": burn,
        "Runway months · cash / positive burn": runway,
      }).map(([label, v]) => (
        <p key={label} className="border-t py-2">
          {label} <strong>{Number.isFinite(v) ? v : "Unavailable"}</strong>
        </p>
      ))}
    </details>
  );
}
