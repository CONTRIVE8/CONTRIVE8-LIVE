/** Resume upload / replace / remove / open: what is sent to private storage and what the screen is told. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { renderHook } from "@/test/renderHook";

const h = vi.hoisted(() => ({
  upload: vi.fn(), remove: vi.fn(), createSignedUrl: vi.fn(), rpc: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { storage: { from: (b: string) => ({ upload: (...a: unknown[]) => h.upload(b, ...a), remove: (...a: unknown[]) => h.remove(b, ...a), createSignedUrl: (...a: unknown[]) => h.createSignedUrl(b, ...a) }) }, rpc: (...a: unknown[]) => h.rpc(...a) },
}));


// the server-side verifier and download audit are covered in src/security/uploadVerify.test.ts; here they must not add calls to the mocked client
vi.mock("@/lib/uploadPolicy", async (orig) => ({ ...(await orig<typeof import("@/lib/uploadPolicy")>()), verifyOrThrow: vi.fn(async () => undefined), auditDownload: vi.fn() }));

import { openResume, useResume } from "./useResume";

const wrap = () => { const c = new QueryClient(); return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={c}>{children}</QueryClientProvider>; };
const pdf = (name = "My CV.pdf", body = "%PDF-1.7 fake", size?: number) => { const f = new File([body], name, { type: "application/pdf" }); if (size) Object.defineProperty(f, "size", { value: size }); return f; };

beforeEach(() => {
  vi.clearAllMocks();
  h.upload.mockResolvedValue({ data: {}, error: null }); h.remove.mockResolvedValue({ data: [], error: null });
  h.rpc.mockResolvedValue({ data: null, error: null }); h.createSignedUrl.mockResolvedValue({ data: { signedUrl: "https://signed.example/x?token=1" }, error: null });
});

describe("upload", () => {
  it("sends the PDF to the PRIVATE bucket at {user id}/resume.pdf, then records it", async () => {
    const { result } = renderHook(() => useResume("u1"), { wrapper: wrap() });
    await act(async () => { await result.current.upload(pdf()); });
    expect(h.upload).toHaveBeenCalledWith("talent-resumes", "u1/resume.pdf", expect.any(File), expect.objectContaining({ upsert: true, contentType: "application/pdf" }));
    expect(h.rpc).toHaveBeenCalledWith("set_my_resume", { _name: "My CV.pdf", _size: expect.any(Number) });
    expect(result.current.status).toBe("idle");
  });
  it("never builds a public URL", async () => {
    const { result } = renderHook(() => useResume("u1"), { wrapper: wrap() });
    await act(async () => { await result.current.upload(pdf()); });
    expect(JSON.stringify(h.rpc.mock.calls)).not.toMatch(/http|publicUrl/);
  });
  it("refuses a non-PDF without touching the network", async () => {
    const { result } = renderHook(() => useResume("u1"), { wrapper: wrap() });
    await act(async () => { await expect(result.current.upload(new File(["x"], "me.png", { type: "image/png" }))).rejects.toThrow(/Only PDF/); });
    expect(h.upload).not.toHaveBeenCalled();
    expect(result.current.error).toMatch(/Only PDF/);
  });
  it("refuses a renamed non-PDF (wrong signature)", async () => {
    const { result } = renderHook(() => useResume("u1"), { wrapper: wrap() });
    await act(async () => { await expect(result.current.upload(pdf("cv.pdf", "MZ not a pdf"))).rejects.toThrow(/real PDF/); });
    expect(h.upload).not.toHaveBeenCalled();
  });
  it("refuses a file over 10 MB", async () => {
    const { result } = renderHook(() => useResume("u1"), { wrapper: wrap() });
    await act(async () => { await expect(result.current.upload(pdf("big.pdf", "%PDF-", 11 * 1024 * 1024))).rejects.toThrow(/limit/); });
    expect(h.upload).not.toHaveBeenCalled();
  });
  it("shows a friendly error when storage refuses, and does not record anything", async () => {
    h.upload.mockResolvedValue({ data: null, error: { message: "The object exceeded the maximum allowed size" } });
    const { result } = renderHook(() => useResume("u1"), { wrapper: wrap() });
    await act(async () => { await expect(result.current.upload(pdf())).rejects.toThrow(/too large/); });
    expect(h.rpc).not.toHaveBeenCalled();
    expect(result.current.status).toBe("idle");
  });
  it("reports a failed record step", async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: "Save your Talent profile first" } });
    const { result } = renderHook(() => useResume("u1"), { wrapper: wrap() });
    await act(async () => { await expect(result.current.upload(pdf())).rejects.toThrow(/Talent profile first/); });
  });
  it("needs a signed-in user", async () => {
    const { result } = renderHook(() => useResume(undefined), { wrapper: wrap() });
    await act(async () => { await expect(result.current.upload(pdf())).rejects.toThrow(/sign in/i); });
  });
});

describe("remove", () => {
  it("deletes the file first, then clears the record", async () => {
    const order: string[] = [];
    h.remove.mockImplementation(async () => { order.push("file"); return { error: null }; });
    h.rpc.mockImplementation(async (n: string) => { order.push(n); return { error: null }; });
    const { result } = renderHook(() => useResume("u1"), { wrapper: wrap() });
    await act(async () => { await result.current.remove(); });
    expect(h.remove).toHaveBeenCalledWith("talent-resumes", ["u1/resume.pdf"]);
    expect(order).toEqual(["file", "clear_my_resume"]);
  });
  it("if the file can't be deleted, the record is NOT cleared (nothing half-removed)", async () => {
    h.remove.mockResolvedValue({ error: { message: "Failed to fetch" } });
    const { result } = renderHook(() => useResume("u1"), { wrapper: wrap() });
    await act(async () => { await expect(result.current.remove()).rejects.toThrow(/connection/); });
    expect(h.rpc).not.toHaveBeenCalled();
  });
});

describe("opening someone's resume", () => {
  it("asks for a short-lived signed link and opens it in a new tab", async () => {
    const tab = { opener: {}, location: { href: "" }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    await openResume("owner1");
    expect(h.createSignedUrl).toHaveBeenCalledWith("talent-resumes", "owner1/resume.pdf", 60, undefined);
    expect(tab.location.href).toContain("signed.example");
    expect(tab.opener).toBeNull();
  });
  it("when the database says no, the tab is closed and the reason is plain", async () => {
    const tab = { opener: {}, location: { href: "" }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    h.createSignedUrl.mockResolvedValue({ data: null, error: { message: "Object not found" } });
    await expect(openResume("owner1")).rejects.toThrow();
    expect(tab.close).toHaveBeenCalled();
  });
});
