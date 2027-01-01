import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { InnovationPanel } from "./InnovationPanel";

const state = vi.hoisted(() => ({ id: "a" }));
vi.mock("@/contexts/ActiveWorkspaceContext", () => ({
  useActiveWorkspace: () => ({ activeWorkspace: { id: "a", stage: "MVP" } }),
}));
vi.mock("@/hooks/useCiosEvaluations", () => ({
  useLatestCiosEvaluation: () => ({ data: { workspace_id: state.id, created_at: "2026-12-01", result: { dimensions: { problem: 0, market: 79, team: 101 } } } }),
}));
vi.mock("./WorkspaceContextPicker", () => ({ WorkspaceContextPicker: () => null }));
afterEach(cleanup);
it("shows a real zero and hides missing or invalid scores", () => {
  state.id = "a";
  render(<MemoryRouter><InnovationPanel /></MemoryRouter>);
  expect(screen.getByText("0.0")).toBeTruthy();
  expect(screen.getByText("79.0")).toBeTruthy();
  expect(screen.getAllByText("—")).toHaveLength(4);
  expect(screen.getByRole("listitem", {current:"step"}).textContent).toContain("MVP");
});
it("does not show a different workspace's cached assessment", () => {
  state.id = "b";
  render(<MemoryRouter><InnovationPanel /></MemoryRouter>);
  expect(screen.getAllByText("—")).toHaveLength(6);
  expect(screen.queryByText("79.0")).toBeNull();
});
