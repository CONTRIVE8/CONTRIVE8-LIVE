/**
 * Guardrails for the three-channel design. These read the source on purpose: the rule
 * is "message notifications must not be created from here any more", which is easiest
 * to keep true by checking the places that used to do it.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";

const src = (p: string) => readFileSync(`src/${p}`, "utf8");

describe("messages are announced ONLY by the Messages badge", () => {
  it("sending or forwarding a message creates no notification (so nothing lands in the bell)", () => {
    const s = src("hooks/useMessages.ts");
    expect(s).not.toMatch(/from\("notifications"\)/);
    expect(s).not.toMatch(/type:\s*"message"/);
  });
  it("the sidebar's Messages badge doesn't read the bell", () => {
    const s = src("components/dashboard/DashboardSidebar.tsx");
    expect(s).not.toMatch(/useNotifications/);
    expect(s).toMatch(/useUnreadMessages/);
  });
  it("reading a conversation refreshes the Messages badge", () => {
    expect(src("hooks/useMessages.ts")).toMatch(/\["unread-messages"\]/);
  });
});

describe("connection requests belong to My Network", () => {
  it("the Notifications page has no Accept/Decline for them", () => {
    const s = src("pages/dashboard/Notifications.tsx");
    expect(s).not.toMatch(/acceptRequest|declineRequest|useConnections/);
  });
  it("the browser no longer inserts connection-request notifications (the database does)", () => {
    expect(src("hooks/useConnections.ts")).not.toMatch(/from\("notifications"\)/);
  });
  it("the My Network page and the single-post page are routed", () => {
    const app = src("App.tsx");
    expect(app).toMatch(/path="network"/);
    expect(app).toMatch(/path="post\/:postId"/);
  });
});

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase>, db: {} as Record<string, Row[]> }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return h.fake.supabase; } }));
import { recordMentions } from "@/lib/mentions";

describe("recording a mention", () => {
  const setup = () => {
    h.db = { profiles: [{ id: "me", username: "algoz" }, { id: "bz", username: "buildzero" }, { id: "x", username: "other" }], mentions: [], notifications: [] };
    h.fake = createFakeSupabase(h.db);
  };
  it("saves the mention row for the mentioned person - and creates NO notification itself", async () => {
    setup();
    await recordMentions({ text: "Great discussion with @BuildZero about AI startups!", sourceType: "post", sourceId: "p1", mentioningUserId: "me" });
    expect(h.db.mentions).toEqual([{ source_type: "post", source_id: "p1", mentioning_user_id: "me", mentioned_user_id: "bz" }]);
    expect(h.db.notifications).toEqual([]); // the database turns the mention row into the notification
  });
  it("mentioning yourself records nothing", async () => {
    setup();
    await recordMentions({ text: "note to @algoz", sourceType: "post", sourceId: "p1", mentioningUserId: "me" });
    expect(h.db.mentions).toEqual([]);
  });
  it("an unknown @name records nothing", async () => {
    setup();
    await recordMentions({ text: "hi @nobodyhere", sourceType: "comment", sourceId: "c1", mentioningUserId: "me" });
    expect(h.db.mentions).toEqual([]);
  });
  it("text without a mention does nothing at all", async () => {
    setup();
    await recordMentions({ text: "just a post", sourceType: "post", sourceId: "p1", mentioningUserId: "me" });
    expect(h.db.mentions).toEqual([]);
  });
});
