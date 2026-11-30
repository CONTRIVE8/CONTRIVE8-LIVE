/** The reusable question card: options, custom answers, skipping, editing, saved context, and never running without required numbers. */
import { describe, it, expect, vi, afterEach, beforeAll } from "vitest";
import { useState } from "react";
import { render, screen, cleanup, fireEvent, waitFor } from "@/test/dom";
import { QuestionCard } from "./QuestionCard";
import { TASK_SPECS } from "@/lib/questioning/specs";
import type { AnswerMap, TaskContext, TaskType } from "@/lib/questioning/types";

beforeAll(() => { Element.prototype.scrollIntoView = vi.fn(); });
afterEach(cleanup);

function Harness({ type, ctx = {}, request = "", initial = {}, onRun = vi.fn(), onSaved = vi.fn() }: { type: TaskType; ctx?: TaskContext; request?: string; initial?: AnswerMap; onRun?: (m: "full" | "partial") => void; onSaved?: (a: AnswerMap) => void }) {
  const [answers, setAnswers] = useState<AnswerMap>(initial);
  return <QuestionCard spec={TASK_SPECS[type]} answers={answers} ctx={ctx} request={request} onRun={onRun} onAnswers={(a) => { setAnswers(a); onSaved(a); }} />;
}
const type = (label: RegExp | string, v: string) => fireEvent.change(screen.getByLabelText(label), { target: { value: v } });
const btn = (name: RegExp | string) => screen.getByRole("button", { name });

describe("QuestionCard", () => {
  it("won't continue past a required number and says why", async () => {
    render(<Harness type="unit_economics" />);
    fireEvent.click(btn(/continue/i));
    expect((await screen.findAllByRole("alert")).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Revenue and margin/, { selector: "h3" })).toBeNull();
  });

  it("walks a multi-step flow, shows progress, reviews, then runs with all inputs", async () => {
    const onRun = vi.fn(); const saved = vi.fn();
    render(<Harness type="unit_economics" onRun={onRun} onSaved={saved} />);
    expect(screen.getByText(/Step 1 of 2/)).toBeTruthy();
    type(/marketing spend/i, "20000"); type(/sales spend/i, "10000"); type(/new customers won/i, "100");
    fireEvent.click(btn(/continue/i));
    await waitFor(() => screen.getByLabelText(/gross margin/i));
    expect(saved).toHaveBeenCalledTimes(1);
    expect(saved.mock.calls[0][0].marketingCost).toMatchObject({ number: 20000, source: "user" });
    type(/average revenue per customer per month/i, "500"); type(/gross margin/i, "60"); type(/customer lifetime/i, "12");
    fireEvent.click(btn(/continue/i));
    await waitFor(() => screen.getByText(/Check your answers/i));
    expect(screen.getByText("Rs 20,000")).toBeTruthy();
    fireEvent.click(btn(/^calculate$/i));
    expect(onRun).toHaveBeenCalledWith("full");
  });

  it("a deterministic task never offers to calculate without its required inputs", () => {
    render(<Harness type="unit_economics" />);
    expect(screen.getByText(/It will not guess these/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /calculate with what i have/i })).toBeNull();
  });

  it("single choice continues as soon as an option is picked; Other reveals a text box and needs text", async () => {
    const saved = vi.fn();
    render(<Harness type="pitch_support" onSaved={saved} />);
    fireEvent.click(screen.getByRole("radio", { name: "Rewrite my pitch narrative" }));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(saved.mock.calls[0][0].intent.optionIds).toEqual(["rewrite"]);
    // the follow-up question for that intent now appears
    await waitFor(() => screen.getByLabelText(/paste your pitch/i));
    cleanup();

    render(<Harness type="idea_validation" initial={{ idea: { source: "user", text: "x" } }} />);
    fireEvent.click(screen.getByRole("radio", { name: /other \/ something else/i }));
    const box = screen.getByLabelText(/your own answer/i);
    fireEvent.click(btn(/continue/i));
    expect(await screen.findByText(/Describe your answer/)).toBeTruthy();
    fireEvent.change(box, { target: { value: "Nepal" } });
    fireEvent.click(btn(/continue/i));
    await waitFor(() => expect(screen.queryByLabelText(/your own answer/i)).toBeNull());
  });

  it("multi-select toggles several options", () => {
    render(<Harness type="idea_validation" initial={{ idea: { source: "user", text: "x" } }} />);
    const a = screen.getByRole("checkbox", { name: "Customer interviews" }); const b = screen.getByRole("checkbox", { name: "Waitlist sign-ups" });
    fireEvent.click(a); fireEvent.click(b);
    expect(a.getAttribute("aria-checked")).toBe("true"); expect(b.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(a);
    expect(a.getAttribute("aria-checked")).toBe("false");
  });

  it("optional questions can be skipped and answered later", async () => {
    render(<Harness type="idea_validation" initial={{ idea: { source: "user", text: "x" } }} />);
    const skips = screen.getAllByRole("button", { name: "Skip" });
    fireEvent.click(skips[0]);
    expect(await screen.findByText(/\(skipped\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));
    expect(screen.queryByText(/\(skipped\)/)).toBeNull();
  });

  it("reuses saved startup details instead of asking again, and lets the person change them", async () => {
    const ctx: TaskContext = { targetUsers: "college students", workspace: { idea_name: "StudyBuddy", one_liner: "AI tutor" } };
    render(<Harness type="idea_validation" ctx={ctx} />);
    expect(screen.getByText("StudyBuddy - AI tutor")).toBeTruthy();
    expect(screen.queryByLabelText(/what is the idea or problem/i)).toBeNull();
    const change = screen.getAllByRole("button", { name: "Change" })[0];
    fireEvent.click(change);
    await waitFor(() => screen.getByLabelText(/what is the idea or problem/i));
  });

  it("a long first message answers the idea question itself", () => {
    render(<Harness type="idea_validation" request="Help me validate my idea: a marketplace connecting farmers directly with restaurants" />);
    expect(screen.getByText(/From your message/)).toBeTruthy();
  });

  it("CIOS: numbers carry an evidence source that defaults to founder claim, and the stronger sources are selectable", () => {
    render(<Harness type="cios_evaluation" initial={{ businessModel: { source: "user", optionIds: ["B2B SaaS"] }, seedStage: { source: "user", optionIds: ["yes"] } }} />);
    fireEvent.click(btn(/problem/i)); // jump to a section through the section chips
    expect(screen.queryByRole("combobox", { name: /where does this number come from/i })).toBeNull(); // nothing entered yet, no source to pick
    type(/how much does one occurrence of the problem cost/i, "5000");
    const source = screen.getByRole("combobox", { name: /where does this number come from/i });
    expect(source.textContent).toMatch(/founder claim/i);
  });

  it("section chips let the person go back and edit; partial CIOS calculation is offered once something is known", async () => {
    const onRun = vi.fn();
    render(<Harness type="cios_evaluation" onRun={onRun} initial={{ businessModel: { source: "user", optionIds: ["B2B SaaS"] }, seedStage: { source: "user", optionIds: ["yes"] }, customers: { source: "user", number: 500 } }} />);
    fireEvent.click(btn(/calculate with what i have/i));
    expect(onRun).toHaveBeenCalledWith("partial");
    fireEvent.click(screen.getByRole("button", { name: /basics/i }));
    await waitFor(() => expect(screen.getByRole("radio", { name: "B2B SaaS" }).getAttribute("aria-checked")).toBe("true"));
  });

  it("LLM tasks can answer now with assumptions", () => {
    const onRun = vi.fn();
    render(<Harness type="strategy_plan" onRun={onRun} />);
    fireEvent.click(btn(/answer now with assumptions/i));
    expect(onRun).toHaveBeenCalledWith("partial");
  });

  it("shows a retry that keeps answers when a run failed", () => {
    const retry = vi.fn();
    render(<QuestionCard spec={TASK_SPECS.unit_economics} answers={{ marketingCost: { source: "user", number: 1 } }} ctx={{}} request="" onAnswers={vi.fn()} onRun={vi.fn()} error="New customers must be above 0" onRetry={retry} />);
    expect(screen.getByText(/Your answers are saved/)).toBeTruthy();
    fireEvent.click(btn(/retry/i));
    expect(retry).toHaveBeenCalled();
  });
});
