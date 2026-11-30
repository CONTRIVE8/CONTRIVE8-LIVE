/** Cover / profile photo upload: choose -> check -> frame in the editor -> Save Photo uploads the CROPPED file -> success or a clear error. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRoot, Root } from "react-dom/client";
import { act } from "react";
import "@/test/renderHook";

(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const h = vi.hoisted(() => ({
  toast: vi.fn(), start: vi.fn(), clear: vi.fn(), abort: vi.fn(), hasImage: false,
  onProgress: undefined as undefined | ((f: number) => void),
  resolve: (() => undefined) as (v?: unknown) => void, reject: (() => undefined) as (e: Error) => void,
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/hooks/useProfilePage", () => ({
  useProfileImage: () => ({ hasImage: h.hasImage, currentUrl: h.hasImage ? "https://x/current.png" : null, start: h.start, clear: h.clear }),
}));
// jsdom cannot decode pictures: the real checks (type/size/dimensions/real content) are covered in photoCrop.test.ts. Here: the same type and size rules, then "looks fine".
vi.mock("@/lib/photoCrop", async () => {
  const real = await vi.importActual<typeof import("@/lib/photoCrop")>("@/lib/photoCrop");
  const { validateProfileImage } = await import("@/lib/profileImage");
  return { ...real, inspectImage: async (f: File, kind: "avatar" | "cover") => ({ error: validateProfileImage(f, kind) }) };
});
vi.mock("@/components/profile/PhotoEditor", () => ({
  PhotoEditor: ({ onSave, onCancel, disabled, src }: { onSave: (b: Blob) => void; onCancel: () => void; disabled?: boolean; src: string }) => (
    <div data-testid="photo-editor" data-src={src}>
      <button onClick={() => onSave(new Blob(["cropped"], { type: "image/jpeg" }))} disabled={disabled}>Save Photo</button>
      <button onClick={onCancel}>Cancel editor</button>
    </div>
  ),
}));

import { ImageUploadDialog } from "./ImageUploadDialog";

let root: Root;
const onOpenChange = vi.fn();
const revoke = vi.fn();
function mount(kind: "avatar" | "cover" = "cover") {
  const el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  act(() => root.render(<ImageUploadDialog kind={kind} open onOpenChange={onOpenChange} />));
}
const body = () => document.body.textContent ?? "";
const buttons = () => Array.from(document.body.querySelectorAll('[role="dialog"] button')) as HTMLButtonElement[];
const button = (text: string) => buttons().find((b) => b.textContent?.trim() === text);
const click = async (el: Element | null | undefined) => { expect(el, "element to click").toBeTruthy(); await act(async () => (el as HTMLElement).click()); };
const sized = (bytes: number, type = "image/png", name = "pic.png") => { const f = new File(["x"], name, { type }); Object.defineProperty(f, "size", { value: bytes }); return f; };
const choose = async (file: File) => {
  const input = document.body.querySelector('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
};
const progressbar = () => document.body.querySelector('[role="progressbar"]');
const editor = () => document.body.querySelector('[data-testid="photo-editor"]');

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = "";
  h.hasImage = false;
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = revoke;
  h.start.mockImplementation((_file: File, onProgress?: (f: number) => void) => {
    h.onProgress = onProgress;
    return { abort: h.abort, promise: new Promise((res, rej) => { h.resolve = res; h.reject = rej; }) };
  });
  h.clear.mockResolvedValue(undefined);
});

describe("choosing an image", () => {
  it("says which kind it is and the limits", () => {
    mount("cover");
    expect(body()).toContain("Change cover photo");
    expect(body()).toContain("up to 8 MB");
    document.body.innerHTML = "";
    mount("avatar");
    expect(body()).toContain("Change profile photo");
    expect(body()).toContain("up to 5 MB");
  });
  it("no editor and nothing to save until a picture is chosen", () => {
    mount();
    expect(editor()).toBeNull();
    expect(button("Save Photo")).toBeUndefined();
  });
  it("a valid image opens the editor on the chosen picture; choosing alone uploads nothing", async () => {
    mount();
    await choose(sized(1000));
    expect(editor()?.getAttribute("data-src")).toBe("blob:preview");
    expect(h.start).not.toHaveBeenCalled();
  });
  it("a PDF is refused with a clear message and no editor", async () => {
    mount();
    await choose(sized(1000, "application/pdf", "cv.pdf"));
    expect(document.body.querySelector('[role="alert"]')?.textContent).toMatch(/JPG, PNG, WebP or GIF/);
    expect(editor()).toBeNull();
  });
  it("an SVG is refused (it can carry scripts)", async () => {
    mount();
    await choose(sized(1000, "image/svg+xml", "x.svg"));
    expect(editor()).toBeNull();
  });
  it("an oversized image is refused", async () => {
    mount("cover");
    await choose(sized(9 * 1024 * 1024));
    expect(document.body.querySelector('[role="alert"]')?.textContent).toMatch(/over 8 MB/);
    expect(editor()).toBeNull();
  });
  it("a photo has a tighter limit than a cover", async () => {
    mount("avatar");
    await choose(sized(6 * 1024 * 1024));
    expect(document.body.querySelector('[role="alert"]')?.textContent).toMatch(/over 5 MB/);
  });
  it("a bad pick replaces an earlier good one (you can't save the wrong thing)", async () => {
    mount();
    await choose(sized(1000));
    await choose(sized(1000, "application/pdf", "x.pdf"));
    expect(editor()).toBeNull();
  });
});

describe("uploading the cropped photo", () => {
  it("uploads the CROPPED jpeg (not the original), shows live progress, then confirms and closes", async () => {
    mount("cover");
    const original = sized(1000);
    await choose(original);
    await click(button("Save Photo"));
    expect(h.start).toHaveBeenCalledTimes(1);
    const sent = h.start.mock.calls[0][0] as File;
    expect(sent).not.toBe(original);
    expect(sent.type).toBe("image/jpeg");
    expect(sent.name).toBe("cover.jpg");
    expect(progressbar()).not.toBeNull();
    await act(async () => h.onProgress?.(0.42));
    expect(progressbar()?.getAttribute("aria-valuenow")).toBe("42");
    expect(body()).toContain("Uploading… 42%");
    await act(async () => h.resolve({ url: "u", path: "p" }));
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Cover photo updated" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
  it("the profile photo confirms with its own message", async () => {
    mount("avatar");
    await choose(sized(1000));
    await click(button("Save Photo"));
    await act(async () => h.resolve({ url: "u", path: "p" }));
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Profile photo updated" }));
  });
  it("repeated clicks start only ONE upload", async () => {
    mount();
    await choose(sized(1000));
    const save = button("Save Photo")!;
    await click(save); await click(save); await click(save);
    expect(h.start).toHaveBeenCalledTimes(1);
  });
  it("three taps in the SAME instant still start only one upload", async () => {
    mount();
    await choose(sized(1000));
    const save = button("Save Photo")!;
    await act(async () => { save.click(); save.click(); save.click(); });
    expect(h.start).toHaveBeenCalledTimes(1);
  });
  it("the editor is locked while uploading", async () => {
    mount();
    await choose(sized(1000));
    await click(button("Save Photo"));
    expect(button("Save Photo")!.disabled).toBe(true);
    expect(button("Choose a different image")!.disabled).toBe(true);
  });
  it("a failure shows the reason, does not claim success, keeps the dialog open and offers Try again (the old photo is untouched)", async () => {
    h.hasImage = true;
    mount();
    await choose(sized(1000));
    await click(button("Save Photo"));
    await act(async () => h.reject(new Error("new row violates row-level security policy")));
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain("row-level security");
    expect(h.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Cover photo updated" }));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(h.clear).not.toHaveBeenCalled();
    expect(button("Try again")).toBeTruthy();
  });
  it("Try again retries with the same cropped file and can then succeed", async () => {
    mount();
    await choose(sized(1000));
    await click(button("Save Photo"));
    const first = h.start.mock.calls[0][0];
    await act(async () => h.reject(new Error("network down")));
    await click(button("Try again"));
    expect(h.start).toHaveBeenCalledTimes(2);
    expect(h.start.mock.calls[1][0]).toBe(first);
    await act(async () => h.resolve({ url: "u", path: "p" }));
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Cover photo updated" }));
    expect(document.body.querySelector('[role="alert"]')).toBeNull();
  });
  it("Cancel upload aborts it, saves nothing, and shows no error", async () => {
    mount();
    await choose(sized(1000));
    await click(button("Save Photo"));
    await click(button("Cancel upload"));
    expect(h.abort).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    await act(async () => h.reject(new Error("Upload cancelled")));
    expect(h.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Cover photo updated" }));
    expect(document.body.querySelector('[role="alert"]')).toBeNull();
  });
  it("closing with Escape mid-upload also cancels it", async () => {
    mount();
    await choose(sized(1000));
    await click(button("Save Photo"));
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(h.abort).toHaveBeenCalled();
  });
  it("cancelling in the editor just closes (nothing to abort, nothing uploaded)", async () => {
    mount();
    await choose(sized(1000));
    await click(button("Cancel editor"));
    expect(h.abort).not.toHaveBeenCalled();
    expect(h.start).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("remove and replace", () => {
  it("Remove is offered only when there is a current image", () => {
    mount();
    expect(button("Remove")).toBeFalsy();
    document.body.innerHTML = "";
    h.hasImage = true;
    mount();
    expect(button("Remove")).toBeTruthy();
    expect(button("Replace image")).toBeTruthy();
  });
  it("shows the CURRENT image until a new one is chosen, then the editor; can't remove and replace at once", async () => {
    h.hasImage = true;
    mount();
    expect(document.body.querySelector('[role="dialog"] img')?.getAttribute("src")).toBe("https://x/current.png");
    await choose(sized(1000));
    expect(editor()).not.toBeNull();
    expect(button("Remove")).toBeFalsy();
  });
  it("Remove clears it, confirms, and closes (falls back to the gradient)", async () => {
    h.hasImage = true;
    mount("cover");
    await click(button("Remove"));
    expect(h.clear).toHaveBeenCalledTimes(1);
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Cover photo removed" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
  it("two taps on Remove in the same instant remove once", async () => {
    h.hasImage = true;
    mount();
    const remove = button("Remove")!;
    await act(async () => { remove.click(); remove.click(); });
    expect(h.clear).toHaveBeenCalledTimes(1);
  });
  it("a failed removal shows the reason and doesn't claim success", async () => {
    h.hasImage = true;
    h.clear.mockRejectedValue(new Error("update denied"));
    mount();
    await click(button("Remove"));
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain("update denied");
    expect(h.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Cover photo removed" }));
  });
  it("frees the preview's memory when closed", async () => {
    mount();
    await choose(sized(1000));
    act(() => root.unmount());
    expect(revoke).toHaveBeenCalledWith("blob:preview");
  });
});
