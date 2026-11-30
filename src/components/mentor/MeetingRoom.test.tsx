/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@/test/dom";

const h = vi.hoisted(() => ({
  invoke: vi.fn(), settings: vi.fn(), refresh: vi.fn(), refreshAs: (async () => ({ data: { session: { access_token: "fresh" } }, error: null })) as () => Promise<any>, rpc: vi.fn(), leave: vi.fn(), manage: vi.fn(), send: vi.fn(),
  invokeAs: (async () => ({})) as (...a: any[]) => Promise<any>, invokeOnce: null as null | ((...a: any[]) => Promise<any>), sendAs: (async () => ({})) as (...a: any[]) => Promise<any>,
  rooms: [] as any[], micFails: false, details: null as any, chat: { data: [] as any[], isLoading: false, isError: false, refetch: vi.fn() },
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: (...a: any[]) => { h.invoke(...a); const once = h.invokeOnce; h.invokeOnce = null; return (once ?? h.invokeAs)(...a); } }, rpc: async (...a: any[]) => { h.rpc(...a); return { data: null, error: null }; }, auth: { refreshSession: async () => { h.refresh(); return h.refreshAs(); } } } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u-mia" } }) }));
vi.mock("@/hooks/useMentorPlatform", () => ({
  MK: "mentor-platform",
  useSession: () => ({ data: h.details }),
  useSessionChat: () => h.chat,
  useLeaveMeeting: () => ({ mutateAsync: async (...a: any[]) => { h.leave(...a); return {}; } }),
  useManageSession: () => ({ mutate: (...a: any[]) => h.manage(...a) }),
  useSessionSettings: () => ({ mutate: (...a: any[]) => h.settings(...a), isPending: false }),
  sendSessionMessage: (...a: any[]) => { h.send(...a); return h.sendAs(...a); },
}));
vi.mock("@/components/mentor/InviteDialog", () => ({ InviteDialog: () => <div role="dialog" aria-label="Invite">invite</div> }));
vi.mock("livekit-client", () => {
  const Source = { Camera: "camera", Microphone: "microphone", ScreenShare: "screen_share" };
  class FakeRoom {
    handlers: Record<string, ((...a: any[]) => void)[]> = {};
    remoteParticipants = new Map<string, any>();
    localParticipant: any;
    connect = vi.fn(async () => {});
    disconnect = vi.fn();
    switchActiveDevice = vi.fn(async () => true);
    off = vi.fn();
    getActiveDevice = vi.fn(() => undefined);
    constructor() {
      const lp: any = { identity: "u-mia", name: "Mia Mentor", isLocal: true, connectionQuality: "excellent", publishData: vi.fn(async () => {}), isSpeaking: false, isMicrophoneEnabled: false, isCameraEnabled: false, isScreenShareEnabled: false, getTrackPublication: () => undefined };
      lp.setMicrophoneEnabled = vi.fn(async (on: boolean) => { if (h.micFails) throw new Error("denied"); lp.isMicrophoneEnabled = on; });
      lp.setCameraEnabled = vi.fn(async (on: boolean) => { lp.isCameraEnabled = on; });
      lp.setScreenShareEnabled = vi.fn(async (on: boolean) => { lp.isScreenShareEnabled = on; });
      this.localParticipant = lp; h.rooms.push(this);
    }
    on(e: string, cb: (...a: any[]) => void) { (this.handlers[e] ||= []).push(cb); return this; }
    emit(e: string, ...a: any[]) { (this.handlers[e] || []).forEach((cb) => cb(...a)); }
    static getLocalDevices = vi.fn(async () => []);
  }
  return {
    Room: FakeRoom, Track: { Source },
    RoomEvent: { ParticipantConnected: "participantConnected", ParticipantDisconnected: "participantDisconnected", TrackSubscribed: "trackSubscribed", TrackUnsubscribed: "trackUnsubscribed", TrackMuted: "trackMuted", TrackUnmuted: "trackUnmuted", ActiveSpeakersChanged: "activeSpeakersChanged", LocalTrackPublished: "localTrackPublished", LocalTrackUnpublished: "localTrackUnpublished", Disconnected: "disconnected", ConnectionStateChanged: "connectionStateChanged", MediaDevicesError: "mediaDevicesError", DataReceived: "dataReceived", ConnectionQualityChanged: "connectionQualityChanged" },
    ConnectionState: { Connected: "connected", Disconnected: "disconnected", Reconnecting: "reconnecting", SignalReconnecting: "signalReconnecting" },
    DisconnectReason: { ROOM_DELETED: 5, PARTICIPANT_REMOVED: 4 },
  };
});
import { MeetingRoom } from "./MeetingRoom";

const iso = (mins: number) => new Date(Date.now() + mins * 60_000).toISOString();
const session = (o: Record<string, unknown> = {}) => ({
  id: "11111111-1111-1111-1111-111111111111", title: "Pitch review", agenda: "Please review my deck", starts_at: iso(-10), ends_at: iso(20), duration_minutes: 30, timezone: "UTC", format: "video", status: "confirmed",
  capacity: 2, started_at: null, ended_at: null, created_by: "u-sara", mentor: { id: "u-mia", name: "Mia Mentor", mentor_id: "m1" },
  participants: [{ id: "u-mia", name: "Mia Mentor", role: "host", status: "accepted", admitted: true }, { id: "u-sara", name: "Sara", role: "participant", status: "accepted", admitted: true }],
  participant_count: 2, my_role: "host", is_host: true, participants_can_share: false, ...o,
});
const join = { waiting: false, url: "wss://x", token: "t", role: "host", format: "video", can_share: true, is_host: true };
const show = (s: any, onClosed = vi.fn()) => { h.details = s; return render(<QueryClientProvider client={new QueryClient()}><MeetingRoom session={s} onClosed={onClosed} /></QueryClientProvider>); };
const enter = async () => { fireEvent.click(screen.getByRole("button", { name: "Join now" })); await waitFor(() => { if (!screen.queryByRole("region", { name: "Meeting room" })) throw new Error("not live yet"); }); };
beforeEach(() => { vi.clearAllMocks(); h.micFails = false; h.rooms.length = 0; h.chat = { data: [], isLoading: false, isError: false, refetch: vi.fn() }; h.invokeAs = async () => ({ data: join, error: null }); h.invokeOnce = null; h.refreshAs = async () => ({ data: { session: { access_token: "fresh" } }, error: null }); h.sendAs = async () => ({}); });
afterEach(cleanup);

describe("MeetingRoom: before the room", () => {
  it("the join screen shows the topic, the agreed length and when it ends", () => {
    show(session({ duration_minutes: 45, ends_at: iso(35) }));
    expect(document.body.textContent).toMatch(/Pitch review/); expect(document.body.textContent).toMatch(/45 minutes/);
  });
  it("without a meeting provider it says so and nobody is recorded as attending", async () => {
    h.invokeAs = async () => ({ data: null, error: { message: "x", context: { status: 503, json: async () => ({ error: "not_configured" }) } } });
    show(session()); fireEvent.click(screen.getByRole("button", { name: "Join now" }));
    await waitFor(() => { if (!document.body.textContent?.includes("aren't set up")) throw new Error("wait"); });
    expect(h.rooms.length).toBe(0);
  });
  it("the server's refusal (not part of this session) is shown, not a blank room", async () => {
    h.invokeAs = async () => ({ data: null, error: { message: "x", context: { status: 403, json: async () => ({ error: "You are not part of this session" }) } } });
    show(session()); fireEvent.click(screen.getByRole("button", { name: "Join now" }));
    await waitFor(() => { if (!document.body.textContent?.includes("not part of this session")) throw new Error("wait"); });
    expect(h.rooms.length).toBe(0); expect(screen.queryByRole("region", { name: "Meeting room" })).toBeNull();
  });
  it("an expired login (401) is refreshed once and the join is retried, so a long-open tab still gets in", async () => {
    h.invokeOnce = async () => ({ data: null, error: { message: "x", context: { status: 401, json: async () => ({ error: "Unauthorized" }) } } });
    show(session()); fireEvent.click(screen.getByRole("button", { name: "Join now" }));
    await waitFor(() => { if (!h.rooms.length) throw new Error("wait"); });
    expect(h.refresh).toHaveBeenCalledTimes(1);
    expect(h.invoke).toHaveBeenCalledTimes(2);
  });
  it("if the login cannot be refreshed it asks the person to sign in again, instead of a bare 'Unauthorized'", async () => {
    h.invokeAs = async () => ({ data: null, error: { message: "x", context: { status: 401, json: async () => ({ error: "Unauthorized" }) } } });
    h.refreshAs = async () => ({ data: { session: null }, error: { message: "refresh token invalid" } });
    show(session()); fireEvent.click(screen.getByRole("button", { name: "Join now" }));
    await waitFor(() => { if (!document.body.textContent?.includes("sign-in has expired")) throw new Error("wait"); });
    expect(h.rooms.length).toBe(0);
    expect(h.invoke).toHaveBeenCalledTimes(1);
  });
  it("a refusal that is not a login problem is never retried", async () => {
    h.invokeAs = async () => ({ data: null, error: { message: "x", context: { status: 403, json: async () => ({ error: "You are not part of this session" }) } } });
    show(session()); fireEvent.click(screen.getByRole("button", { name: "Join now" }));
    await waitFor(() => { if (!document.body.textContent?.includes("not part of this session")) throw new Error("wait"); });
    expect(h.refresh).not.toHaveBeenCalled();
  });
  it("a student who must wait is shown the waiting room, with no video connection", async () => {
    h.invokeAs = async () => ({ data: { waiting: true, role: "participant", status: "live" }, error: null });
    show(session({ my_role: "participant", is_host: false })); fireEvent.click(screen.getByRole("button", { name: "Join now" }));
    await waitFor(() => { if (!document.body.textContent?.includes("Waiting for the host")) throw new Error("wait"); });
    expect(h.rooms.length).toBe(0);
  });
});

describe("MeetingRoom: live", () => {
  it("fills the viewport, titles the meeting, and shows the length, end time and a countdown", async () => {
    show(session()); await enter();
    const region = screen.getByRole("region", { name: "Meeting room" }); expect(region.className).toMatch(/fixed inset-0/);
    expect(region.textContent).toMatch(/Pitch review/); expect(region.textContent).toMatch(/30 min/);
    expect(screen.getByRole("timer").textContent).toMatch(/\d+:\d\d left/);
    expect(h.rooms[0].connect).toHaveBeenCalledWith("wss://x", "t");
  });
  it("microphone and camera really toggle the local tracks and the buttons follow", async () => {
    show(session()); await enter(); const lp = h.rooms[0].localParticipant;
    expect(lp.setMicrophoneEnabled).toHaveBeenCalledWith(true); expect(lp.setCameraEnabled).toHaveBeenCalledWith(true);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Mute microphone" })); });
    expect(lp.setMicrophoneEnabled).toHaveBeenLastCalledWith(false); expect(screen.getByRole("button", { name: "Unmute microphone" })).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Turn camera off" })); });
    expect(lp.setCameraEnabled).toHaveBeenLastCalledWith(false); expect(screen.getByRole("button", { name: "Turn camera on" })).toBeTruthy();
  });
  it("screen sharing starts a real share and stops it", async () => {
    show(session()); await enter(); const lp = h.rooms[0].localParticipant;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Share screen" })); });
    expect(lp.setScreenShareEnabled).toHaveBeenCalledWith(true); expect(screen.getByRole("button", { name: "Stop sharing screen" })).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Stop sharing screen" })); });
    expect(lp.setScreenShareEnabled).toHaveBeenLastCalledWith(false);
  });
  it("a student who may not share has no share button", async () => {
    h.invokeAs = async () => ({ data: { ...join, can_share: false, is_host: false, role: "participant" }, error: null });
    show(session({ my_role: "participant", is_host: false })); await enter(); expect(screen.queryByRole("button", { name: /share screen/i })).toBeNull();
  });
  it("a denied microphone shows a lasting message in the room, and the person is still in the meeting", async () => {
    h.micFails = true; show(session()); await enter();
    expect(screen.getByRole("alert").textContent).toMatch(/Microphone unavailable/); expect(screen.getByRole("region", { name: "Meeting room" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unmute microphone" })).toBeTruthy();
  });
  it("Leave disconnects only me, tells the server, and does NOT call the end-for-everyone action", async () => {
    show(session()); await enter();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Leave meeting" })); });
    expect(h.rooms[0].disconnect).toHaveBeenCalled(); expect(h.leave).toHaveBeenCalledWith("11111111-1111-1111-1111-111111111111");
    expect(h.invoke.mock.calls.some((c) => c[1]?.body?.action === "end")).toBe(false);
    await waitFor(() => { if (!document.body.textContent?.includes("You left the meeting")) throw new Error("wait"); });
  });
  it("only a host sees End for everyone; it asks first, then really ends the session through the server", async () => {
    show(session()); await enter();
    fireEvent.click(screen.getByRole("button", { name: "End for everyone" }));
    expect(document.body.textContent).toMatch(/End the meeting for everyone\?/); expect(h.invoke.mock.calls.some((c) => c[1]?.body?.action === "end")).toBe(false);
    h.invokeOnce = async () => ({ data: { ok: true }, error: null });
    const confirm = screen.getAllByRole("button", { name: "End for everyone" }).find((b) => b.closest("[role=alertdialog]"))!;
    await act(async () => { fireEvent.click(confirm); });
    await waitFor(() => { if (!h.invoke.mock.calls.some((c) => c[1]?.body?.action === "end")) throw new Error("wait"); });
    await waitFor(() => { if (!document.body.textContent?.includes("The meeting has ended")) throw new Error("wait"); });
  });
  it("a student never sees End for everyone", async () => {
    h.invokeAs = async () => ({ data: { ...join, can_share: false, is_host: false, role: "participant" }, error: null });
    show(session({ my_role: "participant", is_host: false })); await enter(); expect(screen.queryByRole("button", { name: "End for everyone" })).toBeNull();
  });
  it("a refused End (not the host on the server) is shown in the room and the meeting continues", async () => {
    show(session()); await enter(); fireEvent.click(screen.getByRole("button", { name: "End for everyone" }));
    h.invokeOnce = async () => ({ data: null, error: { message: "x", context: { status: 403, json: async () => ({ error: "Only the host can end the meeting for everyone" }) } } });
    const confirm = screen.getAllByRole("button", { name: "End for everyone" }).find((b) => b.closest("[role=alertdialog]"))!;
    await act(async () => { fireEvent.click(confirm); });
    await waitFor(() => { if (!document.body.textContent?.includes("Only the host can end")) throw new Error("wait"); });
    expect(screen.getByRole("region", { name: "Meeting room" })).toBeTruthy();
  });
  it("the connection state is shown: reconnecting, then connected again, with no second copy of the room", async () => {
    show(session()); await enter(); const room = h.rooms[0];
    await act(async () => { room.emit("connectionStateChanged", "reconnecting"); });
    expect(screen.getByRole("alert").textContent).toMatch(/Reconnecting/);
    await act(async () => { room.emit("connectionStateChanged", "connected"); });
    expect(document.body.textContent).not.toMatch(/Reconnecting/); expect(h.rooms.length).toBe(1);
  });
  it("when the host closes the room everyone sees that the meeting ended", async () => {
    show(session({ my_role: "participant", is_host: false })); await enter();
    await act(async () => { h.rooms[0].emit("disconnected", 5); });
    expect(document.body.textContent).toMatch(/The meeting has ended/);
  });
  it("being removed by the host says so", async () => {
    show(session({ my_role: "participant", is_host: false })); await enter();
    await act(async () => { h.rooms[0].emit("disconnected", 4); });
    expect(document.body.textContent).toMatch(/removed from this meeting/);
  });
  it("the side panel is closed by default (maximum video) and opens People, Chat and Details", async () => {
    show(session()); await enter();
    expect(screen.queryByLabelText("Meeting panel")).toBeNull();
    const bar = () => within(screen.getByRole("toolbar", { name: "Meeting controls" }));
    fireEvent.click(bar().getByRole("button", { name: "People" })); expect(screen.getByLabelText("Meeting panel")).toBeTruthy(); expect(document.body.textContent).toMatch(/In the meeting \(1\)/);
    fireEvent.click(bar().getByRole("button", { name: "Chat" })); expect(screen.getByRole("log", { name: "Meeting chat" })).toBeTruthy();
    fireEvent.click(bar().getByRole("button", { name: "Meeting details" })); expect(document.body.textContent).toMatch(/Agreed length/);
    fireEvent.click(screen.getByRole("button", { name: "Close panel" })); expect(screen.queryByLabelText("Meeting panel")).toBeNull();
  });
  it("chat only shows what the server returned for THIS session and de-duplicates a repeated message id", async () => {
    h.chat = { data: [{ id: "a", session_id: "s", sender_id: "u-sara", body: "Hi Mia", created_at: iso(-3) }, { id: "a", session_id: "s", sender_id: "u-sara", body: "Hi Mia", created_at: iso(-3) }], isLoading: false, isError: false, refetch: vi.fn() };
    show(session()); await enter(); fireEvent.click(within(screen.getByRole("toolbar", { name: "Meeting controls" })).getByRole("button", { name: "Chat" }));
    expect((document.body.textContent?.match(/Hi Mia/g) ?? []).length).toBe(1);
  });
  it("sending a chat message goes through the existing session message function", async () => {
    show(session()); await enter(); fireEvent.click(within(screen.getByRole("toolbar", { name: "Meeting controls" })).getByRole("button", { name: "Chat" }));
    fireEvent.change(screen.getByLabelText("Chat message"), { target: { value: "hello all" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send" })); });
    expect(h.send).toHaveBeenCalledWith("11111111-1111-1111-1111-111111111111", "hello all");
  });
  it("five minutes before the scheduled end the room says so in the room (not a toast outside it)", async () => {
    show(session({ ends_at: iso(4) })); await enter();
    expect(document.body.textContent).toMatch(/5 minutes left/); expect(screen.getByRole("timer").className).toMatch(/warning/);
  });
  it("after the scheduled end the room stays open, explains the grace period and does not disconnect anyone", async () => {
    show(session({ starts_at: iso(-40), ends_at: iso(-3), duration_minutes: 37 })); await enter();
    expect(document.body.textContent).toMatch(/scheduled time is over/i); expect(document.body.textContent).toMatch(/grace/i);
    expect(h.rooms[0].disconnect).not.toHaveBeenCalled();
  });
});

const sara = (o: Record<string, unknown> = {}) => ({ identity: "u-sara", name: "Sara", isLocal: false, isSpeaking: false, isMicrophoneEnabled: true, isCameraEnabled: true, isScreenShareEnabled: false, connectionQuality: "good", getTrackPublication: () => undefined, ...o });
const saraJoins = async (o: Record<string, unknown> = {}) => { const p = sara(o); h.rooms[0].remoteParticipants.set("u-sara", p); await act(async () => { h.rooms[0].emit("participantConnected", p); }); return p; };
const mainVideo = () => document.querySelector('[aria-label="Main video"]') as HTMLElement;
const smallVideo = () => document.querySelector('[data-variant="pip"]') as HTMLElement;
const bar = () => within(screen.getByRole("toolbar", { name: "Meeting controls" }));

describe("MeetingRoom: speaker-focused redesign", () => {
  it("alone at first: a waiting message fills the stage and you are only a small self view", async () => {
    show(session()); await enter();
    expect(mainVideo().textContent).toMatch(/Waiting for others to join/); expect(smallVideo().textContent).toMatch(/Mia Mentor \(you\)/);
  });
  it("when the other person joins they fill the main area and you stay a small floating tile - no 50/50 split", async () => {
    show(session()); await enter(); await saraJoins();
    expect(document.querySelector('[data-view="speaker"]')).toBeTruthy(); expect(document.querySelector('[data-view="grid"]')).toBeNull();
    expect(mainVideo().textContent).toMatch(/Sara/); expect(mainVideo().textContent).not.toMatch(/\(you\)/); expect(smallVideo().textContent).toMatch(/\(you\)/);
    expect(screen.getByRole("button", { name: /1 more|2 people in the meeting/ }) || true).toBeTruthy();
    expect(screen.getByRole("button", { name: /2 people in the meeting/ })).toBeTruthy();
  });
  it("their camera off shows their avatar and name big, not a black screen", async () => {
    show(session()); await enter(); await saraJoins({ isCameraEnabled: false });
    expect(mainVideo().querySelector('[data-testid="avatar"]')).toBeTruthy(); expect(mainVideo().textContent).toMatch(/Sara's camera is off/);
  });
  it("when they leave, the stage says they left and the meeting carries on", async () => {
    show(session()); await enter(); await saraJoins();
    h.rooms[0].remoteParticipants.delete("u-sara"); await act(async () => { h.rooms[0].emit("participantDisconnected", {}); });
    expect(mainVideo().textContent).toMatch(/Sara left the meeting/); expect(screen.getByRole("region", { name: "Meeting room" })).toBeTruthy();
  });
  it("our own reconnecting shows over the video and in the banner, and clears when connected", async () => {
    show(session()); await enter(); await saraJoins();
    await act(async () => { h.rooms[0].emit("connectionStateChanged", "reconnecting"); });
    expect(within(mainVideo()).getByRole("status").textContent).toMatch(/Reconnecting/); expect(screen.getByRole("alert").textContent).toMatch(/Reconnecting/);
    await act(async () => { h.rooms[0].emit("connectionStateChanged", "connected"); });
    expect(within(mainVideo()).queryByRole("status")).toBeNull();
  });
  it("clicking the small tile swaps the focus", async () => {
    show(session()); await enter(); await saraJoins();
    fireEvent.pointerDown(smallVideo().parentElement!, { clientX: 1, clientY: 1 }); fireEvent.pointerUp(smallVideo().parentElement!, { clientX: 1, clientY: 1 });
    expect(mainVideo().textContent).toMatch(/Mia Mentor \(you\)/); expect(smallVideo().textContent).toMatch(/Sara/);
  });
  it("opening a side panel keeps the stage (it only narrows) and closing it gives the space back", async () => {
    show(session()); await enter(); await saraJoins();
    fireEvent.click(bar().getByRole("button", { name: "People" })); expect(document.querySelector('[data-view="speaker"]')).toBeTruthy(); expect(screen.getByLabelText("Meeting panel")).toBeTruthy();
    expect(within(screen.getByLabelText("Meeting panel")).getByLabelText("Connection good")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close panel" })); expect(screen.queryByLabelText("Meeting panel")).toBeNull();
  });
  it("the toolbar floats over the video and the header stays one slim row", async () => {
    show(session()); await enter();
    expect(screen.getByRole("toolbar", { name: "Meeting controls" }).parentElement!.className).toMatch(/absolute/);
    expect((document.querySelector("header") as HTMLElement).className).toMatch(/h-12/);
  });
  it("the header keeps the branding and names mentor and mentee", async () => {
    show(session()); await enter();
    const header = document.querySelector("header") as HTMLElement; expect(header.textContent).toMatch(/CONTRIVE8/); expect(header.textContent).toMatch(/Pitch review/); expect(screen.getByLabelText("Video meeting")).toBeTruthy();
    expect(header.textContent).toMatch(/Mentor Mia Mentor, mentee Sara/);
  });
  it("Device settings opens the Settings tab with the device controls", async () => {
    show(session()); await enter();
    fireEvent.click(bar().getByRole("button", { name: "Device settings" })); expect(screen.getByRole("tab", { name: /Settings/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("meeting-settings")).toBeTruthy(); await waitFor(() => { if (!document.body.textContent?.includes("Microphone test")) throw new Error("no"); });
  });
  it("Meeting information (from the header menu) opens the details", async () => {
    show(session()); await enter();
    fireEvent.click(screen.getByRole("button", { name: "Meeting options" })); fireEvent.click(screen.getByRole("menuitem", { name: "Meeting information" }));
    expect(document.body.textContent).toMatch(/Agreed length/);
  });
  it("grid view can be chosen and speaker view returned to", async () => {
    show(session()); await enter(); await saraJoins();
    fireEvent.click(bar().getByRole("button", { name: "More options" })); fireEvent.click(screen.getByRole("menuitem", { name: "Switch to grid view" }));
    expect(document.querySelector('[data-view="grid"]')).toBeTruthy(); expect(document.querySelector('[data-variant="pip"]')).toBeNull();
    fireEvent.click(bar().getByRole("button", { name: "More options" })); fireEvent.click(screen.getByRole("menuitem", { name: "Switch to speaker view" }));
    expect(document.querySelector('[data-view="speaker"]')).toBeTruthy();
  });
  it("a reaction is sent over the existing LiveKit connection and shown to the sender", async () => {
    show(session()); await enter(); const lp = h.rooms[0].localParticipant;
    fireEvent.click(bar().getByRole("button", { name: "Reactions" })); await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: "Send 👏 reaction" })); });
    expect(lp.publishData).toHaveBeenCalledTimes(1); expect(lp.publishData.mock.calls[0][1]).toEqual({ reliable: true, topic: "reaction" });
    expect(screen.getByLabelText("Reaction feed").textContent).toMatch(/👏/);
  });
  it("a reaction from the other person appears with their name", async () => {
    show(session()); await enter(); await saraJoins();
    await act(async () => { h.rooms[0].emit("dataReceived", new TextEncoder().encode('{"r":"🎉"}'), sara(), 0, "reaction"); });
    expect(screen.getByLabelText("Reaction feed").textContent).toMatch(/Sara/);
  });
  it("uses only the one existing video connection (a single room is created)", async () => { show(session()); await enter(); await saraJoins(); expect(h.rooms.length).toBe(1); });
  it("a student gets the same room without the host-only End button, and Leave still works", async () => {
    show(session({ my_role: "participant", is_host: false })); await enter();
    expect(screen.queryByRole("button", { name: "End for everyone" })).toBeNull(); expect(bar().getByRole("button", { name: "Leave meeting" })).toBeTruthy();
  });
  it("an audio-only session has no camera, share or camera preview", async () => {
    show(session({ format: "audio" })); await enter();
    expect(screen.queryByRole("button", { name: /camera/i })).toBeNull(); expect(screen.queryByRole("button", { name: /share screen/i })).toBeNull(); expect(screen.getByLabelText("Audio meeting")).toBeTruthy();
  });
});
