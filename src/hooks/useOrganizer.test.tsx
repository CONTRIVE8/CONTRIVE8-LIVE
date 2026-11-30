/** What the browser actually sends: only the columns it may write, the right RPCs, and uploads inside the person's own folder. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { renderHook } from "@/test/renderHook";
import { waitFor } from "@/test/dom";
import { emptyDraft } from "@/lib/organizerRules";

const h = vi.hoisted(() => ({ calls: [] as { kind: string; name: string; args: unknown }[], rpcResult: {} as Record<string, unknown>, rpcError: null as string | null, insertId: "new-1", uploads: [] as { bucket: string; path: string; type: string }[], uploadError: null as string | null }));
const builder = (table: string) => {
  const b: Record<string, unknown> = {};
  const chain = () => b;
  for (const k of ["select", "eq", "neq", "order", "limit"]) b[k] = chain;
  b.insert = (row: unknown) => { h.calls.push({ kind: "insert", name: table, args: row }); return { select: () => ({ single: async () => ({ data: { id: h.insertId }, error: null }) }) }; };
  b.update = (row: unknown) => { h.calls.push({ kind: "update", name: table, args: row }); return { eq: async () => ({ error: null }) }; };
  b.maybeSingle = async () => ({ data: null, error: null });
  return b;
};
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));
// the server-side verifier and download audit are covered in src/security/uploadVerify.test.ts; here they must not add calls to the mocked client
vi.mock("@/lib/uploadPolicy", async (orig) => ({ ...(await orig<typeof import("@/lib/uploadPolicy")>()), verifyOrThrow: vi.fn(async () => undefined), auditDownload: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  from: (t: string) => builder(t),
  rpc: async (name: string, args: unknown) => { h.calls.push({ kind: "rpc", name, args }); return h.rpcError ? { data: null, error: { message: h.rpcError } } : { data: h.rpcResult[name] ?? null, error: null }; },
  storage: { from: (bucket: string) => ({ upload: async (path: string, file: File) => { if (h.uploadError) return { error: new Error(h.uploadError) }; h.uploads.push({ bucket, path, type: file.type }); return { error: null }; }, getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x.supabase.co/storage/v1/object/public/${bucket}/${p}` } }), createSignedUrl: async () => ({ data: { signedUrl: "https://signed" }, error: null }) }) },
} }));
import { bannerUrl, useAdminSubmissionActions, useMyApplication, useSubmissionActions } from "./useOrganizer";

const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{children}</QueryClientProvider>;
beforeEach(() => { h.calls.length = 0; h.rpcResult = {}; h.rpcError = null; h.uploads.length = 0; h.uploadError = null; });

describe("saving a draft", () => {
  it("inserts only organizer-writable columns (never status, owner or review fields) and returns the new id", async () => {
    const { result } = renderHook(() => useSubmissionActions(), { wrapper });
    let id = ""; await act(async () => { id = await result.current.saveDraft.mutateAsync({ draft: { ...emptyDraft(), title: "Hack" } }); });
    expect(id).toBe("new-1"); const row = h.calls.find((c) => c.kind === "insert")!.args as Record<string, unknown>;
    for (const forbidden of ["status", "owner_id", "reviewed_by", "review_note", "published_hackathon_id", "submitted_at"]) expect(Object.keys(row)).not.toContain(forbidden);
    expect(row.title).toBe("Hack");
  });
  it("updates an existing draft by id", async () => {
    const { result } = renderHook(() => useSubmissionActions(), { wrapper });
    await act(async () => { await result.current.saveDraft.mutateAsync({ id: "s1", draft: { ...emptyDraft(), title: "Edited" } }); });
    expect(h.calls.some((c) => c.kind === "update" && c.name === "hackathon_submissions")).toBe(true);
  });
  it("submits, withdraws through the database functions, passing only the id", async () => {
    const { result } = renderHook(() => useSubmissionActions(), { wrapper });
    await act(async () => { await result.current.submit.mutateAsync("s1"); await result.current.withdraw.mutateAsync("s1"); });
    expect(h.calls.filter((c) => c.kind === "rpc")).toEqual([{ kind: "rpc", name: "submit_hackathon_submission", args: { _id: "s1" } }, { kind: "rpc", name: "withdraw_hackathon_submission", args: { _id: "s1" } }]);
  });
  it("surfaces a database refusal as an error (nothing pretends it worked)", async () => {
    h.rpcError = "Please fix: Give the hackathon a title"; const { result } = renderHook(() => useSubmissionActions(), { wrapper });
    await act(async () => { await expect(result.current.submit.mutateAsync("s1")).rejects.toMatchObject({ message: expect.stringContaining("Please fix") }); });
  });
});

describe("uploads", () => {
  const MAGIC: Record<string, number[]> = { "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13], "application/pdf": [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34] };   // real signatures: the server-side rules look at the bytes
  const file = (type: string, size = 10) => Object.defineProperties(new File([new Uint8Array(MAGIC[type] ?? [0x78])], "f"), { type: { value: type }, size: { value: size } }) as File;
  it("puts a banner inside the person's own folder in the public bucket", async () => {
    const { result } = renderHook(() => useSubmissionActions(), { wrapper }); const path = await result.current.uploadBanner(file("image/png"));
    expect(path.startsWith("user-1/")).toBe(true); expect(path.endsWith(".png")).toBe(true); expect(h.uploads[0].bucket).toBe("hackathon-banners");
    expect(bannerUrl(path)).toContain("/hackathon-banners/user-1/");
  });
  it("puts the rules PDF in the private bucket, under the submission", async () => {
    const { result } = renderHook(() => useSubmissionActions(), { wrapper }); const path = await result.current.uploadDocument(file("application/pdf"), "s1");
    expect(path).toMatch(/^user-1\/s1\/.+\.pdf$/); expect(h.uploads[0].bucket).toBe("hackathon-documents");
  });
  it("refuses the wrong type or size before anything is sent", async () => {
    const { result } = renderHook(() => useSubmissionActions(), { wrapper });
    await expect(result.current.uploadBanner(file("image/svg+xml"))).rejects.toThrow(/PNG/); await expect(result.current.uploadBanner(file("image/png", 9 * 1048576))).rejects.toThrow(/too large/); await expect(result.current.uploadDocument(file("text/html"), "s1")).rejects.toThrow(/PDF/);
    expect(h.uploads).toHaveLength(0);
  });
});

describe("registering", () => {
  it("calls the registration function with the event, team and answers (never a user id)", async () => {
    const { result } = renderHook(() => useMyApplication("h1"), { wrapper });
    await act(async () => { await result.current.register.mutateAsync({ teamId: "t1", answers: { college: "X" }, contact: " 99 " }); });
    const c = h.calls.find((x) => x.name === "register_for_hackathon")!; expect(c.args).toEqual({ _hackathon: "h1", _team: "t1", _answers: { college: "X" }, _contact: "99" }); expect(JSON.stringify(c.args)).not.toContain("user-1");
  });
  it("reports 'full' or 'closed' refusals instead of showing success", async () => {
    h.rpcError = "This hackathon is full"; const { result } = renderHook(() => useMyApplication("h1"), { wrapper });
    await act(async () => { await expect(result.current.register.mutateAsync({ answers: {} })).rejects.toBeTruthy(); }); await waitFor(() => expect(result.current.register.isError).toBe(true));
  });
});

describe("admin decisions", () => {
  it("sends the decision, the reason and a banner base that points only at this project's public banner bucket", async () => {
    const { result } = renderHook(() => useAdminSubmissionActions(), { wrapper });
    await act(async () => { await result.current.review.mutateAsync({ id: "s1", decision: "reject", note: "Dates missing" }); });
    const a = h.calls.find((c) => c.name === "admin_review_hackathon_submission")!.args as Record<string, string>; expect(a._decision).toBe("reject"); expect(a._note).toBe("Dates missing"); expect(a._banner_base.endsWith("/storage/v1/object/public/hackathon-banners/")).toBe(true);
  });
});
