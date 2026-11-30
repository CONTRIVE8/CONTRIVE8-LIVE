/** Dialogs give focus back to whatever opened them (Radix only does that for a <DialogTrigger>; ours are opened by plain buttons). */
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./dialog";

const Harness = ({ hideOpenerWhileOpen = false, onCloseAutoFocus }: { hideOpenerWhileOpen?: boolean; onCloseAutoFocus?: (e: Event) => void }) => {
  const [open, setOpen] = useState(false);
  return (
    <div>
      {!(hideOpenerWhileOpen && open) && <button onClick={() => setOpen(true)}>Open it</button>}
      <button>Some other button</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
          <DialogTitle>A dialog</DialogTitle>
          <DialogDescription>Some text</DialogDescription>
          <button>Inside</button>
        </DialogContent>
      </Dialog>
    </div>
  );
};
const escape = () => act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
afterEach(cleanup);

describe("DialogContent returns focus when it closes", () => {
  it("focus goes back to the button that opened it", async () => {
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Open it" }); opener.focus();
    fireEvent.click(opener);
    await screen.findByRole("dialog");
    expect(document.activeElement).not.toBe(opener); // focus moved inside the dialog
    await escape(); await settle();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(opener);
  });
  it("...every time it is opened, not just the first", async () => {
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Open it" }); const other = screen.getByRole("button", { name: "Some other button" });
    opener.focus(); fireEvent.click(opener); await screen.findByRole("dialog"); await escape(); await settle();
    expect(document.activeElement).toBe(opener);
    other.focus(); expect(document.activeElement).toBe(other);
    opener.focus(); fireEvent.click(opener); await screen.findByRole("dialog"); await escape(); await settle();
    expect(document.activeElement).toBe(opener);
  });
  it("it returns to whatever had focus when it opened, even if that isn't the usual button", async () => {
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Open it" }); const other = screen.getByRole("button", { name: "Some other button" });
    other.focus(); fireEvent.click(opener); // opened by a click while another element had focus
    await screen.findByRole("dialog"); await escape(); await settle();
    expect(document.activeElement).toBe(other);
  });
  it("if the opener has disappeared by the time it closes, nothing breaks and focus is not sent to a removed element", async () => {
    render(<Harness hideOpenerWhileOpen />);
    const opener = screen.getByRole("button", { name: "Open it" }); opener.focus();
    fireEvent.click(opener); await screen.findByRole("dialog");
    await escape(); await settle();
    expect(document.body.contains(opener)).toBe(false);
    expect(document.activeElement === opener).toBe(false);
  });
  it("opened while nothing was focused (the page body): closes without error and without forcing focus anywhere odd", async () => {
    render(<Harness />);
    (document.activeElement as HTMLElement | null)?.blur();
    const opener = screen.getByRole("button", { name: "Open it" });
    fireEvent.click(opener); // jsdom's click does not focus, so the body still has focus
    await screen.findByRole("dialog"); await escape(); await settle();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement === opener).toBe(false);
  });
  it("a caller's own onCloseAutoFocus still runs, and can take over by preventing the default", async () => {
    const mine = vi.fn((e: Event) => e.preventDefault());
    render(<Harness onCloseAutoFocus={mine} />);
    const opener = screen.getByRole("button", { name: "Open it" }); opener.focus();
    fireEvent.click(opener); await screen.findByRole("dialog"); await escape(); await settle();
    expect(mine).toHaveBeenCalledTimes(1);
    expect(document.activeElement).not.toBe(opener); // the caller chose to handle focus itself
  });
  it("the close button is named and has a comfortable hit area (not a 16px icon)", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Open it" }));
    const close = await screen.findByRole("button", { name: "Close" });
    expect(close.className).toContain("p-1.5");
    expect(close.className).toContain("-m-1.5");
  });
});
