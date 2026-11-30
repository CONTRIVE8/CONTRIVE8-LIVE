import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@/test/dom";

const h = vi.hoisted(() => ({ mutate: vi.fn(), status: { data: { availability: "available", updated_at: null } as { availability: string; updated_at: string | null } | undefined, isLoading: false, isError: false, error: null as unknown, refetch: vi.fn() }, pending: false }));
vi.mock("@/hooks/useMentorPlatform", () => ({
  useAvailabilityStatus: () => h.status,
  useSetAvailabilityStatus: () => ({ mutate: h.mutate, isPending: h.pending }),
}));
import { AvailabilityStatusCard } from "./AvailabilityStatusCard";

beforeEach(() => { vi.clearAllMocks(); h.status.data = { availability: "available", updated_at: null }; h.status.isError = false; h.pending = false; });
afterEach(cleanup);

describe("Availability status card", () => {
  it("says the status stays until the mentor changes it", () => {
    render(<AvailabilityStatusCard />);
    expect(screen.getByText("Availability status")).toBeTruthy();
    expect(screen.getByText(/Your availability stays active until you change it\. You don.t need to update it every day\./)).toBeTruthy();
  });
  it("offers exactly two statuses: Available and Unavailable (no Busy)", () => {
    render(<AvailabilityStatusCard />);
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(screen.getByText("Accepting new mentoring requests.")).toBeTruthy();
    expect(screen.getByText("Not accepting new mentoring requests.")).toBeTruthy();
    expect(screen.queryByText(/busy/i)).toBeNull();
  });
  it("shows the saved status as selected", () => {
    render(<AvailabilityStatusCard />);
    expect((screen.getByRole("radio", { name: /^Available/ }) as HTMLButtonElement).getAttribute("aria-checked")).toBe("true");
    expect((screen.getByRole("radio", { name: /^Unavailable/ }) as HTMLButtonElement).getAttribute("aria-checked")).toBe("false");
  });
  it("saves immediately when the mentor picks the other status", () => {
    render(<AvailabilityStatusCard />);
    fireEvent.click(screen.getByRole("radio", { name: /^Unavailable/ }));
    expect(h.mutate).toHaveBeenCalledWith("unavailable");
  });
  it("picking the status already saved does nothing", () => {
    render(<AvailabilityStatusCard />);
    fireEvent.click(screen.getByRole("radio", { name: /^Available/ }));
    expect(h.mutate).not.toHaveBeenCalled();
  });
  it("explains what Unavailable means for accepted sessions", () => {
    h.status.data = { availability: "unavailable", updated_at: "2026-11-01T00:00:00Z" };
    render(<AvailabilityStatusCard />);
    expect(screen.getByText(/Sessions you've already accepted are not affected/)).toBeTruthy();
  });
  it("disables the choice while a save is running", () => {
    h.pending = true;
    render(<AvailabilityStatusCard />);
    expect((screen.getByRole("radio", { name: /^Unavailable/ }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("offers a retry when the status can't be loaded", () => {
    h.status.data = undefined; h.status.isError = true; h.status.error = new Error("network");
    render(<AvailabilityStatusCard />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(h.status.refetch).toHaveBeenCalled();
  });
});
