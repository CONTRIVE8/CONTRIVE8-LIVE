import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ err: null as { message: string; code?: string } | null }));
vi.mock("@/lib/adminApi", () => ({ rpc: async () => { if (h.err) { throw Object.assign(new Error(h.err.message), { code: h.err.code }); } return []; } }));
import { NOT_SET_UP, getMyFeedback } from "./platformFeedbackApi";

describe("feedback API errors", () => {
  it("says the server update is missing when the database function does not exist", async () => {
    h.err = { message: "Could not find the function public.my_platform_feedback(_audience) in the schema cache", code: "PGRST202" };
    await expect(getMyFeedback("student")).rejects.toThrow(NOT_SET_UP);
  });
  it("passes other errors through untouched", async () => { h.err = { message: "Not allowed", code: "42501" }; await expect(getMyFeedback("student")).rejects.toThrow("Not allowed"); });
  it("returns the rows when it works", async () => { h.err = null; await expect(getMyFeedback("student")).resolves.toEqual([]); });
});
