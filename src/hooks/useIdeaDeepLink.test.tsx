/** /dashboard/ideas?idea=<id> opens that idea (how Saved Ideas open one). */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import { act } from "react";
import { renderHook } from "@/test/renderHook";

const h = vi.hoisted(() => ({ toast: vi.fn(), calls: [] as string[][], result: { data: null as unknown, error: null as unknown } }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (t: string) => {
      const api = {
        select: () => api,
        eq: (c: string, v: unknown) => { h.calls.push([t, c, String(v)]); return api; },
        maybeSingle: () => (h.result.error ? Promise.reject(h.result.error) : Promise.resolve({ data: h.result.data, error: null })),
      };
      return api;
    },
  },
}));

import { useIdeaDeepLink } from "./useIdeaDeepLink";

const ID = "123e4567-e89b-12d3-a456-426614174000";
const sleep = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
function setup(url: string, onIdea = vi.fn()) {
  let search = "";
  const wrapper = ({ children }: { children: React.ReactNode }) => <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>;
  const hook = renderHook(() => { search = useLocation().search; useIdeaDeepLink(onIdea); return null; }, { wrapper });
  return { onIdea, search: () => search, hook };
}

beforeEach(() => { vi.clearAllMocks(); h.calls = []; h.result = { data: { id: ID, title: "Solar" }, error: null }; });

describe("useIdeaDeepLink", () => {
  it("does nothing when there is no ?idea= parameter", async () => {
    const { onIdea } = setup("/dashboard/ideas");
    await sleep();
    expect(onIdea).not.toHaveBeenCalled();
    expect(h.calls).toEqual([]);
  });
  it("opens the idea, asking for PUBLISHED ideas only (the same rule everyone gets)", async () => {
    const { onIdea } = setup(`/dashboard/ideas?idea=${ID}`);
    await sleep();
    expect(h.calls).toEqual([["ideas", "id", ID], ["ideas", "is_published", "true"]]);
    expect(onIdea).toHaveBeenCalledWith({ id: ID, title: "Solar" });
  });
  it("removes the parameter afterwards so closing the idea doesn't reopen it", async () => {
    const { search } = setup(`/dashboard/ideas?idea=${ID}&domain=AI`);
    await sleep();
    expect(search()).toBe("?domain=AI");
  });
  it("says so (and opens nothing) when the idea is no longer available", async () => {
    h.result = { data: null, error: null };
    const { onIdea } = setup(`/dashboard/ideas?idea=${ID}`);
    await sleep();
    expect(onIdea).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "That idea is no longer available" }));
  });
  it("a malformed id never reaches the database, and the parameter is cleared", async () => {
    const { onIdea, search } = setup("/dashboard/ideas?idea=1;drop table ideas");
    await sleep();
    expect(h.calls).toEqual([]);
    expect(onIdea).not.toHaveBeenCalled();
    expect(search()).toBe("");
  });
  it("a failed lookup shows an error instead of failing silently", async () => {
    h.result = { data: null, error: new Error("network") };
    const { onIdea, search } = setup(`/dashboard/ideas?idea=${ID}`);
    await sleep();
    expect(onIdea).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));
    expect(search()).toBe("");
  });
});
