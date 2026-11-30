import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@/test/dom";
import { TERMS, UnitEconomicsDemo } from "./UnitEconomicsDemo";

afterEach(cleanup);

describe("UnitEconomicsDemo terms help", () => {
  it("opens a list of plain-language meanings from the info button", () => {
    render(<UnitEconomicsDemo />);
    expect(screen.queryByText("What the terms mean")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "What do these terms mean?" }));
    expect(screen.getByText("What the terms mean")).toBeTruthy();
    const panel = within(screen.getByRole("dialog"));
    for (const t of TERMS) expect(panel.getByText(t.term)).toBeTruthy();
  });

  it("covers every label and result shown in the calculator", () => {
    const names = TERMS.map((t) => t.term).join(" | ");
    for (const w of ["Marketing spend", "Sales spend", "New customers", "Revenue per customer", "Gross margin", "Customer stays for", "CAC", "LTV", "LTV to CAC", "Payback"]) expect(names).toContain(w);
  });

  it("explains meanings only and never shows a formula", () => {
    for (const t of TERMS) {
      expect(t.meaning).not.toMatch(/[=×÷*/+]|\bdivided\b|\bmultiplied\b|\bformula\b/i);
    }
  });
});
