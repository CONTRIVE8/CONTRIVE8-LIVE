/** Opening a notification: mark just that one read, then go to exactly what it is about. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@/test/renderHook";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({ navigate: vi.fn(), toast: vi.fn(), refreshAuth: vi.fn(async () => {}), fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase>, db: {} as Record<string, Row[]> }));
vi.mock("react-router-dom", () => ({ useNavigate: () => h.navigate }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ refreshAuth: h.refreshAuth }) }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return h.fake.supabase; } }));

import { useNotificationNavigation } from "./useNotificationNavigation";
import type { Notification } from "./useNotifications";

const POST = "123e4567-e89b-12d3-a456-426614174000";
const COMMENT = "223e4567-e89b-12d3-a456-426614174000";
const note = (over: Partial<Notification> = {}): Notification => ({
  id: "n1", user_id: "me", type: "mention", title: "You were mentioned", message: "mentioned you in a post", actor_id: "a",
  target_type: "post", target_id: POST, is_read: false, created_at: "2026-10-05T10:00:00Z", ...over,
});
const mark = { mutate: vi.fn() };
const open = () => renderHook(() => useNotificationNavigation(mark)).result.current;

beforeEach(() => { vi.clearAllMocks(); h.db = { comments: [{ id: COMMENT, target_type: "post", target_id: POST }, { id: "g", target_type: "alien", target_id: POST }] }; h.fake = createFakeSupabase(h.db); });

describe("a mention in a post", () => {
  it("opens THAT post - not Home, not a profile, not the notifications page", async () => {
    await open()(note());
    expect(h.navigate).toHaveBeenCalledTimes(1);
    expect(h.navigate).toHaveBeenCalledWith(`/dashboard/post/${POST}`);
  });
  it("marks exactly that notification read", async () => {
    await open()(note());
    expect(mark.mutate).toHaveBeenCalledTimes(1);
    expect(mark.mutate).toHaveBeenCalledWith("n1");
  });
  it("an already-read notification isn't marked again, but still opens", async () => {
    await open()(note({ is_read: true }));
    expect(mark.mutate).not.toHaveBeenCalled();
    expect(h.navigate).toHaveBeenCalledWith(`/dashboard/post/${POST}`);
  });
});

describe("a mention in a comment", () => {
  it("opens the post that comment is on, with the comments showing", async () => {
    await open()(note({ target_type: "comment", target_id: COMMENT, message: "mentioned you in a comment" }));
    expect(h.navigate).toHaveBeenCalledWith(`/dashboard/post/${POST}?comments=1`);
    expect(mark.mutate).toHaveBeenCalledWith("n1");
  });
  it("says so when the comment is gone, and goes nowhere", async () => {
    await open()(note({ target_type: "comment", target_id: "323e4567-e89b-12d3-a456-426614174000" }));
    expect(h.navigate).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "That comment is no longer available" }));
    expect(mark.mutate).toHaveBeenCalled(); // it is still marked read: you did open it
  });
  it("a comment on something unknown goes nowhere", async () => {
    h.db.comments.push({ id: "423e4567-e89b-12d3-a456-426614174000", target_type: "alien", target_id: POST });
    await open()(note({ target_type: "comment", target_id: "423e4567-e89b-12d3-a456-426614174000" }));
    expect(h.navigate).not.toHaveBeenCalled();
  });
});

describe("other notifications", () => {
  it("an idea opens in the Idea Hub; a short opens SeedShorts; a profile opens the person", async () => {
    await open()(note({ type: "like", target_type: "idea" })); expect(h.navigate).toHaveBeenLastCalledWith(`/dashboard/ideas?idea=${POST}`);
    await open()(note({ type: "like", target_type: "short" })); expect(h.navigate).toHaveBeenLastCalledWith("/dashboard/shorts");
    await open()(note({ type: "follow", target_type: "profile", target_id: null, actor_id: POST })); expect(h.navigate).toHaveBeenLastCalledWith(`/dashboard/user/${POST}`);
  });
  it("one with nowhere to go is just marked read", async () => {
    await open()(note({ type: "mentor_approved", target_type: null, target_id: null }));
    expect(h.navigate).not.toHaveBeenCalled();
    expect(mark.mutate).toHaveBeenCalledWith("n1");
  });
  it("a malformed id never becomes a link", async () => {
    await open()(note({ target_id: "../../admin" }));
    expect(h.navigate).not.toHaveBeenCalled();
  });
});

describe("mentor notifications", () => {
  it("an approval reloads who the person is BEFORE opening the mentor dashboard (so they aren't bounced back)", async () => {
    const order: string[] = [];
    h.refreshAuth.mockImplementationOnce(async () => { order.push("refresh"); });
    h.navigate.mockImplementationOnce(() => { order.push("navigate"); });
    await open()(note({ type: "mentor_approved", target_type: "mentor_home", target_id: POST }));
    expect(order).toEqual(["refresh", "navigate"]);
    expect(h.navigate).toHaveBeenCalledWith("/dashboard/mentor");
  });
  it("other notifications don't reload the account", async () => {
    await open()(note());
    expect(h.refreshAuth).not.toHaveBeenCalled();
  });
  it("a session notification opens that session", async () => {
    await open()(note({ type: "mentor_session", target_type: "mentor_session", target_id: POST }));
    expect(h.navigate).toHaveBeenCalledWith(`/dashboard/session/${POST}`);
  });
});
