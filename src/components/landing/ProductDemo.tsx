import { UnitEconomicsDemo } from "./UnitEconomicsDemo";

/** A working slice of the product: the same finance code the Strategy module runs, usable without signing in. */
export function ProductDemo() {
  return (
    <section className="border-t border-border py-20 sm:py-24">
      <div className="container mx-auto px-4 sm:px-6">
        <div className="mx-auto grid max-w-6xl items-center gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.18em] text-muted-foreground">Try it now</p>
            <h2 className="mt-4 font-display text-3xl sm:text-4xl font-semibold tracking-tight text-foreground">
              A live look at the Strategy module
            </h2>
            <p className="mt-4 text-base text-muted-foreground leading-relaxed">
              Enter your numbers and see your cost to win a customer, lifetime value and payback time. No account needed.
            </p>
          </div>
          <UnitEconomicsDemo />
        </div>
      </div>
    </section>
  );
}
