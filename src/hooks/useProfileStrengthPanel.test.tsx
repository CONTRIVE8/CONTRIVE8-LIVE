import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { renderHook } from "@/test/renderHook";
import { STRENGTH_DEFAULT_OPEN, strengthStorageKey, useProfileStrengthPanel } from "./useProfileStrengthPanel";

beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); });

describe("the Profile strength panel's remembered state", () => {
  it("starts CLOSED unless told otherwise", () => {
    expect(STRENGTH_DEFAULT_OPEN).toBe(false);
    const { result } = renderHook(() => useProfileStrengthPanel("u1"));
    expect(result.current.open).toBe(false);
  });
  it("toggle opens it, and toggling again closes it", () => {
    const { result } = renderHook(() => useProfileStrengthPanel("u1"));
    act(() => result.current.toggle()); expect(result.current.open).toBe(true);
    act(() => result.current.toggle()); expect(result.current.open).toBe(false);
  });
  it("remembers the choice across a refresh (a new mount reads it back)", () => {
    const a = renderHook(() => useProfileStrengthPanel("u1"));
    act(() => a.result.current.toggle());
    a.unmount();
    const b = renderHook(() => useProfileStrengthPanel("u1"));
    expect(b.result.current.open).toBe(true);
    act(() => b.result.current.toggle());
    const c = renderHook(() => useProfileStrengthPanel("u1"));
    expect(c.result.current.open).toBe(false);
  });
  it("keeps each account's choice separate on a shared device", () => {
    const a = renderHook(() => useProfileStrengthPanel("u1")); act(() => a.result.current.setOpen(true));
    const b = renderHook(() => useProfileStrengthPanel("u2"));
    expect(b.result.current.open).toBe(false);
    expect(window.localStorage.getItem(strengthStorageKey("u1"))).toBe("1");
    expect(window.localStorage.getItem(strengthStorageKey("u2"))).toBeNull();
  });
  it("ignores garbage in storage", () => {
    window.localStorage.setItem(strengthStorageKey("u1"), "maybe");
    expect(renderHook(() => useProfileStrengthPanel("u1")).result.current.open).toBe(false);
  });
  it("works (just without remembering) when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    const { result } = renderHook(() => useProfileStrengthPanel("u1"));
    expect(result.current.open).toBe(false);
    act(() => result.current.toggle());
    expect(result.current.open).toBe(true);
  });
  it("with no signed-in user it never writes anything", () => {
    const { result } = renderHook(() => useProfileStrengthPanel(undefined));
    act(() => result.current.toggle());
    expect(result.current.open).toBe(true);
    expect(window.localStorage.length).toBe(0);
  });
  it("switching accounts re-reads that account's choice", () => {
    window.localStorage.setItem(strengthStorageKey("u2"), "1");
    let id = "u1";
    const { result, rerender } = renderHook(() => useProfileStrengthPanel(id));
    expect(result.current.open).toBe(false);
    id = "u2"; rerender();
    expect(result.current.open).toBe(true);
  });
});
