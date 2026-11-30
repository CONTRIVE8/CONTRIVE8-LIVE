import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, act } from "@/test/renderHook";

const h = vi.hoisted(() => {
  const bucket = {
    createSignedUploadUrl: vi.fn(),
    uploadToSignedUrl: vi.fn(),
    remove: vi.fn(),
  };
  return { bucket, transfer: vi.fn() };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: vi.fn(async () => ({ data: { session: { access_token: "tok" } } })) },
    storage: { from: vi.fn(() => h.bucket) },
  },
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));
vi.mock("@/lib/uploadWithProgress", async (orig) => {
  const real = await orig<typeof import("@/lib/uploadWithProgress")>();
  return { ...real, uploadToSignedUrlWithProgress: h.transfer };
});

import { useAttachmentComposer } from "./useAttachmentComposer";
import { UploadAbortedError } from "@/lib/uploadWithProgress";

const CONV = "11111111-2222-3333-4444-555555555555";
const png = () => new File([Object.assign(new Uint8Array(100), [0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])], "photo.png", { type: "image/png" });

/** A transfer whose outcome the test controls. */
function controllableTransfer() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => ((resolve = res), (reject = rej)));
  const abort = vi.fn(() => reject(new UploadAbortedError()));
  h.transfer.mockImplementation(() => ({ promise, abort }));
  return { resolve, reject, abort };
}

beforeEach(() => {
  vi.clearAllMocks();
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
  h.bucket.createSignedUploadUrl.mockImplementation(async (path: string) => ({
    data: { signedUrl: "https://x/upload?token=t", token: "t", path },
    error: null,
  }));
  h.bucket.uploadToSignedUrl.mockResolvedValue({ data: {}, error: null });
  h.bucket.remove.mockResolvedValue({ data: [], error: null });
  h.transfer.mockImplementation(() => ({ promise: Promise.resolve(), abort: vi.fn() }));
});

describe("useAttachmentComposer", () => {
  it("rejects a disallowed file with a message and stages nothing", () => {
    const { result } = renderHook(() => useAttachmentComposer(CONV));
    let err: string | null = null;
    act(() => {
      err = result.current.select(new File(["x"], "virus.exe", { type: "application/x-msdownload" }));
    });
    expect(err).toMatch(/isn't supported/i);
    expect(result.current.pending).toBeNull();
  });

  it("stages an allowed image with a local preview", () => {
    const { result } = renderHook(() => useAttachmentComposer(CONV));
    act(() => {
      expect(result.current.select(png())).toBeNull();
    });
    expect(result.current.pending).toMatchObject({ kind: "image", status: "ready", previewUrl: "blob:preview" });
  });

  it("uploads into <conversation>/<user>/..., hands the metadata to send, then clears without deleting", async () => {
    const send = vi.fn(async () => {});
    const { result } = renderHook(() => useAttachmentComposer(CONV));
    act(() => void result.current.select(png()));

    let outcome;
    await act(async () => {
      outcome = await result.current.sendWith(send);
    });

    expect(outcome).toBe("sent");
    const path = h.bucket.createSignedUploadUrl.mock.calls[0][0] as string;
    expect(path.startsWith(`${CONV}/user-1/`)).toBe(true);
    expect(send).toHaveBeenCalledWith({ path, name: "photo.png", size: 100, mime: "image/png", kind: "image" });
    expect(h.bucket.remove).not.toHaveBeenCalled(); // the message now owns the file
    expect(result.current.pending).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:preview");
  });

  it("if the message fails to send, the uploaded file is DELETED again (no orphan) and can be retried", async () => {
    const { result } = renderHook(() => useAttachmentComposer(CONV));
    act(() => void result.current.select(png()));

    let outcome;
    await act(async () => {
      outcome = await result.current.sendWith(async () => {
        throw new Error("insert failed");
      });
    });

    expect(outcome).toBe("failed");
    const uploadedPath = h.bucket.createSignedUploadUrl.mock.calls[0][0];
    expect(h.bucket.remove).toHaveBeenCalledWith([uploadedPath]);
    expect(result.current.pending).toMatchObject({ status: "error", error: "insert failed" });

    // Retry: uploads again under a NEW path and succeeds
    await act(async () => {
      outcome = await result.current.sendWith(async () => {});
    });
    expect(outcome).toBe("sent");
    expect(h.bucket.createSignedUploadUrl.mock.calls[1][0]).not.toBe(uploadedPath);
  });

  it("an upload failure surfaces the reason, never calls send, and leaves nothing to clean", async () => {
    h.transfer.mockImplementation(() => ({
      promise: Promise.reject(Object.assign(new Error("new row violates row-level security policy"), { status: 403 })),
      abort: vi.fn(),
    }));
    const send = vi.fn();
    const { result } = renderHook(() => useAttachmentComposer(CONV));
    act(() => void result.current.select(png()));

    let outcome;
    await act(async () => {
      outcome = await result.current.sendWith(send);
    });

    expect(outcome).toBe("failed");
    expect(send).not.toHaveBeenCalled();
    expect(h.bucket.remove).not.toHaveBeenCalled(); // nothing was stored
    expect(h.bucket.uploadToSignedUrl).not.toHaveBeenCalled(); // a policy denial is NOT retried
    expect(result.current.pending?.error).toMatch(/row-level security/);
  });

  it("falls back to the library uploader on a transport-level failure (no HTTP status)", async () => {
    h.transfer.mockImplementation(() => ({ promise: Promise.reject(new Error("Network error")), abort: vi.fn() }));
    const send = vi.fn(async () => {});
    const { result } = renderHook(() => useAttachmentComposer(CONV));
    act(() => void result.current.select(png()));

    let outcome;
    await act(async () => {
      outcome = await result.current.sendWith(send);
    });
    expect(h.bucket.uploadToSignedUrl).toHaveBeenCalledTimes(1);
    expect(outcome).toBe("sent");
  });

  it("treats 'already exists' (409) as success rather than failing a retry", async () => {
    h.transfer.mockImplementation(() => ({
      promise: Promise.reject(Object.assign(new Error("exists"), { status: 409 })),
      abort: vi.fn(),
    }));
    const { result } = renderHook(() => useAttachmentComposer(CONV));
    act(() => void result.current.select(png()));
    let outcome;
    await act(async () => {
      outcome = await result.current.sendWith(async () => {});
    });
    expect(outcome).toBe("sent");
  });

  it("refuses to start a second send while one is in flight (no duplicate messages)", async () => {
    const t = controllableTransfer();
    const send = vi.fn(async () => {});
    const { result } = renderHook(() => useAttachmentComposer(CONV));
    act(() => void result.current.select(png()));

    let first!: Promise<string>;
    act(() => {
      first = result.current.sendWith(send);
    });
    await vi.waitFor(() => expect(h.transfer).toHaveBeenCalled());

    let second;
    await act(async () => {
      second = await result.current.sendWith(send);
    });
    expect(second).toBe("busy");

    await act(async () => {
      t.resolve();
      await first;
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("removing the attachment mid-upload cancels the transfer and sends nothing", async () => {
    const t = controllableTransfer();
    const send = vi.fn();
    const { result } = renderHook(() => useAttachmentComposer(CONV));
    act(() => void result.current.select(png()));

    let run!: Promise<string>;
    act(() => {
      run = result.current.sendWith(send);
    });
    await vi.waitFor(() => expect(h.transfer).toHaveBeenCalled());

    let outcome;
    await act(async () => {
      result.current.remove();
      outcome = await run;
    });
    expect(t.abort).toHaveBeenCalled();
    expect(outcome).toBe("cancelled");
    expect(send).not.toHaveBeenCalled();
    expect(result.current.pending).toBeNull();
  });

  it("switching conversation discards the staged attachment", () => {
    const { result, rerender } = renderHook(({ id }) => useAttachmentComposer(id), { initialProps: { id: CONV } });
    act(() => void result.current.select(png()));
    expect(result.current.pending).not.toBeNull();
    rerender({ id: "99999999-2222-3333-4444-555555555555" });
    expect(result.current.pending).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalled();
  });

  it("does nothing when there is no staged attachment", async () => {
    const { result } = renderHook(() => useAttachmentComposer(CONV));
    let outcome;
    await act(async () => {
      outcome = await result.current.sendWith(vi.fn());
    });
    expect(outcome).toBe("none");
  });

  it("uploads a document with its canonical type when the browser reported none (server rejects unknown types)", async () => {
    const send = vi.fn(async () => {});
    const { result } = renderHook(() => useAttachmentComposer(CONV));
    act(() => void result.current.select(new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0])], "cv.docx", { type: "" })));
    await act(async () => {
      await result.current.sendWith(send);
    });
    const uploaded = h.transfer.mock.calls[0][0].file as File;
    expect(uploaded.type).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }),
    );
  });
});
