/* eslint-disable @typescript-eslint/no-explicit-any */
/** CSV export button: pages are fetched by cursor, the file is built safely, the click is single-flight, and failures are reported. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";

const h = vi.hoisted(() => ({ exportPage: vi.fn(), toast: vi.fn(), download: vi.fn() }));
vi.mock("@/lib/adminApi", async (orig) => ({ ...(await orig<any>()), exportPage: (...a: any[]) => h.exportPage(...a) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/lib/csv", async (orig) => ({ ...(await orig<any>()), downloadCsv: (...a: any[]) => h.download(...a) }));

import { ExportCsvButton } from "./ExportCsvButton";

const page = (o: any = {}) => ({ dataset: "users", columns: ["id", "full_name"], rows: [], next: null, total: 0, ...o });
beforeEach(() => { h.exportPage.mockReset(); h.toast.mockReset(); h.download.mockReset(); });
afterEach(cleanup);

describe("ExportCsvButton", () => {
  it("walks the pages by cursor, sends the filters, and downloads one file with a header", async () => {
    h.exportPage
      .mockResolvedValueOnce(page({ rows: [["1", "Ada"], ["2", "=HYPERLINK(\"http://x\")"]], next: "cursor-2", total: 3 }))
      .mockResolvedValueOnce(page({ rows: [["3", "Sam, Jr"]], next: null, total: 3 }));
    render(<ExportCsvButton dataset="users" filters={{ role: "admin", q: "a" }} />);
    fireEvent.click(screen.getByRole("button", { name: /Export CSV/ }));
    await waitFor(() => expect(h.download).toHaveBeenCalledTimes(1));
    expect(h.exportPage).toHaveBeenNthCalledWith(1, "users", { role: "admin", q: "a" }, null);
    expect(h.exportPage).toHaveBeenNthCalledWith(2, "users", { role: "admin", q: "a" }, "cursor-2");
    const [name, parts] = h.download.mock.calls[0];
    const text = (parts as string[]).join("");
    expect(name).toMatch(/^users-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(text.split("\r\n")[0]).toBe("id,full_name");
    expect(text).toContain("\"'=HYPERLINK(");           // a formula in a name is neutralised
    expect(text).toContain('"Sam, Jr"');                // a comma is quoted
    expect(text.trim().split("\r\n")).toHaveLength(4);  // header + 3 rows
    expect(h.toast.mock.calls.at(-1)[0].title).toBe("Export ready");
  });
  it("an empty result still downloads the header and says nothing matched", async () => {
    h.exportPage.mockResolvedValueOnce(page({ columns: ["id"], rows: [], total: 0 }));
    render(<ExportCsvButton dataset="reports" />);
    fireEvent.click(screen.getByRole("button", { name: /Export CSV/ }));
    await waitFor(() => expect(h.download).toHaveBeenCalled());
    expect((h.download.mock.calls[0][1] as string[]).join("")).toBe("id\r\n");
    expect(h.toast.mock.calls.at(-1)[0].title).toBe("Nothing to export");
  });
  it("a server refusal (not an admin, too many rows) is shown and nothing is downloaded", async () => {
    h.exportPage.mockRejectedValueOnce(new Error("This export has 60000 rows. Narrow the filters to at most 50000 rows"));
    render(<ExportCsvButton dataset="activity_log" />);
    fireEvent.click(screen.getByRole("button", { name: /Export CSV/ }));
    await waitFor(() => expect(h.toast).toHaveBeenCalled());
    expect(h.toast.mock.calls.at(-1)[0]).toMatchObject({ title: "Export failed", variant: "destructive" });
    expect(h.toast.mock.calls.at(-1)[0].description).toMatch(/Narrow the filters/);
    expect(h.download).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: /Export CSV/ }) as HTMLButtonElement).disabled).toBe(false);   // can try again
  });
  it("a double click starts one export, not two", async () => {
    let release: (v: unknown) => void = () => {};
    h.exportPage.mockReturnValueOnce(new Promise((r) => { release = r; }));
    render(<ExportCsvButton dataset="talents" />);
    const btn = screen.getByRole("button", { name: /Export CSV/ });
    fireEvent.click(btn); fireEvent.click(btn);
    expect(h.exportPage).toHaveBeenCalledTimes(1);
    release(page({ columns: ["id"], rows: [["1"]], total: 1 }));
    await waitFor(() => expect(h.download).toHaveBeenCalledTimes(1));
  });
});
