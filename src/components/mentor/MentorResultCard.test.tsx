import { describe, expect, it, vi, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen } from "@/test/dom";
import { MentorResultCard } from "./MentorDirectory";
import type { MentorCard } from "@/lib/mentorPlatform";

const card = (o: Partial<MentorCard> = {}): MentorCard => ({
  id: "m1", user_id: "u1", name: "Priya Pro", username: "priya", avatar_url: null, headline: "Staff engineer", location: null, bio: "I mentor founders on hiring.", expertise: ["AI/ML", "Leadership"],
  specialization: null, skills: ["Rust"], years_experience: 9, rating: null, total_reviews: 0, availability: "available", accepts_guidance: true, accepts_mentees: true, bookable: true,
  session_formats: ["video"], session_durations: [30], timezone: "UTC", verified: true, ...o,
});
const show = (m: MentorCard, isMe = false, onBook = () => {}) => render(<MemoryRouter><MentorResultCard m={m} isMe={isMe} onBook={onBook} /></MemoryRouter>);
afterEach(cleanup);

describe("Find Mentor card", () => {
  it("shows name, @username, headline, domains, experience and the honest rating", () => {
    show(card());
    expect(screen.getByText("Priya Pro")).toBeTruthy();
    expect(screen.getByText("@priya")).toBeTruthy();
    expect(screen.getByText("Staff engineer")).toBeTruthy();
    expect(screen.getByText("AI/ML")).toBeTruthy();
    expect(screen.getByText(/9 yrs experience/)).toBeTruthy();
    expect(screen.getByText("No reviews yet")).toBeTruthy();
  });
  it("View Profile goes to the mentor's profile", () => {
    show(card());
    expect(screen.getByRole("link", { name: "View Profile" }).getAttribute("href")).toBe("/dashboard/mentor/m1");
  });
  it("Book a Session calls back when the mentor has slots", () => {
    const onBook = vi.fn();
    show(card(), false, onBook);
    fireEvent.click(screen.getByRole("button", { name: /Book a Session/ }));
    expect(onBook).toHaveBeenCalledTimes(1);
  });
  it("with no published times the button still works (the dialog explains and offers a message), and the card says so", () => {
    const onBook = vi.fn();
    show(card({ bookable: false }), false, onBook);
    const b = screen.getByRole("button", { name: /Book a Session/ }) as HTMLButtonElement;
    expect(b.disabled).toBe(false);
    fireEvent.click(b);
    expect(onBook).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/No times published yet/)).toBeTruthy();
  });
  it("a mentor can't book themselves", () => {
    show(card(), true);
    expect(screen.queryByRole("button", { name: /Book a Session/ })).toBeNull();
    expect((screen.getByRole("button", { name: "This is you" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
