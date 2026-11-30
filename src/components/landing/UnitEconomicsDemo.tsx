import { useMemo, useState } from "react";
import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { unitEconomics, failed } from "@/lib/strategy/finance";

/**
 * A working slice of the product, not a mock-up. It calls the same deterministic finance functions
 * the Strategy & Execution module uses (src/lib/strategy/finance.ts), in the browser, with no sign-in.
 * The starting numbers are an example the visitor can overwrite.
 */
const FIELDS = [
  { key: "marketingCost", label: "Marketing spend this month", unit: "INR" },
  { key: "salesCost", label: "Sales spend this month", unit: "INR" },
  { key: "newCustomers", label: "New customers this month", unit: "" },
  { key: "monthlyRevenuePerCustomer", label: "Revenue per customer per month", unit: "INR" },
  { key: "grossMarginPercent", label: "Gross margin", unit: "%" },
  { key: "lifetimeMonths", label: "Customer stays for", unit: "months" },
] as const;

type Key = (typeof FIELDS)[number]["key"];

const START: Record<Key, string> = {
  marketingCost: "40000",
  salesCost: "20000",
  newCustomers: "30",
  monthlyRevenuePerCustomer: "800",
  grossMarginPercent: "70",
  lifetimeMonths: "10",
};

/** Plain-language meanings only. No formulas are shown here on purpose. */
export const TERMS: { term: string; meaning: string }[] = [
  { term: "Marketing spend", meaning: "Money spent in the month on getting people to notice and try your product, such as ads, posts and events." },
  { term: "Sales spend", meaning: "Money spent in the month on talking to people and persuading them to buy, such as salaries, commissions and travel." },
  { term: "New customers", meaning: "How many people became paying customers for the first time this month." },
  { term: "Revenue per customer", meaning: "What one customer pays you in a typical month." },
  { term: "Gross margin", meaning: "The share of each rupee you earn that is left after the direct cost of delivering your product, such as hosting or materials." },
  { term: "Customer stays for", meaning: "How many months a customer keeps paying before they leave. If you do not know yet, this is your best guess." },
  { term: "Cost to win a customer (CAC)", meaning: "What it costs you, on average, to turn one person into a paying customer." },
  { term: "Lifetime value (LTV)", meaning: "The total profit you can expect from one customer over the whole time they stay with you." },
  { term: "LTV to CAC", meaning: "How much a customer brings back compared with what it cost to win them. A higher number means your spending on growth is paying off better." },
  { term: "Payback", meaning: "How many months it takes for a customer's profit to cover what you spent to win them. After that, their profit is yours to keep." },
];

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

export function UnitEconomicsDemo() {
  const [values, setValues] = useState<Record<Key, string>>(START);

  const out = useMemo(() => {
    const parsed = Object.fromEntries(
      (Object.keys(values) as Key[]).map((k) => [k, values[k].trim() === "" ? undefined : Number(values[k])]),
    ) as Record<Key, number | undefined>;
    return unitEconomics(parsed);
  }, [values]);

  return (
    <section aria-labelledby="demo-title" className="rounded-lg border border-border bg-card">
      <div className="border-b border-border px-5 py-4">
        <div className="flex items-center gap-2">
          <h2 id="demo-title" className="font-display text-lg font-semibold text-foreground">Check your unit economics</h2>
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="What do these terms mean?"
                title="What do these terms mean?"
                className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Info className="h-3.5 w-3.5" aria-hidden />
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-[min(92vw,380px)] max-h-[70vh] overflow-y-auto p-0">
              <div className="border-b border-border px-4 py-3">
                <p className="font-display text-base font-semibold text-foreground">What the terms mean</p>
              </div>
              <dl className="divide-y divide-border">
                {TERMS.map((t) => (
                  <div key={t.term} className="px-4 py-3">
                    <dt className="text-sm font-semibold text-foreground">{t.term}</dt>
                    <dd className="mt-1 text-sm leading-relaxed text-muted-foreground">{t.meaning}</dd>
                  </div>
                ))}
              </dl>
            </PopoverContent>
          </Popover>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          This runs the same calculation as the Strategy module. Change any number.
        </p>
      </div>

      <div className="grid gap-x-4 gap-y-3 px-5 py-5 sm:grid-cols-2">
        {FIELDS.map((f) => (
          <label key={f.key} className="block text-sm">
            <span className="text-muted-foreground">{f.label}</span>
            <span className="mt-1 flex items-center rounded-md border border-input bg-background focus-within:border-primary">
              <input
                inputMode="decimal"
                value={values[f.key]}
                onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                className="w-full bg-transparent px-3 py-2 font-mono text-sm text-foreground outline-none focus-visible:ring-0 focus-visible:ring-offset-0"
              />
              {f.unit && <span className="pr-3 font-mono text-xs text-muted-foreground">{f.unit}</span>}
            </span>
          </label>
        ))}
      </div>

      <div className="border-t border-border px-5 py-5" aria-live="polite">
        {failed(out) ? (
          <p className="text-sm text-muted-foreground">{out.error}</p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4">
              <div><dt className="text-xs text-muted-foreground">Cost to win a customer</dt><dd className="mt-1 font-mono text-lg text-foreground">{inr(out.result.cac)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Lifetime value</dt><dd className="mt-1 font-mono text-lg text-foreground">{inr(out.result.ltv)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">LTV to CAC</dt><dd className="mt-1 font-mono text-lg text-foreground">{out.result.ratio === null ? "n/a" : `${out.result.ratio}x`}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Payback</dt><dd className="mt-1 font-mono text-lg text-foreground">{out.result.paybackMonths === null ? "n/a" : `${out.result.paybackMonths} mo`}</dd></div>
            </dl>
            <p className="mt-4 text-xs leading-relaxed text-muted-foreground">{out.result.assumptions[0]}.</p>
          </>
        )}
      </div>
    </section>
  );
}
