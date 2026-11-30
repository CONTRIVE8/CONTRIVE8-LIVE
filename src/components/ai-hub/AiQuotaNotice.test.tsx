/* eslint-disable @typescript-eslint/no-explicit-any */
/** The member's note: silent until 80% of an allowance, then plain counts; at the limit a friendly explanation with the reset time. Never tokens, cost or admin settings. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@/test/dom";
const h = vi.hoisted(() => ({ q: { data: undefined as any }, user: { id: "u" } as any }));
vi.mock("@/hooks/useAiQuotas", () => ({ useMyQuota: () => h.q }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: h.user }) }));
import { AiQuotaNotice } from "./AiQuotaNotice";
afterEach(cleanup);
const lim = (used: number, limit = 100) => ({ suspended: false, limits: [{ scope: "all", period: "day", used, limit, resets_at: "2026-11-03T00:00:00Z" }] });
describe("AiQuotaNotice", () => {
  it("renders nothing while loading, on error, or below 80%", () => { for (const d of [undefined, lim(10), lim(79)]) { h.q.data = d; const { container } = render(<AiQuotaNotice feature="ai-chat" />); expect(container.textContent).toBe(""); cleanup(); } });
  it("near the limit it shows the count", () => { h.q.data = lim(80); render(<AiQuotaNotice feature="ai-chat" />); expect(document.body.textContent).toBe("80 of 100 daily AI requests used."); });
  it("at the limit it explains and shows the reset time", () => { h.q.data = lim(100); render(<AiQuotaNotice feature="ai-chat" />); expect(document.body.textContent).toMatch(/You have reached your daily AI request limit \(100\/100\)\. Your quota resets at \d{1,2}:\d{2} (AM|PM)\./); });
  it("tells a paused person plainly", () => { h.q.data = { suspended: true, limits: [] }; render(<AiQuotaNotice feature="ai-chat" />); expect(document.body.textContent).toMatch(/paused on your account/); });
  it("shows no admin-only information", () => { h.q.data = lim(100); render(<AiQuotaNotice feature="ai-chat" />); expect(document.body.textContent).not.toMatch(/token|cost|policy|override|role|admin|ai-chat/i); });
});
