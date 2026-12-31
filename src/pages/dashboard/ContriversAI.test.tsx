/* eslint-disable @typescript-eslint/no-explicit-any */
vi.mock("@/lib/phase1Availability", () => ({ phase1Enabled: true }));
/** The chat "Pitch Studio" module was removed in favour of the benchmark-based page; old links go there, saved old chats still open. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { cleanup, render, screen } from "@/test/dom";

vi.mock("@/components/ai-hub/AIHubLayout", () => ({ AIHubLayout: ({ moduleKey, children }: any) => <div data-testid="layout">{moduleKey}{children}</div> }));
vi.mock("@/components/ai-hub/AIChat", () => ({ AIChat: ({ moduleKey }: any) => <div data-testid="chat">{moduleKey}</div> }));
import ContriversAI from "./ContriversAI";

const at = (path: string) => render(<MemoryRouter initialEntries={[path]}><Routes>
  <Route path="/dashboard/ai" element={<ContriversAI />} /><Route path="/dashboard/ai/:moduleKey" element={<ContriversAI />} /><Route path="/dashboard/ai/:moduleKey/:conversationId" element={<ContriversAI />} />
  <Route path="/dashboard/pitch-evaluation" element={<div data-testid="pitch-page" />} /></Routes></MemoryRouter>);
afterEach(cleanup);

describe("ContriversAI routing", () => {
  it("/dashboard/ai/pitch_feedback goes to the benchmark Pitch Studio", () => { at("/dashboard/ai/pitch_feedback"); expect(screen.getByTestId("pitch-page")).toBeTruthy(); expect(screen.queryByTestId("chat")).toBeNull(); });
  it("a saved old pitch chat still opens", () => { at("/dashboard/ai/pitch_feedback/abc"); expect(screen.getByTestId("chat").textContent).toBe("pitch_feedback"); });
  it("opens a general conversation without requiring a startup module", () => { at("/dashboard/ai"); expect(screen.getByTestId("chat").textContent).toBe("general"); });
  it("opens a saved general conversation", () => { at("/dashboard/ai/general/abc"); expect(screen.getByTestId("chat").textContent).toBe("general"); });
  it("other modules are unaffected", () => { at("/dashboard/ai/strategy"); expect(screen.getByTestId("chat").textContent).toBe("strategy"); });
});
