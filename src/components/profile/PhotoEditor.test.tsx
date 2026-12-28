/** The photo editor's controls really drive the saved crop: zoom buttons, slider, drag position, reset, cancel, Save Photo. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRoot, Root } from "react-dom/client";
import { act } from "react";
import "@/test/renderHook";

(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const h = vi.hoisted(() => ({
  props: null as null | React.ComponentProps<typeof import("react-easy-crop").default>,
  cropToBlob: vi.fn(),
}));
// A transparent stand-in for react-easy-crop: it exposes the props the editor gives it, and lets a test "drag" and "pinch".
vi.mock("react-easy-crop", () => ({
  default: (p: React.ComponentProps<typeof import("react-easy-crop").default>) => { h.props = p; return <div data-testid="cropper" data-zoom={p.zoom} data-x={p.crop.x} data-y={p.crop.y} data-shape={p.cropShape} data-aspect={p.aspect} />; },
}));
vi.mock("@/lib/photoCrop", () => ({ cropToBlob: (...a: unknown[]) => h.cropToBlob(...a) }));
vi.mock("@/components/ui/slider", () => ({
  Slider: ({ value, onValueChange, min, max, disabled, ...rest }: React.ComponentProps<typeof import("@/components/ui/slider").Slider>) => (
    <input type="range" role="slider" aria-label={rest["aria-label"]} min={min} max={max} step="0.01" value={value[0]} disabled={disabled} onChange={(e) => onValueChange([Number(e.target.value)])} />
  ),
}));

import { PhotoEditor, ZOOM_MAX, ZOOM_MIN } from "./PhotoEditor";

let root: Root; let host: HTMLElement;
const onSave = vi.fn(); const onCancel = vi.fn(); const onError = vi.fn();
const area = { x: 120, y: 40, width: 600, height: 600 };
const mount = async (kind: "avatar" | "cover" = "avatar") => {
  await act(async () => { root.render(<PhotoEditor src="blob:pic" kind={kind} onSave={onSave} onCancel={onCancel} onError={onError} />); });
  await act(async () => { h.props!.onCropComplete({ x: 0, y: 0, width: 100, height: 100 }, area); });   // the cropper reports the framed pixels
};
const btn = (name: string) => [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name) as HTMLButtonElement;
const zoomNow = () => Number(host.querySelector('[data-testid="cropper"]')!.getAttribute("data-zoom"));
const sleep = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

beforeEach(() => {
  vi.clearAllMocks();
  URL.createObjectURL = vi.fn(() => "blob:preview"); URL.revokeObjectURL = vi.fn();
  h.cropToBlob.mockResolvedValue(new Blob(["jpeg"], { type: "image/jpeg" }));
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe("framing controls", () => {
  it("avatar: round crop, square; cover: banner 3:1", async () => {
    await mount("avatar");
    const c = host.querySelector('[data-testid="cropper"]')!;
    expect([c.getAttribute("data-shape"), c.getAttribute("data-aspect")]).toEqual(["round", "1"]);
    act(() => root.unmount()); root = createRoot(host);
    await mount("cover");
    const c2 = host.querySelector('[data-testid="cropper"]')!;
    expect([c2.getAttribute("data-shape"), c2.getAttribute("data-aspect")]).toEqual(["rect", "3"]);
  });
  it("Zoom in / Zoom out buttons change the zoom the cropper uses, within limits", async () => {
    await mount();
    expect(zoomNow()).toBe(ZOOM_MIN);
    expect(btn("Zoom out").disabled).toBe(true);
    await act(async () => btn("Zoom in").click());
    expect(zoomNow()).toBeCloseTo(1.1);
    for (let i = 0; i < 50; i++) await act(async () => btn("Zoom in").click());
    expect(zoomNow()).toBe(ZOOM_MAX);
    expect(btn("Zoom in").disabled).toBe(true);
    await act(async () => btn("Zoom out").click());
    expect(zoomNow()).toBeCloseTo(ZOOM_MAX - 0.1);
  });
  it("the slider sets the zoom, and the readout follows", async () => {
    await mount();
    const slider = host.querySelector('input[role="slider"]') as HTMLInputElement;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(slider, "2.5"); slider.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(zoomNow()).toBe(2.5);
    expect(host.querySelector('[data-testid="zoom-readout"]')!.textContent).toBe("Zoom 250%");
  });
  it("zoom is clamped (a pinch past the limit cannot exceed it)", async () => {
    await mount();
    await act(async () => h.props!.onZoomChange(99));
    expect(zoomNow()).toBe(ZOOM_MAX);
    await act(async () => h.props!.onZoomChange(0.2));
    expect(zoomNow()).toBe(ZOOM_MIN);
  });
  it("dragging repositions horizontally AND vertically", async () => {
    await mount();
    await act(async () => h.props!.onCropChange({ x: 35, y: -20 }));
    const c = host.querySelector('[data-testid="cropper"]')!;
    expect([c.getAttribute("data-x"), c.getAttribute("data-y")]).toEqual(["35", "-20"]);
  });
  it("arrow keys nudge the picture (keyboard users can reposition)", async () => {
    await mount();
    const area = host.querySelector('[role="group"]')!;
    await act(async () => { area.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); area.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    const c = host.querySelector('[data-testid="cropper"]')!;
    expect(Number(c.getAttribute("data-x"))).toBeGreaterThan(0);
    expect(Number(c.getAttribute("data-y"))).toBeGreaterThan(0);
  });
  it("Reset returns to centred, 100%", async () => {
    await mount();
    await act(async () => { h.props!.onCropChange({ x: 50, y: 50 }); h.props!.onZoomChange(3); });
    await act(async () => btn("Reset").click());
    const c = host.querySelector('[data-testid="cropper"]')!;
    expect([c.getAttribute("data-x"), c.getAttribute("data-y"), zoomNow()]).toEqual(["0", "0", 1]);
  });
});

describe("Save Photo / Cancel", () => {
  it("crops the REAL framed pixels and hands the result over", async () => {
    await mount();
    await act(async () => h.props!.onZoomChange(2));
    await act(async () => h.props!.onCropComplete({ x: 0, y: 0, width: 100, height: 100 }, { x: 300, y: 200, width: 400, height: 400 }));   // the cropper's report after the zoom
    await act(async () => btn("Save Photo").click());
    expect(h.cropToBlob).toHaveBeenLastCalledWith("blob:pic", { x: 300, y: 200, width: 400, height: 400 }, "avatar");
    expect(onSave).toHaveBeenCalledTimes(1);
    expect((onSave.mock.calls[0][0] as Blob).type).toBe("image/jpeg");
  });
  it("different framing -> different crop (zoom is not decorative)", async () => {
    await mount();
    await act(async () => btn("Save Photo").click());
    const first = h.cropToBlob.mock.calls.at(-1)![1];
    await act(async () => h.props!.onCropComplete({ x: 0, y: 0, width: 100, height: 100 }, { x: 10, y: 10, width: 100, height: 100 }));
    await act(async () => btn("Save Photo").click());
    expect(h.cropToBlob.mock.calls.at(-1)![1]).not.toEqual(first);
  });
  it("Cancel calls onCancel and saves nothing", async () => {
    await mount();
    await act(async () => btn("Cancel").click());
    expect(onCancel).toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });
  it("a processing failure is reported, not swallowed", async () => {
    h.cropToBlob.mockRejectedValueOnce(new Error("Couldn't prepare that photo."));
    await mount();
    await act(async () => btn("Save Photo").click());
    expect(onError).toHaveBeenCalledWith("Couldn't prepare that photo.");
    expect(onSave).not.toHaveBeenCalled();
    expect(btn("Save Photo").disabled).toBe(false);
  });
  it("a circular preview is rendered from the same crop", async () => {
    await mount();
    await sleep(200);
    expect(h.cropToBlob).toHaveBeenCalled();
    expect(host.querySelector('[data-testid="photo-preview"] img')?.getAttribute("src")).toBe("blob:preview");
    expect(host.querySelector('[data-testid="photo-preview"]')!.className).toMatch(/rounded-full/);
  });
});
