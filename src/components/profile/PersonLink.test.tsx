import { describe, it, expect, vi, afterEach } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { cleanup, fireEvent, render, screen } from "@/test/dom";
import { PersonLink } from "./PersonLink";

const Where = () => { const l = useLocation(); return <p data-testid="where">{l.pathname}</p>; };
const where = () => screen.getByText(/^\//).textContent;
afterEach(cleanup);

describe("PersonLink", () => {
  it("opens the person's canonical @username profile", () => {
    render(<MemoryRouter><PersonLink person={{ id: "u1", username: "alice" }}>Alice</PersonLink></MemoryRouter>);
    expect((screen.getByRole("link", { name: "Alice" }) as HTMLAnchorElement).getAttribute("href")).toBe("/dashboard/profile/@alice");
  });
  it("falls back to the id address (which redirects to the canonical one) when there is no username", () => {
    render(<MemoryRouter><PersonLink person={{ id: "u1", username: null }}>Alice</PersonLink></MemoryRouter>);
    expect(screen.getByRole("link", { name: "Alice" }).getAttribute("href")).toBe("/dashboard/user/u1");
  });
  it("an icon-only link (a photo) gets a name for screen readers", () => {
    render(<MemoryRouter><PersonLink person={{ id: "u1", username: "alice", full_name: "Alice K" }} label><span>[photo]</span></PersonLink></MemoryRouter>);
    expect(screen.getByRole("link", { name: "Open Alice K's profile" })).toBeTruthy();
  });
  it("...and copes with no name at all", () => {
    render(<MemoryRouter><PersonLink person={{ id: "u1" }} label><span>[photo]</span></PersonLink></MemoryRouter>);
    expect(screen.getByRole("link", { name: "Open this person's profile" })).toBeTruthy();
  });
  it("a link that already shows the person's name is NOT given a competing label", () => {
    render(<MemoryRouter><PersonLink person={{ id: "u1", username: "alice", full_name: "Alice K" }}>Alice K</PersonLink></MemoryRouter>);
    expect(screen.getByRole("link", { name: "Alice K" }).getAttribute("aria-label")).toBeNull();
  });
  it("inside a clickable card it opens the profile and does NOT also trigger the card's own click", () => {
    const cardClick = vi.fn();
    render(
      <MemoryRouter initialEntries={["/dashboard/talents"]}>
        <Routes><Route path="*" element={<><div role="group" onClick={cardClick}><PersonLink person={{ id: "u1", username: "alice" }}>Alice</PersonLink><span>card body</span></div><Where /></>} /></Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("link", { name: "Alice" }));
    expect(cardClick).not.toHaveBeenCalled();
    expect(where()).toBe("/dashboard/profile/@alice");
  });
  it("clicking the rest of the card still triggers the card's own click", () => {
    const cardClick = vi.fn();
    render(<MemoryRouter><div role="group" onClick={cardClick}><PersonLink person={{ id: "u1" }}>Alice</PersonLink><span>card body</span></div></MemoryRouter>);
    fireEvent.click(screen.getByText("card body"));
    expect(cardClick).toHaveBeenCalledTimes(1);
  });
  it("tells the caller when it is chosen (a dialog uses this to close itself), still without triggering the card", () => {
    const onNavigate = vi.fn(); const cardClick = vi.fn();
    render(<MemoryRouter><div role="group" onClick={cardClick}><PersonLink person={{ id: "u1", username: "alice" }} onNavigate={onNavigate}>Alice</PersonLink></div></MemoryRouter>);
    fireEvent.click(screen.getByRole("link", { name: "Alice" }));
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(cardClick).not.toHaveBeenCalled();
  });
});

