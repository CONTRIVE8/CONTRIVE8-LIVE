import { describe, it, expect } from "vitest";
import { NON_BELL_TYPES, NON_BELL_FILTER, RETIRED_TYPES, isBellType, notificationDestination, commentParentHref, formatBadge } from "./notificationRules";

const ID = "123e4567-e89b-12d3-a456-426614174000";
const n = (over: Record<string, unknown>) => ({ type: "mention", target_type: null, target_id: null, actor_id: null, ...over }) as Parameters<typeof notificationDestination>[0];

describe("which notifications belong in the bell", () => {
  it("messages and connection requests/acceptances are NOT bell notifications", () => {
    for (const t of ["message", "connection_request", "connection_accepted"]) expect(isBellType(t), t).toBe(false);
  });
  it("mentions and other social activity ARE", () => {
    for (const t of ["mention", "like", "comment", "subscribe", "mentor_approved", "mentor_rejected"]) expect(isBellType(t), t).toBe(true);
  });
  it("the database filter lists exactly the excluded types", () => {
    expect(NON_BELL_FILTER).toBe("(message,connection_request,connection_accepted,follow)");
    expect([...NON_BELL_TYPES]).toEqual(["message", "connection_request", "connection_accepted"]);
  });
});

describe("learning moderation notifications", () => {
  it("send the mentor to the studio and admins to the review page", () => {
    expect(notificationDestination(n({ type: "learning", target_type: "learning_studio", target_id: ID }))).toEqual({ href: `/dashboard/learning/studio/${ID}?step=6` });
    expect(notificationDestination(n({ type: "learning", target_type: "learning_review", target_id: ID }))).toEqual({ href: `/admin/learning/review/${ID}` });
    expect(notificationDestination(n({ type: "learning", target_type: "learning_studio", target_id: null }))).toEqual({ href: "/dashboard/learning/studio" });
  });
});

describe("learning notifications", () => {
  it("open the learning item (comments, project reviews, moderation notes)", () => {
    expect(notificationDestination(n({ type: "learning", target_type: "learning", target_id: ID }))).toEqual({ href: `/dashboard/learning/c/${ID}` });
    expect(notificationDestination(n({ type: "comment", target_type: "learning", target_id: "nope" }))).toBeNull();
    expect(commentParentHref({ target_type: "learning", target_id: ID })).toBe(`/dashboard/learning/c/${ID}`);
  });
});

describe("where a notification leads", () => {
  it("a mention in a post opens THAT post - not Home, not a profile", () => {
    expect(notificationDestination(n({ target_type: "post", target_id: ID }))).toEqual({ href: `/dashboard/post/${ID}` });
  });
  it("a mention in a comment first needs the comment looked up", () => {
    expect(notificationDestination(n({ target_type: "comment", target_id: ID }))).toEqual({ commentId: ID });
  });
  it("ideas open in the Idea Hub; shorts open SeedShorts", () => {
    expect(notificationDestination(n({ target_type: "idea", target_id: ID }))).toEqual({ href: `/dashboard/ideas?idea=${ID}` });
    expect(notificationDestination(n({ target_type: "short", target_id: ID }))).toEqual({ href: "/dashboard/shorts" });
  });
  it("profile notifications open the person who triggered them", () => {
    expect(notificationDestination(n({ target_type: "profile", actor_id: ID }))).toEqual({ href: `/dashboard/user/${ID}` });
  });
  it("...to their canonical @username address when the actor has one", () => {
    expect(notificationDestination(n({ target_type: "profile", actor_id: ID, actor: { username: "alice" } }))).toEqual({ href: "/dashboard/profile/@alice" });
  });
  it("...and falls back to the id address when the actor has no username", () => {
    expect(notificationDestination(n({ target_type: "profile", actor_id: ID, actor: { username: null } }))).toEqual({ href: `/dashboard/user/${ID}` });
    expect(notificationDestination(n({ target_type: "profile", actor_id: ID, actor: null }))).toEqual({ href: `/dashboard/user/${ID}` });
  });
  it("a profile notification with a malformed actor id goes nowhere", () => {
    expect(notificationDestination(n({ target_type: "profile", actor_id: "../../admin", actor: { username: "alice" } }))).toBeNull();
  });
  it("never builds a link from a malformed id", () => {
    for (const bad of ["not-a-uuid", "../../admin", "1;drop table", "", null]) {
      expect(notificationDestination(n({ target_type: "post", target_id: bad })), String(bad)).toBeNull();
      expect(notificationDestination(n({ target_type: "comment", target_id: bad }))).toBeNull();
      expect(notificationDestination(n({ target_type: "idea", target_id: bad }))).toBeNull();
    }
    expect(notificationDestination(n({ target_type: "profile", actor_id: "nope" }))).toBeNull();
  });
  it("unknown or frozen-feature targets just mark read (no navigation)", () => {
    for (const t of ["startup", "job", "conversation", "weird", null]) expect(notificationDestination(n({ target_type: t, target_id: ID })), String(t)).toBeNull();
  });
});

describe("mentor notifications lead to the screen where you can act", () => {
  const m = (type: string, target_type: string, target_id: string | null = ID) => notificationDestination(n({ type, target_type, target_id }));
  it("approval opens the mentor dashboard; a decline opens the apply page, and a new application opens the admin review", () => {
    expect(m("mentor_approved", "mentor_home")).toEqual({ href: "/dashboard/mentor" });
    expect(m("mentor_rejected", "mentor_apply")).toEqual({ href: "/dashboard/mentors/apply" });
    expect(m("mentor_application", "mentor_application")).toEqual({ href: `/admin/approvals/${ID}` });
    expect(m("mentor_application", "mentor_application", null)).toEqual({ href: "/admin/approvals" });
  });
  it("requests go to the right side", () => {
    expect(m("mentor_request", "mentor_request_in")).toEqual({ href: "/dashboard/mentor/requests" });
    expect(m("mentor_response", "mentor_request_out")).toEqual({ href: "/dashboard/mentors/sessions" });
  });
  it("a session notification opens that session, and needs a real id", () => {
    expect(m("mentor_session", "mentor_session")).toEqual({ href: `/dashboard/session/${ID}` });
    expect(m("mentor_session", "mentor_session", "not-an-id")).toBeNull();
  });
  it("mentorship notifications pick the matching tab", () => {
    expect(m("mentorship", "mentorship_in")).toEqual({ href: "/dashboard/mentor/requests" });
    expect(m("mentorship", "mentorship_out")).toEqual({ href: "/dashboard/mentors/sessions" });
    expect(m("mentor_resource", "mentorship_out")).toEqual({ href: "/dashboard/mentors/sessions" });
    expect(m("mentor_review", "mentorship_out")).toEqual({ href: "/dashboard/mentors/sessions" });
  });
  it("all of them show in the bell", () => {
    for (const t of ["mentor_request", "mentor_response", "mentorship", "mentor_session", "mentor_review", "mentor_resource"]) expect(isBellType(t), t).toBe(true);
  });
});

describe("a comment's page", () => {
  it("a comment on a post opens that post with the comments showing", () => {
    expect(commentParentHref({ target_type: "post", target_id: ID })).toBe(`/dashboard/post/${ID}?comments=1`);
  });
  it("other parents and bad data", () => {
    expect(commentParentHref({ target_type: "idea", target_id: ID })).toBe(`/dashboard/ideas?idea=${ID}`);
    expect(commentParentHref({ target_type: "short", target_id: ID })).toBe("/dashboard/shorts");
    expect(commentParentHref({ target_type: "post", target_id: "bad" })).toBeNull();
    expect(commentParentHref({ target_type: "alien", target_id: ID })).toBeNull();
    expect(commentParentHref(null)).toBeNull();
  });
});

describe("formatBadge", () => {
  it("caps at 99+", () => expect([1, 9, 99, 100, 250].map(formatBadge)).toEqual(["1", "9", "99", "99+", "99+"]));
});

describe("retired notification types (the Follow model is gone: connections only)", () => {
  it("'follow' notifications are never shown in the bell or counted", () => {
    expect(isBellType("follow")).toBe(false);
    expect([...RETIRED_TYPES]).toEqual(["follow"]);
    expect(NON_BELL_FILTER).toContain("follow");
  });
  it("the live types are still shown", () => {
    for (const type of ["mention", "like", "comment", "subscribe", "mentor_approved"]) expect(isBellType(type), type).toBe(true);
  });
});

describe("Organizer Portal notifications", () => {
  it("an organizer's decision or new registration opens that event's dashboard", () => expect(notificationDestination(n({ type: "hackradar", target_type: "organizer_event", target_id: ID }))).toEqual({ href: `/dashboard/organizer/${ID}` }));
  it("an admin's review notification opens the review screen", () => expect(notificationDestination(n({ type: "hackradar", target_type: "organizer_review", target_id: ID }))).toEqual({ href: `/admin/hackathons?review=${ID}` }));
  it("falls back to the list when the target is missing or not an id", () => {
    expect(notificationDestination(n({ target_type: "organizer_event", target_id: "x; DROP" }))).toEqual({ href: "/dashboard/organizer" });
    expect(notificationDestination(n({ target_type: "organizer_review" }))).toEqual({ href: "/admin/hackathons" });
  });
  it("a new organizer notification opens the admin Organizers tab", () => expect(notificationDestination(n({ type: "hackradar", target_type: "organizer_profile", target_id: ID }))).toEqual({ href: "/admin/hackathons?tab=organizers" }));
  it("a teammate alert or a response to your post opens the hackathon's teams section", () => {
    expect(notificationDestination(n({ type: "hackradar", target_type: "teammate", target_id: ID }))).toEqual({ href: `/dashboard/hackathon/${ID}#teams` });
    expect(notificationDestination(n({ type: "hackradar", target_type: "teammate" }))).toBeNull();
  });
  it("a participant's status update opens the public event", () => expect(notificationDestination(n({ target_type: "hackathon", target_id: ID }))).toEqual({ href: `/dashboard/hackathon/${ID}` }));
});

