/** useProfileData: which profile is asked for, and when to say "loading" vs "not found". */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { renderHook } from "@/test/renderHook";

const h = vi.hoisted(() => ({ rpc: vi.fn(), auth: { user: null as { id: string } | null, isLoading: true } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ ...h.auth, updateProfile: vi.fn() }) }));
vi.mock("@/hooks/useConnections", () => ({ useConnections: () => ({}) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: h.rpc, storage: { from: () => ({}) }, auth: {} } }));

import { useProfileCounts, useProfileData } from "./useProfilePage";

const wrap = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
};
const sleep = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
/** Wait for what we actually expect, instead of hoping one tick is enough. */
async function until(condition: () => boolean, timeoutMs = 2000) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for the condition");
    await sleep(5);
  }
}
const row = { id: "alice-id", full_name: "Alice", username: "alice" };

beforeEach(() => { vi.clearAllMocks(); h.auth.user = null; h.auth.isLoading = true; h.rpc.mockResolvedValue({ data: [row], error: null }); });

describe("useProfileData", () => {
  it("your own profile: stays LOADING (never 'not found') while sign-in is still resolving", () => {
    const { result } = renderHook(() => useProfileData(undefined), { wrapper: wrap() });
    expect(result.current.isLoading).toBe(true);
    expect(result.current.notFound).toBe(false);
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it("your own profile: asks for YOUR id once signed in, never an id the page supplied", async () => {
    h.auth.user = { id: "me-id" }; h.auth.isLoading = false;
    const { result } = renderHook(() => useProfileData(undefined), { wrapper: wrap() });
    await until(() => result.current.profile !== null);
    expect(h.rpc).toHaveBeenCalledWith("get_profile", { _id: "me-id" });
    expect(result.current.profile).toMatchObject({ username: "alice" });
    expect(result.current.notFound).toBe(false);
  });

  it("an @username in the address looks the person up by username (lowercased)", async () => {
    h.auth.user = { id: "me-id" }; h.auth.isLoading = false;
    renderHook(() => useProfileData("@AliCe"), { wrapper: wrap() });
    await until(() => h.rpc.mock.calls.length > 0);
    expect(h.rpc).toHaveBeenCalledWith("get_profile", { _username: "alice" });
  });

  it("a profile id in the address looks the person up by id", async () => {
    h.auth.user = { id: "me-id" }; h.auth.isLoading = false;
    renderHook(() => useProfileData("123e4567-e89b-12d3-a456-426614174000"), { wrapper: wrap() });
    await until(() => h.rpc.mock.calls.length > 0);
    expect(h.rpc).toHaveBeenCalledWith("get_profile", { _id: "123e4567-e89b-12d3-a456-426614174000" });
  });

  it("a malformed address is 'not found' straight away, without asking the server", () => {
    h.auth.user = { id: "me-id" }; h.auth.isLoading = false;
    const { result } = renderHook(() => useProfileData("not a handle!"), { wrapper: wrap() });
    expect(result.current.notFound).toBe(true);
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it("an unknown person is 'not found'", async () => {
    h.auth.user = { id: "me-id" }; h.auth.isLoading = false;
    h.rpc.mockResolvedValue({ data: [], error: null });
    const { result } = renderHook(() => useProfileData("@nobody"), { wrapper: wrap() });
    await until(() => result.current.notFound);
    expect(result.current.notFound).toBe(true);
    expect(result.current.isError).toBe(false);
  });

  it("a server error is an ERROR (retryable), not 'not found'", async () => {
    h.auth.user = { id: "me-id" }; h.auth.isLoading = false;
    h.rpc.mockResolvedValue({ data: null, error: new Error("boom") });
    const { result } = renderHook(() => useProfileData("@alice"), { wrapper: wrap() });
    await until(() => result.current.isError);
    expect(result.current.isError).toBe(true);
    expect(result.current.notFound).toBe(false);
  });
});

describe("useProfileCounts - connection privacy", () => {
  it("passes a NULL connection count through as null (hidden), not as 0", async () => {
    h.rpc.mockResolvedValue({ data: [{ posts: 4, connections: null, projects: 0 }], error: null });
    const { result } = renderHook(() => useProfileCounts("alice-id"), { wrapper: wrap() });
    await until(() => result.current.data !== undefined);
    expect(result.current.data).toEqual({ posts: 4, connections: null });
  });
  it("a real count is still a number", async () => {
    h.rpc.mockResolvedValue({ data: [{ posts: 4, connections: "12", projects: 0 }], error: null });
    const { result } = renderHook(() => useProfileCounts("alice-id"), { wrapper: wrap() });
    await until(() => result.current.data !== undefined);
    expect(result.current.data).toEqual({ posts: 4, connections: 12 });
  });
});
