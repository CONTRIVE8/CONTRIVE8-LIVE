/** Real-time mentor request alerts: one subscription, filtered to the mentor, toast + badge refresh, no duplicates, cleanup, reconnect. */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { cleanup, render } from "@/test/dom";

interface Handler { event: string; filter: string; cb: (p: { new: Record<string, unknown> }) => void }
const h = vi.hoisted(() => ({
  handlers: [] as Handler[], topics: [] as string[], removed: [] as unknown[], status: null as null | ((s: string) => void),
  toast: vi.fn(), navigate: vi.fn(), markSeen: vi.fn(),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "mentor-1" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/hooks/useMentorRequestBadge", () => ({ requestBadgeKey: (u: string) => ["mentor-request-badge", u], useMarkMentorRequestsSeen: () => h.markSeen }));
vi.mock("react-router-dom", async (orig) => ({ ...(await orig<typeof import("react-router-dom")>()), useNavigate: () => h.navigate }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    channel: (topic: string) => {
      h.topics.push(topic);
      const ch = {
        on: (_t: string, cfg: { event: string; filter: string }, cb: Handler["cb"]) => { h.handlers.push({ event: cfg.event, filter: cfg.filter, cb }); return ch; },
        subscribe: (fn: (s: string) => void) => { h.status = fn; return ch; },
      };
      return ch;
    },
    removeChannel: (c: unknown) => { h.removed.push(c); },
  },
}));
import { MentorRequestAlerts } from "./MentorRequestAlerts";

const insert = (row: Record<string, unknown>) => act(() => { h.handlers.find((x) => x.event === "INSERT")!.cb({ new: row }); });
const alertRow = (id: string, over: Record<string, unknown> = {}) => ({ id, type: "mentor_session_request_received", title: "New mentoring request", message: "Aditya Pandey has requested a 15-minute mentoring session with you.", target_id: "sess-" + id, ...over });
function mount(path = "/dashboard/mentor") {
  const qc = new QueryClient();
  const spy = vi.spyOn(qc, "invalidateQueries");
  const view = render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><MentorRequestAlerts /></MemoryRouter></QueryClientProvider>);
  return { qc, spy, view };
}
beforeEach(() => { vi.clearAllMocks(); h.handlers.length = 0; h.topics.length = 0; h.removed.length = 0; h.status = null; });
afterEach(cleanup);

describe("MentorRequestAlerts", () => {
  it("subscribes once, to this mentor's own notification rows", () => {
    mount();
    expect(h.topics).toEqual(["mentor-request-alerts-mentor-1"]);
    expect(h.handlers.map((x) => `${x.event}|${x.filter}`)).toEqual(["INSERT|user_id=eq.mentor-1", "UPDATE|user_id=eq.mentor-1"]);
  });
  it("shows a toast with the student's message and a View Request action when a request arrives", () => {
    mount();
    insert(alertRow("n1"));
    expect(h.toast).toHaveBeenCalledTimes(1);
    const t = h.toast.mock.calls[0][0];
    expect(t.title).toBe("New mentoring request");
    expect(t.description).toBe("Aditya Pandey has requested a 15-minute mentoring session with you.");
    expect(t.action.props.children).toBe("View Request");
  });
  it("View Request opens Mentees Requests on that exact request", () => {
    mount();
    insert(alertRow("n1"));
    h.toast.mock.calls[0][0].action.props.onClick();
    expect(h.navigate).toHaveBeenCalledWith("/dashboard/mentor/requests?request=sess-n1");
  });
  it("the badge and request list are re-read from the database on every alert", () => {
    const { spy } = mount();
    insert(alertRow("n1"));
    const keys = spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey));
    expect(keys).toContain(JSON.stringify(["mentor-request-badge", "mentor-1"]));
    expect(keys).toContain(JSON.stringify(["mentor-platform"]));
  });
  it("the same alert delivered twice toasts once; two different requests toast twice", () => {
    mount();
    insert(alertRow("n1")); insert(alertRow("n1")); insert(alertRow("n2"));
    expect(h.toast).toHaveBeenCalledTimes(2);
  });
  it("other notification types do not toast", () => {
    mount();
    insert(alertRow("n3", { type: "like" })); insert(alertRow("n4", { type: "mentor_session" }));
    expect(h.toast).not.toHaveBeenCalled();
  });
  it("while the mentor is already on Mentees Requests the new alert is marked seen straight away", () => {
    mount("/dashboard/mentor/requests");
    insert(alertRow("n1"));
    expect(h.markSeen).toHaveBeenCalledWith("sess-n1");
    expect(h.toast).toHaveBeenCalledTimes(1);
  });
  it("on any other page the alert stays unread so the sidebar badge shows it", () => {
    mount("/dashboard/feed");
    insert(alertRow("n1"));
    expect(h.markSeen).not.toHaveBeenCalled();
  });
  it("re-reads the truth each time the channel (re)connects, so nothing missed while offline is lost", () => {
    const { spy } = mount();
    vi.clearAllMocks();
    act(() => h.status!("SUBSCRIBED"));
    expect(spy).toHaveBeenCalled();
    vi.clearAllMocks();
    act(() => h.status!("CHANNEL_ERROR"));
    expect(spy).not.toHaveBeenCalled();
  });
  it("coming back online refreshes too", () => {
    const { spy } = mount();
    vi.clearAllMocks();
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(spy).toHaveBeenCalled();
  });
  it("read-state changes made on another device refresh the badge", () => {
    const { spy } = mount();
    vi.clearAllMocks();
    act(() => h.handlers.find((x) => x.event === "UPDATE")!.cb({ new: { type: "mentor_session_request_received", is_read: true } }));
    expect(spy).toHaveBeenCalled();
  });
  it("unmounting removes the channel (no leaked or duplicate subscriptions)", () => {
    const { view } = mount();
    view.unmount();
    expect(h.removed).toHaveLength(1);
  });
});
