import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@/test/dom";
import { act } from "react";
import { Composer } from "./Composer";
import type { Attachment } from "@/lib/attachments";

afterEach(cleanup);
const a: Attachment = { id: "1", name: "plan.pdf", size: 2048, text: "x", truncated: false };

describe("Composer attachments", () => {
  it("has no paperclip unless file handling is provided", () => {
    render(<Composer value="" onChange={() => {}} onSend={() => {}} />);
    expect(screen.queryByRole("button", { name: "Attach files" })).toBeNull();
  });
  it("hands chosen files to the parent", () => {
    const onFiles = vi.fn();
    render(<Composer value="" onChange={() => {}} onSend={() => {}} onFiles={onFiles} />);
    expect(screen.getByRole("button", { name: "Attach files" })).toBeTruthy();
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const f = new File(["hi"], "n.txt", { type: "text/plain" });
    Object.defineProperty(input, "files", { value: [f], configurable: true });
    act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(onFiles).toHaveBeenCalledWith([f]);
  });
  it("shows chips, removes one, and allows sending with a file but no text", () => {
    const onSend = vi.fn(); const onRemove = vi.fn();
    render(<Composer value="" onChange={() => {}} onSend={onSend} onFiles={() => {}} attachments={[a]} onRemoveAttachment={onRemove} />);
    expect(screen.getByText("plan.pdf")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove plan.pdf" }));
    expect(onRemove).toHaveBeenCalledWith("1");
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(onSend).toHaveBeenCalled();
  });
  it("blocks sending while a file is still being read", () => {
    const onSend = vi.fn();
    render(<Composer value="hello" onChange={() => {}} onSend={onSend} onFiles={() => {}} reading={["big.pdf"]} />);
    expect(screen.getByText(/Reading big.pdf/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("dropping files on the composer attaches them", () => {
    const onFiles = vi.fn();
    render(<Composer value="" onChange={() => {}} onSend={() => {}} onFiles={onFiles} />);
    const f = new File(["x"], "d.csv");
    const drop = new Event("drop", { bubbles: true, cancelable: true }); Object.defineProperty(drop, "dataTransfer", { value: { files: [f], types: ["Files"] } });
    act(() => { (document.querySelector("form") as HTMLFormElement).dispatchEvent(drop); });
    expect(onFiles).toHaveBeenCalledWith([f]);
  });
});

it("explains paused replies and names the save action", () => {
  const save = vi.fn();
  render(<Composer workspace saveOnly value="Draft" onChange={vi.fn()} onSend={save} />);
  expect(screen.getByText(/AI replies are paused/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Save message" }));
  expect(save).toHaveBeenCalledTimes(1);
});
