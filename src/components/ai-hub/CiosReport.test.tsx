/** The CIOS report only displays engine output: it must tell "not calculated" apart from 0, and show the arithmetic. */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@/test/dom";
import { CiosReport } from "./CiosReport";
import { evaluateCios } from "@/lib/cios/engine";
import { STRONG, TEST_ONLY_PROBLEM_CONFIG } from "@/lib/cios/fixtures";

afterEach(cleanup);

describe("CiosReport", () => {
  it("with the Problem definition missing (production default), shows no final score and says why", () => {
    const r = evaluateCios(STRONG);
    expect(r.final).toBeNull();
    render(<CiosReport result={r} inputs={STRONG} />);
    const hero = screen.getByLabelText("CIOS final score");
    expect(within(hero).getByText("Not calculated")).toBeTruthy();
    expect(within(hero).getByText(/still needs/i)).toBeTruthy();
    expect(within(hero).queryByText(/^0$/)).toBeNull();
  });

  it("shows the arithmetic and the reproducibility result for a complete test evaluation", () => {
    const r = evaluateCios(STRONG, TEST_ONLY_PROBLEM_CONFIG);
    expect(r.final).not.toBeNull();
    render(<CiosReport result={r} inputs={STRONG} />);
    const hero = screen.getByLabelText("CIOS final score");
    expect(within(hero).getAllByText(/63/).length).toBeGreaterThan(0);
    expect(within(hero).getByText(/confidence modifier/)).toBeTruthy();
    expect(within(hero).getByText(/reality-check penalty/)).toBeTruthy();
  });

  it("expands a dimension to show weights and formula", () => {
    const r = evaluateCios(STRONG, TEST_ONLY_PROBLEM_CONFIG);
    render(<CiosReport result={r} inputs={STRONG} />);
    const header = screen.getByRole("button", { name: /Team/ });
    expect(header.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getAllByText(/Formula/).length).toBeGreaterThan(0);
  });

  it("says a claim without evidence was not assessed, instead of penalising it", () => {
    const r = evaluateCios({ ...STRONG, realityClaims: [{ label: "Market size", claimed: 100, evidenceSupported: null }] }, TEST_ONLY_PROBLEM_CONFIG);
    render(<CiosReport result={r} inputs={STRONG} />);
    expect(screen.queryByText(/not assessed|no penalty/i)).toBeTruthy();
  });

  it("flags that the stored result no longer matches its inputs", () => {
    const r = evaluateCios(STRONG);
    const tampered = { ...r, dimensions: { ...r.dimensions, market: 99 } };
    render(<CiosReport result={tampered} inputs={STRONG} />);
    expect(screen.getByText(/do NOT match/)).toBeTruthy();
  });

  it("lists every calculation step on request", () => {
    const r = evaluateCios(STRONG, TEST_ONLY_PROBLEM_CONFIG);
    render(<CiosReport result={r} inputs={STRONG} />);
    fireEvent.click(screen.getByRole("button", { name: /Every calculation step/ }));
    expect(screen.getByText(/Not yet defined in the CIOS specification/)).toBeTruthy();
  });
});
