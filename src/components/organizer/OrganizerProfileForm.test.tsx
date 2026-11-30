import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { cleanup, fireEvent, render, screen } from "@/test/dom";
import OrganizerProfileForm from "./OrganizerProfileForm";

const save = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }));
vi.mock("@/hooks/useOrganizer", () => ({ useOrganizerProfile: () => ({ save, uploadSupportingDocument: vi.fn() }) }));
beforeEach(() => save.mutate.mockReset()); afterEach(cleanup);

const fill = (label: RegExp | string, value: string) => {
  const el = screen.getByLabelText(label);
  if (el instanceof HTMLInputElement) return fireEvent.change(el, { target: { value } });
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLTextAreaElement.prototype; // the shared helper only knows <input>
  act(() => { Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value); el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })); });
};
describe("Organizer profile form", () => {
  it("saves a half-filled profile as a draft, and lists what is still needed before an event can be submitted", () => {
    render(<OrganizerProfileForm initial={null} />);
    expect(screen.getByTestId("profile-state").textContent).toBe("Incomplete");
    fill(/Organization name/, "Tech Club"); fill(/Type of organizer/, "club");
    expect(screen.getByTestId("profile-missing").textContent).toMatch(/contact person/i);
    fireEvent.click(screen.getByRole("button", { name: "Save organizer profile" })); expect(save.mutate).toHaveBeenCalledTimes(1);
    expect(save.mutate.mock.calls[0][0]).toMatchObject({ org_name: "Tech Club", org_type: "club" });
  });
  it("still refuses to save without a name and type, or with a malformed link, email or phone", () => {
    render(<OrganizerProfileForm initial={null} />); fireEvent.click(screen.getByRole("button", { name: "Save organizer profile" }));
    expect(save.mutate).not.toHaveBeenCalled(); expect(screen.getAllByRole("alert").length).toBe(2);
    fill(/Organization name/, "Tech Club"); fill(/Type of organizer/, "club"); fill(/Website/, "techclub.example"); fill(/Official contact email/, "nope");
    fireEvent.click(screen.getByRole("button", { name: "Save organizer profile" })); expect(save.mutate).not.toHaveBeenCalled();
  });
  it("shows Ready once everything a reviewer needs is there", () => {
    render(<OrganizerProfileForm initial={null} />);
    fill(/Organization name/, "Tech Club"); fill(/Type of organizer/, "club"); fill(/About your organization/, "We run student tech events across Lucknow."); fill(/Contact person/, "Orla"); fill(/Official contact email/, "club@example.com"); fill(/City/, "Lucknow"); fill(/Website/, "https://techclub.example");
    expect(screen.getByTestId("profile-state").textContent).toBe("Ready to submit events"); expect(screen.queryByTestId("profile-missing")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save organizer profile" })); expect(save.mutate.mock.calls[0][0]).toMatchObject({ contact_name: "Orla", website: "https://techclub.example" });
  });
  it("asks a company or NGO for a website or a document, but not an individual", () => {
    render(<OrganizerProfileForm initial={null} />);
    fill(/Organization name/, "Acme"); fill(/Type of organizer/, "company"); fill(/About your organization/, "We build developer tools for students."); fill(/Contact person/, "Ann"); fill(/Official contact email/, "ann@acme.io"); fill(/City/, "Pune");
    expect(screen.getByTestId("profile-missing").textContent).toMatch(/website or upload a supporting document/);
    fill(/Type of organizer/, "individual"); expect(screen.getByTestId("profile-missing").textContent).toMatch(/website, a social page, or describe events/);
    fill(/Events you have run before/, "Ran HackLKO 2025 with 200 students"); expect(screen.queryByTestId("profile-missing")).toBeNull();
  });
});
