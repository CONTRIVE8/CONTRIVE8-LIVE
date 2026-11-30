import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react";
import "@/test/renderHook"; // sets IS_REACT_ACT_ENVIRONMENT

const hook = vi.hoisted(() => ({ state: {} as Record<string, unknown>, refetch: vi.fn(), lastArgs: [] as unknown[] }));
vi.mock("@/hooks/useAttachmentUrl", () => ({
  useAttachmentUrl: (...args: unknown[]) => {
    hook.lastArgs = args;
    return { ...hook.state, refetch: hook.refetch };
  },
}));

import { MessageAttachment } from "./MessageAttachment";

function render(ui: React.ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(ui));
  return container;
}

beforeEach(() => {
  hook.state = { data: "https://signed.example/file?token=abc", isLoading: false, isError: false, isFetching: false };
  hook.refetch.mockClear();
  document.body.innerHTML = "";
});

describe("MessageAttachment", () => {
  it("shows a loading state while the signed URL is fetched", () => {
    hook.state = { data: undefined, isLoading: true, isError: false, isFetching: true };
    const c = render(<MessageAttachment path="a/b/c.png" type="image" name="c.png" size={10} />);
    expect(c.querySelector('[role="status"]')).not.toBeNull();
    expect(c.querySelector("img")).toBeNull();
  });

  it("renders an image from the SIGNED url, lazily, with alt text", () => {
    const c = render(<MessageAttachment path="a/b/c.png" type="image" name="holiday.png" size={10} />);
    const img = c.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("https://signed.example/file?token=abc");
    expect(img.getAttribute("alt")).toBe("holiday.png");
    expect(img.getAttribute("loading")).toBe("lazy");
  });

  it("requests the file via its storage PATH, never a public URL", () => {
    render(<MessageAttachment path="conv/user/x-photo.png" type="image" name="photo.png" size={10} />);
    expect(hook.lastArgs[0]).toBe("conv/user/x-photo.png");
  });

  it("renders a video with controls and metadata-only preload (no eager download)", () => {
    const c = render(<MessageAttachment path="a/b/c.mp4" type="video" name="clip.mp4" size={10} />);
    const v = c.querySelector("video")!;
    expect(v.hasAttribute("controls")).toBe(true);
    expect(v.getAttribute("preload")).toBe("metadata");
  });

  it("renders a document as a download card with name and size, safe link attributes", () => {
    const c = render(<MessageAttachment path="a/b/c.pdf" type="file" name="CV.pdf" size={2048} />);
    expect(c.textContent).toContain("CV.pdf");
    expect(c.textContent).toContain("2 KB");
    const a = c.querySelector("a")!;
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    expect(hook.lastArgs[1]).toBe("CV.pdf"); // asks for a download-disposition URL
  });

  it("does not ask for a download URL for images and videos", () => {
    render(<MessageAttachment path="a/b/c.png" type="image" name="c.png" size={1} />);
    expect(hook.lastArgs[1]).toBeUndefined();
  });

  it("shows an error with a working Retry instead of a broken image", () => {
    hook.state = { data: undefined, isLoading: false, isError: true, isFetching: false };
    const c = render(<MessageAttachment path="a/b/c.png" type="image" name="c.png" size={1} />);
    expect(c.querySelector('[role="alert"]')?.textContent).toMatch(/couldn't load/i);
    expect(c.querySelector("img")).toBeNull();
    act(() => (c.querySelector("button") as HTMLButtonElement).click());
    expect(hook.refetch).toHaveBeenCalledTimes(1);
  });

  it("falls back to a generic label when the file has no name", () => {
    const c = render(<MessageAttachment path="a/b/c.pdf" type="file" name={null} size={null} />);
    expect(c.textContent).toContain("File");
  });
});
