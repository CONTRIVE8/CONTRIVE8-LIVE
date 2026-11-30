/* eslint-disable @typescript-eslint/no-explicit-any */
/** Admin Access page: roster, last-admin protection, suspended list, search-and-grant opens the protected dialog. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen } from "@/test/dom";

const h = vi.hoisted(() => ({
  roster: { data: undefined as any, isLoading: false, error: null as any, refetch: vi.fn() },
  cand: { data: undefined as any, isLoading: false, error: null as any, refetch: vi.fn() },
  candArgs: [] as any[],
}));
vi.mock("@/hooks/useAdmin", () => ({ useAdminRoster: () => h.roster, useAdminUsers: (a: any) => { h.candArgs.push(a); return h.cand; } }));
vi.mock("@/components/admin/PrivilegeDialog", () => ({ PrivilegeDialog: ({ action, target }: any) => <div data-testid="dlg">{action}:{target.id}</div> }));

import AdminAccess from "./AdminAccess";

const person = (id: string, name: string, o: any = {}) => ({ id, name, username: name.toLowerCase(), ...o });
const mount = () => render(<MemoryRouter><AdminAccess /></MemoryRouter>);
beforeEach(() => {
  h.candArgs.length = 0;
  h.roster.data = { me: "a1", admins: [person("a1", "Asha"), person("a2", "Bo")], suspended: [], active_admins: 2 };
  h.roster.error = null; h.roster.isLoading = false; h.cand.data = undefined; h.cand.isLoading = false; h.cand.error = null;
});
afterEach(cleanup);

describe("AdminAccess", () => {
  it("lists active admins, marks the current one, and allows suspend/remove when there are 2+", () => {
    mount();
    expect(screen.getByText("Active admins (2)")).toBeTruthy();
    expect(screen.getByText("You")).toBeTruthy();
    expect((screen.getAllByRole("button", { name: /Suspend/ })[0] as HTMLButtonElement).disabled).toBe(false);
  });
  it("the last active admin cannot be suspended or removed from the UI", () => {
    h.roster.data = { me: "a1", admins: [person("a1", "Asha")], suspended: [], active_admins: 1 };
    mount();
    expect((screen.getByRole("button", { name: /Suspend/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Step down/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/only one active admin/)).toBeTruthy();
  });
  it("suspend opens the protected dialog for that person (nothing is sent from the page itself)", () => {
    mount();
    fireEvent.click(screen.getAllByRole("button", { name: /Suspend/ })[1]);
    expect(screen.getByTestId("dlg").textContent).toBe("suspend:a2");
  });
  it("suspended admins can be reinstated", () => {
    h.roster.data = { me: "a1", admins: [person("a1", "Asha"), person("a2", "Bo")], suspended: [person("a3", "Cy", { suspended_at: "2026-10-20T00:00:00Z", reason: "left team" })], active_admins: 2 };
    mount();
    expect(screen.getByText(/left team/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Reinstate/ }));
    expect(screen.getByTestId("dlg").textContent).toBe("reinstate:a3");
  });
  it("search finds a member, and someone who is already an admin cannot be granted again", () => {
    h.cand.data = { rows: [{ id: "u7", full_name: "Dev", username: "dev", email: "d@x.com" }, { id: "a2", full_name: "Bo", username: "bo", email: "b@x.com" }], total: 2 };
    mount();
    fireEvent.change(screen.getByLabelText("Find a member"), { target: { value: "d" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(h.candArgs.at(-1)).toMatchObject({ search: "d", status: "active" });
    expect(screen.getByText("Already an admin")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Make admin/ }));
    expect(screen.getByTestId("dlg").textContent).toBe("grant:u7");
  });
  it("a roster error is shown, not a blank page", () => {
    h.roster.data = undefined; h.roster.error = new Error("not authorised");
    mount();
    expect(screen.getByText(/not authorised/)).toBeTruthy();
  });
  it("documents the emergency recovery path", () => {
    mount();
    expect(screen.getByText(/admin_bootstrap_first_admin/)).toBeTruthy();
  });
});
