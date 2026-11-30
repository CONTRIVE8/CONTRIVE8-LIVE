import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { uploadToSignedUrlWithProgress, UploadAbortedError } from "./uploadWithProgress";

/** A controllable stand-in for XMLHttpRequest. */
class FakeXHR {
  static last: FakeXHR;
  method = "";
  url = "";
  headers: Record<string, string> = {};
  body: FormData | null = null;
  status = 0;
  responseText = "";
  aborted = false;
  upload: { onprogress: ((e: ProgressEvent) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  constructor() {
    FakeXHR.last = this;
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v;
  }
  send(body: FormData) {
    this.body = body;
  }
  abort() {
    this.aborted = true;
    this.onabort?.();
  }
  // helpers used by tests
  progress(loaded: number, total: number, computable = true) {
    this.upload.onprogress?.({ loaded, total, lengthComputable: computable } as ProgressEvent);
  }
  respond(status: number, responseText = "") {
    this.status = status;
    this.responseText = responseText;
    this.onload?.();
  }
}

const base = {
  signedUrl: "https://proj.supabase.co/storage/v1/object/upload/sign/attachments/conv/user/abc-photo.png?token=tok123",
  headers: { Authorization: "Bearer user-jwt", apikey: "anon-key" },
};
const file = () => new File(["hello"], "photo.png", { type: "image/png" });

describe("uploadToSignedUrlWithProgress", () => {
  const original = globalThis.XMLHttpRequest;
  beforeEach(() => {
    // @ts-expect-error installing a fake
    globalThis.XMLHttpRequest = FakeXHR;
  });
  afterEach(() => {
    globalThis.XMLHttpRequest = original;
  });

  it("PUTs to the signed URL in the shape Supabase Storage expects", async () => {
    const h = uploadToSignedUrlWithProgress({ ...base, file: file() });
    const x = FakeXHR.last;
    expect(x.method).toBe("PUT");
    expect(x.url).toBe(base.signedUrl); // the token travels in the URL it was issued with
    expect(x.headers.Authorization).toBe("Bearer user-jwt"); // the USER's token, never a service key
    expect(x.headers.apikey).toBe("anon-key");
    expect(x.headers["x-upsert"]).toBe("false"); // never overwrite
    expect(x.body?.get("cacheControl")).toBe("3600");
    expect((x.body?.get("") as File).name).toBe("photo.png");
    x.respond(200);
    await h.promise;
  });

  it("works with no extra headers (the signed URL is self-authorising)", async () => {
    const h = uploadToSignedUrlWithProgress({ signedUrl: base.signedUrl, file: file() });
    expect(Object.keys(FakeXHR.last.headers)).toEqual(["x-upsert"]);
    FakeXHR.last.respond(200);
    await h.promise;
  });

  it("reports progress as a 0..1 fraction and finishes at 1", async () => {
    const seen: number[] = [];
    const h = uploadToSignedUrlWithProgress({ ...base, file: file(), onProgress: (p) => seen.push(p) });
    FakeXHR.last.progress(25, 100);
    FakeXHR.last.progress(50, 100);
    FakeXHR.last.respond(200);
    await h.promise;
    expect(seen).toEqual([0.25, 0.5, 1]);
  });

  it("ignores progress events with no known length", async () => {
    const seen: number[] = [];
    const h = uploadToSignedUrlWithProgress({ ...base, file: file(), onProgress: (p) => seen.push(p) });
    FakeXHR.last.progress(10, 0, false);
    FakeXHR.last.respond(200);
    await h.promise;
    expect(seen).toEqual([1]);
  });

  it("rejects with the server's message when storage refuses (e.g. policy denial)", async () => {
    const h = uploadToSignedUrlWithProgress({ ...base, file: file() });
    FakeXHR.last.respond(403, JSON.stringify({ message: "new row violates row-level security policy" }));
    await expect(h.promise).rejects.toThrow("new row violates row-level security policy");
  });

  it("exposes the HTTP status on the error (e.g. 409 = already uploaded)", async () => {
    const h = uploadToSignedUrlWithProgress({ ...base, file: file() });
    FakeXHR.last.respond(409, JSON.stringify({ message: "The resource already exists" }));
    await expect(h.promise).rejects.toMatchObject({ status: 409, message: "The resource already exists" });
  });

  it("falls back to a generic message for a non-JSON error body", async () => {
    const h = uploadToSignedUrlWithProgress({ ...base, file: file() });
    FakeXHR.last.respond(500, "<html>boom</html>");
    await expect(h.promise).rejects.toThrow("Upload failed (500)");
  });

  it("rejects with a friendly error on a network failure", async () => {
    const h = uploadToSignedUrlWithProgress({ ...base, file: file() });
    FakeXHR.last.onerror?.();
    await expect(h.promise).rejects.toThrow(/network/i);
  });

  it("can be cancelled, and cancelling is distinguishable from a failure", async () => {
    const h = uploadToSignedUrlWithProgress({ ...base, file: file() });
    h.abort();
    expect(FakeXHR.last.aborted).toBe(true);
    await expect(h.promise).rejects.toBeInstanceOf(UploadAbortedError);
  });
});
